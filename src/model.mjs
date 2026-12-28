// Helpers for the common model of a launch. A field without a value is left out.

export const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** Trims a text and unifies its line ends; undefined when it says nothing. */
export function cleanText(value) {
  const text = String(value ?? "").replace(/\r\n?/gu, "\n").trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : undefined;
}

/** Position from numbers or texts; undefined when it is missing, 0/0 or impossible. */
export function positionOf(latitude, longitude) {
  if (latitude === "" || longitude === "" || latitude == null || longitude == null) return undefined;
  const lat = Number(latitude);
  const lon = Number(longitude);
  const valid = Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  return valid ? { lat, lon } : undefined;
}

/** An object without its empty values: undefined, empty lists and empty objects. */
export function withoutEmpty(object) {
  return Object.fromEntries(
    Object.entries(object).filter(
      ([, value]) => value !== undefined && !(typeof value === "object" && Object.keys(value).length === 0),
    ),
  );
}

/** The `texts` of a site: every text with its source and language. */
export function textsOf(source, lang, texts) {
  return withoutEmpty(
    Object.fromEntries(
      Object.entries(texts).map(([name, value]) => {
        const text = cleanText(value);
        return [name, text === undefined ? undefined : [{ source, lang, text }]];
      }),
    ),
  );
}

/** Directions in the order of the compass, without repeats. */
export function sortDirections(directions) {
  return DIRECTIONS.filter((direction) => directions.includes(direction));
}

/** All texts of a launch that people have written. */
export function textValues({ name, landings = [], texts = {} }) {
  const entries = Object.values(texts).filter(Array.isArray).flat();
  return [name, ...landings.flatMap((place) => [place.name, place.description]), ...entries.map((entry) => entry?.text)].filter(
    (value) => typeof value === "string",
  );
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (check) => (value) => Array.isArray(value) && value.length > 0 && value.every(check);
const isOneOf = (...values) => (value) => values.includes(value);
const isId = (value) => /^[a-z][a-z0-9]*:[\w.-]+$/u.test(value);
const isPosition = (value) => Math.abs(value?.lat) <= 90 && Math.abs(value?.lon) <= 180;
const isFilled = (value) => typeof value === "string" && value.trim() !== "";
const hasOnly = (value, names) => isObject(value) && Object.keys(value).every((name) => names.includes(name));

export const TEXT_NAMES = ["warnings", "description", "access", "rules", "weather", "comments"];

/** The fields of a launch in their order. All but id, kind, lat and lon may be missing. */
const SITE_FIELDS = {
  id: isId,
  kind: isOneOf("takeoff", "winch"),
  name: isFilled,
  lat: Number.isFinite,
  lon: Number.isFinite,
  elevation: Number.isInteger,
  country: (value) => /^[A-Z]{2}$/u.test(value),
  sports: isList(isOneOf("paragliding", "hanggliding")),
  flying: isList(isOneOf("thermal", "soaring", "xc", "flatland", "hike")),
  wind: (value) => hasOnly(value, ["good", "possible", "bad"]) && Object.values(value).every(isList(isOneOf(...DIRECTIONS))),
  status: isOneOf("open", "restricted", "closed"),
  landings: isList(isPosition),
  parking: isList((place) => isPosition(place) && isOneOf("takeoff", "landing")(place.for)),
  texts: (value) =>
    hasOnly(value, TEXT_NAMES) &&
    Object.values(value).every(isList((entry) => isFilled(entry.source) && isFilled(entry.lang) && isFilled(entry.text))),
  links: isList((link) => isFilled(link.source) && /^https?:\/\/\S+$/u.test(link.url)),
  updated: (value) => /^\d{4}-\d{2}-\d{2}$/u.test(value),
  members: isList(isId),
  from: isObject,
};
export const SITE_FIELD_NAMES = Object.keys(SITE_FIELDS);

/** Checks a launch of the common model. Returns the errors. */
export function siteErrors(site) {
  const errors = Object.keys(site)
    .filter((name) => !Object.hasOwn(SITE_FIELDS, name) || !SITE_FIELDS[name](site[name]))
    .map((name) => `has an unknown or invalid ${name}: ${JSON.stringify(site[name])}`);
  for (const name of ["id", "kind", "lat", "lon"]) if (!Object.hasOwn(site, name)) errors.push(`misses ${name}`);
  if (!isPosition(site)) errors.push("has an impossible position");
  return errors;
}
