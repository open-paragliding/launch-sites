// Reads a position as people write or copy it: decimal degrees, degrees and minutes, degrees, minutes and seconds, with
// signs or with the letters of the directions, and the addresses of web maps. What can be read in two ways is not guessed.

const POSITION_EXAMPLES = "47.12345, 11.12345 or 47°07'24\"N 11°07'24\"E";
export const POSITION_HINT = `Write latitude and longitude, for example: ${POSITION_EXAMPLES}`;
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
 * A comma between two digits is a decimal comma when nothing else can be meant: the text has no point, and both numbers
 * have one. So "47,123" stays as it is, and so does "47,12 11".
 */
function withDecimalPoints(text) {
  if (text.includes(".") || !/\d,\d/u.test(text)) return text;
  const isPlain = !/[NSEW°]/iu.test(text);
  if (isPlain && !/^-?\d+,\d+(?:\s*;\s*|,\s+|\s+)-?\d+,\d+$/u.test(text)) return undefined;
  return text.replace(/(\d),(?=\d)/gu, "$1.");
}

/** One coordinate from its numbers and signs, such as ["47", "°", "39.8", "'"]; undefined when they do not fit together. */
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
    if (values.length > 0 && (value.startsWith("-") || Number(value) >= 60)) return undefined;
    values.push(value);
    index += hasUnit ? 2 : 1;
  }
  if (values.length === 0) return undefined;
  const [degrees, minutes = 0, seconds = 0] = values.map((value) => Math.abs(Number(value)));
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
    const value = readAngle(parts[index], true);
    // A minus with a letter says the direction twice.
    if (value === undefined || parts[index][0].startsWith("-")) return undefined;
    found["NS".includes(letter) ? "lat" : "lon"] = "SW".includes(letter) ? -value : value;
  }
  return found.lat === undefined || found.lon === undefined ? undefined : positionOf(found.lat, found.lon);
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
  const [lat, lon] = [readAngle(tokens.slice(0, split), false), readAngle(tokens.slice(next), false)];
  return lat === undefined || lon === undefined ? undefined : positionOf(lat, lon);
}

/** The position in a text such as "47.12345, 11.5" or "47°39'48"N 11°31'24"E"; undefined when it is none or not clear. */
export function readPosition(text) {
  if (text.length > MAX_LENGTH) return undefined;
  const plain = withDecimalPoints(withPlainSigns(text));
  if (plain === undefined) return undefined;
  const tokens = plain.toUpperCase().match(/-?\d+(?:\.\d+)?|\S/gu) ?? [];
  // Two numbers without anything between them, as in "47-11", are none.
  if (/\d-/u.test(plain)) return undefined;
  return tokens.some((token) => /^\p{L}$/u.test(token)) ? readNamed(tokens) : readPlain(tokens);
}

/** The position in the address of a place on a web map: Google Maps, OpenStreetMap, this page, or geo:. */
export function readMapLink(text) {
  const [, geo] = /^geo:(-?[\d.]+,-?[\d.]+)/iu.exec(text.trim()) ?? [];
  if (geo) return readPosition(geo);
  let url;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  if (!/^https?:$/u.test(url.protocol)) return undefined;
  const address = url.pathname + url.search;
  const pair = (match) => match && readPosition(`${match[1]}, ${match[2]}`);
  const query = (name) => url.searchParams.get(name) ?? "";
  // The marked place comes before the middle of the map.
  return (
    pair(/!3d(-?[\d.]+)!4d(-?[\d.]+)/u.exec(address)) ??
    pair([undefined, query("mlat"), query("mlon")]) ??
    ["query", "q", "ll"].map((name) => readPosition(query(name).replace(/^loc:/u, ""))).find(Boolean) ??
    pair(/\/@(-?[\d.]+),(-?[\d.]+)/u.exec(address)) ??
    pair(/#map=[\d.]+\/(-?[\d.]+)\/(-?[\d.]+)/u.exec(url.hash)) ??
    undefined
  );
}

const isLink = (text) => /^\s*(?:https?:\/\/|geo:)/iu.test(text);
export const readTypedPosition = (text) => (isLink(text) ? readMapLink(text) : readPosition(text));

/** Whether a text is meant as a position, also one that cannot be read, and not as a name. */
export const isLikePosition = (text) => isLink(text) || (/\d/u.test(text) && /^[\d\s.,;+NSEWO-]+$/iu.test(withPlainSigns(text).replace(/[°'"]/gu, "")));

/** Why a text cannot be read as a position, and what to write. */
export function positionProblem(text) {
  const plain = withPlainSigns(text);
  if (isLink(text)) {
    return "There is no position in this link. A short link has none: open it, and copy the address that the browser shows then.";
  }
  if (/\d\s*[°'"]?\s*O|O\s*\d/iu.test(plain)) return `“O” is east in German and west in French. Write E or W, for example: ${POSITION_EXAMPLES}`;
  if (/^-?\d+,\d+$/u.test(plain)) return `This can be one number with a decimal comma or two numbers. ${POSITION_HINT}`;
  if (!plain.includes(".") && /\d,\d/u.test(plain)) return `It is not clear which commas are decimal commas. ${POSITION_HINT}`;
  return POSITION_HINT;
}
