import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildFiles, writeFiles } from "../src/formats/v1.mjs";
import { DATASET, LANDING, site } from "./sites.mjs";

const SITES = [
  site("9", 46.7, 7.75, { name: "  Lake\tside\nhill ", countryCode: "CH" }),
  site("10", 46.9, 7.8, { landing: LANDING }),
  site("11", 48, 8),
  site("12", 90, 180, { name: " ", countryCode: "" }),
  site("13", -90, -180, { countryCode: "" }),
];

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

test("the manifest describes every file, and a second build leaves no old tile", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-build-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = buildFiles({ dataset: DATASET, sites: SITES });
  await writeFiles(dir, files);
  const { siteCount, tiles, nameIndex } = JSON.parse(files.get("manifest.json"));
  assert.equal(siteCount, SITES.length);
  assert.deepEqual([...tiles.map((tile) => tile.path), nameIndex.path, "manifest.json"].sort(), [...files.keys()].sort());
  for (const { path: file, bytes, sha256 } of [...tiles, nameIndex]) {
    const content = await readFile(path.join(dir, file));
    assert.deepEqual([content.length, createHash("sha256").update(content).digest("hex")], [bytes, sha256]);
  }

  await mkdir(path.join(dir, "tiles", "1"));
  await writeFile(path.join(dir, "tiles", "1", "1.json"), "{}");
  await writeFiles(dir, files);
  await assert.rejects(access(path.join(dir, "tiles", "1")));
});
