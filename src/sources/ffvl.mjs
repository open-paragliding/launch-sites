// Adapter of the flying sites of the FFVL, the French free flight federation:
// https://www.data.gouv.fr/datasets/terrains-de-pratique-de-la-ffvl-federation-francaise-de-vol-libre

import { fieldErrors, filledFields, filledText, optional, text, within } from "../fields.mjs";
import { cleanText, sortDirections, textsOf, withoutEmpty } from "../model.mjs";
import { isOrganisationIn } from "../organisation-contacts.mjs";
import { hasPersonalData, withoutPersonalData, withSourceHint } from "../personal-data.mjs";

export const key = "ffvl";
export const folder = "ffvl";
/** Landing places are records of their own here; a record that is a launch too gives one of each. */
export const hasLandingRecords = true;

const URL = "https://www.data.gouv.fr/api/1/datasets/r/4375c95d-cf26-4e71-b72d-2e09be5a0e36";
const DIRECTIONS = { N: "N", NE: "NE", E: "E", SE: "SE", S: "S", SO: "SW", O: "W", NO: "NW" };
const STATUS = {
  actif: "open",
  actif_autorisation_systematique_requise: "restricted",
  interdit_sauf_autorisation: "restricted",
  interdit: "closed",
  non_praticable_temporaire: "closed",
};
const TEXT_FIELDS = [
  "alert_msg",
  "description",
  "restrictions",
  "access_description",
  "hike_and_fly_description",
  "ideal_conditions_description",
  "warnings",
  "flying_rules_description",
];
/** The federation marks the records it took from other databases (ParaglidingEarth, DHV, Camptocamp) with this word. */
const FOREIGN_ORIGIN = "{CREDITS}";
/**
 * Texts that name a person in a way no pattern finds, by the id of their record. They are not stored. Found by reading
 * the import of December 2026; a new import can bring others.
 */
