// Makes the files of site/contribute/borders/, which site/contribute/borders.js reads, from two layers of Natural Earth 1:10m (public
// domain), https://github.com/nvkelso/natural-earth-vector/tree/master/geojson. Run by hand, when Natural Earth has a new version.
//
// Usage: node src/build-borders.mjs <ne_10m_admin_0_map_units.geojson> <ne_10m_admin_0_disputed_areas.geojson>
//
// Each file has a part of the world and a margin around it. The outlines are cut there and keep their form within FINE_KM. A coast without
// any other area in the part only tells that land is near, so COARSE_KM is enough for it.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { distanceKm, encodeRing, LAND_KM, partOf, TILE } from "../site/contribute/borders.js";
import { COUNTRIES } from "../site/contribute/form.js";

const OUTPUT = fileURLToPath(new URL("../site/contribute/borders/", import.meta.url));
const FINE_KM = 0.05;
const COARSE_KM = 1;
/** More than LAND_KM, so that nobody meets the edge of a file. */
const MARGIN = (1.1 * LAND_KM) / 111;

/** All areas as `{ code, rings }`; one that has no country has no code. */
export function areasOf(units, disputed) {
  const codeOf = ({ ISO_A2_EH: code }) => (COUNTRIES.includes(code) ? code : null);
  const areaOf = ({ geometry }, code) => ({ code, rings: (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates).flat() });
  return [...units.features.map((feature) => areaOf(feature, codeOf(feature.properties))), ...disputed.features.map((feature) => areaOf(feature, null))];
}

/** The part of a ring on one side of a line: `sign` 1 keeps what is above `limit`, -1 what is below (Sutherland-Hodgman). */
function cut(ring, axis, limit, sign) {
  const isIn = (point) => sign * (point[axis] - limit) >= 0;
  return ring.flatMap((point, index) => {
    const before = ring.at(index - 1);
    if (isIn(before) === isIn(point)) return isIn(point) ? [point] : [];
    const share = (limit - before[axis]) / (point[axis] - before[axis]);
    const crossing = before.map((value, at) => (at === axis ? limit : value + share * (point[at] - value)));
    return isIn(point) ? [crossing, point] : [crossing];
  });
}
const cutTo = (ring, { west, south, east, north }) => cut(cut(cut(cut(ring, 0, west, 1), 0, east, -1), 1, south, 1), 1, north, -1);

/** The closed ring with as few points as `tolerance` allows (Douglas-Peucker). A small island can become one point. */
function simplified(ring, tolerance) {
  const kept = new Set([0]);
  const open = [[0, ring.length]];
  while (open.length > 0) {
    const [from, to] = open.pop();
    let [far, at] = [tolerance, 0];
    for (let index = from + 1; index < to; index += 1) {
      const distance = distanceKm({ lon: ring[index][0], lat: ring[index][1] }, ring[from], ring[to % ring.length]);
      if (distance > far) [far, at] = [distance, index];
    }
    if (at === 0) continue;
    kept.add(at);
    open.push([from, at], [at, to]);
  }
  return ring.filter((_, index) => kept.has(index));
}

/** The files as a map from their names to `[code, ring, ring …]` for each area that they have. */
export function borderFiles(areas) {
  const boxed = areas.flatMap(({ code, rings }, area) =>
    // The last point repeats the first. At 180° the world goes on: what is on the other side is there once more.
    rings.flatMap((ring) => [-360, 0, 360].map((turn) => ring.slice(0, -1).map(([lon, lat]) => [lon + turn, lat]))).map((ring) => {
      const [xs, ys] = [0, 1].map((axis) => ring.map((point) => point[axis]));
      const [west, east, south, north] = [xs, ys].flatMap((values) => [Math.min(...values), Math.max(...values)]);
      return { area, code, ring, west, east, south, north };
    }));
  const files = new Map();
  for (let south = -90; south < 90; south += TILE) {
    for (let west = -180; west < 180; west += TILE) {
      const width = MARGIN / Math.max(0.05, Math.cos((Math.max(Math.abs(south), Math.abs(south + TILE)) * Math.PI) / 180));
      const box = { west: west - width, east: west + TILE + width, south: south - MARGIN, north: south + TILE + MARGIN };
      const found = boxed
        .filter((it) => it.west <= box.east && it.east >= box.west && it.south <= box.north && it.north >= box.south)
        .map(({ area, code, ring }) => ({ area, code, ring: cutTo(ring, box) }))
        .filter(({ ring }) => ring.length > 0);
      if (found.length === 0) continue;
      const tolerance = found.every(({ code }) => code !== null && code === found[0].code) ? COARSE_KM : FINE_KM;
      const parts = new Map();
      for (const { area, code, ring } of found) {
        if (!parts.has(area)) parts.set(area, [code]);
        parts.get(area).push(encodeRing(simplified(ring, tolerance)));
      }
      files.set(partOf({ lat: south, lon: west }), [...parts.values()]);
    }
  }
  return files;
}

async function main() {
  const inputs = process.argv.slice(2);
  if (inputs.length !== 2) throw new Error("Usage: node src/build-borders.mjs <map units> <disputed areas>");
  const [units, disputed] = await Promise.all(inputs.map(async (file) => JSON.parse(await readFile(file, "utf8"))));
  const files = borderFiles(areasOf(units, disputed));
  await rm(OUTPUT, { recursive: true, force: true });
  await mkdir(OUTPUT, { recursive: true });
  for (const [name, parts] of files) await writeFile(path.join(OUTPUT, name), `[\n${parts.map((part) => JSON.stringify(part)).join(",\n")}\n]\n`, "utf8");
  console.log(`${files.size} files in ${OUTPUT}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
