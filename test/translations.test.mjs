// The translations: their files, how they are published, and that they get nowhere else.

import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { textKey } from "../site/contribute/form.js";
import { textsBesideEdited, translationOf } from "../site/contribute/texts.js";
import { translationLoader } from "../site/contribute/translations.js";
import { buildSite, writeSite } from "../src/build-site.mjs";
import { checkSite } from "../src/check-build.mjs";
import { buildTranslations } from "../src/formats/translations.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { formatJson, readJson } from "../src/source.mjs";
import { checkTextFiles, idInLanguage, idOfWords, textFileErrors } from "../src/text-files.mjs";
import { sha256 } from "../src/tiles.mjs";
import { checkTranslations, machineFiles, readTranslations, chooseTranslations } from "../src/translations.mjs";
import { addTranslations, comparedTranslations, missingTranslations, unusedTranslations } from "../src/update-translations.mjs";
import { readZip, zipOf } from "../src/zip.mjs";
import { repository, site } from "./sites.mjs";

const RULE = "Interdit par vent d'ouest.";
const ENGLISH = "Forbidden in west wind.";
const entry = (lang, text, source = "own") => ({ source, lang, text });
const record = (id, lat, texts) => ({ id, place: "launch", lat, lon: 12, observed: "2026-08-15", texts, issue: Number(id) });
/** The id of a text; without a language it is French. */
const textId = (text, lang = "fr") => idInLanguage({ lang, text });
const OWN_FILE = "translations/en/own.json";
const FILES = {
  "sources/own/sites/12.json": [record("12", 48, { rules: [entry("fr", RULE)], description: [entry("fr", "Pré"), entry("en", "Meadow")], weather: [entry("fr", "S")], access: [entry("und", RULE)] })],
  "sources/own/sites/13.json": [record("13", 49, { warnings: [entry("fr", RULE)] })],
};

const ordered = (entries) => Object.fromEntries(Object.entries(entries).sort());
const byPerson = (text) => ({ text, date: "2027-01-15", issue: 7 });

/** Builds the site of a repository. `json` reads a file of it, `errors` checks it. */
async function published(t, root) {
  const input = await readSources(root);
  const dir = path.join(root, "build");
  await writeSite(dir, buildSite({ sets: makeSets(input), stored: await readTranslations(root, input.sources) }));
  const json = (file) => readJson(path.join(dir, "v2", file));
  return { dir, json, errors: async () => (await checkSite(dir, await readJson(path.join(root, "sets.json")))).errors };
}
const textsIn = async ({ json }, set, id) => (await json(`${set}/launches.geojson`)).features.find((feature) => feature.id === id).properties.texts;

test("the translations are in files of their own, once for all sets, and the places have the originals with the ids", async (t) => {
  const translations = { [textId(RULE)]: ENGLISH, [textId("Pré")]: "Meadow", [textId("S")]: "S" };
  const root = await repository(t, { ...FILES, [OWN_FILE]: ordered(translations) });
  const built = await published(t, root);
  assert.deepEqual(await built.errors(), []);

  for (const id of ["own", "all"]) {
    const texts = await textsIn(built, id, "own:12");
    const { texts: originals } = FILES["sources/own/sites/12.json"][0];
    assert.deepEqual(texts, Object.fromEntries(Object.entries(originals).map(([topic, entries]) => [topic, entries.map((it) => ({ id: idInLanguage(it), ...it }))])));
    const manifest = await built.json(`${id}/manifest.json`);
    assert.deepEqual(manifest.translations.map(({ lang, index }) => [lang, index.path]), [["en", "../translations/en/index.json"]]);
    assert.equal(manifest.translations[0].index.sha256, sha256(await readFile(path.join(built.dir, "v2/translations/en/index.json"))));
    // A tile without texts has no area.
    assert.deepEqual(manifest.launches.tiles.map(({ south, area }) => [south, area]), [...(id === "all" ? [[46, "38_-52_64"]] : []), [48, "38_12_64"]]);
    assert.match(await readFile(path.join(built.dir, `v2/${id}/NOTICE.txt`), "utf8"), /files of their own/u);
  }
  // The text in an unknown language is another one than in French. "Pré" stands beside an English text of its source, and "S" has no words.
  assert.deepEqual(await built.json("translations/en/own/38_12_64.json"), { lang: "en", machineTranslations: { [textId(RULE)]: ENGLISH } });
  const { files } = await built.json("translations/en/index.json");
  assert.deepEqual(files.map(({ source, area, path: file, count }) => [source, area, file, count]), [["own", "38_12_64", "own/38_12_64.json", 1]]);
  assert.match(await readFile(path.join(built.dir, "v2/translations/LICENSE.txt"), "utf8"), /^own\/: [^]*CC-BY-SA-4\.0/mu);
  // A set without a translated text names no language.
  assert.deepEqual((await built.json("pge/manifest.json")).translations, []);
  assert.doesNotMatch(await readFile(path.join(built.dir, "v2/pge/NOTICE.txt"), "utf8"), /ranslation/u);
  // Contributions are compared with the sets, which have none; the page names a published text by this key.
  assert.equal(textKey((await textsIn(built, "own", "own:13")).warnings[0]), textKey(entry("fr", RULE)));
  assert.ok(!JSON.stringify(makeSets(await readSources(root))).includes(ENGLISH));
});

