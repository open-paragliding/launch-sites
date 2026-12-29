// OpenStreetMap: the launches and landing places of the world from one Overpass query. The tags are described at
// https://wiki.openstreetmap.org/wiki/Tag:sport=free_flying
//
// The instance of private.coffee may be used by any project: https://overpass.private.coffee/. An import sends one
// query; a busy server refuses it at once, so source.json allows more than one attempt.

import { isPossibleElevation } from "../model.mjs";

const ENDPOINT = "https://overpass.private.coffee/api/interpreter";
// `out tags center` gives no metadata: neither users nor change sets.
const QUERY = `[out:json][timeout:180];
(nwr["free_flying:site"];nwr["free_flying:takeoff"];nwr["free_flying:towing"];nwr["free_flying:landing"];);
out tags center;`;
/** Some servers behind the address lag by a week. Taking turns with them would undo changes and bring them back. */
const MAX_LAG_MS = 2 * 24 * 60 * 60 * 1000;

/** The only tags that are stored, in this order. Free texts and contact data of any kind stay out. */
const TAGS = [
  "name",
  "name:en",
  "sport",
  "ele",
  "free_flying:altitude",
  "free_flying:ele",
  "free_flying:site",
  "free_flying:takeoff",
  "free_flying:towing",
  "free_flying:landing",
  "free_flying:site_orientation",
  "free_flying:orientation",
  "direction",
  "direction:ideal",
  "free_flying:paragliding",
  "free_flying:hanggliding",
  "free_flying:rigid",
  "free_flying:official",
  "free_flying:unsafe",
  "free_flying:no-flight-time",
  "access",
  "status",
];
/** Objects whose name is that of a person, not of a place: it is not stored. Found by reading the import of December 2026. */
const NAMED_AFTER_PERSONS = new Set(["n14481671719"]);
const FIELDS = ["id", "lat", "lon", "tags"];
const CELL_DEGREES = 10;
const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** The directions of the compass rose in steps of 22.5 degrees. */
const ROSE = "N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW".split(" ");
const MAX_RANGE_DEGREES = 225;
/** A range counts for a point when it covers so much of the 45 degrees around it. */
const MIN_OVERLAP_DEGREES = 7.5;
const FEET_IN_METRES = 0.3048;

export const key = "osm";
export const folder = "osm";
/** Landing places are records of their own here; a record that is a launch too gives one of each. */
export const hasLandingRecords = true;

/** Overpass reports a failed query inside an answer with the status 200, which may hold a part of the data. */
function readAnswer(raw) {
  const answer = JSON.parse(raw);
  if (answer.remark) throw new Error(`Overpass: ${answer.remark}`);
  if (!Array.isArray(answer.elements)) throw new Error("The answer has no list of elements");
  return answer;
}

/** Sends one request. Returns the text of the answer. */
export async function download({ fetch, userAgent, timeoutMs }) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "User-Agent": userAgent },
    body: new URLSearchParams({ data: QUERY }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  const raw = await response.text();
  const dataTime = readAnswer(raw).osm3s?.timestamp_osm_base;
  if (!(Date.now() - Date.parse(dataTime) <= MAX_LAG_MS)) throw new Error(`The server has old data, of ${dataTime}`);
  return raw;
}

const isYes = (value) => /^(yes|discouraged)/iu.test(value ?? "");
const isNo = (value) => /^no$/iu.test(value ?? "");

/** Whether the object has a use: by a tag of its own, or by one of the uses in `free_flying:site`. */
function isUsedAs(tags, tag, pattern) {
  const uses = (tags["free_flying:site"] ?? "").split(/[;,]/u).map((use) => use.trim());
  return !isNo(tags[tag]) && (isYes(tags[tag]) || uses.some((use) => pattern.test(use)));
}

/** "takeoff", "winch" or null for an object that is no launch. */
function kindOf(tags) {
  if (isUsedAs(tags, "free_flying:takeoff", /^(take?[ _-]?off|launch)/iu)) return "takeoff";
  if (isUsedAs(tags, "free_flying:towing", /^(tr?ow|winch)/iu)) return "winch";
  return null;
}

/** Whether the object is a landing place, also one on top. It can be a launch too. */
const isLanding = (tags) => isUsedAs(tags, "free_flying:landing", /^(top[ _-]?)?landing/iu);

/** Whether the object is tagged as closed or as one that no longer exists, for example with `disused:sport`. */
function isGone(tags) {
  if (tags.status === "inactive") return true;
  return Object.entries(tags).some(
    ([tag, value]) =>
      /^(disused|abandoned|removed|demolished|razed|was):(sport|leisure|free_flying)/u.test(tag) ||
      (/^(disused|abandoned)$/u.test(tag) && !isNo(value)),
  );
}

