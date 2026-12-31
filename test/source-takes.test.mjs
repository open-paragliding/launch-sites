// What happens when a source changes a record that people have corrected, removed or contributed here.

import assert from "node:assert/strict";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { textKey } from "../site/contribute/form.js";
import { buildSite, writeSite } from "../src/build-site.mjs";
import { checkSite } from "../src/check-build.mjs";
import { textHashErrors } from "../src/check-data.mjs";
import { planContribution } from "../src/contribution.mjs";
import { applyCorrections, correctionErrors, correctionsFileErrors, placeHashOf, readCorrections, splitTaken, textHashOf } from "../src/corrections.mjs";
import { importSource } from "../src/import.mjs";
import { LANGUAGE_FILES } from "../src/languages.mjs";
import { joinTexts } from "../src/merge.mjs";
import { launchErrors } from "../src/model.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { readTranslations } from "../src/translations.mjs";
import { renewTextHashes } from "../src/renew-text-hashes.mjs";
import { formatJson, readJson } from "../src/source.mjs";
import { checkTextFiles, idInLanguage, idOfWords } from "../src/text-files.mjs";
import * as own from "../src/sources/own.mjs";
import * as pge from "../src/sources/pge.mjs";
import { DATASET, geoJson, issueBody, repository, site } from "./sites.mjs";

const PGE_FILE = "sources/paraglidingearth/sites/at.json";
const ORIGIN = { reason: "seen there", date: "2026-08-15", issue: 7 };
const ALTITUDE = { id: "pge:1", field: "elevation", was: 1220, value: 1300, ...ORIGIN };
const HILL = site("1", 47, 11);
const sourceText = (text, source = "pge", lang = "und") => ({ source, lang, text });

/** Imports the sites of ParaglidingEarth into the repository. */
const importSites = (root, sites, days) =>
  importSource({
    root,
    dir: path.join(root, "sources/paraglidingearth"),
    adapter: pge,
    answer: { raw: geoJson(sites), date: new Date(Date.parse(DATASET.generatedAt) + days * 86_400_000) },
  });
async function writeText(root, file, text) {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
}
const writeCorrections = (root, entries) => writeText(root, "corrections/pge.json", formatJson(entries));
const fieldsLeft = async (root) => (await readCorrections(root, "pge")).map(({ field, gone }) => (gone ? "gone" : field));
const launchesOf = async (root, id = "pge") => makeSets(await readSources(root)).find((set) => set.id === id).launches;
const hashErrors = async (root) => textHashErrors((await readSources(root)).sources);

test("a correction that the source has taken over goes with the import, and does not count again when the old value returns", async (t) => {
  const name = { id: "pge:1", field: "name", was: "Test hill", value: "Right hill", ...ORIGIN };
  const root = await repository(t, { [PGE_FILE]: [HILL], "corrections/pge.json": [name, ALTITUDE] });
  const first = await importSites(root, [{ ...HILL, takeoff_altitude: "1300" }], 7);
  assert.deepEqual(await fieldsLeft(root), ["name"]);
  assert.match(first.summary, /\nCorrections removed, because the source has their value now: 1 \(1 elevation\)\n/u);
  assert.equal(first.reading, "");
  assert.deepEqual(correctionsFileErrors(await readFile(path.join(root, "corrections/pge.json"), "utf8"), "pge"), []);

  const back = await importSites(root, [HILL], 14);
  assert.doesNotMatch(back.summary, /Corrections removed/u);
  assert.equal(back.reading, "");
  assert.equal((await launchesOf(root))[0].elevation, 1220);

  // Without a correction there is no file: the check refuses an empty list.
  await importSites(root, [{ ...HILL, name: "Right hill" }], 21);
  await assert.rejects(access(path.join(root, "corrections/pge.json")), { code: "ENOENT" });
  assert.equal((await launchesOf(root))[0].name, "Right hill");
});

