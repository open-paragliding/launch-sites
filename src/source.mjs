// The files of a source folder: dataset.json and one file per country in sites/.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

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

/** Reads a source folder. Returns `{ dataset, sites }`, the sites of all countries in one list. */
export async function readSource(dir) {
  const dataset = JSON.parse(await readFile(path.join(dir, DATASET_FILE), "utf8"));
  const sites = [];
  for (const file of (await readdir(path.join(dir, SITES_FOLDER))).sort()) {
    for (const site of JSON.parse(await readFile(path.join(dir, SITES_FOLDER, file), "utf8"))) sites.push(site);
  }
  return { dataset, sites };
}
