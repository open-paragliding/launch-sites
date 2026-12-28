// Checks the data files of a source folder: fields and their values, unique site numbers, the right country file,
// the order of the sites and the canonical formatting.
//
// Usage: node src/check-data.mjs <source folder>

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { countryFile, DATASET_FILE, formatJson, SITES_FOLDER } from "./source.mjs";

const MAX_PRINTED_ERRORS = 50;

const matches = (pattern) => (value) => typeof value === "string" && pattern.test(value);
const within = (limit) => (value) => typeof value === "number" && Math.abs(value) <= limit;
const text = (value) => typeof value === "string";
const filledText = matches(/\S/u);
const textOrNull = (value) => value === null || text(value);
const siteNumber = matches(/^[1-9]\d*$/u);
const wholeNumber = matches(/^-?\d+$/u);
// Only the form: the source holds a parking place with an impossible longitude, which is kept as it is.
const positionOrEmpty = matches(/^(-?\d+(\.\d+)?)?$/u);
const ratingOrEmpty = matches(/^[012]?$/u);
const flagOrEmpty = matches(/^[01]?$/u);
const dateOrEmpty = matches(/^(\d{4}-\d{2}-\d{2})?$/u);
const timestamp = (value) => text(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;

const DATASET_FIELDS = {
  name: filledText,
  url: matches(/^https:\/\/\S+$/u),
  license: filledText,
  attribution: filledText,
  generatedAt: timestamp,
};

const LANDING_FIELDS = {
  site: text,
  landing_name: text,
  landing_lat: positionOrEmpty,
  landing_lng: positionOrEmpty,
  landing_altitude: wholeNumber,
  landing_description: text,
};

/** The fields of a site in their order. */
const SITE_FIELDS = {
  id: siteNumber,
  latitude: within(90),
  longitude: within(180),
  name: text,
  place: text,
  countryCode: text,
  takeoff_altitude: wholeNumber,
  takeoff_description: text,
  landing_lat: positionOrEmpty,
  landing_lng: positionOrEmpty,
  takeoff_parking_lat: positionOrEmpty,
  takeoff_parking_lng: positionOrEmpty,
  landing_parking_lat: positionOrEmpty,
  landing_parking_lng: positionOrEmpty,
  N: ratingOrEmpty,
  NE: ratingOrEmpty,
  E: ratingOrEmpty,
  SE: ratingOrEmpty,
  S: ratingOrEmpty,
  SW: ratingOrEmpty,
  W: ratingOrEmpty,
  NW: ratingOrEmpty,
  paragliding: flagOrEmpty,
  hanggliding: flagOrEmpty,
  thermals: flagOrEmpty,
  soaring: flagOrEmpty,
  winch: flagOrEmpty,
  xc: flagOrEmpty,
  flatland: flagOrEmpty,
  pge_site_id: siteNumber,
  last_edit: dateOrEmpty,
  pge_link: matches(/^https?:\/\/\S+$/u),
  ffvl_site_id: matches(/^\d+$/u),
  flight_rules: textOrNull,
  going_there: textOrNull,
  comments: textOrNull,
  weather: textOrNull,
};

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks that an object has exactly the given fields, in their order and with valid values. */
function fieldErrors(value, fields) {
  if (!isObject(value)) return ["is not an object"];
  const errors = [];
  const names = Object.keys(fields);
  const missing = names.filter((name) => !Object.hasOwn(value, name));
  const unknown = Object.keys(value).filter((name) => !Object.hasOwn(fields, name));
  if (missing.length > 0) errors.push(`misses ${missing.join(", ")}`);
  if (unknown.length > 0) errors.push(`has unknown fields: ${unknown.join(", ")}`);
  if (errors.length === 0 && Object.keys(value).join() !== names.join()) errors.push("has its fields in another order");
  for (const name of names) {
    if (Object.hasOwn(value, name) && !fields[name](value[name])) {
      errors.push(`has an invalid ${name}: ${JSON.stringify(value[name])}`);
    }
  }
  return errors;
}

function siteErrors(site) {
  if (!isObject(site)) return ["is not an object"];
  // Only a site with a landing place has the field `landing`, as its last one.
  const fields = Object.hasOwn(site, "landing") ? { ...SITE_FIELDS, landing: isObject } : SITE_FIELDS;
  const errors = fieldErrors(site, fields);
  if (isObject(site.landing)) errors.push(...fieldErrors(site.landing, LANDING_FIELDS).map((error) => `landing ${error}`));
  if (site.id !== site.pge_site_id) errors.push("has an id that differs from pge_site_id");
  return errors;
}

/** Checks a source folder. Returns `{ errors, siteCount, fileCount }`. */
export async function checkData(dir) {
  const errors = [];

  /** Reads a file and checks its formatting; undefined when it is not JSON. */
  async function readJson(file) {
    const bytes = await readFile(path.join(dir, file));
    try {
      const value = JSON.parse(bytes.toString("utf8"));
      if (!Buffer.from(formatJson(value)).equals(bytes)) errors.push(`${file} is not in the canonical formatting`);
      return value;
    } catch (error) {
      errors.push(`${file} is not valid JSON: ${error.message}`);
      return undefined;
    }
  }

  const dataset = await readJson(DATASET_FILE);
  if (dataset !== undefined) errors.push(...fieldErrors(dataset, DATASET_FIELDS).map((error) => `${DATASET_FILE} ${error}`));

  const fileById = new Map();
  const files = (await readdir(path.join(dir, SITES_FOLDER))).sort();
  for (const name of files) {
    const file = `${SITES_FOLDER}/${name}`;
    const sites = await readJson(file);
    if (sites === undefined) continue;
    if (!Array.isArray(sites) || sites.length === 0) {
      errors.push(`${file} is not a list of sites`);
      continue;
    }
    let previous = 0;
    sites.forEach((site, index) => {
      const label = `${file}: site ${site?.id ?? `at position ${index + 1}`}`;
      errors.push(...siteErrors(site).map((error) => `${label} ${error}`));
      if (!isObject(site)) return;
      if (countryFile(site) !== name) errors.push(`${label} belongs in ${countryFile(site)}`);
      if (fileById.has(site.id)) errors.push(`${label} is also in ${fileById.get(site.id)}`);
      else fileById.set(site.id, file);
      if (Number(site.id) < previous) errors.push(`${label} is not in the order of the site numbers`);
      previous = Number(site.id);
    });
  }
  return { errors, siteCount: fileById.size, fileCount: files.length };
}

async function main() {
  const [dir] = process.argv.slice(2);
  if (!dir) throw new Error("Usage: node src/check-data.mjs <source folder>");
  const { errors, siteCount, fileCount } = await checkData(dir);
  if (errors.length > 0) {
    console.error(`${dir} has ${errors.length} errors:`);
    for (const error of errors.slice(0, MAX_PRINTED_ERRORS)) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`${dir} is fine: ${siteCount} sites in ${fileCount} files`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