test("a correction stays when the source has written something else or has lost the record; it is told when it counts again", async (t) => {
  for (const [sites, state] of [
    [[{ ...HILL, takeoff_altitude: "1310" }], /elevation: the source has changed the value/u],
    [[site("2", 48, 11)], /elevation: the source no longer has this launch/u],
  ]) {
    const root = await repository(t, { [PGE_FILE]: [HILL], "corrections/pge.json": [ALTITUDE] });
    assert.match((await importSites(root, sites, 7)).reading, state);
    assert.deepEqual(await fieldsLeft(root), ["elevation"]);
    const { reading } = await importSites(root, [HILL], 14);
    assert.match(reading, /\[pge:1\]\S+ elevation: counts again, because/u);
    assert.equal(reading.match(/^- /gmu).length, 1);
    assert.equal((await launchesOf(root))[0].elevation, 1300);
    // Only once.
    assert.equal((await importSites(root, [{ ...HILL, weather: "Sunny" }], 21)).reading, "");
  }
});

test("a correction that the source had already before waits for the next change, and is told when it counts again before that", async (t) => {
  const taken = { ...HILL, takeoff_altitude: "1300" };
  const root = await repository(t, { [PGE_FILE]: [taken], "corrections/pge.json": [ALTITUDE] });
  assert.equal((await importSites(root, [taken], 7)).outcome, "no-change");
  assert.deepEqual(await fieldsLeft(root), ["elevation"]);
  assert.match((await importSites(root, [HILL], 8)).reading, /elevation: counts again/u);
  // The new date alone is a change too.
  const other = await repository(t, { [PGE_FILE]: [taken], "corrections/pge.json": [ALTITUDE] });
  await importSites(other, [taken], 11);
  assert.deepEqual(await fieldsLeft(other), []);
});

test("an answer that fails a check leaves the corrections as they are", async (t) => {
  const root = await repository(t, { [PGE_FILE]: [HILL], "corrections/pge.json": [ALTITUDE] });
  const { weather, ...broken } = site("2", 48, 11);
  await assert.rejects(importSites(root, [{ ...HILL, takeoff_altitude: "1300" }, broken], 7), /misses weather/u);
  assert.deepEqual(await fieldsLeft(root), ["elevation"]);
});

test("of several corrections read in one text only the one taken over goes, also when the text changes at the same time", async (t) => {
  const rules = site("1", 47, 11, { flight_rules: "No hang gliders. Closed." });
  const root = await repository(t, { [PGE_FILE]: [rules] });
  const { issue, ...origin } = ORIGIN;
  const [launch] = (await readSources(root)).sources[0].originals.launches;
  const textHash = textHashOf(launch);
  const marks = [
    { ...ALTITUDE, textHash },
    { id: "pge:1", field: "notFor", was: null, value: ["hanggliding"], ...origin, textHash },
    { id: "pge:1", field: "status", was: null, value: "closed", ...origin, textHash },
  ];
  await writeCorrections(root, marks);
  const { reading } = await importSites(root, [{ ...rules, takeoff_altitude: "1300", flight_rules: "Closed." }], 7);
  assert.deepEqual(await fieldsLeft(root), ["notFor", "status"]);
  assert.deepEqual(reading.match(/ (\w+): no longer counts/gu), [" notFor: no longer counts", " status: no longer counts"]);
  assert.doesNotMatch(reading, /elevation/u);
  assert.deepEqual((await readJson(path.join(root, "sources/paraglidingearth/import.json"))).changedTexts, ["pge:1"]);
  assert.deepEqual(await hashErrors(root), []);

  // When all of them are gone, nobody has to read the record again.
  await writeCorrections(root, [{ ...ALTITUDE, was: 1300, value: 1400, textHash }]);
  await importSites(root, [{ ...rules, takeoff_altitude: "1400", flight_rules: "Open." }], 14);
  assert.ok(!Object.hasOwn(await readJson(path.join(root, "sources/paraglidingearth/import.json")), "changedTexts"));
});

