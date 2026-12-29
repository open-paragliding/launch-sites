// The common model of launches and landing places, and helpers for it. A field without a value is left out.

import { AMENITIES, CONTACT_ROLES, isChannel, RADIO_USES } from "../site/contribute/form.js";

export const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export const SPORTS = ["paragliding", "hanggliding"];
/** Kinds of flying. */
export const FLYING = ["thermal", "soaring", "xc", "flatland", "hike"];
/** From a slope without a tow, and by a winch or another tow. */
export const LAUNCH_METHODS = ["hill", "winch"];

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

/** The landing places of a launch, each once; one that is the main one in any entry stays so. */
export function uniqueLandings(landings) {
  const mainIds = new Set(landings.filter(({ main }) => main).map(({ id }) => id));
  return [...new Set(landings.map(({ id }) => id))].map((id) => (mainIds.has(id) ? { id, main: true } : { id }));
}

/** Directions in the order of the compass, without repeats. */
export function sortDirections(directions) {
  return DIRECTIONS.filter((direction) => directions.includes(direction));
}

/** The text of an entry of `texts` and its machine translations. */
export const textsOfEntry = (entry) => [entry?.text, ...Object.values(entry?.machineTranslations ?? {})];

/** All texts of a launch or landing place, without `contacts`: those are meant to be there. */
export function textValues({ name, texts = {} }) {
  const entries = Object.values(texts).filter(Array.isArray).flat();
  return [name, ...entries.flatMap(textsOfEntry)].filter((value) => typeof value === "string");
}

/** Whether a list of `texts` has a machine translation. People write no such entry, see `texts` in README.md. */
export const isTranslated = (entries) => Array.isArray(entries) && entries.some((entry) => entry?.machineTranslations !== undefined);

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (check) => (value) => Array.isArray(value) && value.length > 0 && value.every(check);
const isOneOf = (...values) => (value) => values.includes(value);
const isId = (value) => /^[a-z][a-z0-9]*:[\w.-]+$/u.test(value);
const isSourceKey = (value) => typeof value === "string" && /^[a-z][a-z0-9]*$/u.test(value);
const isPosition = (value) => Math.abs(value?.lat) <= 90 && Math.abs(value?.lon) <= 180;
const isFilled = (value) => typeof value === "string" && value.trim() !== "";
const isMissingOr = (check) => (value) => value === undefined || check(value);
/** A tag of BCP 47, such as de, pt-BR or sr-Latn; "und" is an unknown language. */
const isLanguage = (value) => typeof value === "string" && /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/u.test(value);
const hasOnly = (value, names) => isObject(value) && Object.keys(value).every((name) => names.includes(name));

/** An entry of `texts`. `text` is the original; the translations are texts by the tags of their languages. */
const isTextEntry = (entry) =>
  hasOnly(entry, ["source", "lang", "text", "machineTranslations"]) &&
  isFilled(entry.source) && isLanguage(entry.lang) && isFilled(entry.text) &&
  isMissingOr(areTranslations(entry.lang))(entry.machineTranslations);
const areTranslations = (original) => (value) =>
  isObject(value) && Object.keys(value).length > 0 &&
  Object.entries(value).every(([lang, text]) => isLanguage(lang) && !["und", original].includes(lang) && isFilled(text));

export const TEXT_NAMES = ["warnings", "description", "access", "rules", "weather", "comments"];
/** Only people who contribute here give contacts, with a consent; those in the texts of the sources are removed. */
const CONTACT_SOURCE = "own";
const CONTACT_VALUES = ["name", "phone", "email", "url", "note"];

