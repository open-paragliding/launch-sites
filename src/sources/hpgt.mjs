// Adapter of the flying sites of the club HPGT around Harstad in Norway: https://flysteder.hpgt.com/

import { fieldErrors, filledFields, filledText, listOf, optional, text, within } from "../fields.mjs";
import { DIRECTIONS, sortDirections, withoutEmpty } from "../model.mjs";

export const key = "hpgt";
export const folder = "hpgt";

const URL = "https://flysteder.hpgt.com/flysteder.geojson";
/** Origins of a position with an open licence or from the club itself. Others, such as flightlog, are left out. */
const OPEN_ORIGINS = ["manual", "gpx", "local_knowledge", "kartverket", "old_site"];
const CATEGORIES = ["PG", "SPG", "PPG", "WINCH"];

const isPlaces = (value) =>
  Array.isArray(value) &&
  value.every((place) => fieldErrors(place, { name: text, latitude: within(90), longitude: within(180) }).length === 0);
/** Which directions are for which kind of flying. */
const isLaunchGroups = (value) =>
  Array.isArray(value) &&
  value.every((group) => fieldErrors(group, { categories: listOf(CATEGORIES), directions: listOf(DIRECTIONS) }).length === 0);
const FIELDS = {
  id: (value) => text(value) && /^[a-z0-9]+(?:-[a-z0-9.]+)*$/u.test(value),
  site_name: filledText,
  site_url: (value) => text(value) && /^https:\/\/\S+$/u.test(value),
  latitude: within(90),
  longitude: within(180),
  source: (value) => OPEN_ORIGINS.includes(value),
  categories: listOf(CATEGORIES),
  launch_groups: optional(isLaunchGroups),
  directions: optional(listOf(DIRECTIONS)),
  directions_primary: optional(listOf(DIRECTIONS)),
  directions_possible: optional(listOf(DIRECTIONS)),
  elevation_m: optional(Number.isFinite),
  landings: optional(isPlaces),
  parking: optional(isPlaces),
};

export async function download({ fetch, userAgent, timeoutMs }) {
  const response = await fetch(URL, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

const hasOpenOrigin = ({ properties }) => OPEN_ORIGINS.includes(properties.source);

/** The landing or parking places of a site, the main landing first. */
function placesOf(features, siteId, kind) {
  return features
    .filter((feature) => feature.properties.site_id === siteId && feature.properties.kind === kind && hasOpenOrigin(feature))
    .sort((a, b) => Number(b.properties.primary ?? false) - Number(a.properties.primary ?? false))
    .map(({ properties, geometry: { coordinates } }) => ({
      name: properties.name,
      latitude: coordinates[1],
      longitude: coordinates[0],
    }));
}

/** One record for each launch; the landing and parking places of its site are in the record. */
export function parse(raw) {
  const { features } = JSON.parse(raw);
  const records = [];
  for (const feature of features) {
    const { properties, geometry } = feature;
    if (properties.kind !== "launch" || !hasOpenOrigin(feature)) continue;
    const [longitude, latitude] = geometry.coordinates;
    const landings = placesOf(features, properties.site_id, "landing");
    const parking = placesOf(features, properties.site_id, "parking");
    records.push(
      filledFields(
        {
          ...properties,
          // The main launch has the id of the site. A further one has no id at the source: here it gets its position,
          // rounded to about 100 m, so a new direction or another launch does not change it.
          id: properties.main ? properties.site_id : `${properties.site_id}-${latitude.toFixed(3)}-${longitude.toFixed(3)}`,
          latitude,
          longitude,
          launch_groups: properties.launch_groups?.map(({ categories, directions }) => ({ categories, directions })),
          landings: landings.length > 0 ? landings : undefined,
          parking: parking.length > 0 ? parking : undefined,
        },
        Object.keys(FIELDS),
      ),
    );
  }
  return records;
}

export function position({ latitude, longitude }) {
  return { latitude, longitude };
}

export function fileOf() {
  return "no.json";
}

export function checkRecord(record) {
  return fieldErrors(record, FIELDS);
}

const isForParagliders = ({ categories }) => categories.includes("PG") || categories.includes("WINCH");

/** Why a record is no launch; null when it is one. */
export function dropReason(record) {
  return isForParagliders(record) ? null : "only for speedflying or paramotors";
}

/** The directions without those that are only for speedflying or paramotors. */
function directionsOf({ launch_groups: groups = [] }, directions = []) {
  const directionsFor = (chosen) => chosen.flatMap((group) => group.directions);
  const suitable = directionsFor(groups.filter(isForParagliders));
  const others = directionsFor(groups.filter((group) => !isForParagliders(group)));
  return sortDirections(directions).filter((direction) => suitable.includes(direction) || !others.includes(direction));
}

const placeOf = ({ latitude, longitude }) => ({ lat: latitude, lon: longitude });

export function normalize(record) {
  if (dropReason(record) !== null) return null;
  return withoutEmpty({
    id: `hpgt:${record.id}`,
    kind: record.categories.includes("PG") ? "takeoff" : "winch",
    name: record.site_name,
    ...placeOf(record),
    elevation: record.elevation_m === undefined ? undefined : Math.round(record.elevation_m),
    country: "NO",
    sports: ["paragliding"],
    wind: withoutEmpty({
      good: directionsOf(record, record.directions ?? record.directions_primary),
      possible: directionsOf(record, record.directions_possible),
    }),
    landings: (record.landings ?? []).map((place) => ({ name: place.name, ...placeOf(place) })),
    parking: (record.parking ?? []).map((place) => ({ ...placeOf(place), for: "takeoff" })),
    links: [{ source: "hpgt", url: record.site_url }],
  });
}
