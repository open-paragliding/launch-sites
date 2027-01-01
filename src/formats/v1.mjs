// Format 1, docs/v1/format.md: the records of ParaglidingEarth as they are, in tiles of 2x2 degrees with manifest.json and the name
// index names.tsv. NOT IN USE: nothing calls this script, it is kept for reference. It was made for Cloudbase Predictor for
// Android up to 1.12.1, which now gets a frozen copy from that project. The same data gives the same bytes.
//
// Usage: node src/formats/v1.mjs <source folder> <output folder>

import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildNameIndex, NAME_INDEX_PATH } from "../name-index.mjs";
import { formatJson, IMPORT_FILE, readJson, readSiteFiles, SOURCE_FILE } from "../source.mjs";
import { buildTiles, TILE_SIZE_DEGREES } from "../tiles.mjs";

const SETS_FILE = fileURLToPath(new URL("../../sets.json", import.meta.url));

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
    folder: "tiles",
    countName: "siteCount",
  });
  const source = { name: dataset.name, license: dataset.license };
  const nameIndex = buildNameIndex(tiles.sites, source, { title: "launch-site-names", path: NAME_INDEX_PATH });
  const manifest = {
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

/** Reads the folder of ParaglidingEarth. */
async function readSource(dir) {
  const { name, grants } = await readJson(path.join(dir, SOURCE_FILE));
  const { licences } = await readJson(SETS_FILE);
  const { dataDate } = await readJson(path.join(dir, IMPORT_FILE));
  const sites = [...(await readSiteFiles(dir)).values()].flatMap((text) => JSON.parse(text));
  return { dataset: { name, license: licences[grants[0].licence].name, generatedAt: dataDate }, sites };
}

async function main() {
  const [sourceDir, outputDir] = process.argv.slice(2);
  if (!sourceDir || !outputDir) throw new Error("Usage: node src/formats/v1.mjs <source folder> <output folder>");
  const source = await readSource(sourceDir);
  const files = buildFiles(source);
  await writeFiles(outputDir, files);
  console.log(`Built ${files.size} files with ${source.sites.length} sites in ${outputDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
