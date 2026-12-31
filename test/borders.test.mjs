// The country of a position. The outlines are made up: two countries beside each other on the coast, a third one behind them, and an
// area without a country in the corner of the first. They meet at the edges of the files.

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

import { countryAt, countryFor, partOf } from "../site/contribute/borders.js";
import { COUNTRIES } from "../site/contribute/form.js";
import { areasOf, borderFiles } from "../src/build-borders.mjs";

const box = (west, south, east, north) => [[west, south], [east, south], [east, north], [west, north], [west, south]];
const feature = (code, ...rings) => ({ properties: { ISO_A2_EH: code }, geometry: { type: "Polygon", coordinates: rings } });
const UNITS = [
  feature("AT", box(18, 9, 20, 10)),
  // With a hole that is another area.
  feature("CH", box(20, 9, 22, 10), box(21, 9.4, 21.2, 9.6)),
  { properties: { ISO_A2_EH: "LI" }, geometry: { type: "MultiPolygon", coordinates: [[box(18, 10, 20, 11)], [box(20, 10, 22, 11)]] } },
  feature("-99", box(21, 9.4, 21.2, 9.6)),
  // On both sides of 180°.
  feature("FJ", box(179, 9, 180, 10)),
  feature("US", box(-180, 9, -179, 9.5)),
];
const FILES = borderFiles(areasOf({ features: UNITS }, { features: [feature("AT", box(18, 9, 18.5, 9.5))] }));
/** The answer in short, such as "AT" or "AT of AT CH". */
function answer(lat, lon) {
  const { country = "none", choices } = countryAt({ lat, lon }, FILES.get(partOf({ lat, lon })));
  return choices ? `${country} of ${[...choices].sort().join(" ")}` : country;
}

test("a file has a part of the world, and its name says which", () => {
  assert.deepEqual([[47, 11], [-0.1, -0.1], [90, 180], [-90, -180]].map(([lat, lon]) => partOf({ lat, lon })), ["n30e0.json", "s10w20.json", "n70e160.json", "s90w180.json"]);
  assert.deepEqual([...FILES.keys()].sort(), ["n10e0.json", "n10e160.json", "n10e20.json", "n10w180.json", "s10e0.json", "s10e160.json", "s10e20.json", "s10w180.json"]);
});

test("a place has the country around it, and a choice only within 3 km of another", () => {
  // A hundredth of a degree is 1.1 km here.
  assert.deepEqual([[9.7, 19], [9.7, 19.97], [9.7, 19.98], [9.7, 20.02], [9.7, 20.03]].map((at) => answer(...at)), ["AT", "AT", "AT of AT CH", "CH of AT CH", "CH"]);
  assert.equal(answer(9.99, 19.99), "AT of AT CH LI", "where three meet");
  assert.equal(answer(10.01, 20.01), "LI of AT CH LI", "from another file");
  assert.equal(answer(10.5, 20), "LI", "between two parts of one country is no border");
});

test("in an area without a country and up to 3 km around it there is none", () => {
  assert.deepEqual([[9.2, 18.2], [9.2, 18.52], [9.2, 18.53]].map((at) => answer(...at)), ["none", "none", "AT"], "marked as disputed");
  assert.deepEqual([[9.5, 21.1], [9.5, 21.22], [9.5, 21.23]].map((at) => answer(...at)), ["none", "none", "CH"], "without a code");
});

test("off the coast the nearest land counts, up to 20 km", () => {
  assert.deepEqual([[8.95, 19], [8.83, 19], [8.81, 19], [0, 30]].map((at) => answer(...at)), ["AT", "AT", "none", "none"]);
  assert.equal(answer(8.99, 19.99), "AT of AT CH", "at the end of a border");
  assert.equal(answer(8.95, 18.2), "none", "the coast of an area without a country");
});

test("the world goes on at 180 degrees", () => {
  assert.deepEqual([[9.2, 179.98], [9.2, -179.98], [9.7, -179.98]].map((at) => answer(...at)), ["FJ of FJ US", "US of FJ US", "FJ"]);
});

test("what a person says counts only where it is possible, and then what the place had", () => {
  const border = { country: "AT", choices: ["AT", "CH"] };
  assert.deepEqual([countryFor(border), countryFor(border, "CH"), countryFor(border, "LI", "CH"), countryFor(border, "LI", "LI")], ["AT", "CH", "CH", "AT"]);
  assert.deepEqual([countryFor({ country: "AT" }, "CH", "CH"), countryFor({}, "CH", "CH")], ["AT", undefined]);
});

test("the published files have codes that the form knows, and their own names", async () => {
  const folder = new URL("../site/contribute/borders/", import.meta.url);
  const names = await readdir(folder);
  const known = new Set(Array.from({ length: 180 / 20 }, (_, y) => Array.from({ length: 360 / 20 }, (_, x) => partOf({ lat: 20 * y - 90, lon: 20 * x - 180 }))).flat());
  assert.deepEqual(names.filter((name) => !known.has(name)), []);
  for (const name of names) {
    const part = JSON.parse(await readFile(new URL(name, folder), "utf8"));
    assert.ok(part.every(([code, ...rings]) => (code === null || COUNTRIES.includes(code)) && rings.length > 0), name);
  }
});