test("a translation by a person counts more than one by a machine, in any language, also of a text in an unknown one", async (t) => {
  const GERMAN = "Verboten bei Westwind.";
  const root = await repository(t, {
    ...FILES,
    "sources/own/sites/14.json": [record("14", 48, { rules: [entry("und", "Interdit!")], description: [entry("de", "Wiese")] })],
    [OWN_FILE]: { [textId(RULE)]: ENGLISH },
    "translations/de/own.json": ordered({ [textId(RULE)]: "Maschine", [textId("Pré")]: "Wiese" }),
    "translations/de/people/own.json": ordered({ [textId(RULE)]: byPerson(GERMAN), [textId("Interdit!", "und")]: byPerson("Verboten!"), [textId("Wiese", "de")]: byPerson("Weide") }),
  });
  assert.deepEqual(await checkTranslations(root, ["pge", "own"]), []);
  const built = await published(t, root);
  assert.deepEqual(await built.errors(), []);
  assert.deepEqual(await built.json("translations/de/own/38_12_64.json"), {
    lang: "de",
    translations: { [textId(RULE)]: GERMAN, [textId("Interdit!", "und")]: "Verboten!" },
    machineTranslations: { [textId("Pré")]: "Wiese" },
  });
  assert.deepEqual((await built.json("all/manifest.json")).translations.map(({ lang }) => lang), ["de", "en"]);
  // A machine need not translate what a person has translated.
  assert.deepEqual((await missingTranslations(root, "de")).map(({ text }) => text), ["Meadow"]);
});

test("the files of the people are checked", async (t) => {
  const errorsOf = async (files) => (await checkTranslations(await repository(t, files), ["own"])).join();
  const id = textId(RULE);
  assert.match(await errorsOf({ "translations/de/people/own.json": { [id]: { text: "Nein", date: "2027-01-15" } } }), /^de\/people\/own\.json .*misses issue/u);
  assert.match(await errorsOf({ "translations/de/people/own.json": { [id]: "Nein" } }), /is not an object/u);
  assert.match(await errorsOf({ "translations/de/people/own.json": { [id]: byPerson("<b>Nein</b>") } }), /markup/u);
  assert.match(await errorsOf({ "translations/de/people/other.json": {} }), /people\/other\.json is not of a source/u);
  assert.match(await errorsOf({ "translations/german/own.json": {} }), /no tag of a language/u);
  assert.match(await errorsOf({ "translations/und/own.json": {} }), /no tag of a language/u);
});

test("a text gets a translation from any known language, unless its own source has one in the topic", () => {
  const texts = [entry("fr", RULE, "ffvl"), entry("en", "No start in west wind.", "pge"), entry("de", "Nicht bei Westwind.", "pge"), entry("it", "Vietato con vento da ovest.", "own"), entry("und", "Interdit", "ffvl")];
  const all = Object.fromEntries(texts.map((it) => [idInLanguage(it), "x"]));
  const stored = { machine: new Map(["pge", "ffvl", "own"].map((key) => [key, all])), people: new Map() };
  const translatedInto = (lang, rules) => {
    const { choose } = chooseTranslations([{ id: "pge", launches: [{ id: "pge:1", texts: { rules } }], landings: [] }], lang, stored);
    return texts.filter((it) => choose(it)).map((it) => `${it.source} ${it.lang}`);
  };
  assert.deepEqual(translatedInto("en", texts), ["ffvl fr", "own it"]);
  assert.deepEqual(translatedInto("en", [texts[2]]), ["pge de"]);
  assert.deepEqual(translatedInto("en", [entry("en-GB", "No.", "pge"), texts[2]]), []);
  assert.deepEqual(translatedInto("de", texts), ["ffvl fr", "own it"]);
  assert.deepEqual(translatedInto("fr", texts), ["pge en", "pge de", "own it"]);
});

const place = (id, lat, lon, texts) => ({ id, lat, lon, texts: { rules: texts } });
const sourceSet = (id, launches) => ({ id, kind: "source", launches, landings: [], sources: [{ key: id, name: id, url: "", attribution: "", licences: [] }] });
test("OpenStreetMap wants no translation by a machine, and gets those by people", () => {
  const sets = ["osm", "b"].map((key) => sourceSet(key, [place(`${key}:1`, 45, 7, [entry("fr", RULE, key), entry("fr", "Pré", key)])]));
  const stored = { machine: new Map([["osm", { [textId(RULE)]: ENGLISH }]]), people: new Map([["b", { [textId("Pré")]: byPerson("Meadow") }]]) };
  const { files } = buildTranslations(sets, new Map([["en", stored]]));
  for (const key of ["osm", "b"]) assert.deepEqual(JSON.parse(files.get(`en/${key}/38_-52_64.json`)), { lang: "en", translations: { [textId("Pré")]: "Meadow" } });
});

const translatedBy = (entries) => new Map([["en", { machine: new Map(Object.entries(entries).map(([key, list]) => [key, Object.fromEntries(list.map((text) => [textId(text), `${text} in English`]))])), people: new Map() }]]);

test("the map is cut where the texts are, down to a tile, and the same for all sources", () => {
  const long = (number) => `${number} `.repeat(30_000 / `${number} `.length);
  const texts = Array.from({ length: 30 }, (_, index) => entry("fr", `Texte ${long(index)}`, "a"));
  const sets = [
    sourceSet("a", texts.map((text, index) => place(`a:${index}`, 45, 7, [text]))),
    sourceSet("b", [place("b:1", 45, 7.5, [entry("fr", RULE, "b")]), place("b:2", 45, 9, [entry("fr", RULE, "b")]), place("b:3", -45, -120, [entry("fr", RULE, "b")])]),
  ];
  const { files, areaOf } = buildTranslations(sets, translatedBy({ b: [RULE] }));
  assert.deepEqual([...files.keys()], ["en/b/-90_-180_64.json", "en/b/42_8_4.json", "en/b/44_6_2.json", "en/index.json", "LICENSE.txt"]);
  assert.equal(areaOf({ south: 44, west: 6 }), "44_6_2");
  assert.equal(areaOf({ south: 10, west: 6 }), undefined);
});