const TEXTS_WITH_NAMES = {
  463: ["access_description"],
  560: ["description"],
  561: ["description", "flying_rules_description"],
  669: ["description"],
  781: ["access_description"],
  1040: ["ideal_conditions_description"],
  1391: ["access_description"],
  1416: ["description"],
  1502: ["flying_rules_description"],
  1565: ["description"],
  1594: ["access_description"],
  1751: ["description"],
  13097: ["flying_rules_description"],
  13358: ["description"],
  13670: ["description"],
  13678: ["restrictions"],
  14270: ["description"],
};
/** Names in useful texts, found by the words around them: they alone are removed, by the id of the record. */
const NAMES_IN_TEXTS = {
  677: /(?<=\/informations\/)(?!\[name removed\])[^/\s]+/gu,
  678: /(?<=\/informations\/)(?!\[name removed\])[^/\s]+/gu,
  1952: /(?<=l'atterrissage )"[^"]+"/gu,
  1972: /(?<=\/informations\/)(?!\[name removed\])[^/\s]+/gu,
  13188: /file:\/\/\S+/gu,
  13315: /(?<=\/informations\/)(?!\[name removed\])[^/\s]+/gu,
  14290: /(?<=\()ex\. \p{L}+(?=\))/gu,
};
/** Names of sites that hold the full name of a person, by the id of their record: only the place is stored. */
const PLACES = {
  1108: "L'OTAN",
  1418: "MARNAVES - ROC DE BARTOU",
  1419: "MARNAVES",
  3083: "CHAMP",
  13692: "ARBAS",
  14270: "CAMPE",
};
/** Good directions of launches whose only one is also in the list of bad ones, where the description names it. */
const GOOD_BY_TEXT = { 5311: "SE" };
/** Texts that say "nothing to report". */
const NOTHING = /^(?:ras|aucune?|n[ée]ant|rien|non)\P{L}*$/iu;
/** Overseas territories: south, north, west, east. The postcodes are not reliable enough. */
const TERRITORIES = {
  RE: [-21.6, -20.7, 55, 56],
  YT: [-13.2, -12.5, 44.9, 45.4],
  GP: [15.7, 16.6, -62, -60.9],
  MQ: [14.3, 15, -61.3, -60.7],
  GF: [2, 6, -55, -51],
  PF: [-28, -7, -155, -134],
  NC: [-23, -19, 163, 169],
};

const listOf = (value) => (value ?? "").split(";").filter((entry) => entry !== "");
const isDirections = (value) => text(value) && listOf(value).every((entry) => Object.hasOwn(DIRECTIONS, entry));
const FIELDS = {
  id: (value) => text(value) && /^[1-9]\d*$/u.test(value),
  toponym: filledText,
  possible_usages_text: filledText,
  flying_functions_text: optional(filledText),
  latitude: within(90),
  longitude: within(180),
  altitude: optional(Number.isFinite),
  status: (value) => Object.hasOwn(STATUS, value),
  wind_orientations_ok: optional(isDirections),
  wind_orientations_nok: optional(isDirections),
  ...Object.fromEntries(TEXT_FIELDS.map((name) => [name, optional(text)])),
};

const sportsOf = ({ possible_usages_text: usages }) =>
  [["parapente", "paragliding"], ["delta", "hanggliding"]].filter(([name]) => listOf(usages).includes(name)).map(([, sport]) => sport);

export async function download({ fetch, userAgent, timeoutMs }) {
  const response = await fetch(URL, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

/** Keeps the sites for paragliding and hang gliding, landing places too, that the federation did not take from others. */
export function parse(raw) {
  return JSON.parse(raw)
    .filter((entry) => sportsOf(entry).length > 0 && !TEXT_FIELDS.some((name) => entry[name]?.includes(FOREIGN_ORIGIN)))
    .map((entry) => {
      const record = filledFields({ ...entry, id: String(entry.suid) }, Object.keys(FIELDS));
      if (Object.hasOwn(PLACES, record.id)) record.toponym = PLACES[record.id];
      for (const name of TEXTS_WITH_NAMES[record.id] ?? []) delete record[name];
      for (const name of TEXT_FIELDS) {
        if (!Object.hasOwn(record, name)) continue;
        record[name] = withoutPersonalData(record[name], isOrganisationIn(`ffvl:${record.id}`, name)).replace(
          NAMES_IN_TEXTS[record.id] ?? /$^/u,
          "[name removed]",
        );
      }
      return record;
    });
}

export function position({ latitude, longitude }) {
  return { latitude, longitude };
}

function countryOf({ latitude, longitude }) {
  const territory = Object.entries(TERRITORIES).find(
    ([, [south, north, west, east]]) => latitude >= south && latitude <= north && longitude >= west && longitude <= east,
  );
  return territory?.[0] ?? "FR";
}

export function fileOf(record) {
  return `${countryOf(record).toLowerCase()}.json`;
}

export function checkRecord(record) {
  const errors = fieldErrors(record, FIELDS);
  if (errors.length > 0) return errors;
  return TEXT_FIELDS.filter(
    (name) => Object.hasOwn(record, name) && hasPersonalData(record[name], isOrganisationIn(`ffvl:${record.id}`, name)),
  ).map((name) => `has contact data or a name in ${name}`);
}

const hasFunction = (record, ...names) => names.some((name) => listOf(record.flying_functions_text).includes(name));
const isLaunch = (record) => hasFunction(record, "décollage", "treuil");
const isLanding = (record) => hasFunction(record, "atterrissage");

/** Why a record is neither a launch nor a landing place; null when it is one. */
export function dropReason(record) {
  if (isLaunch(record) || isLanding(record)) return null;
  return hasFunction(record, "pente-école") ? "training slope" : "no function given";
}

/** The stored texts have the short notes; the published ones say where to look. */
const joined = (...texts) =>
  withSourceHint(texts.map(cleanText).filter((text) => text !== undefined && !NOTHING.test(text)).join("\n\n"));
const directionsOf = (value) => sortDirections(listOf(value).map((name) => DIRECTIONS[name]));

/** The source has some directions in both lists: they are not good. If none stays good, the wind is unknown. */
function windOf({ id, wind_orientations_ok: ok, wind_orientations_nok: nok }) {
  const bad = directionsOf(nok).filter((direction) => direction !== GOOD_BY_TEXT[id]);
  const good = directionsOf(ok).filter((direction) => !bad.includes(direction));
  return good.length === 0 && listOf(ok).length > 0 ? undefined : withoutEmpty({ good, bad });
}

/** What a record says about its place, as a launch and as a landing place. */
function placeOf(record) {
  return {
    name: cleanText(record.toponym)?.replace(/\s+/gu, " "),
    lat: record.latitude,
    lon: record.longitude,
    elevation: record.altitude === undefined || record.altitude === 0 ? undefined : Math.round(record.altitude),
    country: countryOf(record),
    sports: sportsOf(record),
    wind: windOf(record),
    status: STATUS[record.status],
    texts: textsOf("ffvl", "fr", {
      warnings: joined(record.alert_msg, record.warnings),
      description: joined(record.description),
      access: joined(record.access_description, record.hike_and_fly_description),
      rules: joined(record.restrictions, record.flying_rules_description),
      weather: joined(record.ideal_conditions_description),
    }),
    links: [{ source: "ffvl", url: `https://federation.ffvl.fr/terrain/${record.id}` }],
  };
}

/** The launch; null when the record is none. Of its landing places the source names only the record itself. */
export function normalize(record) {
  if (!isLaunch(record)) return null;
  const kind = hasFunction(record, "décollage") ? "takeoff" : "winch";
  return withoutEmpty({ id: `ffvl:${record.id}`, kind, ...placeOf(record), landings: landingsOf(record).map((landing) => landing.id) });
}

export function landingsOf(record) {
  return isLanding(record) ? [withoutEmpty({ id: `ffvl:landing-${record.id}`, ...placeOf(record) })] : [];
}
