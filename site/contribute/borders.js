// The country of a position, by the borders of Natural Earth in borders/, which src/build-borders.mjs makes. The page and the check of a
// contribution (src/contribution.mjs) both use this file, so their answers cannot differ. Tests: test/borders.test.mjs.
//
// Areas that Natural Earth marks as disputed or special have no country. There is no exception, and no list of our own.

/** So close to a border the map can be wrong, and all countries within this distance are possible. */
const NEAR_KM = 3;
/** Small islands and the outer end of a coast are not on the map: they belong to the nearest land up to here. */
export const LAND_KM = 20;
/** The size of a file in degrees. */
export const TILE = 20;
/** Positions in a file are whole numbers of 1/STEPS degree. */
const STEPS = 2000;
const DEGREE_KM = 111.195;
/** Two outlines of the same coast differ by less in a file. */
const SAME_KM = 0.2;

const edgeOf = (degrees, end, [below, above]) => {
  const edge = Math.floor((Math.min(degrees, end - 1) + end) / TILE) * TILE - end;
  return `${edge < 0 ? below : above}${Math.abs(edge)}`;
};
/** The name of the file with a place `{ lat, lon }`, such as "n30e0.json" for 30° to 50° north and 0° to 20° east. */
export const partOf = ({ lat, lon }) => `${edgeOf(lat, 90, "sn")}${edgeOf(lon, 180, "we")}.json`;

/** The distance of a place to the line between two points `[lon, lat]`. Exact enough for the short distances that count. */
export function distanceKm({ lat, lon }, [ax, ay], [bx, by]) {
  const width = DEGREE_KM * Math.cos((lat * Math.PI) / 180);
  const [x, y, dx, dy] = [(ax - lon) * width, (ay - lat) * DEGREE_KM, (bx - ax) * width, (by - ay) * DEGREE_KM];
  const length = dx * dx + dy * dy;
  const share = length === 0 ? 0 : Math.max(0, Math.min(1, -(x * dx + y * dy) / length));
  return Math.hypot(x + share * dx, y + share * dy);
}

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
/** Each number is the step from the one before, in digits of five bits, the lowest first; the sixth bit says that more follow. */
export function encodeRing(points) {
  let text = "";
  let last = [0, 0];
  for (const point of points.map((degrees) => degrees.map((value) => Math.round(value * STEPS)))) {
    const steps = point.map((value, axis) => value - last[axis]);
    if (text !== "" && steps.every((step) => step === 0)) continue;
    for (const step of steps) {
      let rest = step < 0 ? -2 * step - 1 : 2 * step;
      for (; rest > 31; rest = Math.floor(rest / 32)) text += DIGITS[32 + (rest % 32)];
      text += DIGITS[rest];
    }
    last = point;
  }
  return text;
}
function decodeRing(text) {
  const values = [];
  let [value, factor] = [0, 1];
  for (const digit of text) {
    const bits = DIGITS.indexOf(digit);
    value += (bits % 32) * factor;
    factor *= 32;
    if (bits > 31) continue;
    values.push((value % 2 ? -(value + 1) / 2 : value / 2) + (values.at(-2) ?? 0));
    [value, factor] = [0, 1];
  }
  return Array.from({ length: values.length / 2 }, (_, index) => values.slice(2 * index, 2 * index + 2).map((step) => step / STEPS));
}

/** How far a place is from an area with these outlines; 0 inside. */
function distanceTo(rings, place) {
  const { lat, lon } = place;
  let [distance, isInside] = [Infinity, false];
  for (const ring of rings) {
    ring.forEach((point, index) => {
      const before = ring.at(index - 1);
      distance = Math.min(distance, distanceKm(place, before, point));
      const [[ax, ay], [bx, by]] = [before, point];
      if (ay > lat !== by > lat && lon < ((bx - ax) * (lat - ay)) / (by - ay) + ax) isInside = !isInside;
    });
  }
  return isInside ? 0 : distance;
}

/**
 * What the map says about the country of a place, from the content of the file that `partOf` names; without a file there is no land:
 * - `{}`: none, in or close to an area without one, or far from all land;
 * - `{ country }`: this one;
 * - `{ country, choices }`: this one, but a border is so close that each of `choices` is possible.
 */
export function countryAt(place, part = []) {
  const found = part
    .map(([code, ...rings]) => ({ code, distance: distanceTo(rings.map(decodeRing), place) }))
    .filter(({ distance }) => distance <= LAND_KM)
    .sort((a, b) => a.distance - b.distance);
  // The coast of an area without a country can be that of a country too: whoever is off that coast is as close to both.
  const limit = Math.max(NEAR_KM, found[0]?.distance + SAME_KM);
  if (found.length === 0 || found.some(({ code, distance }) => code === null && distance <= limit)) return {};
  const [{ code: country }] = found;
  const choices = [...new Set(found.filter(({ distance }) => distance <= NEAR_KM).map(({ code }) => code))];
  return choices.length > 1 ? { country, choices } : { country };
}

/**
 * The country of a place: what a person has `chosen`, else what the place `had`, where a border is close enough for it; elsewhere
 * that of the map, or none.
 */
export const countryFor = ({ country, choices = [] }, chosen, had) => [chosen, had].find((code) => choices.includes(code)) ?? country;
