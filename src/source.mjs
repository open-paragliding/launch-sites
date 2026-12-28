// The folders of the sources: source.json, import.json, for ParaglidingEarth dataset.json, and the sites in sites/.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SOURCES_DIR = fileURLToPath(new URL("../sources", import.meta.url));
/** Written by people: licence, attribution, rules for the requests, limits. */
export const SOURCE_FILE = "source.json";
/** Written by the import: date of the data and what the last import changed. */
export const IMPORT_FILE = "import.json";
export const DATASET_FILE = "dataset.json";
export const SITES_FOLDER = "sites";
/** Holds the sites whose country code is not two letters. */
export const NO_COUNTRY_FILE = "no-country.json";

/** The name of the file a site belongs to. */
export function countryFile(site) {
  const code = String(site.countryCode).toLowerCase();
  return /^[a-z]{2}$/u.test(code) ? `${code}.json` : NO_COUNTRY_FILE;
}

/** The canonical text of a data file: one property per line. */
export function formatJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** The order of the sites in a file: numbers by their value, other ids as texts. */
export function compareIds(a, b) {
  const areNumbers = /^\d+$/u.test(a) && /^\d+$/u.test(b);
  if (areNumbers && Number(a) !== Number(b)) return Number(a) - Number(b);
  return a < b ? -1 : Number(a > b);
}

export async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

/** Whether `error` says that a file or folder does not exist. */
export const isMissing = (error) => error.code === "ENOENT";

/**
 * Reads the files in sites/. Returns a map from the name of each file to its text, or to its bytes with the encoding
 * null; empty without the folder.
 */
export async function readSiteFiles(dir, encoding = "utf8") {
  const folder = path.join(dir, SITES_FOLDER);
  const names = await readdir(folder).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  const files = new Map();
  for (const name of names.sort()) files.set(name, await readFile(path.join(folder, name), encoding));
  return files;
}

/** Reads a source folder. Returns `{ dataset, sites }`, the sites of all countries in one list. */
export async function readSource(dir) {
  const dataset = await readJson(path.join(dir, DATASET_FILE));
  const files = await readSiteFiles(dir);
  return { dataset, sites: [...files.values()].flatMap((text) => JSON.parse(text)) };
}

/** Loads the adapter of a source, `src/sources/<key>.mjs`. */
export async function loadAdapter(key) {
  if (!/^[a-z][a-z0-9]*$/u.test(key)) throw new Error(`Not a source key: ${JSON.stringify(key)}`);
  const url = new URL(`sources/${key}.mjs`, import.meta.url);
  try {
    return await import(url.href);
  } catch (error) {
    if (error.code === "ERR_MODULE_NOT_FOUND" && error.url === url.href) throw new Error(`Unknown source: ${key}`);
    throw error;
  }
}

/** Whether src/import.mjs writes the source. The others are written by people and have no import.json. */
export const isImported = (adapter) => adapter.isImported !== false;

/** The folders of the imported sources with their source.json and import.json, in the order of their names. */
export async function listSources(sourcesDir = SOURCES_DIR) {
  const folders = (await readdir(sourcesDir)).sort().map((name) => path.join(sourcesDir, name));
  const sources = await Promise.all(
    folders.map(async (dir) => {
      const source = await readJson(path.join(dir, SOURCE_FILE));
      if (!isImported(await loadAdapter(source.key))) return [];
      return [{ dir, source, lastImport: await readJson(path.join(dir, IMPORT_FILE)) }];
    }),
  );
  return sources.flat();
}
