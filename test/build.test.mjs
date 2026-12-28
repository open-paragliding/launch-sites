import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildFiles, writeFiles } from "../src/build.mjs";
import { checkFormat1 } from "../src/check-build.mjs";
import { DATASET, LANDING, site } from "./sites.mjs";

const SITES = [
  site("9", 46.7, 7.75, { name: "  Lake\tside\nhill ", countryCode: "CH" }),
  site("10", 46.9, 7.8, { landing: LANDING }),
  site("11", 48, 8),
  site("12", 90, 180, { name: " ", countryCode: "" }),
  site("13", -90, -180, { countryCode: "" }),
];

async function builtFolder(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-build-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = buildFiles({ dataset: DATASET, sites: SITES });
  await writeFiles(dir, files);
  return { dir, files };
}

test("sites get into tiles of two degrees, the pole and longitude 180 into the last one", () => {
  const files = buildFiles({ dataset: DATASET, sites: SITES });
  const ids = [...files]
    .filter(([file]) => file.startsWith("tiles/"))
    .map(([file, text]) => [file, JSON.parse(text).features.map((feature) => feature.id)]);
  assert.deepEqual(ids, [
    ["tiles/0/0.json", ["13"]],
    ["tiles/68/93.json", ["10", "9"]],
    ["tiles/69/94.json", ["11"]],
    ["tiles/89/179.json", ["12"]],
  ]);
});

test("a tile keeps every field of a site", () => {
  const files = buildFiles({ dataset: DATASET, sites: SITES });
  const { id, latitude, longitude, ...properties } = SITES[1];
  const [feature] = JSON.parse(files.get("tiles/68/93.json")).features;
  assert.deepEqual(feature, { id, geometry: { coordinates: [longitude, latitude] }, properties });
});

test("the name index has the source, the licence and one row per site with a name", () => {
  const files = buildFiles({ dataset: DATASET, sites: SITES });
  assert.equal(
    files.get("names.tsv"),
    "#launch-site-names\t1\n#source\tTest source\n#license\tCC BY-SA 3.0\n" +
      "#columns\tid\tlatitude\tlongitude\tcountry\tname\n" +
      "13\t-90\t-180\t\tTest hill\n" +
      "10\t46.9\t7.8\tat\tTest hill\n" +
      "9\t46.7\t7.75\tch\tLake side hill\n" +
      "11\t48\t8\tat\tTest hill\n",
  );
});

test("the order of the input does not change the built files, and the manifest takes its date from the data", () => {
  const files = buildFiles({ dataset: DATASET, sites: SITES });
  assert.deepEqual([...buildFiles({ dataset: DATASET, sites: SITES.toReversed() })], [...files]);
  assert.equal(JSON.parse(files.get("manifest.json")).generatedAt, DATASET.generatedAt);
});

test("a fresh build passes the check, and a second build leaves no old tile", async (t) => {
  const { dir, files } = await builtFolder(t);
  assert.deepEqual((await checkFormat1(dir, 5)).errors, []);

  await mkdir(path.join(dir, "tiles", "1"));
  await writeFile(path.join(dir, "tiles", "1", "1.json"), "{}");
  assert.deepEqual((await checkFormat1(dir, 5)).errors, ["tiles/1/1.json is not in the manifest"]);

  await writeFiles(dir, files);
  assert.deepEqual((await checkFormat1(dir, 5)).errors, []);
});

test("too few sites fail the check", async (t) => {
  const { dir } = await builtFolder(t);
  assert.deepEqual((await checkFormat1(dir, 6)).errors, ["tiles: the count 5 is below the minimum of 6"]);
});

test("a changed tile, a missing tile and a changed name index fail the check", async (t) => {
  const { dir, files } = await builtFolder(t);
  const tile = "tiles/68/93.json";
  await writeFile(path.join(dir, tile), files.get(tile).replace("1220", "1221"));
  assert.deepEqual((await checkFormat1(dir, 5)).errors, [`${tile} has another sha256 than the manifest says`]);

  await rm(path.join(dir, tile));
  assert.match((await checkFormat1(dir, 5)).errors[0], /^tiles\/68\/93\.json is missing or unreadable/u);

  await writeFiles(dir, files);
  await writeFile(path.join(dir, "names.tsv"), files.get("names.tsv").replace("CC BY-SA 3.0", ""));
  assert.deepEqual((await checkFormat1(dir, 5)).errors, ["names.tsv differs from the index built from the tiles"]);
});

test("a site in two tiles and a site outside its tile fail the check", async (t) => {
  const { dir } = await builtFolder(t);
  const files = buildFiles({ dataset: DATASET, sites: [...SITES, site("9", 10.5, 20.5)] });
  await writeFiles(dir, files);
  assert.deepEqual((await checkFormat1(dir, 5)).errors, ["tiles/68/93.json: site 9 is also in tiles/50/100.json"]);

  const manifest = JSON.parse(files.get("manifest.json"));
  manifest.tiles.find((tile) => tile.path === "tiles/50/100.json").north = 10.2;
  await writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  assert.ok((await checkFormat1(dir, 5)).errors.includes("tiles/50/100.json: site 9 lies outside the tile"));
});
