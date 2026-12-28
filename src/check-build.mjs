// Checks the built files: the manifest, the size, hash and number of sites of every tile, coordinates inside the
// tile, unique site ids, and the name index against the one rebuilt from the tiles.
//
// Usage: node src/check-build.mjs <output folder> <minimum number of sites>

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import process from "node:process";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";

import { buildNameIndex, NAME_INDEX_PATH } from "./name-index.mjs";

const MAX_TILE_BYTES = 5_000_000;
// About 40 bytes a site; 11,500 sites take 0.46 MB. The ceiling leaves room for growth, not for a format slip.
const MAX_NAME_INDEX_BYTES = 1_500_000;

function isWithinTile([lon, lat], tile) {
  const latOk = lat >= tile.south && (lat < tile.north || (tile.north === 90 && lat === 90));
  const lonOk = lon >= tile.west && (lon < tile.east || (tile.east === 180 && lon === 180));
  return latOk && lonOk;
}

/** Checks a folder of built files. Returns `{ errors, manifest }`. */
export async function checkBuild(dir, minSites) {
  const errors = [];
  const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));

  if (manifest.schemaVersion !== 1) errors.push(`schemaVersion must be 1, got ${manifest.schemaVersion}`);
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
      ({ features } = JSON.parse(bytes.toString("utf8")));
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
      if (!isWithinTile(feature.geometry.coordinates, tile)) errors.push(`${tile.path}: site ${feature.id} lies outside the tile`);
      if (tileById.has(feature.id)) errors.push(`${tile.path}: site ${feature.id} is also in ${tileById.get(feature.id)}`);
      tileById.set(feature.id, tile.path);
      allFeatures.push(feature);
    }
  }
  if (allFeatures.length !== manifest.siteCount) {
    errors.push(`The tiles have ${allFeatures.length} sites, the manifest says ${manifest.siteCount}`);
  }

  const listed = new Set(manifest.tiles.map((tile) => tile.path));
  for (const entry of await readdir(path.join(dir, "tiles"), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    if (!listed.has(file)) errors.push(`${file} is not in the manifest`);
  }

  const nameIndex = buildNameIndex(allFeatures, manifest.source ?? {});
  const names = await readFile(path.join(dir, NAME_INDEX_PATH), "utf8").catch(() => null);
  if (names !== nameIndex.text) errors.push(`${NAME_INDEX_PATH} differs from the index built from the tiles`);
  if (!isDeepStrictEqual(manifest.nameIndex, nameIndex.entry)) {
    errors.push(`nameIndex of the manifest does not describe ${NAME_INDEX_PATH}`);
  }
  if (nameIndex.entry.bytes > MAX_NAME_INDEX_BYTES) {
    errors.push(`${NAME_INDEX_PATH} is larger than ${MAX_NAME_INDEX_BYTES} bytes`);
  }
  return { errors, manifest };
}

async function main() {
  const [dir, minSites] = process.argv.slice(2);
  if (!dir || !/^\d+$/u.test(minSites ?? "")) {
    throw new Error("Usage: node src/check-build.mjs <output folder> <minimum number of sites>");
  }
  const { errors, manifest } = await checkBuild(dir, Number(minSites));
  if (errors.length > 0) {
    console.error(`${dir} has ${errors.length} errors:`);
    for (const error of errors.slice(0, 50)) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`${dir} is fine: ${manifest.siteCount} sites in ${manifest.tiles.length} tiles, dataset ${manifest.datasetId}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