test("a value is taken over also when the source is named in it, when only white space differs, and when it is removed", () => {
  const isTaken = (field, was, value, now) => {
    const place = { id: "pge:1", lat: 47, lon: 11 };
    const launch = field.startsWith("texts.") ? { ...place, texts: { rules: now } } : { ...place, ...(now && { [field]: now }) };
    const correction = { id: "pge:1", field, was, value, ...ORIGIN };
    assert.deepEqual(correctionErrors(correction, "pge"), []);
    return splitTaken({ launches: [launch], landings: [] }, [correction], "pge").taken.length === 1;
  };
  const given = [sourceText("Fragen  Sie im Café", "own", "de")];
  assert.ok(isTaken("texts.rules", null, given, [sourceText("Fragen Sie\nim Cafe\u0301")]));
  assert.ok(!isTaken("texts.rules", null, given, [sourceText("Fragen Sie im Cafe")]));
  assert.ok(!isTaken("texts.rules", null, given, [sourceText("Fragen Sie im Café"), sourceText("Closed")]));
  assert.ok(isTaken("otherNames", null, [{ source: "own", name: "Hill", lang: "en" }], [{ source: "pge", name: "Hill", lang: "en" }]));
  assert.ok(isTaken("level", [{ system: "ippi", value: "4" }], [], undefined));
  assert.ok(isTaken("wind", { good: ["S"] }, {}, undefined));
  assert.ok(!isTaken("wind", { good: ["S"] }, {}, { good: ["N"] }));
});

/** The files of the removal that a report on the page makes. */
async function planGone(root, issue = 12) {
  const values = { "change-type": "gone", "place-kind": "launch", "place-id": "pge:1", observed: "2026-01-02", basis: "I was there, overgrown" };
  const plan = planContribution({ body: issueBody(values), issue, input: await readSources(root), now: new Date("2026-01-03T00:00:00Z") });
  assert.deepEqual(plan.problems, []);
  return plan.files;
}

test("a removed place whose record changes stays hidden, and a person is told once for each change", async (t) => {
  const start = site("1", 47, 11, { flight_rules: "Ask first" });
  const next = site("2", 48, 11);
  const root = await repository(t, { [PGE_FILE]: [start, next], "corrections/pge.json": [{ ...ALTITUDE, id: "pge:2" }] });
  for (const [file, text] of await planGone(root)) await writeText(root, file, text);
  const [removal] = await readCorrections(root, "pge");
  assert.match(removal.textHash, /^[\da-f]{12}$/u);
  assert.deepEqual(await hashErrors(root), []);
  const told = /\[pge:1\]\S+ gone: the place stays hidden, but the source has changed it/u;
  let days = 0;
  const change = async (changes) => (await importSites(root, [{ ...start, ...changes }, next], (days += 7))).reading;

  // What says nothing about the place: another altitude, another date.
  assert.equal(await change({ takeoff_altitude: "1000", last_edit: "2026-01-01" }), "");
  for (const changes of [{ name: "New hill" }, { flight_rules: "Open again" }, { latitude: 47.01 }]) {
    assert.match(await change(changes), told);
    assert.deepEqual((await launchesOf(root)).map(({ id }) => id), ["pge:2"]);
    assert.deepEqual(await hashErrors(root), []);
    assert.equal(await change({ ...changes, takeoff_altitude: String(days) }), "");
  }
  // A person has looked, and the place is still gone.
  assert.equal(await renewTextHashes(root), 0);
  assert.equal(await renewTextHashes(root, ["pge:1"]), 1);
  assert.ok(!Object.hasOwn(await readJson(path.join(root, "sources/paraglidingearth/import.json")), "changedTexts"));
  assert.deepEqual(await hashErrors(root), []);
  assert.match(await change({ latitude: 47.02 }), told);
});

