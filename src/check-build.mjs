// Checks the built site. In each set: the manifest, the size, hash and number of sites of every tile, coordinates inside
// the tile, unique site ids, and the name index against the one rebuilt from the tiles. In format 2 also the fields of
// the launches and the licences of the sources.
//
// Usage: node src/check-build.mjs <folder of the site>

import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import process from "node:process";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";

import { buildSiteNames, SCHEMA_VERSION } from "./formats/v2.mjs";
import { siteErrors } from "./model.mjs";
import { buildNameIndex, NAME_INDEX_PATH } from "./name-index.mjs";
import { sourceOf } from "./sets.mjs";
import { isMissing } from "./source.mjs";

const SETS_FILE = new URL("../sets.json", import.meta.url);
/** GitHub Pages takes a site of 1 GB. */
const MAX_SITE_BYTES = 700_000_000;
const MAX_TILE_BYTES = 5_000_000;
// About 40 bytes a site; 11,500 sites take 0.46 MB. The ceiling leaves room for growth, not for a format slip.
const MAX_NAME_INDEX_BYTES = 1_500_000;

function isWithinTile([lon, lat], tile) {
  const latOk = lat >= tile.south && (lat < tile.north || (tile.north === 90 && lat === 90));
  const lonOk = lon >= tile.west && (lon < tile.east || (tile.east === 180 && lon === 180));
  return latOk && lonOk;
}

/** How the formats differ: where the sites of a tile are, and where their coordinates. */
const FORMATS = {
  1: {
    sitesOf: (tile) => tile.features,
    positionOf: (feature) => feature.geometry.coordinates,
    namesOf: buildNameIndex,
  },
  [SCHEMA_VERSION]: {
    sitesOf: (tile) => tile.sites,
    positionOf: (site) => [site.lon, site.lat],
    namesOf: buildSiteNames,
  },
};

/** Checks the folder of a set. Returns `{ errors, manifest, sites }`. */
export async function checkBuild(dir, minSites, version = 1) {
  const { sitesOf, positionOf, namesOf } = FORMATS[version];
  const errors = [];
  const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));

  if (manifest.schemaVersion !== version) errors.push(`schemaVersion must be ${version}, got ${manifest.schemaVersion}`);
  if (!manifest.datasetId) errors.push("datasetId is required");
  if (!manifest.source?.name) errors.push("source.name is required");
  if (!manifest.source?.license) errors.push("source.license is required");
  if (Number.isNaN(Date.parse(manifest.generatedAt))) errors.push("generatedAt must be a date");
  if (!(manifest.siteCount >= minSites)) {
    errors.push(`siteCount ${manifest.siteCount} is below the minimum of ${minSites}`);
  }

  const allFeatures = [];
  const tileById = new Map();
  for (const tile of manifest.tiles) {
    let bytes;
    let features;
    try {
      bytes = await readFile(path.join(dir, tile.path));
      features = sitesOf(JSON.parse(bytes.toString("utf8")));
    } catch (error) {
      errors.push(`${tile.path} is missing or unreadable: ${error.message}`);
      continue;
    }
    if (bytes.length !== tile.bytes) errors.push(`${tile.path} has ${bytes.length} bytes, the manifest says ${tile.bytes}`);
    if (bytes.length > MAX_TILE_BYTES) errors.push(`${tile.path} is larger than ${MAX_TILE_BYTES} bytes`);
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== tile.sha256) {
      errors.push(`${tile.path} has another sha256 than the manifest says`);
    }
    if (features.length !== tile.siteCount) {
      errors.push(`${tile.path} has ${features.length} sites, the manifest says ${tile.siteCount}`);
    }
    for (const feature of features) {
      if (!isWithinTile(positionOf(feature), tile)) errors.push(`${tile.path}: site ${feature.id} lies outside the tile`);
      if (tileById.has(feature.id)) errors.push(`${tile.path}: site ${feature.id} is also in ${tileById.get(feature.id)}`);
      tileById.set(feature.id, tile.path);
      allFeatures.push(feature);
    }
  }
  if (allFeatures.length !== manifest.siteCount) {
    errors.push(`The tiles have ${allFeatures.length} sites, the manifest says ${manifest.siteCount}`);
  }

  const listed = new Set(manifest.tiles.map((tile) => tile.path));
  // A set without launches has no tiles.
  const written = await readdir(path.join(dir, "tiles"), { recursive: true, withFileTypes: true }).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  for (const entry of written) {
    if (!entry.isFile()) continue;
    const file = path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    if (!listed.has(file)) errors.push(`${file} is not in the manifest`);
  }

  const nameIndex = namesOf(allFeatures, manifest.source ?? {});
  const names = await readFile(path.join(dir, NAME_INDEX_PATH), "utf8").catch(() => null);
  if (names !== nameIndex.text) errors.push(`${NAME_INDEX_PATH} differs from the index built from the tiles`);
  if (!isDeepStrictEqual(manifest.nameIndex, nameIndex.entry)) {
    errors.push(`nameIndex of the manifest does not describe ${NAME_INDEX_PATH}`);
  }
  if (nameIndex.entry.bytes > MAX_NAME_INDEX_BYTES) {
    errors.push(`${NAME_INDEX_PATH} is larger than ${MAX_NAME_INDEX_BYTES} bytes`);
  }
  return { errors, manifest, sites: allFeatures };
}

