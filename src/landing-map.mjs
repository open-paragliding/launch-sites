// The world map of the page: the outlines of the land and one dot for every place with launches, as one SVG picture.
// The projection is Miller's: longitudes are evenly spaced, so the script of the page finds the place of a click with
// two short formulas.

import { readFileSync } from "node:fs";

const LAND = JSON.parse(readFileSync(new URL("map/land-50m.json", import.meta.url), "utf8"));

const radians = (degrees) => (degrees * Math.PI) / 180;
/** The height of a latitude in Miller's projection, for a globe of radius 1. */
export const millerY = (lat) => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * radians(lat)));

/** The part of the world the map shows: all longitudes, from south of Tierra del Fuego to the north of Greenland's coast. */
const SOUTH = -57;
const NORTH = 76;
const WIDTH = 2000;
const TOP = millerY(NORTH);
const BOTTOM = millerY(SOUTH);
const SCALE = WIDTH / (2 * Math.PI);
const HEIGHT = Math.round((TOP - BOTTOM) * SCALE);

/** What the page needs to lay the map out and to turn a click into a position. */
export const MAP_VIEW = { width: WIDTH, height: HEIGHT, top: TOP, bottom: BOTTOM };

/** The place of a position on the picture, in its units. */
export function project(lat, lon) {
  return [((lon + 180) / 360) * WIDTH, (TOP - millerY(lat)) * SCALE];
}

/** A part of the map as shares of its width and height, for a view that shows only this part. */
export function mapPart({ west, east, south, north }) {
  const [left, top] = project(north, west);
  const [right, bottom] = project(south, east);
  return { left: left / WIDTH, top: top / HEIGHT, width: (right - left) / WIDTH, height: (bottom - top) / HEIGHT };
}

/** Launches closer than this, in units of the picture, are one dot. */
const CELL = 1;
/**
 * The dots by the number of their launches: the smallest number of a class and the width of its dots in pixels of
 * the screen, whatever the size of the picture.
 */
const CLASSES = [
  { from: 1, size: 1.8 },
  { from: 2, size: 2.4 },
  { from: 4, size: 3.1 },
];

const number = (value) => String(Math.round(value * 10) / 10);

function landPath() {
  return LAND.rings
    .map((ring) => {
      const points = [];
      for (let index = 0; index < ring.length; index += 2) {
        const [x, y] = project(Math.max(-85, Math.min(85, ring[index + 1])), ring[index]);
        points.push(`${number(x)} ${number(y)}`);
      }
      return `M${points.join("L")}Z`;
    })
    .join("");
}

/** The dots of some launches: a list of `{ x, y, launches }`, one for each cell of the grid that holds a launch. */
export function mapDots(sites) {
  const cells = new Map();
  for (const { lat, lon } of sites) {
    if (lat < SOUTH || lat > NORTH) continue;
    const [x, y] = project(lat, lon);
    const key = `${Math.floor(x / CELL)} ${Math.floor(y / CELL)}`;
    cells.set(key, (cells.get(key) ?? 0) + 1);
  }
  return [...cells].map(([key, launches]) => {
    const [column, row] = key.split(" ").map(Number);
    return { x: (column + 0.5) * CELL, y: (row + 0.5) * CELL, launches };
  });
}

/**
 * The map as an SVG picture. Its colours follow the light or dark theme of the reader; the background is left to the
 * page.
 */
export function launchMap(sites) {
  const dots = mapDots(sites);
  const layers = CLASSES.map(({ from, size }, index) => {
    const below = CLASSES[index + 1]?.from ?? Infinity;
    const path = dots
      .filter(({ launches }) => launches >= from && launches < below)
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map(({ x, y }) => `M${x} ${y}h0`)
      .join("");
    return path && `<path class="d${index}" stroke-width="${size}" d="${path}"/>`;
  }).filter(Boolean);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}">
<style>
.land{fill:#e4dac4}
path[class^="d"]{fill:none;stroke:#cf431f;stroke-linecap:round;vector-effect:non-scaling-stroke}
.d0{stroke-opacity:.6}
.d1{stroke-opacity:.82}
@media (prefers-color-scheme:dark){
.land{fill:#1a3640}
path[class^="d"]{stroke:#ff7d52}
}
</style>
<path class="land" fill-rule="evenodd" d="${landPath()}"/>
${layers.join("\n")}
</svg>
`;
}
