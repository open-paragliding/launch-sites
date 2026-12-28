// Turns a stored record of ParaglidingEarth into a launch of the common model.

import { cleanText, DIRECTIONS, positionOf, textsOf, withoutEmpty } from "../model.mjs";
import { withoutPersonalData } from "../personal-data.mjs";

const FLYING = { thermals: "thermal", soaring: "soaring", xc: "xc", flatland: "flatland" };
const RATINGS = { good: "2", possible: "1", bad: "0" };
/** Landing places that were entered as launches: certain when a name begins or ends with the French word. */
const LANDING_NAME = /^att?err(?:o|issage)\b|[-–:]\s*att?err(?:o|issage)$/iu;
/** These words are also in names of launches (Minto Landing), so they count only without a wind direction. */
const LANDING_WORD = /(?<!\p{L})(?:landing(?:place)?|landeplatz|LZ)(?!\p{L})/iu;
const TAKEOFF_WORD = /\btake-?\s?off\b/iu;

/** Names of sites that hold the full name of a person, by the id of their record: only the place is published. */
const PLACES = { 23304: "Arbas Herran" };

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

/** The stored texts have contact data of clubs and persons; it is not published in the common model. */
const publicText = (value) => cleanText(withoutPersonalData(String(value ?? "")));

function landingsOf({ landing }) {
  const position = landing && positionOf(landing.landing_lat, landing.landing_lng);
  if (!position) return [];
  return [
    withoutEmpty({
      name: cleanText(landing.landing_name),
      ...position,
      elevation: elevationOf(landing.landing_altitude),
      description: publicText(landing.landing_description),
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
    texts: textsOf("pge", "und", {
      description: publicText(record.takeoff_description),
      access: publicText(record.going_there),
      rules: publicText(record.flight_rules),
      weather: publicText(record.weather),
      comments: publicText(record.comments),
    }),
    links: [{ source: "pge", url: record.pge_link }],
    updated: record.last_edit || undefined,
  });
}
