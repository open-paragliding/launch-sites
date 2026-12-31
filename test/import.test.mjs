import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { textHashOf } from "../src/corrections.mjs";
import { importSource } from "../src/import.mjs";
import { readingList } from "../src/reading-list.mjs";
import { formatJson, readSource, SOURCES_DIR } from "../src/source.mjs";
import * as pge from "../src/sources/pge.mjs";
import { DATASET, geoJson, LANDING, site, SOURCE } from "./sites.mjs";

const SITES = [site("9", 47, 11), site("10", 47.5, 11.5), site("11", 46, 7, { countryCode: "ch" }), site("12", 47, 12)];
/** The change of latitude for a move by `km`. */
const degrees = (km) => km / 111.195;
const daysLater = (days) => new Date(Date.parse(DATASET.generatedAt) + days * 24 * 60 * 60 * 1000);

async function temporaryDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-import-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** The files of a folder as texts by their paths. */
async function contentOf(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath ?? entry.path, entry.name));
  return new Map(await Promise.all(files.sort().map(async (file) => [path.relative(dir, file), await readFile(file, "utf8")])));
}

/** A source folder with SITES. */
async function sourceDir(t, source = SOURCE) {
  const dir = await temporaryDir(t);
  await writeFile(path.join(dir, "source.json"), formatJson(source));
  await writeFile(path.join(dir, "dataset.json"), formatJson(DATASET));
  await importSource({ dir, adapter: pge, answer: { raw: geoJson(SITES), date: new Date(DATASET.generatedAt) } });
  return dir;
}

function importSites(dir, sites, days = 7) {
  return importSource({ dir, adapter: pge, answer: { raw: geoJson(sites), date: daysLater(days) } });
}

/** SITES with changes by the id of a site. */
const changedSites = (changes) => SITES.map((it) => ({ ...it, ...changes[it.id] }));

test("the stored sites of ParaglidingEarth come back unchanged from an answer with them", async (t) => {
  const dir = await temporaryDir(t);
  await cp(path.join(SOURCES_DIR, "paraglidingearth"), dir, { recursive: true });
  const before = await contentOf(dir);
  const { dataset, sites } = await readSource(dir);
  const raw = geoJson(sites.toReversed().map((it) => ({ ...it, new_field: "not stored" })));

  const { outcome } = await importSource({ dir, adapter: pge, answer: { raw, date: new Date(dataset.generatedAt) } });
  assert.equal(outcome, "no-change");
  // Also when everything is written anew.
  await rm(path.join(dir, "sites"), { recursive: true });
  await importSource({ dir, adapter: pge, answer: { raw, date: new Date(dataset.generatedAt) } });
  const after = await contentOf(dir);
  before.delete("import.json");
  after.delete("import.json");
  assert.deepEqual(after, before);
});

test("the answer is parsed into the stored form", () => {
  const raw = JSON.parse(geoJson([site("5", 47, 11, { name: "Ã–tz", landing: { ...LANDING, extra: 1 } }), site("5", 1, 1)]));
  raw.features.push({ geometry: null, properties: {} }, null);
  assert.deepEqual(pge.parse(JSON.stringify(raw)), [site("5", 47, 11, { name: "Ötz", landing: LANDING })]);
  assert.throws(() => pge.parse('{"error":"busy"}'), /not a GeoJSON/u);
});

test("a change within the limits is written with its date and counts", async (t) => {
  const dir = await sourceDir(t);
  const sites = changedSites({ 9: { name: "New name" } }).filter(({ id }) => id !== "11");
  const result = await importSites(dir, [...sites, site("13", 47, 13)]);

  assert.equal(result.outcome, "within-limits");
  assert.match(result.summary, /4 launches and 0 landing places in 4 records/u);
  assert.match(result.summary, /\| Added \| 1 \| 13 \|\n\| Removed \| 1 \| 11 \|\n\| Changed \| 1 \| 9 \|/u);
  assert.doesNotMatch(result.summary, /New name/u);
  const files = await contentOf(dir);
  assert.deepEqual([...files.keys()], ["dataset.json", "import.json", "sites/at.json", "source.json"]);
  const dataDate = daysLater(7).toISOString();
  assert.deepEqual(JSON.parse(files.get("import.json")), {
    dataDate,
    recordCount: 4,
    launches: { count: 4, added: 1, changed: 1, removed: 1 },
    landings: { count: 0, added: 0, changed: 0, removed: 0 },
  });
  assert.equal(files.get("dataset.json"), formatJson({ ...DATASET, generatedAt: dataDate }));
  assert.deepEqual(JSON.parse(files.get("sites/at.json")).map(({ id }) => id), ["9", "10", "12", "13"]);
});

