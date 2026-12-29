// Builds the snapshot for Cloudbase Predictor from a source folder in the form of ParaglidingEarth: tiles of 2x2 degrees,
// manifest.json and the name index names.tsv. That project runs this command and publishes the files itself, see
// docs/data.md. The same data gives the same bytes.
//
// Usage: node src/build.mjs <source folder> <output folder>

import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { buildNameIndex, NAME_INDEX_PATH } from "./name-index.mjs";
import { formatJson, readSource } from "./source.mjs";
import { buildTiles, TILE_SIZE_DEGREES } from "./tiles.mjs";

/** The form of a site in a tile. */
function featureOf({ id, latitude, longitude, ...properties }) {
  return { id, geometry: { coordinates: [longitude, latitude] }, properties };
}

/** Builds all files in memory. Returns a map from the path of each file to its text. */
export function buildFiles({ dataset, sites }) {
  const tiles = buildTiles(sites.map(featureOf), {
    positionOf: (feature) => feature.geometry.coordinates,
    // The published tiles order the ids as texts: "10" comes before "9".
    compare: (a, b) => (a.id < b.id ? -1 : 1),
    textOf: (features) => formatJson({ features }),
  });
  const source = { name: dataset.name, license: dataset.license };
  const nameIndex = buildNameIndex(tiles.sites, source);
  const manifest = {
    // Of the snapshot, not of the published format.
    schemaVersion: 1,
    datasetId: tiles.datasetId,
    generatedAt: dataset.generatedAt,
    siteCount: sites.length,
    tileSizeDegrees: TILE_SIZE_DEGREES,
    source,
    tiles: tiles.entries,
    nameIndex: nameIndex.entry,
  };
  const files = tiles.files;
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
