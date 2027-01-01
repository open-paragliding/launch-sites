// Checks the built site. In each set: the manifest, the size, hash and number of sites of every tile, coordinates inside
// the tile, unique ids, the name index against the one rebuilt from the tiles, the other names, the fields of the
// launches and landing places, the links between them and the licences of the sources. Then the translations of all sets,
// src/check-translations.mjs, every file against the
// contract of the format, src/contract.mjs, the pages in each language with their links, and llms.txt with the documents.
// At last a copy is signed with a throwaway key and checked as at the publication.
//
// Usage: node src/check-build.mjs <folder of the site>

import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import process from "node:process";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

import { FORMAT } from "../site/contribute/form.js";
import { checkPublishedTranslations } from "./check-translations.mjs";
import { readContract, siteErrors } from "./contract.mjs";
import { buildNames, buildOtherNames, KINDS, SCHEMA_VERSION } from "./formats/v2.mjs";
import { llmsErrors } from "./llms.mjs";
import { landingErrors, launchErrors, sourceOf } from "./model.mjs";
import { offeredLanguages } from "./page-texts.mjs";
import { pageErrors } from "./site-pages.mjs";
import { rehearseSigning } from "./signatures.mjs";
import { isMissing } from "./source.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SETS_FILE = path.join(ROOT, "sets.json");
/** GitHub Pages takes a site of 1 GB. */
const MAX_SITE_BYTES = 700_000_000;
const MAX_TILE_BYTES = 5_000_000;
// About 40 bytes a site; 11,500 sites take 0.46 MB. The ceiling leaves room for growth, not for a format slip.
const MAX_NAME_INDEX_BYTES = 1_500_000;

function isWithinTile({ lat, lon }, tile) {
  const latOk = lat >= tile.south && (lat < tile.north || (tile.north === 90 && lat === 90));
  const lonOk = lon >= tile.west && (lon < tile.east || (tile.east === 180 && lon === 180));
  return latOk && lonOk;
}

/** Reads a file and checks its size and hash. Returns its text; undefined when it is missing. */
async function readListed(dir, { path: file, bytes, sha256 }, errors) {
  const content = await readFile(path.join(dir, file)).catch(() => undefined);
  if (content === undefined) {
    errors.push(`${file} is missing or unreadable`);
    return undefined;
  }
  if (content.length !== bytes) errors.push(`${file} has ${content.length} bytes, the manifest says ${bytes}`);
  if (crypto.createHash("sha256").update(content).digest("hex") !== sha256) {
    errors.push(`${file} has another sha256 than the manifest says`);
  }
  return content.toString("utf8");
}

/**
 * Checks the tiles of the launches or landing places and their name index against the manifest. Returns the tiles as
 * `{ kind, tile, places }`.
 */
async function checkTiles(dir, manifest, { kind, minimum }, errors) {
  const part = manifest[kind];
  if (!part.datasetId) errors.push(`${kind}: datasetId is required`);
  if (!(part.count >= minimum)) errors.push(`${kind}: the count ${part.count} is below the minimum of ${minimum}`);

  const allSites = [];
  const tiles = [];
  const tileById = new Map();
  for (const tile of part.tiles) {
    const text = await readListed(dir, tile, errors);
    if (text === undefined) continue;
    if (tile.bytes > MAX_TILE_BYTES) errors.push(`${tile.path} is larger than ${MAX_TILE_BYTES} bytes`);
    let sites;
    try {
      sites = JSON.parse(text)[kind];
    } catch (error) {
      errors.push(`${tile.path} is unreadable: ${error.message}`);
      continue;
    }
    if (sites.length !== tile.count) {
      errors.push(`${tile.path} has ${sites.length} sites, the manifest says ${tile.count}`);
    }
    tiles.push({ kind, tile, places: sites });
    for (const site of sites) {
      if (!isWithinTile(site, tile)) errors.push(`${tile.path}: site ${site.id} lies outside the tile`);
      if (tileById.has(site.id)) errors.push(`${tile.path}: site ${site.id} is also in ${tileById.get(site.id)}`);
      tileById.set(site.id, tile.path);
      allSites.push(site);
    }
  }
  if (allSites.length !== part.count) {
    errors.push(`The tiles in ${kind} have ${allSites.length} sites, the manifest says ${part.count}`);
  }

  const listed = new Set([...part.tiles, part.names, ...[part.ids, part.otherNames].filter(Boolean)].map((entry) => entry?.path));
  // Without launches or landing places there is no tile.
  const written = await readdir(path.join(dir, kind), { recursive: true, withFileTypes: true }).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  for (const entry of written) {
    if (!entry.isFile()) continue;
    const file = path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    if (!listed.has(file)) errors.push(`${file} is not in the manifest`);
  }

  const names = buildNames(kind, allSites, manifest);
  const namesText = await readFile(path.join(dir, names.entry.path), "utf8").catch(() => null);
  if (namesText !== names.text) errors.push(`${names.entry.path} differs from the index built from the tiles`);
  if (!isDeepStrictEqual(part.names, names.entry)) errors.push(`The manifest does not describe ${names.entry.path}`);
  if (names.entry.bytes > MAX_NAME_INDEX_BYTES) {
    errors.push(`${names.entry.path} is larger than ${MAX_NAME_INDEX_BYTES} bytes`);
  }
  return tiles;
}

const ERRORS_OF = { launches: launchErrors, landings: landingErrors };

