// The common model of launches and landing places, and helpers for it. A field without a value is left out.

export const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** The key of the source of a launch or landing place, from its id. */
export const sourceOf = ({ id }) => id.slice(0, id.indexOf(":"));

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

/** Whether a height in metres can be one of a place on land. */
export const isPossibleElevation = (metres) => metres > -500 && metres < 9000;

/** An object without its empty values: undefined, empty lists and empty objects. */
export function withoutEmpty(object) {
  return Object.fromEntries(
    Object.entries(object).filter(
      ([, value]) => value !== undefined && !(typeof value === "object" && Object.keys(value).length === 0),
    ),
  );
}

/** The `texts` of a launch or landing place: every text with its source and language. */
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

/** All texts of a launch or landing place that people have written, without the contact: that one is meant to be there. */
export function textValues({ name, texts = {} }) {
  const { contact, ...others } = texts;
  const entries = Object.values(others).filter(Array.isArray).flat();
  return [name, ...entries.map((entry) => entry?.text)].filter((value) => typeof value === "string");
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (check) => (value) => Array.isArray(value) && value.length > 0 && value.every(check);
const isOneOf = (...values) => (value) => values.includes(value);
const isId = (value) => /^[a-z][a-z0-9]*:[\w.-]+$/u.test(value);
const isSourceKey = (value) => typeof value === "string" && /^[a-z][a-z0-9]*$/u.test(value);
const isPosition = (value) => Math.abs(value?.lat) <= 90 && Math.abs(value?.lon) <= 180;
const isFilled = (value) => typeof value === "string" && value.trim() !== "";
const hasOnly = (value, names) => isObject(value) && Object.keys(value).every((name) => names.includes(name));

export const TEXT_NAMES = ["warnings", "description", "access", "rules", "weather", "comments", "contact"];
/** Only people who contribute here can give a contact, with a consent; those in the texts of the sources are removed. */
const CONTACT_SOURCE = "own";

/** `for` stands at a parking place of a landing place that the source does not give. */
const isParking = isList(
  (place) => hasOnly(place, ["lat", "lon", "for"]) && isPosition(place) && (!Object.hasOwn(place, "for") || place.for === "landing"),
);

/** The fields of a launch in their order. All but id, kind, lat and lon may be missing. */
const LAUNCH_FIELDS = {
  id: isId,
  kind: isOneOf("takeoff", "winch"),
  name: isFilled,
  otherNames: isList((entry) => hasOnly(entry, ["source", "name"]) && isFilled(entry.source) && isFilled(entry.name)),
  lat: Number.isFinite,
  lon: Number.isFinite,
  elevation: Number.isInteger,
  country: (value) => /^[A-Z]{2}$/u.test(value),
  sports: isList(isOneOf("paragliding", "hanggliding")),
  flying: isList(isOneOf("thermal", "soaring", "xc", "flatland", "hike")),
  wind: (value) => hasOnly(value, ["good", "possible", "bad"]) && Object.values(value).every(isList(isOneOf(...DIRECTIONS))),
  status: isOneOf("open", "restricted", "closed"),
  landings: isList(isId),
  parking: isParking,
  texts: (value) =>
    hasOnly(value, TEXT_NAMES) &&
    Object.values(value).every(isList((entry) => isFilled(entry.source) && isFilled(entry.lang) && isFilled(entry.text))) &&
    (value.contact ?? []).every(({ source }) => source === CONTACT_SOURCE),
  links: isList((link) => isFilled(link.source) && /^https?:\/\/\S+$/u.test(link.url)),
  updated: (value) => /^\d{4}-\d{2}-\d{2}$/u.test(value),
  members: isList(isId),
  from: (value) => isObject(value) && Object.hasOwn(value, "*") && Object.values(value).every(isList(isSourceKey)),
};
/** A landing place has the fields of a launch that make sense for it. */
const LANDING_FIELDS = Object.fromEntries(
  Object.entries(LAUNCH_FIELDS).filter(([name]) => !["kind", "flying", "landings"].includes(name)),
);
export const LAUNCH_FIELD_NAMES = Object.keys(LAUNCH_FIELDS);
export const LANDING_FIELD_NAMES = Object.keys(LANDING_FIELDS);

function modelErrors(object, fields, required) {
  const errors = Object.keys(object)
    .filter((name) => !Object.hasOwn(fields, name) || !fields[name](object[name]))
    .map((name) => `has an unknown or invalid ${name}: ${JSON.stringify(object[name])}`);
  for (const name of required) if (!Object.hasOwn(object, name)) errors.push(`misses ${name}`);
  if (!isPosition(object)) errors.push("has an impossible position");
  return errors;
}

/** Checks a launch of the common model. Returns the errors. */
export const launchErrors = (launch) => modelErrors(launch, LAUNCH_FIELDS, ["id", "kind", "lat", "lon"]);

/** Checks a landing place of the common model. Returns the errors. */
export const landingErrors = (landing) => modelErrors(landing, LANDING_FIELDS, ["id", "lat", "lon"]);
