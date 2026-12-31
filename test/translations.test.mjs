// The machine translations: their files, how they get into the sets, and that they get nowhere else.

import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { textKey } from "../site/contribute/form.js";
import { buildFiles } from "../src/formats/v2.mjs";
import { launchErrors } from "../src/model.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { formatJson } from "../src/source.mjs";
import { checkTextFiles, readTextFiles, textFileErrors, textId } from "../src/text-files.mjs";
import { TRANSLATION_FILES, translateSets } from "../src/translations.mjs";
import { addTranslations, missingTranslations, unusedTranslations } from "../src/update-translations.mjs";
import { repository, site } from "./sites.mjs";

const RULE = "Interdit par vent d'ouest.";
const ENGLISH = "Forbidden in west wind.";
const entry = (lang, text, source = "own") => ({ source, lang, text });
const record = (id, lat, texts) => ({ id, place: "launch", lat, lon: 12, observed: "2026-08-15", texts, issue: Number(id) });
const OWN_FILE = "translations/en/own.json";
const FILES = {
  "sources/own/sites/12.json": [record("12", 48, { rules: [entry("fr", RULE)], description: [entry("fr", "Pré"), entry("en", "Meadow")], weather: [entry("fr", "S")], access: [entry("und", RULE)] })],
  "sources/own/sites/13.json": [record("13", 49, { warnings: [entry("fr", RULE)] })],
};

/** The sets of a repository with their translations, by their ids. */
async function setsOf(root) {
  const input = await readSources(root);
  return Object.fromEntries(translateSets(makeSets(input), await readTextFiles(root, TRANSLATION_FILES, input.sources)).map((set) => [set.id, set]));
}

test("a text in a known language gets its translation in its own set and the combined one, and NOTICE says so", async (t) => {
  const translations = { [textId(RULE)]: ENGLISH, [textId("Pré")]: "Meadow", [textId("S")]: "S" };
  const root = await repository(t, { ...FILES, [OWN_FILE]: Object.fromEntries(Object.entries(translations).sort()) });
  const sets = await setsOf(root);
  for (const id of ["own", "all"]) {
    const launch = (it) => sets[id].launches.find((place) => place.id === it);
    const translated = { ...entry("fr", RULE), machineTranslations: { en: ENGLISH } };
    assert.deepEqual(launch("own:12").texts, { ...FILES["sources/own/sites/12.json"][0].texts, rules: [translated] });
    assert.deepEqual(launch("own:13").texts.warnings, [translated]);
    assert.deepEqual(launchErrors(launch("own:12")), []);
    assert.equal(sets[id].translated, 2);
    assert.match(buildFiles(sets[id]).get("NOTICE.txt"), /machine translations are added/u);
  }
  assert.doesNotMatch(buildFiles(sets.pge).get("NOTICE.txt"), /machine translation/u);
  // The page names a published text by this key, and contributions are compared with sets without translations.
  assert.equal(textKey(sets.own.launches.find(({ id }) => id === "own:13").texts.warnings[0]), textKey(entry("fr", RULE)));
  assert.ok(!JSON.stringify(makeSets(await readSources(root))).includes(ENGLISH));
});

test("a text gets a translation from any known language, unless its own source has an English one in the topic", () => {
  const texts = [entry("fr", RULE, "ffvl"), entry("en", "No start in west wind.", "pge"), entry("de", "Nicht bei Westwind.", "pge"), entry("it", "Vietato con vento da ovest.", "own"), entry("und", "Interdit", "ffvl")];
  const all = Object.fromEntries(texts.map(({ text }) => [textId(text), ENGLISH]));
  const translatedIn = (rules) => {
    const [set] = translateSets([{ id: "all", launches: [{ id: "pge:1", texts: { rules } }], landings: [] }], new Map(["pge", "ffvl", "own"].map((key) => [key, all])));
    return set.launches[0].texts.rules.filter(({ machineTranslations }) => machineTranslations).map(({ source, lang }) => `${source} ${lang}`);
  };
  assert.deepEqual(translatedIn(texts), ["ffvl fr", "own it"]);
  assert.deepEqual(translatedIn([texts[2]]), ["pge de"]);
  assert.deepEqual(translatedIn([entry("en-GB", "No.", "pge"), texts[2]]), []);
});

test("the set of OpenStreetMap gets no translation", () => {
  const set = { id: "osm", launches: [{ id: "osm:1", lat: 48, lon: 12, texts: { rules: [entry("fr", RULE, "osm")] } }], landings: [] };
  assert.deepEqual(translateSets([set], new Map([["osm", { [textId(RULE)]: ENGLISH }]])), [set]);
});