test("a removal that is merged after the import that has changed its record is told by the next one, and only once", async (t) => {
  const start = site("1", 47, 11, { flight_rules: "Closed" });
  const next = site("2", 48, 11);
  const root = await repository(t, { [PGE_FILE]: [start, next] });
  const [launch] = (await readSources(root)).sources[0].originals.launches;
  const { issue, ...origin } = ORIGIN;
  const mark = { id: "pge:1", field: "status", was: null, value: "closed", ...origin, textHash: textHashOf(launch) };
  const files = await planGone(root);
  await writeCorrections(root, [mark]);
  const changed = { ...start, name: "Reopened hill" };
  assert.match((await importSites(root, [changed, next], 7)).reading, /status: no longer counts/u);

  // The mark of the record is told already, the removal is not.
  await writeCorrections(root, [...JSON.parse(files.get("corrections/pge.json")), mark]);
  assert.deepEqual((await hashErrors(root)).map((error) => error.split(" has ")[0]), ["pge:1 gone"]);
  const { reading } = await importSites(root, [changed, { ...next, weather: "Sunny" }], 14);
  assert.deepEqual(reading.match(/^- .*$/gmu).map((line) => line.split(") ")[1].split(",")[0]), ["gone: the place stays hidden"]);
  assert.deepEqual((await readJson(path.join(root, "sources/paraglidingearth/import.json"))).changedTexts, ["pge:1 gone", "pge:1"]);
  assert.deepEqual(await hashErrors(root), []);
  assert.equal((await importSites(root, [changed, next], 21)).reading, "");

  assert.equal(await renewTextHashes(root, ["pge:1"]), 2);
  assert.ok(!Object.hasOwn(await readJson(path.join(root, "sources/paraglidingearth/import.json")), "changedTexts"));
});

test("a language that a person has told is not lost when the source changes or takes over the words", async (t) => {
  const languageFile = (root) => readJson(path.join(root, "languages/pge.json"));
  const correctionOf = (was, value) => ({ id: "pge:1", field: "texts.rules", was: was && [sourceText(was)], value: [value], ...ORIGIN });
  const start = site("1", 47, 11, { flight_rules: "Vorher  fragen" });

  // Only the language is told: other white space is no takeover.
  const told = correctionOf("Vorher  fragen", sourceText("Vorher  fragen", "pge", "de"));
  const root = await repository(t, { [PGE_FILE]: [start], "corrections/pge.json": [told] });
  const { reading } = await importSites(root, [{ ...start, flight_rules: "Vorher fragen" }], 7);
  assert.match(reading, /texts\.rules: the source has changed the value/u);
  assert.deepEqual(await fieldsLeft(root), ["texts.rules"]);

  // The words are taken over without a language. What a person tells wins over a mark of a machine, and other marks stay.
  const [id, other] = [idOfWords("Beim Wirt fragen"), idOfWords("Other")];
  const marks = Object.fromEntries([[id, "nl"], [other, "fr"]].sort());
  const taken = await repository(t, {
    [PGE_FILE]: [start], "corrections/pge.json": [correctionOf("Vorher  fragen", sourceText("Beim  Wirt fragen", "own", "de"))], "languages/pge.json": marks,
  });
  assert.equal((await importSites(taken, [{ ...start, flight_rules: "Beim Wirt fragen" }], 7)).reading, "");
  assert.deepEqual(await fieldsLeft(taken), []);
  assert.deepEqual(await languageFile(taken), { ...marks, [id]: "de" });
  assert.deepEqual(await checkTextFiles(taken, LANGUAGE_FILES, ["pge", "own"]), []);
  assert.deepEqual((await launchesOf(taken))[0].texts.rules, [sourceText("Beim Wirt fragen", "pge", "de")]);

  // Nothing to keep when nobody has told one.
  const unknown = await repository(t, { [PGE_FILE]: [HILL], "corrections/pge.json": [correctionOf(null, sourceText("Fragen", "own"))] });
  await importSites(unknown, [{ ...HILL, flight_rules: "Fragen" }], 7);
  assert.deepEqual(await fieldsLeft(unknown), []);
  await assert.rejects(languageFile(unknown), { code: "ENOENT" });
});