test("a joined place finds the translation where it is, in the file of the source that has the text", () => {
  // As pge:2704, whose texts are from a member of FFVL in another area. The joined text has the spelling of one and the language of the other.
  const sets = [
    sourceSet("a", [place("a:1", 37, 7, [entry("und", "Interdit  ici", "a")])]),
    sourceSet("b", [place("b:1", 39, 7, [entry("fr", "Interdit ici", "b"), entry("fr", RULE, "b")])]),
    { id: "all", kind: "combined", launches: [{ ...place("a:1", 37, 7, [entry("und", "Interdit  ici", "a"), entry("fr", "Interdit ici", "b"), entry("fr", RULE, "b")]), members: ["a:1", "b:1"] }], landings: [], sources: [] },
  ];
  assert.equal(textId("Interdit  ici"), textId("Interdit ici"));
  const { files } = buildTranslations(sets, translatedBy({ b: ["Interdit ici", RULE] }));
  const both = [textId("Interdit ici"), textId(RULE)];
  assert.deepEqual([...files].filter(([file]) => /^en\/\w+\//u.test(file)).map(([file, text]) => [file, Object.keys(JSON.parse(text).machineTranslations).sort()]), [
    ["en/b/-26_-52_64.json", both.toSorted()], ["en/b/38_-52_64.json", both.toSorted()],
  ]);
});

test("a person counts more than a machine for every source and white space, and of several the latest", () => {
  const [wide, narrow] = ["Interdit  ici", "Interdit ici"];
  const sets = [sourceSet("a", [place("a:1", 45, 7, [entry("fr", wide, "a")])]), sourceSet("b", [place("b:1", 45, 7, [entry("fr", narrow, "b")])])];
  const shown = (people) => {
    const { choose } = chooseTranslations(sets, "en", { machine: new Map([["a", { [textId(wide)]: "Machine" }]]), people: new Map(Object.entries(people)) });
    assert.deepEqual(choose(entry("fr", wide)), choose(entry("fr", narrow)));
    return choose(entry("fr", wide));
  };
  const written = (text, date) => ({ text, date, issue: 7 });
  assert.deepEqual(shown({}), { text: "Machine", isByPerson: false });
  assert.deepEqual(shown({ b: { [textId(narrow)]: written("Person", "2027-01-15") } }), { text: "Person", isByPerson: true });
  // Also one that is kept with a source that does not have the text.
  assert.equal(shown({ own: { [textId(wide)]: written("Person", "2027-01-15") } }).text, "Person");
  const both = (first, second) => shown({ a: { [textId(wide)]: written("First", first) }, b: { [textId(wide)]: written("Second", second) } }).text;
  assert.deepEqual([both("2027-01-15", "2027-01-16"), both("2027-01-16", "2027-01-15"), both("2027-01-15", "2027-01-15")], ["Second", "First", "First"]);
});

test("a translation ends with the language of its text, also when only the region changes", () => {
  const words = "Après le déjeuner";
  const sets = [sourceSet("a", [place("a:1", 45, 7, [entry("fr-CA", words, "a")]), place("a:2", 45, 7, [entry("fr-FR", words, "a")])])];
  const stored = { machine: new Map([["a", { [textId(words, "fr-FR")]: "After lunch" }]]), people: new Map([["a", { [textId(words, "fr-CA")]: byPerson("After breakfast") }]]) };
  const { choose } = chooseTranslations(sets, "en", stored);
  assert.deepEqual(["fr-CA", "fr-FR", "fr"].map((lang) => choose(entry(lang, words))?.text), ["After breakfast", "After lunch", undefined]);
});

test("the script and the published files choose alike: what is unused counts nowhere, and nothing is wanted that a person has translated", async (t) => {
  const PGE = "sources/paraglidingearth/sites/at.json";
  const wrong = "Permitted within 200 m";
  const root = await repository(t, {
    [PGE]: [site("1", 47, 11, { flight_rules: "Interdit ici" })],
    "languages/pge.json": { [idOfWords("Interdit ici")]: "fr" },
    "sources/own/sites/12.json": [record("12", 48, { rules: [entry("fr", "Interdit  ici")], access: [entry("fr", "Pré  vert")] })],
    "translations/en/people/own.json": { [textId("Pré vert")]: byPerson("Green meadow") },
  });
  const id = textId("Interdit ici");
  assert.deepEqual((await missingTranslations(root, "en")).map((text) => text.id), [id]);
  await addTranslations(root, "en", [{ id, text: wrong }]);
  // The import removes the text of the first source, then the translation is repaired.
  await writeFile(path.join(root, PGE), formatJson([site("1", 47, 11)]));
  assert.deepEqual((await comparedTranslations(root, "en")).map((it) => it.translation), [wrong]);
  await addTranslations(root, "en", [{ id, text: "Forbidden here" }]);
  assert.deepEqual(await unusedTranslations(root, "en"), [{ source: "pge", id }]);
  const publishedNow = async () => (await (await published(t, root)).json("translations/en/own/38_12_64.json")).machineTranslations;
  assert.deepEqual(await publishedNow(), { [id]: "Forbidden here" });
  assert.deepEqual(await comparedTranslations(root, "en"), []);
  await unusedTranslations(root, "en", { isRemoved: true });
  assert.deepEqual(await publishedNow(), { [id]: "Forbidden here" });
});

