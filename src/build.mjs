// Builds the published files from a source folder: tiles of 2x2 degrees, manifest.json and the name index names.tsv.
// The same data gives the same bytes.
//
// Usage: node src/build.mjs <source folder> <output folder>

import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { buildNameIndex, NAME_INDEX_PATH } from "./name-index.mjs";
import { formatJson, readSource } from "./source.mjs";

const TILE_SIZE_DEGREES = 2;
const DATASET_ID_LENGTH = 32;

function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/** The form of a site in a tile. */
function featureOf({ id, latitude, longitude, ...properties }) {
  return { id, geometry: { coordinates: [longitude, latitude] }, properties };
}

/** The indexes of the tile of a site. The north pole and longitude 180 belong to the last tile. */
function tileIndexOf({ latitude, longitude }) {
  return {
    latIndex: Math.min(Math.floor((latitude + 90) / TILE_SIZE_DEGREES), 180 / TILE_SIZE_DEGREES - 1),
    lonIndex: Math.min(Math.floor((longitude + 180) / TILE_SIZE_DEGREES), 360 / TILE_SIZE_DEGREES - 1),
  };
}

/** Builds all files in memory. Returns a map from the path of each file to its text. */
export function buildFiles({ dataset, sites }) {
  const tilesByKey = new Map();
  for (const site of sites) {
    const { latIndex, lonIndex } = tileIndexOf(site);
    const key = `${latIndex}:${lonIndex}`;
    if (!tilesByKey.has(key)) tilesByKey.set(key, { key, latIndex, lonIndex, features: [] });
    tilesByKey.get(key).features.push(featureOf(site));
  }
  const tiles = [...tilesByKey.values()].sort((a, b) => a.latIndex - b.latIndex || a.lonIndex - b.lonIndex);

  const files = new Map();
  const tileEntries = tiles.map(({ key, latIndex, lonIndex, features }) => {
    // The published tiles order the ids as texts: "10" comes before "9".
    features.sort((a, b) => (a.id < b.id ? -1 : 1));
    const text = formatJson({ features });
    const tilePath = `tiles/${latIndex}/${lonIndex}.json`;
    files.set(tilePath, text);
    const south = latIndex * TILE_SIZE_DEGREES - 90;
    const west = lonIndex * TILE_SIZE_DEGREES - 180;
    return {
      key,
      path: tilePath,
      south,
      west,
      north: south + TILE_SIZE_DEGREES,
      east: west + TILE_SIZE_DEGREES,
      siteCount: features.length,
      bytes: Buffer.byteLength(text, "utf8"),
      sha256: sha256(text),
    };
  });

  const source = { name: dataset.name, license: dataset.license };
  const nameIndex = buildNameIndex(tiles.flatMap((tile) => tile.features), source);
  const manifest = {
    schemaVersion: 1,
    // Names the content of the tiles only, not generatedAt.
    datasetId: sha256([...files.values()].join("\n")).slice(0, DATASET_ID_LENGTH),
    generatedAt: dataset.generatedAt,
    siteCount: sites.length,
    tileSizeDegrees: TILE_SIZE_DEGREES,
    source,
    tiles: tileEntries,
    nameIndex: nameIndex.entry,
  };
  files.set(NAME_INDEX_PATH, nameIndex.text);
  files.set("manifest.json", formatJson(manifest));
  return files;
}

/** Writes the built files. Tiles of an earlier build are removed first. */
export async function writeFiles(outputDir, files) {
  await rm(path.join(outputDir, "tiles"), { recursive: true, force: true });
  for (const [file, text] of files) {
    await mkdir(path.dirname(path.join(outputDir, file)), { recursive: true });
    await writeFile(path.join(outputDir, file), text, "utf8");
  }
}

async function main() {
  const [sourceDir, outputDir] = process.argv.slice(2);
  if (!sourceDir || !outputDir) throw new Error("Usage: node src/build.mjs <source folder> <output folder>");
  const source = await readSource(sourceDir);
  const files = buildFiles(source);
  await writeFiles(outputDir, files);
  console.log(`Built ${files.size} files with ${source.sites.length} sites in ${outputDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