/** Checks the launches or landing places of a set by themselves. */
function objectErrors(kind, objects, sourceKeys) {
  const errors = objects.flatMap((object) => ERRORS_OF[kind](object).map((error) => `${object.id} ${error}`));
  for (const { id, members = [id] } of objects) {
    for (const member of members) {
      if (!sourceKeys.has(sourceOf({ id: member }))) errors.push(`${id} has ${member} of a source that is not in the manifest`);
    }
  }
  const all = objects.flatMap((object) => object.members ?? []);
  if (new Set(all).size !== all.length) errors.push(`A record is twice in the ${kind}`);
  return errors;
}

/**
 * Checks the folder of a set. `accepts` lists the licences a source of a combined set may have. Returns
 * `{ errors, lines, manifest, tiles }`.
 */
export async function checkSet(dir, { minLaunches, minLandings, accepts }) {
  const errors = [];
  const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
  if (manifest.schemaVersion !== SCHEMA_VERSION) errors.push(`schemaVersion must be ${SCHEMA_VERSION}, got ${manifest.schemaVersion}`);
  if (Number.isNaN(Date.parse(manifest.generatedAt))) errors.push("generatedAt must be a date");
  const sourceKeys = new Set(manifest.sources.map((source) => source.key));
  const minimums = { launches: minLaunches, landings: minLandings };
  const objects = {};
  const lines = [];
  const tiles = [];
  const others = [manifest.archive, manifest.fullArchive, ...manifest.translations.map(({ file }) => file)];
  for (const file of others.filter(Boolean)) await readListed(dir, file, errors);
  for (const kind of KINDS) {
    const part = manifest[kind];
    const found = await checkTiles(dir, manifest, { kind, minimum: minimums[kind] }, errors);
    tiles.push(...found);
    objects[kind] = found.flatMap(({ places }) => places);
    for (const file of [part.geojson, part.csv, part.ids].filter(Boolean)) await readListed(dir, file, errors);
    const isCombined = objects[kind].some(({ members }) => members);
    if (isCombined && !part.otherNames) errors.push(`The manifest does not name the other names of the ${kind}`);
    if (part.otherNames && (await readListed(dir, part.otherNames, errors)) !== buildOtherNames(objects[kind])) {
      errors.push(`${part.otherNames.path} differs from the names in the tiles`);
    }
    errors.push(...objectErrors(kind, objects[kind], sourceKeys));
    lines.push(`${part.count} ${kind} in ${part.tiles.length} tiles, dataset ${part.datasetId}`);
  }

  const landingIds = new Set(objects.landings.map(({ id }) => id));
  for (const { id, landings = [] } of objects.launches) {
    if (landingIds.has(id)) errors.push(`${id} is a launch and a landing place`);
    for (const { id: landing } of landings) if (!landingIds.has(landing)) errors.push(`${id} names the unknown landing place ${landing}`);
  }
  for (const { key, licences } of manifest.sources) {
    if (accepts && !licences.every((licence) => accepts.includes(licence.id))) {
      errors.push(`The licence of ${key} is not accepted in this set`);
    }
  }
  return { errors, lines, manifest, tiles };
}

async function folderBytes(dir) {
  let bytes = 0;
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) bytes += (await stat(path.join(entry.parentPath, entry.name))).size;
  }
  return bytes;
}

/** Checks all sets of a site against sets.json. Returns `{ errors, lines }`. */
export async function checkSite(dir, config) {
  const errors = [];
  const lines = [];
  const checked = [];
  const catalog = JSON.parse(await readFile(path.join(dir, "index.json"), "utf8"));
  for (const { id, ...rules } of [...config.sources.map(({ key, ...rest }) => ({ id: key, ...rest })), ...config.sets]) {
    const entry = catalog.sets.find((set) => set.id === id);
    if (!entry) {
      errors.push(`index.json does not list the set ${id}`);
      continue;
    }
    for (const [format, file] of Object.entries(entry.formats)) {
      const result = await checkSet(path.join(dir, path.dirname(file)), rules);
      errors.push(...result.errors.map((error) => `${format}/${id}: ${error}`));
      lines.push(...result.lines.map((line) => `${format}/${id}: ${line}`));
      const { manifest, tiles } = result;
      checked.push({ id, kind: entry.kind, folder: path.join(dir, path.dirname(file)), manifest, sources: manifest.sources.map(({ key }) => key), tiles });
    }
  }
  if (errors.length === 0) {
    const translations = await checkPublishedTranslations(path.join(dir, FORMAT), checked);
    errors.push(...translations.errors);
    lines.push(...translations.lines);
  }
  if (errors.length === 0) errors.push(...(await siteErrors(dir, await readContract())));
  const bytes = await folderBytes(dir);
  if (bytes > MAX_SITE_BYTES) errors.push(`The site is larger than ${MAX_SITE_BYTES} bytes`);
  lines.push(`The site has ${(bytes / 1e6).toFixed(1)} MB`);
  return { errors, lines };
}

async function main() {
  const [dir] = process.argv.slice(2);
  if (!dir) throw new Error("Usage: node src/check-build.mjs <folder of the site>");
  const { errors, lines } = await checkSite(dir, JSON.parse(await readFile(SETS_FILE, "utf8")));
  // An archive as it is, for its size.
  const readIn = (folder) => (file) => readFile(path.join(folder, file), file.endsWith(".zip") ? undefined : "utf8").catch(() => undefined);
  errors.push(...(await pageErrors(readIn(dir), Object.keys(await offeredLanguages()))));
  errors.push(...(await llmsErrors(readIn(dir), readIn(ROOT))));
  if (errors.length === 0) errors.push(...(await rehearseSigning(dir)).map((error) => `Signing: ${error}`));
  for (const line of lines) console.log(line);
  if (errors.length > 0) {
    console.error(`${dir} has ${errors.length} errors:`);
    for (const error of errors.slice(0, 50)) console.error(`  - ${error}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