test("the translation of a corrected text is in the files of the source of the place", () => {
  const { files } = buildTranslations([sourceSet("a", [place("a:1", 45, 7, [entry("fr", RULE)])]), sourceSet("own", [])], translatedBy({ own: [RULE] }));
  assert.deepEqual([...files.keys()], ["en/a/38_-52_64.json", "en/index.json", "LICENSE.txt"]);
});

test("no set can have the name of the folder of the translations", () => {
  assert.throws(() => buildTranslations([sourceSet("translations", [])]), /No set can be called translations/u);
});

test("an older file of translations gives a changed text nothing", async (t) => {
  const root = await repository(t, { ...FILES, [OWN_FILE]: { [textId(RULE)]: ENGLISH } });
  const old = await (await published(t, root)).json("translations/en/own/38_12_64.json");
  await writeFile(path.join(root, "sources/own/sites/13.json"), formatJson([record("13", 49, { warnings: [entry("fr", "Interdit par vent d'est.")] })]));
  const [changed] = (await textsIn(await published(t, root), "own", "own:13")).warnings;
  assert.equal(old.machineTranslations[changed.id], undefined);
});

test("the archive has the places of the set with the English translations in the texts, and always the same bytes", async (t) => {
  const more = "Décollage raide.";
  const root = await repository(t, {
    ...FILES, "sources/own/sites/14.json": [record("14", 50, { description: [entry("fr", more)] })],
    [OWN_FILE]: { [textId(RULE)]: ENGLISH }, "translations/en/people/own.json": { [textId(more)]: byPerson("Steep launch.") },
  });
  const read = async () => {
    const { dir } = await published(t, root);
    return readFile(path.join(dir, "v2/all/with-english.zip"));
  };
  const bytes = await read();
  assert.deepEqual(await read(), bytes);
  const files = readZip(bytes);
  assert.deepEqual([...files.keys()], ["launches.geojson", "landings.geojson", "LICENSE.txt", "NOTICE.txt"]);
  const textOf = (id, topic) => JSON.parse(files.get("launches.geojson")).features.find((feature) => feature.id === id).properties.texts[topic];
  assert.deepEqual(textOf("own:13", "warnings"), [{ id: textId(RULE), ...entry("fr", RULE), machineTranslations: { en: ENGLISH } }]);
  assert.deepEqual(textOf("own:14", "description"), [{ id: textId(more), ...entry("fr", more), translations: { en: "Steep launch." } }]);
  assert.deepEqual(textOf("own:12", "description")[1], { id: textId("Meadow", "en"), ...entry("en", "Meadow") });

  const broken = Buffer.from(bytes);
  broken[60] ^= 1;
  assert.throws(() => readZip(broken));
  assert.throws(() => readZip(Buffer.from("no archive at all, only text")), /no zip/u);
  assert.deepEqual(readZip(zipOf(new Map([["a.txt", "ä"], ["b.txt", ""]]))), new Map([["a.txt", "ä"], ["b.txt", ""]]));
});

test("the combined set has one file for each language, and one archive with everything as it is published", async (t) => {
  const both = "Accord du club.";
  const root = await repository(t, {
    ...FILES, "sources/own/sites/14.json": [record("14", 50, { rules: [entry("fr", both)] })],
    "translations/de/own.json": { [textId(RULE)]: "Verboten bei Westwind." }, "translations/de/people/own.json": { [textId(both)]: byPerson("Der Verein muss zustimmen.") },
    "translations/pt-BR/own.json": { [textId(RULE)]: "Proibido com vento oeste." },
  });
  const built = await published(t, root);
  assert.deepEqual(await built.errors(), []);
  const at = (file) => path.join(built.dir, "v2/all", file);
  const manifest = await built.json("all/manifest.json");
  assert.deepEqual(manifest.translations.map(({ lang, file }) => [lang, file.path]), [["de", "translations/de.json"], ["pt-BR", "translations/pt-BR.json"]]);
  assert.deepEqual((await built.json("own/manifest.json")).translations.map(({ file }) => file), [undefined, undefined]);
  assert.deepEqual(await built.json("all/translations/de.json"), {
    lang: "de", translations: { [textId(both)]: "Der Verein muss zustimmen." }, machineTranslations: { [textId(RULE)]: "Verboten bei Westwind." },
  });
  const files = readZip(await readFile(at(manifest.fullArchive.path)));
  assert.deepEqual([...files.keys()], ["launches.geojson", "landings.geojson", "translations/de.json", "translations/pt-BR.json", "LICENSE.txt", "NOTICE.txt"]);
  for (const [name, content] of files) assert.equal(content, await readFile(at(name), "utf8"), name);

  // With its right hash in the manifest the check still finds what does not fit.
  const errorsWith = async (file, content, entryOf) => {
    const original = await readFile(at(file));
    const changed = structuredClone(manifest);
    Object.assign(entryOf(changed), { bytes: Buffer.byteLength(content), sha256: sha256(content) });
    await writeFile(at(file), content);
    await writeFile(at("manifest.json"), formatJson(changed));
    const errors = (await built.errors()).join();
    await writeFile(at(file), original);
    return errors;
  };
  const other = `${JSON.stringify({ lang: "de", machineTranslations: { [textId(RULE)]: "Erlaubt." } })}\n`;
  assert.match(await errorsWith("translations/de.json", other, ({ translations }) => translations[0].file), /translations\/de\.json has other translations than the files by area[^]*has another translations\/de\.json than the set/u);
  files.delete("translations/pt-BR.json");
  assert.match(await errorsWith("with-translations.zip", zipOf(files), ({ fullArchive }) => fullArchive), /with-translations\.zip has other files than the set/u);
});