test("the file of the translations is checked, and the message does not repeat a contact", async (t) => {
  const errorsOf = (text) => textFileErrors({ [textId("a")]: text }, TRANSLATION_FILES).join();
  for (const text of [ENGLISH, "Wind <15 km/h\n- or less", "[private phone removed, see the source record]"]) assert.equal(errorsOf(text), "");
  for (const [text, error] of [[" ", /empty/u], [1, /empty/u], ["a ", /white space/u], ["a\r\nb", /white space/u], ["<b>No</b>", /markup/u], ["a &amp; b", /markup/u], ["<script>x</script>", /markup/u], ["<img src=x>", /markup/u], ["a\u0007", /signs/u], ["d\uFFFDco", /signs/u]]) {
    assert.match(errorsOf(text), error);
  }
  assert.match(textFileErrors({ abc: "a" }, TRANSLATION_FILES).join(), /invalid id/u);
  assert.match(textFileErrors({ b000000000000000: "a", a000000000000000: "a" }, TRANSLATION_FILES).join(), /order/u);
  assert.match(textFileErrors([], TRANSLATION_FILES).join(), /not an object/u);

  const root = await repository(t, { [OWN_FILE]: { [textId(RULE)]: "Call +43 660 0100100" } });
  const { sources } = await readSources(root);
  await assert.rejects(readTextFiles(root, TRANSLATION_FILES, sources), ({ message }) => /translations\/en\/own\.json .*contact data/u.test(message) && !message.includes("660"));
});

test("the check finds a file of no source and a wrong translation", async (t) => {
  const check = async (name, translations) => checkTextFiles(await repository(t, { [`translations/en/${name}`]: translations }), TRANSLATION_FILES, ["own"]);
  assert.deepEqual(await check("own.json", { [textId(RULE)]: ENGLISH }), []);
  assert.deepEqual(await check("other.json", {}), ["other.json is not of a source"]);
  assert.match((await check("own.json", { [textId(RULE)]: "a " })).join(), /^own\.json .*white space/u);
});

test("a contact stays in a translation only when its original has it", () => {
  const original = "Appeler le club : 01 23 45 67 89";
  const translate = (en) => translateSets([{ id: "own", launches: [{ id: "own:1", texts: { rules: [entry("fr", original)] } }], landings: [] }], new Map([["own", { [textId(original)]: en }]]));
  assert.equal(translate("Call the club: 01 23 45 67 89")[0].translated, 1);
  assert.throws(() => translate("Call the club: 01 23 45 67 80"), ({ message }) => /its original does not have/u.test(message) && !message.includes("67 80"));
});

test("the script lists what is missing, adds translations in a fixed order and removes those whose text is gone", async (t) => {
  const more = "Décollage raide.";
  const root = await repository(t, { ...FILES, "sources/own/sites/14.json": [record("14", 50, { description: [entry("fr", more)] })] });
  const stored = () => readFile(path.join(root, OWN_FILE), "utf8");
  // A text that two places have is there once.
  assert.deepEqual((await missingTranslations(root)).map(({ id, lang, text }) => [id, lang, text]), [more, RULE].map((text) => [textId(text), "fr", text]));

  await assert.rejects(addTranslations(root, [{ id: textId(more), en: "Steep." }, { id: textId(RULE), en: "<b>x</b>" }]), /Nothing is written[^]*markup/u);
  await assert.rejects(addTranslations(root, [{ id: textId(RULE), en: { en: "No" } }]), /Nothing is written[^]*no text/u);
  await assert.rejects(stored());
  assert.deepEqual(await addTranslations(root, [{ id: textId(RULE), en: "?? wrong" }, { id: textId(more), en: "Steep launch.\r\n" }, { id: "0".repeat(16), en: "x" }]), ["0".repeat(16)]);
  await addTranslations(root, [{ id: textId(RULE), en: ENGLISH }]);
  const both = Object.fromEntries([[textId(RULE), ENGLISH], [textId(more), "Steep launch."]].sort());
  assert.equal(await stored(), formatJson(both));
  assert.deepEqual(await missingTranslations(root), []);
  assert.deepEqual(await unusedTranslations(root), []);

  await writeFile(path.join(root, "sources/own/sites/14.json"), formatJson([record("14", 50, { description: [entry("fr", "Décollage plat.")] })]));
  assert.equal((await setsOf(root)).own.translated, 2);
  assert.deepEqual(await unusedTranslations(root, { isRemoved: true }), [{ source: "own", id: textId(more) }]);
  assert.equal(await stored(), formatJson({ [textId(RULE)]: ENGLISH }));
});
