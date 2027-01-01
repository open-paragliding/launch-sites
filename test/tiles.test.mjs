import { test } from "node:test";
import assert from "node:assert/strict";

import { buildNames } from "../src/formats/v2.mjs";
import { buildTiles } from "../src/tiles.mjs";

const SITES = [
  { id: "pge:9", lat: 46.7, lon: 7.75, name: "  Lake\tside\nhill ", country: "ch" },
  { id: "pge:11", lat: 48, lon: 8, name: "Test hill", country: "at" },
  { id: "pge:12", lat: 90, lon: 180, name: " " },
  { id: "pge:13", lat: -90, lon: -180, name: "Test hill" },
];

const tilesOf = (sites) =>
  buildTiles(sites, {
    positionOf: ({ lat, lon }) => [lon, lat],
    compare: (a, b) => (a.id < b.id ? -1 : 1),
    textOf: (list) => JSON.stringify(list.map(({ id }) => id)),
    folder: "launches",
    moreOf: () => ({}),
  });

test("sites get into tiles of two degrees, the pole and longitude 180 into the last one, in any order of the input", () => {
  const { files } = tilesOf(SITES);
  assert.deepEqual([...files], [
    ["launches/0/0.json", '["pge:13"]'],
    ["launches/68/93.json", '["pge:9"]'],
    ["launches/69/94.json", '["pge:11"]'],
    ["launches/89/179.json", '["pge:12"]'],
  ]);
  assert.deepEqual([...tilesOf(SITES.toReversed()).files], [...files]);
});

test("the name index has the source, the licence and one line for each site with a name", () => {
  const { text, entry } = buildNames("launches", SITES, { sources: [{ name: "Test source" }], licences: [{ name: "CC BY-SA 3.0" }] });
  assert.equal(
    text,
    "#launch-site-names\t1\n#source\tTest source\n#license\tCC BY-SA 3.0\n#columns\tid\tlatitude\tlongitude\tcountry\tname\n" +
      "pge:9\t46.7\t7.75\tch\tLake side hill\npge:11\t48\t8\tat\tTest hill\npge:13\t-90\t-180\t\tTest hill\n",
  );
  assert.equal(entry.entryCount, 3);
});
