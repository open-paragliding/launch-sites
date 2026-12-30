// Reads a position as people write or copy it: decimal degrees, degrees and minutes, degrees, minutes and seconds, with
// signs or with the letters of the directions, and the addresses of web maps. What can be read in two ways is not guessed.

export const POSITION_HINT = "Write latitude and longitude, for example: 47.12345, 11.12345 or 47°07'24\"N 11°07'24\"E";
const MAX_LENGTH = 100;
const NUMBER = /^-?\d{1,3}(?:\.\d{1,15})?$/u;
/** The sign after degrees, minutes and seconds. */
const UNITS = ["°", "'", '"'];

const positionOf = (latitude, longitude) => {
  const [lat, lon] = [latitude, longitude].map((value) => Number(value.toFixed(6)) + 0);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0) ? { lat, lon } : undefined;
};

/** The many characters for the same signs as one of each. */
const withPlainSigns = (text) =>
  text.replace(/[º˚]/gu, "°").replace(/[′’‘´`ʹʼ]/gu, "'").replace(/[″“”„ʺ]|''/gu, '"').replace(/[−–]/gu, "-").trim();

/**
 * What a text can mean when a comma between two digits is a decimal comma or stands between the two coordinates. Plain numbers
 * are clear only when both have one, so "47,123" and "47,12 11" mean nothing.
 */
function withDecimalPoints(text) {
  if (text.includes(".") || !/\d,\d/u.test(text)) return [text];
  const allDecimal = text.replace(/(\d),(?=\d)/gu, "$1.");
  if (/[NSEW]/iu.test(text)) return [allDecimal];
  if (!text.includes("°")) return /^-?\d+,\d+(?:\s*;\s*|,\s+|\s+)-?\d+,\d+$/u.test(text) ? [allDecimal] : [];
  const separators = [...text.matchAll(/\d,(?=\d)/gu)].map(({ index }) => `${allDecimal.slice(0, index + 1)},${allDecimal.slice(index + 2)}`);
  return [allDecimal, ...separators];
}

/**
 * The degrees, minutes and seconds of one coordinate from its numbers and signs, such as ["47", "°", "39.8", "'"]; undefined
 * when they do not fit together. Whether the numbers are possible is another question, see `valueOf`.
 */
function readAngle(tokens, isNamed) {
  const values = [];
  for (let index = 0; index < tokens.length; ) {
    const value = tokens[index];
    const unit = UNITS[values.length];
    if (unit === undefined || !NUMBER.test(value)) return undefined;
    const hasUnit = tokens[index + 1] === unit;
    const isLast = index + (hasUnit ? 2 : 1) >= tokens.length;
    // With a letter "N 47 39 48" is clear; without one only the last sign can be missing.
    if (!hasUnit && !isLast && !isNamed) return undefined;
    if (!isLast && value.includes(".")) return undefined;
    if (values.length > 0 && value.startsWith("-")) return undefined;
    values.push(value);
    index += hasUnit ? 2 : 1;
  }
  return values.length > 0 ? values : undefined;
}

function valueOf(values) {
  const [degrees, minutes = 0, seconds = 0] = values.map((value) => Math.abs(Number(value)));
  if (minutes >= 60 || seconds >= 60) return NaN;
  return (values[0].startsWith("-") ? -1 : 1) * (degrees + minutes / 60 + seconds / 3600);
}

/** The two coordinates with letters, such as "47.66N 11.52E" or "E 11.52 N 47.66". */
function readNamed(tokens) {
  const isLetter = (token) => /^[NSEW]$/u.test(token);
  const first = tokens.findIndex(isLetter);
  const last = tokens.findLastIndex(isLetter);
  if (tokens.filter(isLetter).length !== 2) return undefined;
  // The letters stand before both coordinates or after both.
  const isBefore = first === 0;
  if (!isBefore && last !== tokens.length - 1) return undefined;
  const parts = isBefore ? [tokens.slice(1, last), tokens.slice(last + 1)] : [tokens.slice(0, first), tokens.slice(first + 1, last)];
  if (isBefore) while ([",", ";"].includes(parts[0].at(-1))) parts[0].pop();
  else while ([",", ";"].includes(parts[1][0])) parts[1].shift();
  const found = {};
  for (const [index, letter] of [tokens[first], tokens[last]].entries()) {
    const angle = readAngle(parts[index], true);
    // A minus with a letter says the direction twice.
    if (!angle || angle[0].startsWith("-")) return undefined;
    found["NS".includes(letter) ? "lat" : "lon"] = valueOf(angle) * ("SW".includes(letter) ? -1 : 1);
  }
  return found.lat === undefined || found.lon === undefined ? undefined : [found.lat, found.lon];
}

/** The two coordinates without letters, the latitude first. */
function readPlain(tokens) {
  const separators = tokens.flatMap((token, index) => (token === "," || token === ";" ? [index] : []));
  if (separators.length > 1) return undefined;
  let [split] = separators;
  let next = split + 1;
  if (split === undefined) {
    split = tokens.includes("°") ? tokens.findIndex((token, index) => index > 1 && tokens[index + 1] === "°") : 1;
    next = split;
  }
  // Three digits are no latitude, but can be the beginning of a phone number.
  if (split < 1 || /^-?\d{3}/u.test(tokens[0])) return undefined;
  const angles = [readAngle(tokens.slice(0, split), false), readAngle(tokens.slice(next), false)];
  return angles.every(Boolean) ? angles.map(valueOf) : undefined;
}

/** The position in a text such as "47.12345, 11.5" or "47°39'48"N 11°31'24"E"; undefined when it is none or not clear. */
export function readPosition(text) {
  if (text.length > MAX_LENGTH) return undefined;
  const plain = withPlainSigns(text);
  // Two numbers without anything between them, as in "47-11", are none.
  if (/\d-/u.test(plain)) return undefined;
  const meanings = withDecimalPoints(plain).map((it) => {
    const tokens = it.toUpperCase().match(/-?\d+(?:\.\d+)?|\S/gu) ?? [];
    return tokens.some((token) => /^\p{L}$/u.test(token)) ? readNamed(tokens) : readPlain(tokens);
  }).filter(Boolean);
  // Also a meaning with impossible numbers counts: "47°60,11°" is a slip in the minutes, not 60.11 degrees east.
  return meanings.length === 1 ? positionOf(...meanings[0]) : undefined;
}

/** The pair in a part of an address, where a comma always stands between the two numbers. */
function readPair(text) {
  const [, lat, lon] = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/u.exec(text) ?? [];
  return lat === undefined ? undefined : positionOf(Number(lat), Number(lon));
}

/** The position in the address of a place on a web map: Google Maps, OpenStreetMap, this page, or geo:. */
export function readMapLink(text) {
  let url;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  const given = (names) => names.flatMap((name) => url.searchParams.getAll(name)).filter(Boolean);
  const isGeo = url.protocol === "geo:";
  // What the link marks. If it cannot be read, or two of them differ, the middle of the map would be another place.
  const [lats, lons] = ["mlat", "mlon"].map((name) => url.searchParams.getAll(name));
  const marks = [
    ...[...(url.pathname + url.search).matchAll(/!3d([^!?&/]*)(?:!4d([^!?&/]*))?/gu)].map(([, lat, lon]) => `${lat},${lon}`),
    ...Array.from({ length: Math.max(lats.length, lons.length) }, (_, index) => `${lats[index]},${lons[index]}`),
    ...given(["query", "q"]).map((mark) => mark.replace(/^loc:/u, "")),
  ];
  if (marks.length > 0) {
    const [place, ...others] = marks.map((mark) => readPair(mark) ?? readPosition(mark));
    return place && others.every((other) => other?.lat === place.lat && other.lon === place.lon) ? place : undefined;
  }
  if (isGeo) return readPair(url.pathname.split(";")[0]);
  const [view] = [
    ...given(["ll"]),
    ...[...url.pathname.matchAll(/\/@([^,/]*,[^,/]*)/gu)].map(([, middle]) => middle),
    ...[...url.hash.matchAll(/^#map=[\d.]+\/([^/&]*)\/([^/&]*)/gu)].map(([, lat, lon]) => `${lat},${lon}`),
  ];
  return view === undefined ? undefined : readPair(view);
}

const isLink = (text) => /^\s*(?:https?:\/\/|geo:)/iu.test(text);
/** The position in what a person has typed or pasted into a field. */
export const readTypedPosition = (text) => (isLink(text) ? readMapLink(text) : readPosition(text));

/** Whether a text has two numbers and no name: then it is searched for no name, also when it is not clear which position it is. */
export const isNumberPair = (text) => isLikePosition(text) && /\d\D+\d/u.test(text);

/** Whether a text is meant as a position, also one that cannot be read, and not as a name. */
export const isLikePosition = (text) => isLink(text) || (/\d/u.test(text) && /^[\d\s.,;+NSEWO-]+$/iu.test(withPlainSigns(text).replace(/[°'"]/gu, "")));

/** Why a text cannot be read as a position, and what to write: a list of sentences. */
export function positionProblem(text) {
  const plain = withPlainSigns(text);
  if (isLink(text)) {
    return ["There is no clear position in this link. A short link has none: open it, and copy the address that the browser shows then."];
  }
  if (/\d[\s°'"]*O|O\s*\d/iu.test(plain)) {
    return ["“O” is east in German and west in French. Write E or W, for example: 47.12345, 11.12345 or 47°07'24\"N 11°07'24\"E"];
  }
  if (/^-?\d+,\d+$/u.test(plain)) return ["This can be one number with a decimal comma or two numbers.", POSITION_HINT];
  if (!plain.includes(".") && /\d,\d/u.test(plain)) return ["It is not clear which commas are decimal commas.", POSITION_HINT];
  return [POSITION_HINT];
}