test("a translation by a person stays when an import brings the words of the correction", async (t) => {
  const words = "Beim Wirt fragen";
  const id = idInLanguage({ lang: "de", text: words });
  const start = site("1", 47, 11, { flight_rules: "Vorher fragen" });
  const root = await repository(t, {
    [PGE_FILE]: [start],
    "corrections/pge.json": [{ id: "pge:1", field: "texts.rules", was: [sourceText("Vorher fragen")], value: [sourceText(words, "own", "de")], ...ORIGIN }],
    "translations/en/people/own.json": { [id]: { text: "Ask at the inn", date: "2027-01-15", issue: 7 } },
    "translations/en/pge.json": { [id]: "Ask the host" },
  });
  const english = async () => {
    const { sources, ...input } = await readSources(root);
    const { folders } = buildSite({ sets: makeSets({ sources, ...input }), stored: await readTranslations(root, sources) });
    return [...folders.get("v2/translations")].filter(([file]) => /^en\/pge\//u.test(file)).map(([, text]) => JSON.parse(text));
  };
  const expected = [{ lang: "en", translations: { [id]: "Ask at the inn" } }];
  assert.deepEqual(await english(), expected);
  await importSites(root, [{ ...start, flight_rules: words }], 7);
  assert.deepEqual(await fieldsLeft(root), []);
  assert.deepEqual((await launchesOf(root))[0].texts.rules, [sourceText(words, "pge", "de")]);
  assert.deepEqual(await english(), expected);
});

test("a removal is told after a new status too, and a change by our own rules is an error of the check", async (t) => {
  const launch = { id: "pge:1", lat: 47, lon: 11, name: "Hill", status: "closed" };
  const removal = { id: "pge:1", gone: true, ...ORIGIN, textHash: placeHashOf(launch) };
  const apply = (changes) => applyCorrections({ launches: [{ ...launch, ...changes }], landings: [] }, [removal], "pge");
  assert.deepEqual([apply({ updated: "2026-01-01", elevation: 5 }).outdated, apply({}).applied], [[], 1]);
  for (const changes of [{ status: "open" }, { lon: 11.001 }]) {
    const { launches, applied, outdated } = apply(changes);
    assert.deepEqual([launches, applied, outdated.length], [[], 1, 1]);
  }
  // Another correction of the record has another hash.
  const mark = { id: "pge:1", field: "status", was: null, value: "closed", ...ORIGIN, textHash: textHashOf(launch) };
  assert.deepEqual(correctionsFileErrors(formatJson([removal, mark]), "pge"), []);

  const root = await repository(t, { [PGE_FILE]: [HILL], "corrections/pge.json": [removal] });
  assert.match((await hashErrors(root)).join(), /^pge:1 gone has other texts/u);
  assert.equal(await renewTextHashes(root), 1);
  assert.deepEqual(await hashErrors(root), []);
});

test("a contributed place that a source has now is one place, and its text is there once with both sources", async (t) => {
  const rules = "Vor dem Start  anrufen";
  const record = own.recordOf({
    id: "12", place: "launch", name: "New hill", lat: 48, lon: 12, wind: { good: ["S"] }, texts: { rules: [sourceText(rules, "own", "de")] }, observed: "2026-08-15", issue: 12,
  });
  const root = await repository(t, { [PGE_FILE]: [HILL], "sources/own/sites/12.json": [record] });
  await importSites(root, [HILL, site("9", 48, 12, { name: "New hill", S: "2", flight_rules: "Vor dem Start anrufen" })], 7);
  const input = await readSources(root);
  const built = buildSite({ sets: makeSets(input), sources: input.sources });
  await writeSite(path.join(root, "build"), built);
  assert.deepEqual((await checkSite(path.join(root, "build"), input.config)).errors, []);
  const placesOf = (set) => JSON.parse(built.folders.get(`v2/${set}`).get("launches.geojson")).features.map(({ id, properties }) => ({ id, ...properties }));
  const place = placesOf("all").find(({ members }) => members.includes("own:12"));
  assert.deepEqual([place.id, place.members], ["pge:9", ["pge:9", "own:12"]]);
  const joined = { source: "pge", sources: ["pge", "own"], lang: "de", text: "Vor dem Start anrufen" };
  assert.deepEqual(place.texts.rules, [{ id: idInLanguage(joined), ...joined }]);
  // The sets of the sources have their own.
  assert.deepEqual(placesOf("own")[0].texts.rules, [{ id: idInLanguage({ lang: "de", text: rules }), ...sourceText(rules, "own", "de") }]);

  // A correction of the text, named as the page shows it, changes every record that has it.
  const values = { "change-type": "correct", "place-kind": "launch", "place-id": "pge:9", "place-rules": "Beim Wirt fragen", "text-language": "de", "replaced-texts": `rules ${textKey(joined)}`, observed: "2026-01-02", basis: "I asked there" };
  const { files, problems, notes } = planContribution({ body: issueBody(values), issue: 13, input, now: new Date("2026-01-03T00:00:00Z") });
  assert.deepEqual([problems, notes, [...files.keys()].sort()], [[], [], ["corrections/own.json", "corrections/pge.json"]]);
  for (const [file, text] of files) await writeText(root, file, text);
  const [corrected] = (await launchesOf(root, "all")).filter(({ id }) => id === "pge:9");
  assert.deepEqual(corrected.texts.rules, [sourceText("Beim Wirt fragen", "own", "de")]);
});

test("the same text is joined with its known language and sources; in two known languages it stays apart", () => {
  const joinedOf = (...rules) => joinTexts({ kind: "combined", launches: [{ id: "pge:1", lat: 47, lon: 11, texts: { rules } }], landings: [] }).launches[0];
  const french = sourceText("Interdit", "ffvl", "fr");
  const place = joinedOf(sourceText("Interdit "), french, sourceText("Closed"));
  assert.deepEqual(place.texts.rules, [{ ...french, source: "pge", sources: ["pge", "ffvl"], text: "Interdit " }, sourceText("Closed")]);
  assert.deepEqual(launchErrors(place), []);
  assert.deepEqual(joinedOf(french, sourceText("Interdit", "own", "en"), sourceText("Interdit")).texts.rules, [{ ...french, sources: ["ffvl", "pge"] }, sourceText("Interdit", "own", "en")]);
  assert.deepEqual(joinedOf(sourceText("Closed"), sourceText("closed", "own")).texts.rules.length, 2);
  for (const sources of [[], ["pge"], ["own", "pge"], ["pge", "pge"], "pge"]) {
    assert.match(launchErrors({ id: "pge:1", lat: 47, lon: 11, texts: { rules: [{ ...sourceText("Closed"), sources }] } }).join(), /invalid texts/u);
  }
  // It is made here, so nobody can write it.
  const value = [{ ...sourceText("Closed", "own"), sources: ["own", "pge"] }];
  assert.match(correctionErrors({ id: "pge:1", field: "texts.rules", was: null, value, ...ORIGIN }, "pge").join(), /a list of sources/u);
});

test("the summary has the numbers of the texts that wait for a language and for an English translation, and no text", async (t) => {
  const german = { id: "12", place: "launch", lat: 48, lon: 12, texts: { rules: [sourceText("Vorher fragen", "own", "de")] }, observed: "2026-08-15", issue: 12 };
  const root = await repository(t, { [PGE_FILE]: [HILL], "sources/own/sites/12.json": [own.recordOf(german)] });
  const { summary } = await importSites(root, [{ ...HILL, comments: "Schöner Hang", weather: "Föhn" }], 7);
  assert.match(summary, /\nTexts of all sources without a known language: 3, 2 of them new\n\nTexts of all sources without their English translation: 1, 0 of them new\n$/u);
  assert.doesNotMatch(summary, /Hang|Föhn|fragen/u);

  await writeFile(path.join(root, "sets.json"), "{");
  const { outcome, summary: uncounted } = await importSites(root, [HILL], 14);
  assert.match(uncounted, /\nThe texts without a language or a translation could not be counted\.\n$/u);
  assert.equal(outcome, "outside-limits");
  assert.deepEqual((await readJson(path.join(root, PGE_FILE))).map(({ comments }) => comments), [""]);
});
