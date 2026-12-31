// The languages that a machine has found: their files, how they get into the sets, and what a contribution makes of them.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { CONSENT, textKey } from "../site/contribute/form.js";
import { planContribution } from "../src/contribution.mjs";
import { buildTranslations } from "../src/formats/translations.mjs";
import { buildFiles } from "../src/formats/v2.mjs";
import { LANGUAGE_FILES, needlessMarks } from "../src/languages.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { planEntry } from "../src/queue-worker.mjs";
import { formatJson } from "../src/source.mjs";
import { checkTextFiles, idInLanguage, idOfWords, textFileErrors } from "../src/text-files.mjs";
import { chooseTranslations, readTranslations } from "../src/translations.mjs";
import { addLanguages, missingLanguages, unusedLanguages } from "../src/update-languages.mjs";
import { addTranslations, missingTranslations } from "../src/update-translations.mjs";
import { issueBody, repository, site } from "./sites.mjs";

const [GERMAN, FRENCH] = ["Steile Wiese", "Interdit par vent d'ouest"];
const PGE_FILE = "languages/pge.json";
const FILES = { "sources/paraglidingearth/sites/at.json": [site("1", 47, 11, { takeoff_description: ` ${GERMAN} `, flight_rules: FRENCH, weather: "Föhn" })] };
const MARKS = Object.fromEntries([[idOfWords(GERMAN), "de"], [idOfWords(FRENCH), "fr"]].sort());
const entry = (lang, text, source = "pge") => ({ source, lang, text });
const NOW = new Date("2026-12-28T12:00:00Z");

const launchIn = (sets, id) => sets.find((set) => set.id === id).launches.find((launch) => launch.id === "pge:1");

test("a mark gives an unknown text its language in every set, and nothing else changes", async (t) => {
  const plain = await readSources(await repository(t, FILES));
  const marked = await readSources(await repository(t, { ...FILES, [PGE_FILE]: MARKS }));
  const [before, after] = [makeSets(plain), makeSets(marked)];
  for (const id of ["pge", "all"]) {
    const { texts } = launchIn(after, id);
    assert.deepEqual([texts.description, texts.rules, texts.weather], [[entry("de", GERMAN)], [entry("fr", FRENCH)], [entry("und", "Föhn")]]);
    assert.match(buildFiles(after.find((set) => set.id === id)).get("launches.geojson"), /"lang":"de"/u);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(after).replace(/"lang":"(?:de|fr)"/gu, '"lang":"und"')), JSON.parse(JSON.stringify(before)));
});

test("a corrected text keeps its mark, one of own too, and a language that a person tells wins", async (t) => {
  const correction = (field, was, value) => ({ id: "pge:1", field, was, value, reason: "seen", date: "2026-08-15", issue: 5 });
  const root = await repository(t, {
    ...FILES,
    "corrections/pge.json": [
      correction("texts.description", [entry("und", GERMAN)], [entry("und", GERMAN), entry("und", "Zaun", "own")]),
      correction("texts.rules", [entry("und", FRENCH)], [entry("oc", FRENCH)]),
    ],
    [PGE_FILE]: MARKS,
    "languages/own.json": { [idOfWords("Zaun")]: "de" },
  });
  const { texts } = launchIn(makeSets(await readSources(root)), "all");
  assert.deepEqual(texts.description, [entry("de", GERMAN), entry("de", "Zaun", "own")]);
  assert.deepEqual(texts.rules, [entry("oc", FRENCH)]);
});

