// ParaglidingEarth: one GeoJSON answer with the sites of the whole world. The service is run by volunteers, so an
// import sends one request.

import { fieldErrors, isObject, matches, text } from "../fields.mjs";
import { repairTexts } from "../repair-encoding.mjs";
import { countryFile } from "../source.mjs";

export { farLandings, landingsOf, normalize } from "../model/pge.mjs";

const URL =
  "https://www.paragliding.earth/api/geojson/getBoundingBoxSites.php?north=90&south=-90&west=-180&east=180&style=detailled";
const MAX_RESPONSE_BYTES = 100 * 1024 * 1024;

const within = (limit) => (value) => typeof value === "number" && Math.abs(value) <= limit;
const textOrNull = (value) => value === null || text(value);
const siteNumber = matches(/^[1-9]\d*$/u);
const wholeNumber = matches(/^-?\d+$/u);
// Only the form: the source holds a parking place with an impossible longitude, which is kept as it is.
const positionOrEmpty = matches(/^(-?\d+(\.\d+)?)?$/u);
const ratingOrEmpty = matches(/^[012]?$/u);
const flagOrEmpty = matches(/^[01]?$/u);
const dateOrEmpty = matches(/^(\d{4}-\d{2}-\d{2})?$/u);

const LANDING_FIELDS = {
  site: text,
  landing_name: text,
  landing_lat: positionOrEmpty,
  landing_lng: positionOrEmpty,
  landing_altitude: wholeNumber,
  landing_description: text,
};

/** The fields taken from `properties` in the answer. */
const PROPERTY_FIELDS = {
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

/** The fields of a stored site in their order. */
const SITE_FIELDS = { id: siteNumber, latitude: within(90), longitude: within(180), ...PROPERTY_FIELDS };

export const key = "pge";
export const folder = "paraglidingearth";

/** The text of a response, given up as soon as it is larger than `MAX_RESPONSE_BYTES`. */
async function readText(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw new Error(`The answer is larger than ${MAX_RESPONSE_BYTES} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Sends one request. Returns the text of the answer. */
export async function download({ fetch, userAgent, timeoutMs }) {
  const response = await fetch(URL, {
    headers: { "User-Agent": userAgent },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  return readText(response);
}

/** The listed fields that `value` has, in the order of the list. */
function pick(value, fields) {
  return Object.fromEntries(
    Object.keys(fields)
      .filter((name) => Object.hasOwn(value, name))
      .map((name) => [name, value[name]]),
  );
}

function recordOf(feature) {
  const [longitude, latitude] = feature?.geometry?.coordinates ?? [];
  // A few entries of the source may have no usable position: they are no sites for a map.
  if (!within(90)(latitude) || !within(180)(longitude)) return null;
  const properties = feature.properties ?? {};
  const record = { id: String(properties.pge_site_id), latitude, longitude, ...pick(properties, PROPERTY_FIELDS) };
  if (isObject(properties.landing)) record.landing = pick(properties.landing, LANDING_FIELDS);
  return repairTexts(record);
}

/** The sites of the answer with broken letters repaired. Of sites with the same number the first one is kept. */
export function parse(raw) {
  const collection = JSON.parse(raw);
  if (!Array.isArray(collection?.features)) throw new Error("The answer is not a GeoJSON FeatureCollection");
  const records = new Map();
  for (const feature of collection.features) {
    const record = recordOf(feature);
    if (record && !records.has(record.id)) records.set(record.id, record);
  }
  return [...records.values()];
}

export const fileOf = countryFile;

export function position({ latitude, longitude }) {
  return { latitude, longitude };
}

export function checkRecord(site) {
  if (!isObject(site)) return ["is not an object"];
  // Only a site with a landing place has the field `landing`, as its last one.
  const fields = Object.hasOwn(site, "landing") ? { ...SITE_FIELDS, landing: isObject } : SITE_FIELDS;
  const errors = fieldErrors(site, fields);
  if (isObject(site.landing)) errors.push(...fieldErrors(site.landing, LANDING_FIELDS).map((error) => `landing ${error}`));
  if (site.id !== site.pge_site_id) errors.push("has an id that differs from pge_site_id");
  return errors;
}
