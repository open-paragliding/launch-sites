import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { checkData, minimumErrors } from "../src/check-data.mjs";
import { countryFile, formatJson, loadAdapter, readJson, SOURCES_DIR } from "../src/source.mjs";
import * as pge from "../src/sources/pge.mjs";
import { DATASET, LANDING, site, SOURCE } from "./sites.mjs";

const NUMBERS = { count: 0, added: 0, changed: 0, removed: 0 };

/** The number of different ids in the files that are given as lists. */
function countOf(files) {
  const sites = Object.values(files).filter(Array.isArray).flat();
  return new Set(sites.map(({ id }) => id)).size;
}

/** Checks a source folder with the given files in sites/; a text or bytes are written as they are. */
async function errorsOf(t, files, { dataset = DATASET, source = SOURCE, lastImport = {}, adapter = pge } = {}) {
  const parent = await mkdtemp(path.join(os.tmpdir(), "launch-sites-data-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const dir = path.join(parent, adapter.folder);
  await mkdir(path.join(dir, "sites"), { recursive: true });
  const importJson = { dataDate: DATASET.generatedAt, recordCount: countOf(files), launches: NUMBERS, landings: NUMBERS, ...lastImport };
  await writeFile(path.join(dir, "source.json"), formatJson(source));
  await writeFile(path.join(dir, "import.json"), formatJson(importJson));
  if (dataset) await writeFile(path.join(dir, "dataset.json"), formatJson(dataset));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(dir, "sites", name), Array.isArray(content) ? formatJson(content) : content);
  }
  return (await checkData(dir, adapter)).errors;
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
    "sites/at.json: site 9 is not in the order of the ids",
    "sites/de.json: site 10 is also in sites/at.json",
    "sites/de.json: site 11 belongs in at.json",
  ]);
});

test("another formatting, broken JSON and an empty file are found", async (t) => {
  const files = { "at.json": JSON.stringify([site("1", 47, 11)]), "de.json": "[", "fr.json": [] };
  const errors = await errorsOf(t, files, { lastImport: { recordCount: 1 } });
  assert.equal(errors.length, 3);
  assert.equal(errors[0], "sites/at.json is not in the canonical formatting");
  assert.match(errors[1], /^sites\/de\.json is not valid JSON/u);
  assert.equal(errors[2], "sites/fr.json is not a list of sites");
});

test("invalid UTF-8 is found", async (t) => {
  const bytes = Buffer.from(formatJson([site("1", 47, 11, { name: "#" })]));
  bytes[bytes.indexOf("#")] = 0xfc;
  const errors = await errorsOf(t, { "at.json": bytes }, { lastImport: { recordCount: 1 } });
  assert.deepEqual(errors, ["sites/at.json is not in the canonical formatting"]);
});

test("the metadata files are checked", async (t) => {
  const files = { "at.json": [site("1", 47, 11)] };
  assert.deepEqual(await errorsOf(t, files, { dataset: { ...DATASET, license: "", generatedAt: "today" } }), [
    'dataset.json has an invalid license: ""',
    'dataset.json has an invalid generatedAt: "today"',
    "import.json and dataset.json have different dates",
  ]);
  const { maxRemoved: _maxRemoved, ...landings } = SOURCE.limits.landings;
  const source = { ...SOURCE, limits: { ...SOURCE.limits, landings }, fetch: { ...SOURCE.fetch, schedule: "daily" } };
  assert.deepEqual(await errorsOf(t, files, { source, lastImport: { recordCount: 2 } }), [
    'source.json fetch has an invalid schedule: "daily"',
    "source.json limits of landings misses maxRemoved",
    "import.json says 2 records, but there are 1",
  ]);
});

test("no import may bring fewer launches or landing places than the build accepts", async () => {
  const config = await readJson(path.join(SOURCES_DIR, "..", "sets.json"));
  const sources = await Promise.all(
    config.sources.map(async ({ key }) => readJson(path.join(SOURCES_DIR, (await loadAdapter(key)).folder, "source.json"))),
  );
  assert.deepEqual(minimumErrors(config, sources), []);

  const low = { sources: [{ key: "pge", minLaunches: 4, minLandings: 1 }] };
  assert.deepEqual(minimumErrors(low, [SOURCE]), [
    "pge: the import accepts 3 launches, the build only 4",
    "pge: the import accepts 0 landings, the build only 1",
  ]);
});

test("a source of another form is checked by its adapter", async (t) => {
  const adapter = {
    key: "test",
    folder: "test",
    fileOf: ({ area }) => `${area}.json`,
    position: ({ lat, lon }) => ({ latitude: lat, longitude: lon }),
    checkRecord: ({ name }) => (name === "" ? ["has no name"] : []),
  };
  const place = (id, changes) => ({ id, area: "n40", lat: 47, lon: 11, name: "Hill", ...changes });
  const files = { "n40.json": [place("n1"), place("n2", { name: "" }), place("n3", { lat: 91 }), place("w 4")] };
  const errors = await errorsOf(t, files, { adapter, dataset: null, source: { ...SOURCE, key: "test" } });
  assert.deepEqual(errors, [
    "sites/n40.json: site n2 has no name",
    "sites/n40.json: site n3 has no valid position",
    "sites/n40.json: site w 4 has an id with other signs than letters, digits, _ . -",
  ]);
});