test("the check finds wrong languages, and names marks for texts whose language is told", async (t) => {
  const errorsOf = (lang) => textFileErrors({ [idOfWords("a")]: lang }, LANGUAGE_FILES);
  for (const lang of ["en", "de", "pt-BR", "sr-Latn", "zh-Hant-TW", "fil"]) assert.deepEqual(errorsOf(lang), [], lang);
  for (const lang of ["und", "xx", "qqq", "mul", "zxx", "EN", "english", "pt-br", "en-", "", null, 1, ["en"]]) assert.match(errorsOf(lang).join(), /no known language/u, String(lang));

  const check = async (files) => checkTextFiles(await repository(t, files), LANGUAGE_FILES, ["pge", "own"]);
  assert.deepEqual(await check({}), []);
  assert.deepEqual(await check({ [PGE_FILE]: MARKS }), []);
  assert.deepEqual(await check({ "languages/other.json": {} }), ["other.json is not of a source"]);
  assert.match((await check({ [PGE_FILE]: { [idOfWords(GERMAN)]: "und" } })).join(), /^pge\.json .*no known language/u);
  await assert.rejects(readSources(await repository(t, { [PGE_FILE]: { [idOfWords(GERMAN)]: "Call Anna" } })), ({ message }) => /languages\/pge\.json/u.test(message) && !message.includes("Anna"));

  const launches = (lang) => [{ key: "ffvl", unmarked: { launches: [{ id: "ffvl:1", texts: { rules: [entry(lang, FRENCH, "ffvl")] } }], landings: [] } }];
  const marks = new Map([["ffvl", { [idOfWords(FRENCH)]: "fr" }]]);
  assert.deepEqual(needlessMarks(launches("und"), marks), []);
  assert.deepEqual(needlessMarks(launches("fr"), marks), [`ffvl.json ${idOfWords(FRENCH)} is for a text whose language is told`]);
});

test("the script lists the unknown texts, adds their languages and removes unused ones; then they can be translated", async (t) => {
  const root = await repository(t, FILES);
  const stored = () => readFile(path.join(root, PGE_FILE), "utf8");
  assert.deepEqual(await missingTranslations(root, "en"), []);
  assert.deepEqual(await missingLanguages(root), [
    { id: idOfWords(GERMAN), topic: "description", country: "AT", text: GERMAN },
    { id: idOfWords(FRENCH), topic: "rules", country: "AT", text: FRENCH },
    { id: idOfWords("Föhn"), topic: "weather", country: "AT", text: "Föhn" },
  ]);
  await assert.rejects(addLanguages(root, [{ id: idOfWords(GERMAN), lang: "de" }, { id: idOfWords(FRENCH), lang: "und" }]), /Nothing is written/u);
  await assert.rejects(stored());
  const unknown = "0".repeat(16);
  assert.deepEqual(await addLanguages(root, [{ id: idOfWords(GERMAN), lang: "nl" }, { id: idOfWords(FRENCH), lang: "fr" }, { id: unknown, lang: "en" }]), [unknown]);
  await addLanguages(root, [{ id: idOfWords(GERMAN), lang: "de" }]);
  assert.equal(await stored(), formatJson(MARKS));
  assert.deepEqual((await missingLanguages(root)).map(({ text }) => text), ["Föhn"]);
  assert.deepEqual(await unusedLanguages(root), []);

  assert.deepEqual((await missingTranslations(root, "en")).map(({ lang, text }) => [lang, text]), [["de", GERMAN], ["fr", FRENCH]]);
  await addTranslations(root, "en", [{ id: idInLanguage(entry("de", GERMAN)), text: "Steep meadow" }]);
  const input = await readSources(root);
  const { files } = buildTranslations(makeSets(input), await readTranslations(root, input.sources));
  assert.deepEqual(JSON.parse(files.get("en/pge/38_-52_64.json")), { lang: "en", machineTranslations: { [idInLanguage(entry("de", GERMAN))]: "Steep meadow" } });

  const changed = await repository(t, { [PGE_FILE]: MARKS, "sources/paraglidingearth/sites/at.json": [site("1", 47, 11, { takeoff_description: GERMAN })] });
  assert.deepEqual(await unusedLanguages(changed, { isRemoved: true }), [{ source: "pge", id: idOfWords(FRENCH) }]);
  assert.equal(await readFile(path.join(changed, PGE_FILE), "utf8"), formatJson({ [idOfWords(GERMAN)]: "de" }));
});

const edit = (key, more = {}) => ({
  "change-type": "correct", "place-kind": "launch", "place-id": "pge:1", "place-description": "Flache Wiese", "text-language": "de",
  "replaced-texts": key && `description ${key}`, observed: "2026-08-15", basis: "I flew there", ...more,
});
const keyIn = (lang) => textKey(entry(lang, GERMAN));
const inputWith = async (t, mark, files = {}) => readSources(await repository(t, { ...FILES, ...(mark && { [PGE_FILE]: { [idOfWords(GERMAN)]: mark } }), ...files }));
/** What becomes of the description, without a note. */
function descriptionAfter(input, values) {
  const { problems, files, notes } = planContribution({ body: issueBody(values), issue: 5, input, now: NOW });
  assert.deepEqual([problems, notes], [[], []]);
  return JSON.parse(files.get("corrections/pge.json")).find(({ field }) => field === "texts.description").value;
}
const mine = (lang, text = "Flache Wiese") => entry(lang, text, "own");

