import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { checkData } from "../src/check-data.mjs";
import { countryFile, formatJson } from "../src/source.mjs";
import { DATASET, LANDING, site } from "./sites.mjs";

/** Checks a source folder with the given files in sites/; a text is written as it is. */
async function errorsOf(t, files, dataset = DATASET) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-data-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, "sites"));
  await writeFile(path.join(dir, "dataset.json"), formatJson(dataset));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(dir, "sites", name), typeof content === "string" ? content : formatJson(content));
  }
  return (await checkData(dir)).errors;
}

test("the country code names the file, in lower case, and a code that is not two letters gives no-country.json", () => {
  assert.equal(countryFile({ countryCode: "at" }), "at.json");
  assert.equal(countryFile({ countryCode: "CA" }), "ca.json");
  assert.equal(countryFile({ countryCode: "" }), "no-country.json");
  assert.equal(countryFile({ countryCode: "c " }), "no-country.json");
});

test("sound data has no errors", async (t) => {
  const errors = await errorsOf(t, {
    "at.json": [site("9", 47, 11), site("10", 47.5, 11.5, { landing: LANDING })],
    "no-country.json": [site("7", -90, 180, { countryCode: "" })],
  });
  assert.deepEqual(errors, []);
});

test("wrong fields and values are named", async (t) => {
  const { name: _name, ...withoutName } = site("4", 47, 11);
  const { id, latitude, ...rest } = site("5", 47, 11);
  const errors = await errorsOf(t, {
    "at.json": [
      site("1", 90.1, 11),
      site("2", 47, "11"),
      site("3", 47, 11, { S: "3", extra: "" }),
      withoutName,
      { latitude, id, ...rest },
      site("6", 47, 11, { pge_site_id: "66" }),
      site("7", 47, 11, { landing: { ...LANDING, landing_altitude: "" } }),
    ],
  });
  assert.deepEqual(errors, [
    "sites/at.json: site 1 has an invalid latitude: 90.1",
    'sites/at.json: site 2 has an invalid longitude: "11"',
    "sites/at.json: site 3 has unknown fields: extra",
    'sites/at.json: site 3 has an invalid S: "3"',
    "sites/at.json: site 4 misses name",
    "sites/at.json: site 5 has its fields in another order",
    "sites/at.json: site 6 has an id that differs from pge_site_id",
    'sites/at.json: site 7 landing has an invalid landing_altitude: ""',
  ]);
});

test("a wrong file, a repeated number and a wrong order are found", async (t) => {
  const errors = await errorsOf(t, {
    "at.json": [site("10", 47, 11), site("9", 47, 11)],
    "de.json": [site("10", 47, 11, { countryCode: "de" }), site("11", 47, 11)],
  });
  assert.deepEqual(errors, [
    "sites/at.json: site 9 is not in the order of the site numbers",
    "sites/de.json: site 10 is also in sites/at.json",
    "sites/de.json: site 11 belongs in at.json",
  ]);
});

test("another formatting, broken JSON and an empty file are found", async (t) => {
  const errors = await errorsOf(t, {
    "at.json": JSON.stringify([site("1", 47, 11)]),
    "de.json": "[",
    "fr.json": [],
  });
  assert.equal(errors.length, 3);
  assert.equal(errors[0], "sites/at.json is not in the canonical formatting");
  assert.match(errors[1], /^sites\/de\.json is not valid JSON/u);
  assert.equal(errors[2], "sites/fr.json is not a list of sites");
});

test("dataset.json is checked", async (t) => {
  const errors = await errorsOf(t, { "at.json": [site("1", 47, 11)] }, { ...DATASET, license: "", generatedAt: "today" });
  assert.deepEqual(errors, ['dataset.json has an invalid license: ""', 'dataset.json has an invalid generatedAt: "today"']);
});
