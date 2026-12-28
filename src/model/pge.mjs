// Turns a stored record of ParaglidingEarth into a launch of the common model.

import { cleanText, DIRECTIONS, positionOf, textsOf, withoutEmpty } from "../model.mjs";
import { isOrganisationIn } from "../organisation-contacts.mjs";
import { hideContacts } from "../personal-data.mjs";

const FLYING = { thermals: "thermal", soaring: "soaring", xc: "xc", flatland: "flatland" };
const RATINGS = { good: "2", possible: "1", bad: "0" };
/** Landing places that were entered as launches: certain when a name begins or ends with the French word. */
const LANDING_NAME = /^att?err(?:o|issage)\b|[-–:]\s*att?err(?:o|issage)$/iu;
/** These words are also in names of launches (Minto Landing), so they count only without a wind direction. */
const LANDING_WORD = /(?<!\p{L})(?:landing(?:place)?|landeplatz|LZ)(?!\p{L})/iu;
const TAKEOFF_WORD = /\btake-?\s?off\b/iu;

/** Names of sites that hold the full name of a person, by the id of their record: only the place is published. */
const PLACES = { 23304: "Arbas Herran" };

/** Names of persons in the texts of these records, found by the words around them. */
const NAMES_IN_TEXTS = {
  10128: [/\w+ \w+(?= runs the weather station)/gu, /(?<=site manager )\w+ \w+/gu],
  11348: [
    /(?<=administrators:\s+)\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+(?:\s*\n\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+(?=\s*\n))*/gu,
    /\w+ \w+(?= is the site administrator)/gu,
    /(?<=Contact )\w+(?= \(cell| ahead)/gu,
    /\w+(?= can give you directions)/gu,
    /(?<=however, )\w+(?= has an air-band)/gu,
  ],
  14870: [/(?<=The owner )\w+ \w+/gu],
  15164: [/\w+(?= \[phone removed\])/gu, /(?<=His name is )\w+/gu],
  15912: [/\p{L}+ \p{L}+(?= \[phone removed\])/gu],
  15915: [/\p{L}+ \p{L}+(?= \[phone removed\])/gu],
  19651: [/(?<=(?:Colonel|General|Principal) )\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)*/gu, /\w+(?= is head at police)/gu],
  23788: [/(?<=explored by pilot )\w+ \w+/gu],
};

/** Records whose texts name persons to contact. Other texts have places and offices there, so the pattern is not for all. */
const RECORDS_WITH_CONTACTS = new Set([
  4635, 6118, 6120, 6627, 6668, 6830, 7082, 7089, 7197, 7606, 9200, 9293, 9896, 10154, 10212, 10960, 11293, 11571, 12909,
  13229, 15627, 17238, 18113, 18855, 19303, 19618, 19619, 19737, 19800, 21405, 21409, 22209, 22210, 22228, 22272,
]);
/** Words with a capital in these texts that begin no name of a person. */
const NO_PERSON =
  "Contact|Call|Ask|On|Site|Office|Hotel|Rio|Club|Flying|Franklin|Mountains|State|Park|Nepal|Pokhara|George|Grappa|Foic|Trichur";
const PERSON = String.raw`(?!(?:${NO_PERSON})(?!\p{L}))\p{Lu}\p{L}*(?:(?:\. ?| )\p{Lu}\p{L}*){0,3}`;
const CONTACT_NAMES = [
  new RegExp(String.raw`(?<!\p{L})${PERSON}(?=(?:,\s+\p{Ll}+)?(?:\sWapp)?[\s(:,<-]*(?:(?:at|on)\s)?\[(?:phone|e-mail) removed\])`, "gu"),
  new RegExp(String.raw`(?<=(?<!\p{L})(?:[Cc]ontact|[Aa]sk|[Cc]all|owner|with|to|capt\.)\s)${PERSON}(?=\s(?:before|after|at|on|in|the ranger)(?!\p{L})|,\sPresident)`, "gu"),
  /(?<!\p{L})\p{Lu}\p{Ll}+(?= will help you find it)/gu,
];

/** Altitude in metres. The source writes 0, -1 and -32768 where it knows none. */
function elevationOf(value) {
  const metres = Number(value);
  return value === "" || value == null || [0, -1, -32768].includes(metres) ? undefined : metres;
}

/** Without any rating the zeros mean that the wind is unknown. */
const hasWind = (record) => DIRECTIONS.some((direction) => ["1", "2"].includes(record[direction]));

function windOf(record) {
  if (!hasWind(record)) return undefined;
  return withoutEmpty(
    Object.fromEntries(
      Object.entries(RATINGS).map(([name, rating]) => [name, DIRECTIONS.filter((direction) => record[direction] === rating)]),
    ),
  );
}

const namePatternsOf = (id) => [
  ...(NAMES_IN_TEXTS[id] ?? []),
  ...(RECORDS_WITH_CONTACTS.has(Number(id)) ? CONTACT_NAMES : []),
];

/** The stored texts have contact data of clubs and persons; only that of listed organisations is published. */
function publicText(id, field, value, namePatterns = []) {
  const { text, restore } = hideContacts(String(value ?? ""), isOrganisationIn(`pge:${id}`, field));
  const named = namePatterns.reduce((result, name) => result?.replace(name, "[name removed]"), cleanText(text));
  return named === undefined ? undefined : restore(named);
}

function publicTextsOf({ id, ...record }) {
  const textOf = (field) => publicText(id, field, record[field], namePatternsOf(id));
  return {
    description: textOf("takeoff_description"),
    access: textOf("going_there"),
    rules: textOf("flight_rules"),
    weather: textOf("weather"),
    comments: textOf("comments"),
  };
}

function landingsOf({ id, landing }) {
  const position = landing && positionOf(landing.landing_lat, landing.landing_lng);
  if (!position) return [];
  return [
    withoutEmpty({
      name: cleanText(landing.landing_name),
      ...position,
      elevation: elevationOf(landing.landing_altitude),
      description: publicText(id, "landing_description", landing.landing_description),
    }),
  ];
}

/** Why a record is no launch; null when it is one. */
export function dropReason({ name, ...record }) {
  const isLanding = LANDING_NAME.test(name.trim()) || (LANDING_WORD.test(name) && !TAKEOFF_WORD.test(name) && !hasWind(record));
  return isLanding ? "landing place by its name" : null;
}

export function normalize(record) {
  if (dropReason(record) !== null) return null;
  const parking = ["takeoff", "landing"].flatMap((place) => {
    const position = positionOf(record[`${place}_parking_lat`], record[`${place}_parking_lng`]);
    return position ? [{ ...position, for: place }] : [];
  });
  return withoutEmpty({
    id: `pge:${record.id}`,
    kind: record.winch === "1" ? "winch" : "takeoff",
    name: cleanText(PLACES[record.id] ?? record.name)?.replace(/\s+/gu, " "),
    lat: record.latitude,
    lon: record.longitude,
    elevation: elevationOf(record.takeoff_altitude),
    country: /^[a-z]{2}$/iu.test(record.countryCode) ? record.countryCode.toUpperCase() : undefined,
    sports: ["paragliding", "hanggliding"].filter((sport) => record[sport] === "1"),
    flying: Object.keys(FLYING).filter((field) => record[field] === "1").map((field) => FLYING[field]),
    wind: windOf(record),
    landings: landingsOf(record),
    parking,
    texts: textsOf("pge", "und", publicTextsOf(record)),
    links: [{ source: "pge", url: record.pge_link }],
    updated: record.last_edit || undefined,
  });
}