test("the list for people has new and changed texts with words such as closed, without contacts, and holds nothing up", async (t) => {
  const dir = await sourceDir(t);
  const old = { flight_rules: "Closed since 2020", comments: "Fine" };
  await importSites(dir, changedSites({ 9: old, 10: old }), 7);
  const long = `${"a ".repeat(100)}`;
  const sites = changedSites({
    9: { ...old, going_there: "New road" },
    10: { ...old, comments: `${long}terrain FERMÉ, call +43 660 0100100 or a@example.org ${long}`, weather: "La ferme, disclosed" },
  });
  const { outcome, reading } = await importSites(dir, [...sites, site("13", 47, 13, { name: "Hill (gesperrt)", landing: { ...LANDING, landing_description: "Prohibido" } })], 14);
  assert.equal(outcome, "within-limits");
  const lines = reading.split("\n").filter((line) => line.startsWith("- "));
  assert.equal(lines.length, 3, lines.join("\n"));
  assert.match(lines[0], /^- \[pge:10\]\(http:\/\/www\.paraglidingearth\.com\/\?site=10\) comments: `…[a ]+terrain FERMÉ, call \[[a-z ,]*removed[^`]*…`$/u);
  assert.match(lines[1], /^- \[pge:13\]\S+ name: `Hill \(gesperrt\)`$/u);
  assert.match(lines[2], /^- \[pge:landing-13\]\S+ description: `Prohibido`$/u);
  assert.doesNotMatch(reading, /0100100|a@example/u);

  const many = Array.from({ length: 60 }, (_, index) => site(String(100 + index), 47, 13, { flight_rules: "Vietato" }));
  const { reading: long60 } = await importSites(dir, [...sites, ...many], 21);
  assert.equal(long60.match(/`Vietato`/gu).length, 50);
  assert.match(long60, /\n- Also: \[pge:150\]\(http:\/\/www\.paraglidingearth\.com\/\?site=150\), \[pge:151\][^]*, \[pge:159\]\([^)]*\)$/u);
});

const listOf = (text, key = "pge", url = "https://example.org/") => {
  const launch = { id: `${key}:1`, links: [{ source: key, url }], texts: { rules: [{ source: key, lang: "und", text }] } };
  return readingList({ launches: [], landings: [] }, { launches: [launch], landings: [] }, [], key);
};

test("a link comes from the number of the record, never from an address in the data", () => {
  const url = "https://example.org/?site=99&phone=2025550100)@invented";
  assert.match(listOf("Closed", "pge", url), /\n- \[pge:1\]\(http:\/\/www\.paraglidingearth\.com\/\?site=1\) rules: `Closed`$/u);
  assert.match(listOf("Closed", "ffvl", url), /\n- \[ffvl:1\]\(https:\/\/federation\.ffvl\.fr\/terrain\/1\) rules: `Closed`$/u);
  assert.match(listOf("Closed", "hpgt", url), /\n- hpgt:1 rules: `Closed`$/u);
  const node = { launches: [{ id: "osm:n12", name: "Closed" }], landings: [] };
  assert.match(readingList({ launches: [], landings: [] }, node, [], "osm"), /\n- \[osm:n12\]\(https:\/\/www\.openstreetmap\.org\/node\/12\) name: `Closed`$/u);
});

test("the list has the state of a correction as the reports have it, and only when this import has changed something", () => {
  const sitesOf = (text, status) => ({ launches: [{ id: "ffvl:1", lat: 47, lon: 11, status, texts: { rules: [{ source: "ffvl", lang: "fr", text }] } }], landings: [] });
  const old = sitesOf("Chasse en mai", "open");
  const mark = { id: "ffvl:1", field: "status", was: "open", value: "restricted", reason: "x", date: "2026-08-15", textHash: textHashOf(old.launches[0]) };
  const stateOf = (before, after, told) => /status: (.+)$/u.exec(readingList(before, after, [mark], "ffvl", told))?.[1];
  const changed = sitesOf("Chasse en juin", "open");
  assert.equal(stateOf(old, old), undefined);
  assert.equal(stateOf(old, changed), "still counts, but the text has changed: read it again");
  assert.equal(stateOf(changed, changed, ["ffvl:1"]), undefined);
  // Nobody was told: the mark came after the import that has changed the text.
  assert.match(stateOf(changed, changed), /^still counts/u);
  assert.match(stateOf(changed, sitesOf("Chasse", "open")), /^still counts/u);
  // Words that move from one field to another are a change too.
  const named = (name, texts) => ({ launches: [{ ...old.launches[0], name, texts }], landings: [] });
  const rules = [{ source: "ffvl", lang: "fr", text: "May" }];
  assert.match(stateOf(named("Hill,rules,May", {}), named("Hill", { rules })), /^still counts/u);
  // The text and the status at once: the correction is not applied.
  assert.equal(stateOf(old, sitesOf("Chasse en juin", "closed")), "the source has changed the value");
  assert.equal(stateOf(old, { launches: [], landings: [] }), "the source no longer has this launch");
});

test("a contact that only the joined white space of the list shows, or in other signs, is removed", () => {
  for (const text of ["Closed Call\n\n\n\n1234567", "Closed ＋４３\n\n\n\n\n６６０ ０１００１００"]) {
    const list = listOf(text);
    assert.match(list, /Closed[^`]*removed/u);
    assert.doesNotMatch(list, /1234567|660|６６０/u);
  }
});