/** The launches and landing places of the answer. An object without a position is no use on a map. */
export function parse(raw) {
  const records = [];
  for (const { type, id, lat, lon, center, tags = {} } of readAnswer(raw).elements) {
    const place = center ?? { lat, lon };
    if (dropReason({ tags }) !== null || isGone(tags) || place.lat === undefined || place.lon === undefined) continue;
    const recordId = `${type[0]}${id}`;
    const stored = TAGS.filter((tag) => Object.hasOwn(tags, tag) && !(tag === "name" && NAMED_AFTER_PERSONS.has(recordId)));
    records.push({
      id: recordId,
      lat: place.lat,
      lon: place.lon,
      tags: Object.fromEntries(stored.map((tag) => [tag, tags[tag]])),
    });
  }
  return records.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The file of a cell of 10 x 10 degrees, named after its south-west corner: `n40e000.json`, `s10w080.json`. */
export function fileOf({ lat, lon }) {
  const corner = (value, limit) => Math.min(Math.floor(value / CELL_DEGREES) * CELL_DEGREES, limit - CELL_DEGREES);
  const label = (value, [plus, minus], digits) => (value < 0 ? minus : plus) + String(Math.abs(value)).padStart(digits, "0");
  return `${label(corner(lat, 90), "ns", 2)}${label(corner(lon, 180), "ew", 3)}.json`;
}

export function position({ lat, lon }) {
  return { latitude: lat, longitude: lon };
}

export function checkRecord(record) {
  const errors = [];
  if (Object.keys(record).join() !== FIELDS.join()) return [`has other fields than ${FIELDS.join(", ")}`];
  if (!/^[nwr][1-9]\d*$/u.test(record.id)) errors.push(`has an invalid id: ${JSON.stringify(record.id)}`);
  for (const [field, limit] of [["lat", 90], ["lon", 180]]) {
    if (typeof record[field] !== "number" || !(Math.abs(record[field]) <= limit)) {
      errors.push(`has an invalid ${field}: ${JSON.stringify(record[field])}`);
    }
  }
  const tags = record.tags ?? {};
  const names = Object.keys(tags);
  const unknown = names.filter((name) => !TAGS.includes(name));
  if (unknown.length > 0) errors.push(`has unknown tags: ${unknown.join(", ")}`);
  else if (names.join() !== TAGS.filter((name) => names.includes(name)).join()) errors.push("has its tags in another order");
  if (names.some((name) => typeof tags[name] !== "string")) errors.push("has a tag that is no text");
  if (dropReason({ tags }) !== null) errors.push("is neither a launch nor a landing place");
  return errors;
}

/** Metres from a text such as "1250", "1250 m" or "4100 ft"; undefined when it cannot be read. */
function readElevation(value = "") {
  const [, number, unit] = /^\s*(-?\d+(?:[.,]\d+)?)\s*(m|ft)?\s*$/iu.exec(value) ?? [];
  // "1.250" may be 1250 m or a little more than 1 m.
  if (number === undefined || /[.,]\d{3}$/u.test(number)) return undefined;
  const metres = Math.round(Number(number.replace(",", ".")) * (unit?.toLowerCase() === "ft" ? FEET_IN_METRES : 1));
  // Far more launches have 0 than any other height near the sea: it stands for "not known".
  return metres !== 0 && isPossibleElevation(metres) ? metres : undefined;
}

/** Degrees of "WSW" or "247.5"; undefined when it is no direction. */
function readDegrees(text) {
  if (/^\d{1,3}(\.\d+)?$/u.test(text)) return Number(text) <= 360 ? Number(text) % 360 : undefined;
  const index = ROSE.indexOf(text);
  return index < 0 ? undefined : index * 22.5;
}

/**
 * The wind directions of an orientation, as a part of `POINTS`: letters, words, degrees, lists of them, and ranges, which
 * run clockwise. A direction between two points gives both. Undefined when a part of the text cannot be read.
 */
function readDirections(value = "") {
  let text = value
    .toUpperCase()
    .replaceAll("°", "")
    .replace(/(\d),5(?!\d)/gu, "$1.5")
    .replace(/\b(NORTH|SOUTH)[\s-]*(EAST|WEST)\b/gu, (_, first, second) => first[0] + second[0])
    .replace(/\b(NORTH|EAST|SOUTH|WEST)\b/gu, (word) => word[0])
    .replace(/\s*-\s*/gu, "-");
  // O is the east in German but the west in the Romance languages. It is only clear beside a W or an E.
  if (/^[NESWO\d;,/.\s-]+$/u.test(text) && text.includes("O")) {
    if (text.includes("W") === text.includes("E")) return undefined;
    text = text.replaceAll("O", text.includes("W") ? "E" : "W");
  }
  const found = new Set();
  const pointsAt = (degrees) => POINTS.filter((_, index) => Math.abs(((index * 45 - degrees + 540) % 360) - 180) <= 22.5);
  const pointsIn = (from, span) =>
    POINTS.filter((_, index) => {
      // The 45 degrees around the point, counted from the begin of the range; they may also reach over its begin.
      const start = (index * 45 - 22.5 - from + 720) % 360;
      const overlap = Math.max(0, Math.min(span, start + 45) - start) + Math.max(0, Math.min(span, start - 315));
      return overlap >= MIN_OVERLAP_DEGREES;
    });
  const add = (points) => points.forEach((point) => found.add(point));
  // A dot before one or two digits is a decimal point, any other one separates.
  for (const part of text.split(/(?:[;,/\s]|(?<!\d)\.|\.(?!\d{1,2}(?!\d)))+/u).filter(Boolean)) {
    const degrees = part.split("-").map(readDegrees);
    if (degrees.includes(undefined)) return undefined;
    if (degrees.length !== 2) {
      for (const direction of degrees) add(pointsAt(direction));
      continue;
    }
    const [from, to] = degrees;
    const span = /^0(\.0+)?-3(60|59)(\.\d+)?$/u.test(part) ? 360 : (to - from + 360) % 360;
    // Such a range, for example "S-E", is more likely written against the clock.
    if (span > MAX_RANGE_DEGREES && span !== 360) return undefined;
    const points = pointsIn(from, span);
    add(points.length > 0 ? points : pointsAt(from + span / 2));
  }
  return found.size > 0 ? POINTS.filter((point) => found.has(point)) : undefined;
}

function firstReadable(tags, names, read) {
  for (const name of names) {
    const value = read(tags[name]);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** The fields that have a value. */
function withoutEmpty(fields) {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value.length !== 0));
}

function windOf(tags) {
  const names = ["direction", "free_flying:site_orientation", "free_flying:orientation"];
  const usable = firstReadable(tags, names, readDirections);
  const good = readDirections(tags["direction:ideal"]) ?? usable;
  return good && withoutEmpty({ good, possible: (usable ?? []).filter((point) => !good.includes(point)) });
}

function sportsOf(tags) {
  const sports = (tags.sport ?? "").split(";").map((sport) => sport.trim());
  const allows = (tag) => /^(yes|limited)/iu.test(tags[tag] ?? "");
  const result = [];
  if (allows("free_flying:paragliding") || (sports.includes("paragliding") && !isNo(tags["free_flying:paragliding"]))) {
    result.push("paragliding");
  }
  if (allows("free_flying:hanggliding") || allows("free_flying:rigid")) result.push("hanggliding");
  return result;
}

/**
 * Nothing in OpenStreetMap says for certain that a place is open now, so this is never told. `uses` are the tags of the
 * uses that count.
 */
function statusOf(tags, uses) {
  if (isNo(tags.access)) return "closed";
  const isDiscouraged = uses.some((tag) => /^discouraged$/iu.test(tags[tag] ?? ""));
  if (isDiscouraged || isYes(tags["free_flying:unsafe"])) return "restricted";
  // The months without flights, for example "01.04-30.09", or "no" when there are none.
  if (!isNo(tags["free_flying:no-flight-time"] ?? "no")) return "restricted";
  return /^(private|permit|customers)$/u.test(tags.access ?? "") ? "restricted" : undefined;
}

/** Why a record is neither a launch nor a landing place; null when it is one. */
export function dropReason({ tags }) {
  return kindOf(tags) === null && !isLanding(tags) ? "not tagged as a launch or landing place" : null;
}

/** What the tags say about the place, as a launch and as a landing place. */
function placeOf({ id, lat, lon, tags }, uses) {
  const type = { n: "node", w: "way", r: "relation" }[id[0]];
  return {
    name: tags.name ?? tags["name:en"],
    lat,
    lon,
    elevation: firstReadable(tags, ["ele", "free_flying:ele", "free_flying:altitude"], readElevation),
    sports: sportsOf(tags),
    wind: windOf(tags),
    status: statusOf(tags, uses),
    links: [{ source: key, url: `https://www.openstreetmap.org/${type}/${id.slice(1)}` }],
  };
}

/** The launch in the common model, without the fields that OpenStreetMap does not tell; null when the record is none. */
export function normalize(record) {
  const kind = kindOf(record.tags);
  if (kind === null) return null;
  return withoutEmpty({
    id: `${key}:${record.id}`,
    kind,
    ...placeOf(record, ["free_flying:takeoff", "free_flying:towing"]),
    landings: landingsOf(record).map((landing) => landing.id),
  });
}

/** The landing place. OpenStreetMap does not say to which launches it belongs, unless the object is one itself. */
export function landingsOf(record) {
  if (!isLanding(record.tags)) return [];
  return [withoutEmpty({ id: `${key}:landing-${record.id}`, ...placeOf(record, ["free_flying:landing"]) })];
}