/** All fields in their order. All but id, lat and lon may be missing. */
const FIELDS = {
  id: isId,
  name: isFilled,
  otherNames: isList(
    (entry) => hasOnly(entry, ["source", "name", "lang"]) && isFilled(entry.source) && isFilled(entry.name) && isMissingOr(isLanguage)(entry.lang),
  ),
  lat: Number.isFinite,
  lon: Number.isFinite,
  elevation: Number.isInteger,
  country: (value) => /^[A-Z]{2}$/u.test(value),
  launchBy: isList(isOneOf(...LAUNCH_METHODS)),
  kind: isOneOf("emergency", "top"),
  sports: isList(isOneOf(...SPORTS)),
  notFor: isList(isOneOf(...SPORTS)),
  flying: isList(isOneOf(...FLYING)),
  level: isList(
    (entry) =>
      hasOnly(entry, ["system", "value", "sport"]) && isFilled(entry.system) && isFilled(entry.value) && isMissingOr(isOneOf(...SPORTS))(entry.sport),
  ),
  wind: (value) => hasOnly(value, ["good", "possible", "bad"]) && Object.values(value).every(isList(isOneOf(...DIRECTIONS))),
  status: isOneOf("open", "restricted", "closed"),
  landings: isList((entry) => hasOnly(entry, ["id", "main"]) && isId(entry.id) && isMissingOr(isOneOf(true))(entry.main)),
  parking: isList((place) => hasOnly(place, ["lat", "lon"]) && isPosition(place)),
  walkMinutes: (value) => Number.isInteger(value) && value > 0,
  amenities: isList(isOneOf(...Object.keys(AMENITIES))),
  radio: isList(
    (entry) =>
      hasOnly(entry, ["source", "channel", "use"]) && isFilled(entry.source) && isFilled(entry.channel) && isChannel(entry.channel) &&
      isMissingOr(isOneOf(...Object.keys(RADIO_USES)))(entry.use),
  ),
  // A note alone is a contact in the words of the person who has given it here.
  contacts: isList(
    (entry) =>
      hasOnly(entry, ["source", "role", ...CONTACT_VALUES]) && entry.source === CONTACT_SOURCE &&
      isMissingOr(isOneOf(...Object.keys(CONTACT_ROLES)))(entry.role) &&
      CONTACT_VALUES.some((name) => Object.hasOwn(entry, name)) && CONTACT_VALUES.every((name) => isMissingOr(isFilled)(entry[name])),
  ),
  texts: (value) =>
    hasOnly(value, TEXT_NAMES) &&
    Object.values(value).every(isList(isTextEntry)),
  links: isList((link) => isFilled(link.source) && /^https?:\/\/\S+$/u.test(link.url)),
  updated: (value) => /^\d{4}-\d{2}-\d{2}$/u.test(value),
  members: isList(isId),
  from: (value) => isObject(value) && Object.hasOwn(value, "*") && Object.values(value).every(isList(isSourceKey)),
};
export const FIELD_NAMES = Object.keys(FIELDS);
export const LAUNCH_FIELD_NAMES = FIELD_NAMES.filter((name) => name !== "kind");
export const LANDING_FIELD_NAMES = FIELD_NAMES.filter((name) => !["launchBy", "flying", "landings"].includes(name));

function modelErrors(object, fieldNames) {
  const errors = Object.keys(object)
    .filter((name) => !fieldNames.includes(name) || !FIELDS[name](object[name]))
    .map((name) => `has an unknown or invalid ${name}: ${JSON.stringify(object[name])}`);
  if (errors.length === 0 && object.notFor?.some((sport) => object.sports?.includes(sport))) errors.push("has a sport in sports and in notFor");
  for (const name of ["id", "lat", "lon"]) if (!Object.hasOwn(object, name)) errors.push(`misses ${name}`);
  if (!isPosition(object)) errors.push("has an impossible position");
  return errors;
}

/** Checks a launch of the common model. Returns the errors. */
export const launchErrors = (launch) => modelErrors(launch, LAUNCH_FIELD_NAMES);

/** Checks a landing place of the common model. Returns the errors. */
export const landingErrors = (landing) => modelErrors(landing, LANDING_FIELD_NAMES);