for (const [limit, sites, reason] of [
  ["min", SITES.slice(0, 2), /^2 launches, the minimum is 3$/u],
  ["maxRemoved", SITES.slice(0, 2), /^2 launches removed, the limit is 1$/u],
  ["maxAdded", [...SITES, site("13", 47, 13), site("14", 47, 13)], /^2 launches added, the limit is 1$/u],
  ["maxChanged", changedSites({ 9: { N: "2" }, 10: { N: "2" }, 11: { N: "2" } }), /^3 launches changed, the limit is 2$/u],
  [
    "maxMovedOver1Km",
    changedSites({ 9: { latitude: 47 + degrees(1.1) }, 10: { latitude: 47.5 + degrees(1.1) } }),
    /^2 launches moved more than 1 km, the limit is 1$/u,
  ],
  ["a move over 5 km", changedSites({ 9: { latitude: 47 + degrees(5.1) } }), /^1 launches moved more than 5 km/u],
]) {
  test(`outside the limits: ${limit}`, async (t) => {
    const dir = await sourceDir(t);
    const { outcome, reasons, summary } = await importSites(dir, sites);
    assert.equal(outcome, "outside-limits");
    const reached = reasons.filter((it) => reason.test(it));
    assert.equal(reached.length, 1, reasons.join("; "));
    assert.ok(summary.includes(reached[0]));
    assert.equal(JSON.parse(await readFile(path.join(dir, "import.json"), "utf8")).recordCount, sites.length);
  });
}

test("launches and landing places in the same records are counted and limited apart", async (t) => {
  const dir = await sourceDir(t);
  const { summary, reasons } = await importSites(dir, changedSites({ 9: { landing: LANDING }, 10: { landing: LANDING } }));
  assert.deepEqual(reasons, ["2 landing places added, the limit is 1"]);
  assert.match(summary, /\| Added \| 2 \| landing-10, landing-9 \|/u);

  const moved = { ...LANDING, landing_lat: "47.2" };
  const next = await importSites(dir, changedSites({ 9: { landing: moved }, 10: { landing: LANDING } }), 14);
  assert.deepEqual(next.reasons, ["1 landing places moved more than 5 km: the source may have reused a number"]);
  assert.equal(JSON.parse(await readFile(path.join(dir, "import.json"), "utf8")).launches.changed, 0);
});