test("how much is translated counts the texts that need it, and is whole only when nothing is missing", () => {
  const texts = Array.from({ length: 200 }, (_, index) => `Interdit ${index}`);
  const needless = [entry("de", "Wiese"), entry("und", "Steil"), entry("fr", "S")];
  const set = { id: "own", kind: "source", sources: [], launches: [{ id: "own:1", lat: 48, lon: 12, texts: { rules: texts.map((text) => entry("fr", text)) } }, ...needless.map((it, index) => ({ id: `own:${index + 2}`, lat: 48, lon: 12, texts: { rules: [it] } }))], landings: [] };
  const percentWith = (translated, people = {}) => buildTranslations([{ ...set, sources: [{ key: "own", licences: [] }] }], new Map([["de", {
    machine: new Map([["own", Object.fromEntries(translated.map((text) => [textId(text), text]))]]), people: new Map([["own", people]]),
  }]])).percentOf(set, "de");
  assert.equal(percentWith(texts.slice(1)), 99);
  // A machine that gives back the words has done its part, and a person counts too.
  assert.equal(percentWith(texts), 100);
  assert.equal(percentWith(texts.slice(1), { [textId(texts[0])]: byPerson("Verboten") }), 100);
  assert.equal(percentWith([], { [textId("Steil", "und")]: byPerson("Steil!") }), 0);
});

test("the check asks for a translation in every area where a source or a joined place shows the text, and only from a source that has it", async (t) => {
  // One hill, just north and south of the border between two areas.
  const root = await repository(t, {
    "sources/paraglidingearth/sites/at.json": [site("1", 37.9999, 12, { name: "Hill", takeoff_description: "Steil" })],
    "sources/own/sites/12.json": [{ ...record("12", 38.0001, { rules: [entry("fr", RULE)] }), name: "Hill" }],
    [OWN_FILE]: { [textId(RULE)]: ENGLISH },
  });
  const built = await published(t, root);
  assert.deepEqual(await built.errors(), []);
  assert.deepEqual((await built.json("all/launches.geojson")).features.map(({ properties }) => properties.members), [["pge:1", "own:12"]]);
  const at = (file) => path.join(built.dir, "v2", file);
  const index = await built.json("translations/en/index.json");
  assert.deepEqual(index.files.map(({ path: file }) => file), ["own/-26_12_64.json", "own/38_12_64.json"]);
  const relist = async (files) => {
    const text = formatJson({ ...index, files });
    await writeFile(at("translations/en/index.json"), text);
    for (const set of ["own", "all"]) {
      const manifest = await built.json(`${set}/manifest.json`);
      Object.assign(manifest.translations[0].index, { bytes: Buffer.byteLength(text), sha256: sha256(text) });
      await writeFile(at(`${set}/manifest.json`), formatJson(manifest));
    }
    return (await built.errors()).join();
  };
  const [joined, ownFile] = index.files;
  // The file of the joined place moved to the other member, which does not have the text.
  await mkdir(at("translations/en/pge"));
  await writeFile(at(`translations/en/pge/${joined.area}.json`), await readFile(at(`translations/en/${joined.path}`)));
  const moved = { ...joined, source: "pge", path: `pge/${joined.area}.json` };
  assert.match(await relist([joined, ownFile, moved]), /translations of texts that pge does not have in this area/u);
  await rm(at(`translations/en/${joined.path}`));
  await rm(at(`translations/en/${moved.path}`));
  assert.match(await relist([ownFile]), /own -26_12_64 lacks 1 translations that other files have/u);
});

