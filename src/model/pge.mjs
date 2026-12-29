// Turns a stored record of ParaglidingEarth into a launch and its landing place in the common model.

import { cleanText, DIRECTIONS, positionOf, textsOf, withoutEmpty } from "../model.mjs";
import { isOrganisationIn } from "../organisation-contacts.mjs";
import { hideContacts, withSourceHint } from "../personal-data.mjs";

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
  2766: [/\p{L}+'s(?= land\. tel)/gu],
  6118: [/(?<=Site record [\d.]+km )\p{L}+ \p{L}+/gu],
  7202: [/(?<=property owner, )Sr \p{L}+ \p{L}+/gu],
  7261: [/\p{L}+ \p{L}+(?= for the details)/gu],
  7342: [/(?<=permission from )\p{L}+/gu, /\p{L}+ \p{L}+(?=\s+\[phone removed\] Home)/gu],
  9773: [/(?<=contact )\p{L}+ \p{L}+(?= \(paragliding)/gu],
  9837: [/(?<=contac )\p{L}+/gu],
  9896: [/\p{L}+(?='s briefings)/gu],
  10128: [/\w+ \w+(?= runs the weather station)/gu, /(?<=site manager )\w+ \w+/gu],
  10147: [/(?<=Contact: )\p{L}+ \p{L}+/gu],
  10195: [/\p{L}+ \p{L}+(?=\s+\[e-mail removed\])/gu],
  10271: [/(?<=\[phone removed\], )\p{L}+/gu],
  10466: [/(?<=his son, )\p{L}+/gu, /(?<=The )\p{L}+'s(?= live at)/gu],
  11348: [
    /(?<=administrators:\s+)\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+(?:\s*\n\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+(?=\s*(?:\n|$)))*/gu,
    /\w+ \w+(?= is the site administrator)/gu,
    /(?<=Contact )\w+(?= \(cell| ahead)/gu,
    /\w+(?= can give you directions)/gu,
    /(?<=however, )\w+(?= has an air-band)/gu,
  ],
  11558: [/'[^'\n]+'(?=,? (?:the land owner|dueño))/gu],
  12256: [/(?<=permission from )\p{L}+ \p{L}+/gu, /\p{L}+ \p{L}+(?=, Gin Rebel)/gu],
  12509: [/\p{L}+(?= can pick you up)/gu],
  12909: [/(?<=ask )\p{L}+ \p{L}+(?= for actual)/gu],
  14513: [/(?<=You can call )\w+/gu, /\d[\d ]+eleven \d+/gu],
  14870: [/(?<=The owner )\w+ \w+/gu],
  15054: [/(?<=to contact )\p{L}+/gu, /(?<=permission of )\p{L}+ \p{L}+/gu],
  15164: [/\w+(?= \[phone removed\])/gu, /(?<=His name is )\w+/gu],
  15912: [/\p{L}+ \p{L}+(?= \[phone removed\])/gu],
  15915: [/\p{L}+ \p{L}+(?= \[phone removed\])/gu],
  15970: [
    /(?<=(?:payable|paid) to )\p{L}+ \p{L}+(?= at Kimmeridge|\s+\(Flight)/gu,
    /(?<=(?:find|is) the )\p{L}+(?= farm)/gu,
    /(?<=The )\p{L}+(?= family)/gu,
  ],
  16475: [/(?<=\[phone removed\] \()\p{L}+/gu],
  17401: [/^\p{L}+(?=\s+tel:)/gu],
  19203: [/\p{L}+ \p{L}+(?= \[phone removed\])/gu],
  19651: [/(?<=(?:Colonel|General|Principal) )\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)*/gu, /\w+(?= is head at police)/gu],
  19816: [/(?<=schule\s+)\p{L}+ \p{L}+/gu],
  21405: [/^\p{L}+(?= can help)/gu],
  21413: [/(?<=man named )\p{L}+/gu],
  22128: [/\[name removed\] \p{L}+(?=,)/gu],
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

/** A text of the record without names of persons and contact data; only the contacts of listed organisations stay. */
function textOf(record, field, value = record[field]) {
  const { text, restore } = hideContacts(String(value ?? ""), isOrganisationIn(`pge:${record.id}`, field));
  const named = namePatternsOf(record.id).reduce((result, name) => result?.replace(name, "[name removed]"), cleanText(text));
  return named === undefined ? undefined : withSourceHint(restore(named));
}

/** The texts that do not belong to the landing place of the record. */
function publicTextsOf(record) {
  return textsOf("pge", "und", {
    description: textOf(record, "takeoff_description"),
    access: textOf(record, "going_there"),
    rules: textOf(record, "flight_rules"),
    weather: textOf(record, "weather"),
    comments: textOf(record, "comments"),
  });
}

const nameOf = ({ id, name }) => cleanText(PLACES[id] ?? name)?.replace(/\s+/gu, " ");

function parkingOf(record, place) {
  const position = positionOf(record[`${place}_parking_lat`], record[`${place}_parking_lng`]);
  return position ? [position] : [];
}

/** Without a landing place in the record its parking place stays with the launch. */
const landingParkingOf = (record) => parkingOf(record, "landing").map((place) => ({ ...place, for: "landing" }));

const countryOf = ({ countryCode }) => (/^[a-z]{2}$/iu.test(countryCode) ? countryCode.toUpperCase() : undefined);
const sportsOf = (record) => ["paragliding", "hanggliding"].filter((sport) => record[sport] === "1");
const linksOf = (record) => [{ source: "pge", url: record.pge_link }];

/** Whether the record is a landing place that was entered as a launch. */
const isLanding = ({ name, ...record }) =>
  LANDING_NAME.test(name.trim()) || (LANDING_WORD.test(name) && !TAKEOFF_WORD.test(name) && !hasWind(record));

/** Landing places more than 25 km from their launch that the record itself explains: one "near Caspian sea", at -23 m. */
export const farLandings = new Set(["pge:landing-10463"]);

/** The source has no numbers for landing places. A record has at most one, so it gets the number of the record. */
const landingIdOf = ({ id }) => `pge:landing-${id}`;

/** The landing place of a launch, or the record itself when it is one. */
export function landingsOf(record) {
  if (isLanding(record)) {
    return [
      withoutEmpty({
        id: landingIdOf(record),
        name: nameOf(record),
        lat: record.latitude,
        lon: record.longitude,
        elevation: elevationOf(record.takeoff_altitude),
        country: countryOf(record),
        sports: sportsOf(record),
        wind: windOf(record),
        parking: [...parkingOf(record, "takeoff"), ...parkingOf(record, "landing")],
        texts: publicTextsOf(record),
        links: linksOf(record),
        updated: record.last_edit || undefined,
      }),
    ];
  }
  const { landing } = record;
  const position = landing && positionOf(landing.landing_lat, landing.landing_lng);
  if (!position) return [];
  // Some empty fields of a landing hold the word "null".
  const filled = (field) => (landing[field] === "null" ? undefined : textOf(record, field, landing[field]));
  return [
    withoutEmpty({
      id: landingIdOf(record),
      name: filled("landing_name")?.replace(/\s+/gu, " "),
      ...position,
      elevation: elevationOf(landing.landing_altitude),
      country: countryOf(record),
      sports: sportsOf(record),
      parking: parkingOf(record, "landing"),
      texts: textsOf("pge", "und", { description: filled("landing_description") }),
      links: linksOf(record),
      updated: record.last_edit || undefined,
    }),
  ];
}

/** The launch; null when the record is a landing place. */
export function normalize(record) {
  if (isLanding(record)) return null;
  const landings = landingsOf(record);
  return withoutEmpty({
    id: `pge:${record.id}`,
    kind: record.winch === "1" ? "winch" : "takeoff",
    name: nameOf(record),
    lat: record.latitude,
    lon: record.longitude,
    elevation: elevationOf(record.takeoff_altitude),
    country: countryOf(record),
    sports: sportsOf(record),
    flying: Object.keys(FLYING).filter((field) => record[field] === "1").map((field) => FLYING[field]),
    wind: windOf(record),
    landings: landings.map(({ id }) => id),
    parking: [...parkingOf(record, "takeoff"), ...(landings.length > 0 ? [] : landingParkingOf(record))],
    texts: publicTextsOf(record),
    links: linksOf(record),
    updated: record.last_edit || undefined,
  });
}