test("changes that only the snapshot of Cloudbase Predictor shows have a limit too", async (t) => {
  const dir = await sourceDir(t);
  const two = await importSites(dir, changedSites({ 9: { place: "" }, 10: { place: "" } }));
  assert.equal(two.outcome, "outside-limits");
  assert.deepEqual(two.reasons, ["2 records with other changes, the limit is 1"]);
  assert.equal((await importSites(dir, changedSites({ 9: { place: "" } }), 14)).outcome, "within-limits");
});

test("a change up to each limit is within the limits", async (t) => {
  const dir = await sourceDir(t);
  const moved = changedSites({ 9: { latitude: 47 + degrees(4.9) }, 10: { latitude: 47.5 + degrees(0.9) } });
  assert.equal((await importSites(dir, [...moved.slice(0, 3), site("13", 47, 13)])).outcome, "within-limits");
});

test("the first import waits for a person", async (t) => {
  const dir = await temporaryDir(t);
  await writeFile(path.join(dir, "source.json"), formatJson({ ...SOURCE, limits: { ...SOURCE.limits, launches: { ...SOURCE.limits.launches, maxAdded: 99 } } }));
  const { outcome, reasons } = await importSites(dir, SITES);
  assert.equal(outcome, "outside-limits");
  assert.deepEqual(reasons, ["the first import of this source"]);
});

test("the same data writes nothing, until its date is older than half of staleAfterDays", async (t) => {
  const dir = await sourceDir(t);
  const before = await contentOf(dir);
  assert.equal((await importSites(dir, SITES, 9)).outcome, "no-change");
  assert.deepEqual(await contentOf(dir), before);

  assert.equal((await importSites(dir, SITES, 11)).outcome, "within-limits");
  const after = await contentOf(dir);
  assert.equal(JSON.parse(after.get("import.json")).dataDate, daysLater(11).toISOString());
  assert.equal(after.get("sites/at.json"), before.get("sites/at.json"));
});

test("nothing is written when the answer fails a check", async (t) => {
  const dir = await sourceDir(t);
  const before = await contentOf(dir);
  const { weather: _weather, ...withoutWeather } = site("13", 47, 13);
  await assert.rejects(importSites(dir, [...SITES, withoutWeather]), /site "13" misses weather/u);
  await assert.rejects(importSites(dir, [...SITES, site("0", 47, 13)]), /site "0" has an invalid id/u);
  await assert.rejects(importSites(dir, []), /no sites/u);
  await assert.rejects(importSites(dir, SITES.slice(1), -1), /older than the stored data/u);
  await assert.rejects(importSource({ dir, adapter: pge, answer: { raw: "<html>", date: daysLater(7) } }));
  assert.deepEqual(await contentOf(dir), before);
});

test("the source is asked once, with our name; without an answer nothing is written", async (t) => {
  const dir = await sourceDir(t);
  const before = await contentOf(dir);
  const requests = [];
  const answers = [new Response("busy", { status: 503 }), new Response(geoJson(SITES.slice(1)))];
  const fetch = async (url, { headers }) => {
    requests.push(headers["User-Agent"]);
    return answers[requests.length - 1];
  };
  const ask = () => importSource({ dir, adapter: pge, fetch, now: daysLater(7) });

  const { outcome, error } = await ask();
  assert.equal(outcome, "unreachable");
  assert.match(error.message, /503/u);
  assert.deepEqual(await contentOf(dir), before);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /github\.com\/CloudbasePredictor\/launch-sites/u);

  assert.equal((await ask()).outcome, "within-limits");
});

test("a paused source is not asked", async (t) => {
  const dir = await sourceDir(t, { ...SOURCE, fetch: { ...SOURCE.fetch, schedule: "paused" } });
  const fetch = () => assert.fail("a request was sent");
  await assert.rejects(importSource({ dir, adapter: pge, fetch }), /paused/u);
});