/** Checks what only format 2 has. `accepts` lists the licences a source of a combined set may have. */
export function checkFormat2({ manifest, sites }, accepts) {
  const errors = sites.flatMap((site) => siteErrors(site).map((error) => `site ${site.id} ${error}`));
  const keys = new Set(manifest.sources.map((source) => source.key));
  for (const { id, members = [id] } of sites) {
    for (const member of members) {
      if (!keys.has(sourceOf({ id: member }))) errors.push(`site ${id} has ${member} of a source that is not in the manifest`);
    }
  }
  for (const { key, licences } of manifest.sources) {
    if (accepts && !licences.every((licence) => accepts.includes(licence.id))) {
      errors.push(`The licence of ${key} is not accepted in this set`);
    }
  }
  const all = sites.flatMap((site) => site.members ?? []);
  if (new Set(all).size !== all.length) errors.push("A record is in two launches");
  return errors;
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
  const catalog = JSON.parse(await readFile(path.join(dir, "index.json"), "utf8"));
  const expected = [
    ...config.sources.map(({ key, minSites }) => ({ id: key, minSites })),
    ...config.sets.map(({ id, minSites, accepts }) => ({ id, minSites, accepts })),
  ];
  for (const { id, minSites, accepts } of expected) {
    const entry = catalog.sets.find((set) => set.id === id);
    if (!entry) {
      errors.push(`index.json does not list the set ${id}`);
      continue;
    }
    for (const [format, file] of Object.entries(entry.formats)) {
      const folder = path.join(dir, path.dirname(file));
      const version = Number(format.slice(1));
      const result = await checkBuild(folder, minSites, version);
      const found = [...result.errors];
      if (version === SCHEMA_VERSION) found.push(...checkFormat2(result, accepts));
      errors.push(...found.map((error) => `${format}/${id}: ${error}`));
      const { siteCount, tiles, datasetId } = result.manifest;
      lines.push(`${format}/${id}: ${siteCount} sites in ${tiles.length} tiles, dataset ${datasetId}`);
    }
  }
  const bytes = await folderBytes(dir);
  if (bytes > MAX_SITE_BYTES) errors.push(`The site is larger than ${MAX_SITE_BYTES} bytes`);
  lines.push(`The site has ${(bytes / 1e6).toFixed(1)} MB`);
  return { errors, lines };
}

async function main() {
  const [dir] = process.argv.slice(2);
  if (!dir) throw new Error("Usage: node src/check-build.mjs <folder of the site>");
  const { errors, lines } = await checkSite(dir, JSON.parse(await readFile(SETS_FILE, "utf8")));
  for (const line of lines) console.log(line);
  if (errors.length > 0) {
    console.error(`${dir} has ${errors.length} errors:`);
    for (const error of errors.slice(0, 50)) console.error(`  - ${error}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