test("an edit replaces the text in the language that the person has seen, whatever its mark is now", async (t) => {
  // Seen without a language: a mark that says something else does not count.
  for (const mark of [undefined, "de", "nl"]) {
    const input = await inputWith(t, mark);
    assert.deepEqual(descriptionAfter(input, edit(keyIn("und"))), [mine("de")]);
    assert.deepEqual(descriptionAfter(input, edit(keyIn("und"), { "place-description": GERMAN })), [entry("de", GERMAN)]);
    const { problems, body } = planEntry({ content: JSON.stringify(edit(keyIn("und"))), consent: CONSENT }, { input, now: NOW });
    assert.deepEqual(problems, []);
    assert.ok(body.includes(`description ${keyIn("und")}`));
  }
  // Seen with a mark that is repaired or removed since.
  for (const mark of [undefined, "de", "nl"]) assert.deepEqual(descriptionAfter(await inputWith(t, mark), edit(keyIn("de"))), [mine("de")]);
  // Seen in German: an English text is a translation, and both stay.
  const english = { "text-language": "en", "place-description": "Flat meadow" };
  assert.deepEqual(descriptionAfter(await inputWith(t, "de"), edit(keyIn("de"), english)), [entry("und", GERMAN), mine("en", "Flat meadow")]);
});

test("a contact of an organisation stays in an edited text, also when the text has got a mark since", async (t) => {
  const text = "Tower Innsbruck: +43 512 1234567";
  const input = await readSources(await repository(t, FILES));
  for (const lists of [input.sources[0], input.sources[0].unmarked]) lists.launches[0].texts.description = [entry(lists === input.sources[0] ? "nl" : "und", text)];
  const values = edit(textKey(entry("und", text)), { "place-description": `${text}\nSteile Wiese.` });
  assert.deepEqual(descriptionAfter(input, values), [mine("de", `${text}\nSteile Wiese.`)]);
  assert.ok(planEntry({ content: JSON.stringify(values), consent: CONSENT }, { input, now: NOW }).body.includes("1234567"));
});

test("a correction keeps the languages that people tell, and no mark gets into it", async (t) => {
  const told = { "corrections/pge.json": [{ id: "pge:1", field: "texts.description", was: [entry("und", GERMAN)], value: [entry("de", GERMAN)], reason: "seen", date: "2026-08-15", issue: 4 }] };
  const added = edit(undefined, { "text-language": "en", "place-description": "Flat meadow" });
  assert.deepEqual(descriptionAfter(await inputWith(t, "de", told), added), [entry("de", GERMAN), mine("en", "Flat meadow")]);
  assert.deepEqual(descriptionAfter(await inputWith(t, "de"), added), [entry("und", GERMAN), mine("en", "Flat meadow")]);
  for (const seen of ["und", "de-AT"]) assert.deepEqual(descriptionAfter(await inputWith(t, "de-AT"), edit(keyIn(seen))), [mine("de")]);
});

test("English texts of ParaglidingEarth take no translation away from the texts of FFVL, in no set", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const input = await readSources(root);
  const english = (await readTranslations(root, input.sources)).get("en");
  // The worst case: all of them are English, whatever languages/ says.
  const inEnglish = (sites) =>
    sites.map((it) => (it.texts ? { ...it, texts: Object.fromEntries(Object.entries(it.texts).map(([topic, list]) => [topic, list.map((text) => ({ ...text, lang: "en" }))])) } : it));
  const sources = input.sources.map((source) => (source.key === "pge" ? { ...source, launches: inEnglish(source.launches), landings: inEnglish(source.landings) } : source));
  const sets = makeSets({ ...input, sources });
  const { choose } = chooseTranslations(sets.filter(({ kind }) => kind === "source"), "en", english);
  for (const id of ["ffvl", "combined-by-sa"]) {
    const { launches, landings } = sets.find((set) => set.id === id);
    const entries = [...launches, ...landings].flatMap(({ texts = {} }) => Object.values(texts).flat()).filter(({ source }) => source === "ffvl");
    const translated = entries.filter((it) => /\p{L}{2}/u.test(it.text) && ![undefined, it.text].includes(english.machine.get("ffvl")[idInLanguage(it)]));
    assert.ok(translated.length > 6000);
    assert.deepEqual(translated.filter((it) => !choose(it)), [], id);
  }
});