test("the archive, the page and the examples of the documents show the same for every text, in an area and in the whole world", async (t) => {
  // “NO” in French is a wind direction. In English, and in a language that nobody has told, it is another text.
  const cases = [
    ["fr", "NO", "NW"], ["en", "NO", undefined], ["und", "NO", undefined], ["fr", RULE, ENGLISH], ["und", RULE, undefined],
    ["it", "Prato", "Meadow by a person"], ["und", "Prato", "Lawn by a person"], ["fr", "Pré", undefined],
  ];
  const root = await repository(t, {
    // Each case is a launch of its own, far from the others.
    ...Object.fromEntries(cases.map(([lang, text], index) => [`sources/own/sites/${20 + index}.json`, [record(String(20 + index), 10 + 8 * index, { rules: [entry(lang, text)] })]])),
    [OWN_FILE]: ordered({ [textId("NO")]: "NW", [textId(RULE)]: ENGLISH, [textId("Prato", "it")]: "Machine" }),
    "translations/en/people/own.json": ordered({ [textId("Prato", "it")]: byPerson("Meadow by a person"), [textId("Prato", "und")]: byPerson("Lawn by a person") }),
  });
  const { dir, json, errors } = await published(t, root);
  assert.deepEqual(await errors(), []);
  const expected = cases.map(([, , english]) => english);
  const manifest = await json("all/manifest.json");
  const inCases = (features) => cases.map((_, index) => features.find(({ id }) => id === `own:${20 + index}`).properties.texts.rules[0]);
  const originals = inCases((await json("all/launches.geojson")).features);

  const archived = JSON.parse(readZip(await readFile(path.join(dir, "v2/all/with-english.zip"))).get("launches.geojson")).features;
  assert.deepEqual(inCases(archived).map(({ translations, machineTranslations }) => translations?.en ?? machineTranslations?.en), expected);

  const fetched = (address) => json(new URL(address).pathname.replace(/^\/v2\//u, ""));
  t.mock.method(globalThis, "fetch", async (address) => ({ json: () => fetched(address) }));
  const exampleOf = (text, first) => [...text.matchAll(/```js\n([^]*?)```/gu)].map(([, code]) => code).find((code) => code.startsWith(first));
  const run = (code) => import(`data:text/javascript,${encodeURIComponent(code)}`);
  const manifestUrl = "https://openlaunches.org/v2/all/manifest.json";
  const areas = originals.map((_, index) => manifest.launches.tiles.find(({ south }) => south === 10 + 8 * index).area);
  assert.ok(new Set(areas).size > 1);

  const format = exampleOf(await readFile(new URL("../docs/v2/format.md", import.meta.url), "utf8"), "const json =");
  const { translationsInto, textFor } = await run(`${format}\nexport { translationsInto, textFor };`);
  for (const areaOf of [() => undefined, (index) => areas[index]]) {
    const shown = await Promise.all(originals.map(async (entry, index) => {
      const { lang, text } = textFor(entry, ["en"], [{ lang: "en", ...(await translationsInto("en", manifest, manifestUrl, areaOf(index))) }]);
      return text === entry.text && lang === entry.lang ? undefined : text;
    }));
    assert.deepEqual(shown, expected);
  }

  const { features } = await run(`${exampleOf(await readFile(path.join(dir, "llms.txt"), "utf8"), "const get =")}\nexport { features };`);
  assert.deepEqual(inCases(features).map(({ translation }) => translation), expected);

  const load = translationLoader(fetched);
  const set = { manifestUrl, sources: manifest.sources.map(({ key }) => key), translations: manifest.translations };
  assert.deepEqual(await Promise.all(originals.map(async (entry, index) => {
    let lists = [];
    await load(set, areas[index], [entry], "en", (found) => { lists = found; });
    return translationOf(entry, lists, "en")?.text;
  })), expected);
});

test("a reader of Spanish gets the Spanish originals of a place as they are, else Spanish, else English, on the page and by the documents", async (t) => {
  const texts = [["es", "Prohibido con lluvia", undefined], ["und", "Interdit", undefined], ["fr", RULE, ENGLISH], ["it", "Prato", "Prado"], ["es-MX", "Solo socios", undefined]];
  const root = await repository(t, {
    "sources/own/sites/12.json": [record("12", 48, { rules: texts.map(([lang, text]) => entry(lang, text)) })],
    [OWN_FILE]: ordered({ [textId("Prohibido con lluvia", "es")]: "Forbidden in rain", [textId(RULE)]: ENGLISH, [textId("Prato", "it")]: "Meadow", [textId("Solo socios", "es-MX")]: "Members only" }),
    "translations/es/people/own.json": { [textId("Prato", "it")]: byPerson("Prado") },
  });
  const { json } = await published(t, root);
  const manifest = await json("all/manifest.json");
  const manifestUrl = "https://openlaunches.org/v2/all/manifest.json";
  const { rules } = (await json("all/launches.geojson")).features.find(({ id }) => id === "own:12").properties.texts;
  const expected = texts.map(([, , shown]) => shown);
  const fetched = (address) => json(new URL(address).pathname.replace(/^\/v2\//u, ""));

  let lists = [];
  const set = { manifestUrl, sources: manifest.sources.map(({ key }) => key), translations: manifest.translations };
  await translationLoader(fetched)(set, manifest.launches.tiles.find(({ south }) => south === 48).area, rules, "es", (found) => { lists = found; });
  assert.deepEqual(lists.map(({ lang }) => lang), ["es", "en"]);
  assert.deepEqual(rules.map((it) => translationOf(it, lists, "es")?.text), expected);

  t.mock.method(globalThis, "fetch", async (address) => ({ json: () => fetched(address) }));
  const [, code] = (await readFile(new URL("../docs/v2/format.md", import.meta.url), "utf8")).match(/```js\n(const json = [^]*?)```/u);
  const { translationsInto, textFor } = await import(`data:text/javascript,${encodeURIComponent(`${code}\nexport { translationsInto, textFor };`)}`);
  const both = await Promise.all(["es", "en"].map(async (lang) => ({ lang, ...(await translationsInto(lang, manifest, manifestUrl)) })));
  assert.deepEqual(rules.map((it) => textFor(it, ["es"], both).text), texts.map(([, text, shown]) => shown ?? text));
});

test("the check of the build finds wrong, missing, foreign and lost translations", async (t) => {
  const root = await repository(t, { ...FILES, [OWN_FILE]: { [textId(RULE)]: ENGLISH } });
  const FILE = "translations/en/own/38_12_64.json";
  const INDEX = "translations/en/index.json";
  const errorsAfter = async (change) => {
    const built = await published(t, root);
    const at = (file) => path.join(built.dir, "v2", file);
    /** Changes a JSON file, and its hash where it is listed, up to the manifests. */
    const edit = async (file, changeContent) => {
      const content = await built.json(file);
      changeContent(content);
      await writeFile(at(file), formatJson(content));
      const listed = { bytes: Buffer.byteLength(formatJson(content)), sha256: sha256(formatJson(content)) };
      if (file === FILE) await edit(INDEX, ({ files: [line] }) => Object.assign(line, listed));
      if (file === INDEX) for (const set of ["own", "all"]) await edit(`${set}/manifest.json`, ({ translations: [{ index }] }) => Object.assign(index, listed));
    };
    await change({ at, edit });
    return (await built.errors()).join("\n");
  };
  assert.match(await errorsAfter(({ at }) => writeFile(at(FILE), "{}")), /own\/38_12_64\.json has another size or sha256/u);
  assert.match(await errorsAfter(({ at }) => writeFile(at(INDEX), "{}")), /en\/index\.json has another size or sha256/u);
  assert.match(await errorsAfter(({ at }) => rm(at(FILE))), /is missing or unreadable/u);
  assert.match(await errorsAfter(({ at }) => writeFile(at("translations/en/own/1_2_3.json"), "{}")), /1_2_3\.json is in no index/u);
  assert.match(await errorsAfter(({ edit }) => edit(FILE, (content) => { content.machineTranslations["0".repeat(16)] = "x"; })), /1 translations of texts that own does not have in this area, such as 0{16}/u);
  assert.match(await errorsAfter(({ edit }) => edit(FILE, (content) => { content.translations = content.machineTranslations; })), /both by a person and by a machine/u);
  assert.match(await errorsAfter(({ edit }) => edit(FILE, (content) => { content.machineTranslations[textId(RULE)] = "Other"; })), /with-english\.zip has other launches or translations/u);
  assert.match(await errorsAfter(({ edit }) => edit("own/manifest.json", (manifest) => { manifest.translations = []; })), /own: the manifest does not name the translations into en/u);
  assert.match(await errorsAfter(({ edit }) => edit("own/manifest.json", (manifest) => { delete manifest.launches.tiles[0].area; })), /texts without an area/u);
  assert.match(await errorsAfter(({ edit }) => edit("own/manifest.json", (manifest) => { manifest.launches.tiles[0].area = "44_10_4"; })), /is not inside its area 44_10_4[^]*overlap/u);
  assert.match(await errorsAfter(({ edit }) => edit(INDEX, (index) => { index.lang = "fr"; })), /en\/index\.json names another language/u);
  assert.match(await errorsAfter(({ edit }) => edit(FILE, (content) => { content.lang = "fr"; })), /38_12_64\.json names another language/u);
  assert.match(await errorsAfter(({ edit }) => edit("own/manifest.json", ({ translations: [{ index }] }) => { index.bytes = 1; })), /another size or hash of the index of en/u);
  assert.match(await errorsAfter(({ at }) => rm(at("translations/LICENSE.txt"))), /translations\/LICENSE\.txt is missing/u);
  // An id of another text of the place in the whole file, with its right hash in the manifest.
  assert.match(await errorsAfter(async ({ at, edit }) => {
    const file = at("own/launches.geojson");
    const text = (await readFile(file, "utf8")).replaceAll(textId(RULE), textId("Pré"));
    await writeFile(file, text);
    await edit("own/manifest.json", ({ launches }) => Object.assign(launches.geojson, { bytes: Buffer.byteLength(text), sha256: sha256(text) }));
  }), /own: launches\.geojson has a text with a wrong id/u);
  // A second feature with the id of a place, before the right one.
  assert.match(await errorsAfter(async ({ at, edit }) => {
    const file = at("own/launches.geojson");
    const content = JSON.parse(await readFile(file, "utf8"));
    content.features.unshift(structuredClone(content.features[0]));
    content.features[0].properties.texts.rules[0].id = textId("Pré");
    await writeFile(file, JSON.stringify(content));
    await edit("own/manifest.json", ({ launches }) => Object.assign(launches.geojson, { bytes: Buffer.byteLength(JSON.stringify(content)), sha256: sha256(JSON.stringify(content)) }));
  }), /two features with one id[^]*has a text with a wrong id/u);
  // Another place instead of one of the tiles; without texts nothing else tells the two apart.
  assert.match(await errorsAfter(async ({ at, edit }) => {
    const file = at("own/launches.geojson");
    const content = JSON.parse(await readFile(file, "utf8"));
    content.features[0].id = "own:999";
    await writeFile(file, JSON.stringify(content));
    await edit("own/manifest.json", ({ launches }) => Object.assign(launches.geojson, { bytes: Buffer.byteLength(JSON.stringify(content)), sha256: sha256(JSON.stringify(content)) }));
  }), /own: launches\.geojson lacks launches of the tiles/u);
});

test("the file of the translations is checked, and the message does not repeat a contact", async (t) => {
  const errorsOf = (text) => textFileErrors({ [textId("a")]: text }, machineFiles("en")).join();
  for (const text of [ENGLISH, "Wind <15 km/h\n- or less", "[private phone removed, see the source record]"]) assert.equal(errorsOf(text), "");
  for (const [text, error] of [[" ", /empty/u], [1, /empty/u], ["a ", /white space/u], ["a\r\nb", /white space/u], ["<b>No</b>", /markup/u], ["a &amp; b", /markup/u], ["<script>x</script>", /markup/u], ["<img src=x>", /markup/u], ["a\u0007", /signs/u], ["d\uFFFDco", /signs/u]]) {
    assert.match(errorsOf(text), error);
  }
  assert.match(textFileErrors({ abc: "a" }, machineFiles("en")).join(), /invalid id/u);
  assert.match(textFileErrors({ b000000000000000: "a", a000000000000000: "a" }, machineFiles("en")).join(), /order/u);
  assert.match(textFileErrors([], machineFiles("en")).join(), /not an object/u);

  const root = await repository(t, { [OWN_FILE]: { [textId(RULE)]: "Call +43 660 0100100" } });
  const { sources } = await readSources(root);
  await assert.rejects(readTranslations(root, sources), ({ message }) => /translations\/en\/own\.json .*contact data/u.test(message) && !message.includes("660"));
});

test("the check finds a file of no source and a wrong translation", async (t) => {
  const check = async (name, translations) => checkTextFiles(await repository(t, { [`translations/en/${name}`]: translations }), machineFiles("en"), ["own"]);
  assert.deepEqual(await check("own.json", { [textId(RULE)]: ENGLISH }), []);
  assert.deepEqual(await check("other.json", {}), ["other.json is not of a source"]);
  assert.match((await check("own.json", { [textId(RULE)]: "a " })).join(), /^own\.json .*white space/u);
});

test("a contact stays in a translation only when its original has it", () => {
  const original = "Appeler le club : 01 23 45 67 89";
  const set = { id: "own", launches: [{ id: "own:1", texts: { rules: [entry("fr", original)] } }], landings: [] };
  const translate = (en) => chooseTranslations([set], "en", { machine: new Map([["own", { [textId(original)]: en }]]), people: new Map() }).choose(entry("fr", original));
  assert.equal(translate("Call the club: 01 23 45 67 89").isByPerson, false);
  assert.throws(() => translate("Call the club: 01 23 45 67 80"), ({ message }) => /its original does not have/u.test(message) && !message.includes("67 80"));
});

test("the script lists what is missing, adds translations in a fixed order and removes those whose text is gone", async (t) => {
  const more = "Décollage raide.";
  const root = await repository(t, { ...FILES, "sources/own/sites/14.json": [record("14", 50, { description: [entry("fr", more)] })] });
  const stored = () => readFile(path.join(root, OWN_FILE), "utf8");
  // A text that two places have is there once.
  assert.deepEqual((await missingTranslations(root, "en")).map(({ id, lang, text }) => [id, lang, text]), [more, RULE].map((text) => [textId(text), "fr", text]));

  await assert.rejects(addTranslations(root, "en", [{ id: textId(more), text: "Steep." }, { id: textId(RULE), text: "<b>x</b>" }]), /Nothing is written[^]*markup/u);
  await assert.rejects(addTranslations(root, "en", [{ id: textId(RULE), text: { en: "No" } }]), /Nothing is written[^]*no text/u);
  await assert.rejects(stored());
  assert.deepEqual(await addTranslations(root, "en", [{ id: textId(RULE), text: "?? wrong" }, { id: textId(more), text: "Steep launch.\r\n" }, { id: "0".repeat(16), text: "x" }]), ["0".repeat(16)]);
  await addTranslations(root, "en", [{ id: textId(RULE), text: ENGLISH }]);
  const both = Object.fromEntries([[textId(RULE), ENGLISH], [textId(more), "Steep launch."]].sort());
  assert.equal(await stored(), formatJson(both));
  assert.deepEqual(await missingTranslations(root, "en"), []);
  assert.deepEqual(await unusedTranslations(root, "en"), []);

  await writeFile(path.join(root, "sources/own/sites/14.json"), formatJson([record("14", 50, { description: [entry("fr", "Décollage plat.")] })]));
  assert.deepEqual(await unusedTranslations(root, "en", { isRemoved: true }), [{ source: "own", id: textId(more) }]);
  assert.equal(await stored(), formatJson({ [textId(RULE)]: ENGLISH }));
});

test("the script keeps the files of other languages too, and refuses what is no language", async (t) => {
  const root = await repository(t, FILES);
  assert.deepEqual((await missingTranslations(root, "de")).map(({ lang, text }) => `${lang} ${text}`), ["en Meadow", "fr Pré", `fr ${RULE}`]);
  await addTranslations(root, "de", [{ id: textId("Pré"), text: "Wiese" }]);
  assert.deepEqual(await readJson(path.join(root, "translations/de/own.json")), { [textId("Pré")]: "Wiese" });
  // The tag of Indonesian is a name of a field.
  assert.deepEqual(await addTranslations(root, "id", [{ id: textId("Pré"), text: "Padang rumput" }]), []);
  assert.deepEqual(await readJson(path.join(root, "translations/id/own.json")), { [textId("Pré")]: "Padang rumput" });
  await assert.rejects(addTranslations(root, "../x", []), /no tag of a language/u);
});

test("beside an edited text are the others of its topic, and none beside an added or translated one", () => {
  const [french, german, unknown] = [entry("fr", RULE), entry("de", "Nicht bei Westwind."), entry("und", "S")];
  const texts = [french, german, unknown];
  const beside = (lang, edited) => textsBesideEdited(texts, { lang, key: edited && textKey(edited) });
  assert.deepEqual(beside("fr", french), [german, unknown]);
  assert.deepEqual(beside("en", unknown), [french, german]);
  assert.deepEqual(beside("fr"), []);
  assert.deepEqual(beside("en", french), [], "a translation replaces nothing");
  assert.deepEqual(beside("fr", entry("fr", "gone")), []);
  assert.deepEqual(textsBesideEdited([french], { lang: "fr", key: textKey(french) }), []);
});
