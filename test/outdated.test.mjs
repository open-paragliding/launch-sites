// The translations whose original has changed: what is recorded, who gets it, and when it goes.

import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { CONSENT, translationKey } from "../site/contribute/form.js";
import { buildSite, writeSite } from "../src/build-site.mjs";
import { checkSite } from "../src/check-build.mjs";
import { deliver, writeWork } from "../src/contributed.mjs";
import { planContribution } from "../src/contribution.mjs";
import { proposeContribution } from "../src/contribution-pull-request.mjs";
import { importSource } from "../src/import.mjs";
import { checkOutdated, keepTranslation, noteOutdated, outdatedLines, outdatedNote, recordOutdated } from "../src/outdated.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { issueBody } from "../src/queue-worker.mjs";
import { formatJson, readJson } from "../src/source.mjs";
import * as pge from "../src/sources/pge.mjs";
import { idInLanguage, idOfWords } from "../src/text-files.mjs";
import { sha256 } from "../src/tiles.mjs";
import { checkTranslations, readTranslations, withTranslations } from "../src/translations.mjs";
import { addLanguages } from "../src/update-languages.mjs";
import { addTranslations, missingTranslations, readState, recordSince, unusedTranslations } from "../src/update-translations.mjs";
import { readZip } from "../src/zip.mjs";
import { geoJson, repository, site } from "./sites.mjs";

const OLD = "Interdit par vent d'ouest.";
const NEW = "Interdit par vent d'est.";
const OTHER = "Parking au village.";
const GERMAN = "Bei Westwind verboten.";
const OUTDATED = "translations/de/outdated";
const PEOPLE = "translations/de/people/own.json";
const MACHINE = "translations/de/own.json";
const idOf = (text, lang = "fr") => idInLanguage({ lang, text });
const byPerson = (text) => ({ text, date: "2027-01-15", issue: 7 });
const record = (id, texts) => ({
  id, place: "launch", lat: 48, lon: Number(id), observed: "2026-08-15", issue: Number(id),
  texts: Object.fromEntries(Object.entries(texts).map(([topic, list]) => [topic, [list].flat().map((text) => ({ source: "own", lang: "fr", ...(typeof text === "string" ? { text } : text) }))])),
});
const fileOf = (id) => `sources/own/sites/${id}.json`;
const placesOf = (places) => Object.fromEntries(Object.entries(places).map(([id, texts]) => [fileOf(id), [record(id, texts)]]));

/** Changes places as a step does, null for one that goes, and records what that makes outdated. */
async function change(root, places, writer = "own") {
  const before = await readSources(root);
  for (const [id, texts] of Object.entries(places)) {
    if (texts) await writeFile(path.join(root, fileOf(id)), formatJson([record(id, texts)]));
    else await rm(path.join(root, fileOf(id)));
  }
  return recordOutdated(root, writer, before, await readSources(root));
}
const recorded = (root, writer = "own") => readJson(path.join(root, OUTDATED, `${writer}.json`)).catch(({ code }) => code);
const outdatedIn = async (root) => (await readState(root, "de")).outdated;
const errorsIn = async (root) => [...(await checkTranslations(root, ["pge", "own"])), ...(await checkOutdated(root, "de", await readSources(root))).errors];
/** Builds and checks the site. `published` are the outdated translations into German by the new id, the same in the files by area and that of the language. */
async function build(root) {
  const input = await readSources(root);
  const dir = path.join(root, "build");
  await writeSite(dir, buildSite({ sets: makeSets(input), stored: await readTranslations(root, input.sources) }));
  const json = (file) => readJson(path.join(dir, "v2", file));
  const errors = async () => (await checkSite(dir, await readJson(path.join(root, "sets.json")))).errors;
  assert.deepEqual(await errors(), []);
  const whole = await json("all/translations/de.json").catch(() => ({}));
  return { dir, json, errors, whole, published: whole.outdatedTranslations };
}
const publishedIn = async (root) => (await build(root)).published;
async function temporary(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-outdated-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("one changed word: the record has what the translation was made from, and the model gets it with the new text", async (t) => {
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD, access: OTHER } }), [MACHINE]: { [idOf(OLD)]: GERMAN } });
  const [{ lang, outdated }] = await change(root, { 12: { rules: NEW, access: OTHER } });
  assert.deepEqual([lang, outdated.map(({ id, now }) => [id, now.map((it) => it.id)])], ["de", [[idOf(OLD), [idOf(NEW)]]]]);
  assert.deepEqual(await recorded(root), { [idOf(OLD)]: { lang: "fr", text: OLD, places: ["own:12 rules"], by: "machine" } });
  assert.deepEqual(await errorsIn(root), []);

  const was = { lang: "fr", text: OLD, translation: GERMAN, by: "machine" };
  assert.deepEqual(await missingTranslations(root, "de"), [{ id: idOf(OTHER), lang: "fr", topic: "access", text: OTHER }, { id: idOf(NEW), lang: "fr", topic: "rules", text: NEW, was }]);
  const dir = path.join(await temporary(t), "work");
  await writeWork("de", dir, idOf(NEW)[0], await readState(root, "de"));
  assert.deepEqual((await readJson(path.join(dir, "de-001.json"))).find(({ id }) => id === idOf(NEW)).was, was);

  // The one who delivers leaves the record alone, and it does not count any more.
  await writeFile(path.join(dir, "de-001.out.json"), formatJson([{ id: idOf(NEW), text: "Bei Ostwind verboten." }]));
  await deliver(root, "de", dir, await readState(root, "de"), { model: "gpt-6", effort: "high" });
  assert.deepEqual([await outdatedIn(root), Object.keys(await recorded(root))], [[], [idOf(OLD)]]);
  // So it does not come back with the next change; the translation of the contribution takes its place.
  const last = "Interdit par vent du nord.";
  await change(root, { 12: { rules: last, access: OTHER } });
  assert.deepEqual(Object.keys(await recorded(root)), [idOf(NEW)]);

  assert.deepEqual(await unusedTranslations(root, "de"), [{ source: "own", id: idOf(OLD) }]);
  await addTranslations(root, "de", [{ id: idOf(last), text: "Bei Nordwind verboten." }]);
  assert.deepEqual(await outdatedIn(root), []);
});

test("a translation by a person stays until it is bound to the new text or taken out, also beside one by a machine", async (t) => {
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD } }), [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) } });
  await change(root, { 12: { rules: [OTHER, NEW] } });
  await addTranslations(root, "de", [{ id: idOf(NEW), text: "Maschine" }, { id: idOf(OTHER), text: "Parkplatz" }]);
  const outdated = await outdatedIn(root);
  assert.deepEqual(outdated.map(({ now }) => now.map(({ text }) => text)), [[NEW, OTHER]]);
  assert.deepEqual(outdatedLines(outdated, "de"), [
    `${idOf(OLD)}  by a person, 2027-01-15, issue 7  own:12 rules\nwas: (fr) ${OLD}\nnow ${idOf(NEW)}: (fr) ${NEW}\nnow ${idOf(OTHER)}: (fr) ${OTHER}\ntranslation: ${GERMAN}\n`,
    "Outdated translations into de: 1 by people and 0 by machines",
  ]);
  // The new texts have translations, so it is not published.
  assert.doesNotMatch(JSON.stringify((await build(root)).whole), new RegExp(`${idOf(OLD)}|${GERMAN}|outdated`, "u"));

  await assert.rejects(keepTranslation(root, "de", idOf(OLD), "0".repeat(16)), /no text/u);
  await assert.rejects(keepTranslation(root, "de", idOf(NEW), idOf(OTHER)), /still there/u);
  await assert.rejects(keepTranslation(root, "de", "0".repeat(16), idOf(NEW)), /no translation/u);
  await keepTranslation(root, "de", idOf(OLD), idOf(NEW));
  assert.deepEqual(await readJson(path.join(root, PEOPLE)), { [idOf(NEW)]: byPerson(GERMAN) });
  assert.deepEqual(await outdatedIn(root), []);
  assert.deepEqual(await errorsIn(root), []);
  const { wanted, choose } = await readState(root, "de");
  assert.deepEqual(choose(wanted.find(({ id }) => id === idOf(NEW))), { text: GERMAN, isByPerson: true });
});

test("a machine starts from the translation of a person before that of a machine; what it makes is its own, and the one of the person stays outdated", async (t) => {
  const nearer = "Interdit par vent d'est !";
  const root = await repository(t, { ...placesOf({ 12: { rules: [OLD, nearer] } }), [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) }, [MACHINE]: Object.fromEntries([[idOf(OLD), "Alt"], [idOf(nearer), "Maschine"]].sort()) });
  await change(root, { 12: { rules: NEW } });
  assert.deepEqual(Object.values(await recorded(root)).map(({ by }) => by).sort(), ["machine", "person"]);
  const [{ id, was }] = await missingTranslations(root, "de");
  assert.deepEqual([id, was], [idOf(NEW), { lang: "fr", text: OLD, translation: GERMAN, by: "person" }]);
  await addTranslations(root, "de", [{ id, text: "Bei Ostwind verboten." }]);
  const { wanted, choose, outdated } = await readState(root, "de");
  assert.deepEqual(choose(wanted[0]), { text: "Bei Ostwind verboten.", isByPerson: false });
  assert.deepEqual(outdated.map((entry) => [entry.id, entry.now.map((it) => it.id)]), [[idOf(OLD), [id]]]);
  assert.deepEqual(await readJson(path.join(root, PEOPLE)), { [idOf(OLD)]: byPerson(GERMAN) });
});

test("until the new text has a translation, the former one is published in a list of its own, and counts nowhere", async (t) => {
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD, access: OTHER } }), [MACHINE]: Object.fromEntries([[idOf(OLD), GERMAN], [idOf(OTHER), "Parkplatz"]].sort()), "translations/en/own.json": { [idOf(OLD)]: "Forbidden in west wind." } });
  assert.equal(await publishedIn(root), undefined);
  await change(root, { 12: { rules: NEW, access: OTHER } });
  const former = { text: GERMAN, original: OLD, by: "machine" };
  const { dir, json, errors, whole } = await build(root);
  assert.deepEqual(whole, { lang: "de", machineTranslations: { [idOf(OTHER)]: "Parkplatz" }, outdatedTranslations: { [idOf(NEW)]: former } });
  const index = await json("translations/de/index.json");
  assert.deepEqual([index.files[0].count, await json(`translations/de/${index.files[0].path}`)], [1, whole]);
  // A file can have only outdated ones. Cloudbase Predictor to 1.13.0 still wants one of the other two lists.
  const english = (await json("translations/en/index.json")).files;
  assert.deepEqual(english.map(({ count }) => count), [0]);
  const alone = { lang: "en", machineTranslations: {}, outdatedTranslations: { [idOf(NEW)]: { text: "Forbidden in west wind.", original: OLD, by: "machine" } } };
  assert.deepEqual([await json(`translations/en/${english[0].path}`), await json("all/translations/en.json")], [alone, alone]);
  assert.match(await readFile(path.join(dir, "llms.txt"), "utf8"), /German, `de`, 50 % translated/u);
  const archive = readZip(await readFile(path.join(dir, "v2/all/with-english.zip")));
  assert.doesNotMatch([...archive.values()].join(), /Forbidden|utdatedTranslations/u);

  // Only the reader who asks for it gets it, from the example of the document.
  const [, code] = (await readFile(new URL("../docs/v2/format.md", import.meta.url), "utf8")).match(/```js\n(const json = [^]*?)```/u);
  const { textFor } = await import(`data:text/javascript,${encodeURIComponent(`${code}\nexport { textFor };`)}`);
  const lists = [{ lang: "de", people: {}, machine: whole.machineTranslations, outdated: whole.outdatedTranslations }];
  const entry = { id: idOf(NEW), lang: "fr", text: NEW };
  assert.deepEqual(textFor(entry, ["de"], lists), { lang: "fr", text: NEW });
  assert.deepEqual(textFor(entry, ["de"], lists, true), { lang: "de", text: GERMAN, isMachine: true, isOutdated: true });

  // The check of the build, with the right hashes up to the manifests.
  const errorsWith = async (outdatedTranslations) => {
    const put = async (file, content) => {
      await writeFile(path.join(dir, "v2", file), formatJson(content));
      return { bytes: Buffer.byteLength(formatJson(content)), sha256: sha256(formatJson(content)) };
    };
    const line = { ...index.files[0], ...(await put(`translations/de/${index.files[0].path}`, { ...whole, outdatedTranslations })) };
    const listed = await put("translations/de/index.json", { ...index, files: [line] });
    for (const set of ["own", "all"]) {
      const manifest = await json(`${set}/manifest.json`);
      Object.assign(manifest.translations.find(({ lang }) => lang === "de").index, listed);
      await put(`${set}/manifest.json`, manifest);
    }
    return (await errors()).join("\n");
  };
  assert.match(await errorsWith({}), /has an empty list[^]*de\.json has other translations/u);
  assert.match(await errorsWith({ [idOf(OTHER)]: former }), /in two of its lists/u);
  assert.match(await errorsWith({ [idOf(OLD)]: former }), /of texts that own does not have/u);
  const contact = await errorsWith({ [idOf(NEW)]: { ...former, original: `${OLD} Tel. +43 660 0100100` } });
  assert.match(contact, new RegExp(`contact data in the outdated translation for ${idOf(NEW)}`, "u"));
  assert.doesNotMatch(contact, /660/u);

  await addTranslations(root, "de", [{ id: idOf(NEW), text: "Bei Ostwind verboten." }]);
  assert.equal(await publishedIn(root), undefined);
});

test("one former translation is published for a text: by a person before a machine, and only for the text that took its place", async (t) => {
  const nearer = "Interdit par vent d'est !";
  const start = { ...placesOf({ 12: { rules: [OLD, nearer] } }), [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) }, [MACHINE]: { [idOf(nearer)]: "Maschine" } };
  const both = await repository(t, start);
  await change(both, { 12: { rules: NEW } });
  assert.deepEqual(await publishedIn(both), { [idOf(NEW)]: { text: GERMAN, original: OLD, by: "person" } });

  // The most similar of two new texts gets it. When that is translated, the other one still does not.
  const [north, longer] = ["Interdit par vent du nord.", "Interdit par vent d'ouest !"];
  const two = await repository(t, { ...placesOf({ 12: { rules: OLD } }), [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) } });
  await change(two, { 12: { rules: [north, longer] } });
  assert.deepEqual(Object.keys(await publishedIn(two)), [idOf(longer)]);
  await addTranslations(two, "de", [{ id: idOf(longer), text: "Maschine" }]);
  assert.equal(await publishedIn(two), undefined);

  for (const [name, texts] of Object.entries({ gone: { access: OTHER }, "too different": { rules: "Atterrissage en juin seulement." }, "in the language itself": { rules: { lang: "de", text: NEW } } })) {
    const root = await repository(t, { ...placesOf({ 12: { rules: OLD } }), [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) } });
    await change(root, { 12: texts });
    assert.equal(await publishedIn(root), undefined, name);
  }
});

test("a text at two places that changes differently gives its translation to both, and each source has only its own former texts", async (t) => {
  const one = "Interdit par vent du nord-ouest.";
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD }, 13: { rules: OLD }, 14: { rules: OTHER } }), [MACHINE]: { [idOf(OLD)]: GERMAN } });
  await change(root, { 12: { rules: NEW }, 13: { rules: one } });
  const former = { text: GERMAN, original: OLD, by: "machine" };
  assert.deepEqual(await publishedIn(root), Object.fromEntries([NEW, one].map((text) => [idOf(text), former])));

  // The new text is in two sources, and only in one of them it took the place of another.
  const pge = await repository(t, {
    ...placesOf({ 12: { rules: OLD } }), [MACHINE]: { [idOf(OLD)]: GERMAN },
    "sources/paraglidingearth/sites/at.json": [site("1", 47, 11, { flight_rules: NEW })], "languages/pge.json": { [idOfWords(NEW)]: "fr" },
  });
  await change(pge, { 12: { rules: NEW } });
  const { json } = await build(pge);
  assert.deepEqual((await json("translations/de/index.json")).files.map(({ source }) => source), ["own"]);
});

test("a new text without a language has the former translation too, with the language of its original", async (t) => {
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD } }), [MACHINE]: { [idOf(OLD)]: GERMAN } });
  await change(root, { 12: { rules: { lang: "und", text: NEW } } });
  assert.deepEqual(await publishedIn(root), { [idOf(NEW, "und")]: { text: GERMAN, original: OLD, originalLang: "fr", by: "machine" } });
});

test("what was taken out of a text does not come back with its former translation, also not after the next change", async (t) => {
  const named = "Demander a Paul Muster avant de voler ici.";
  for (const [name, text] of Object.entries({ "taken out": "Demander avant de voler ici.", "with a note": "Demander a [private name removed, see the source record] avant de voler ici." })) {
    const root = await repository(t, { ...placesOf({ 12: { rules: named } }), [PEOPLE]: { [idOf(named)]: byPerson("Paul Muster fragen.") } });
    await change(root, { 12: { rules: text } }, "7");
    assert.equal((await recorded(root, "7"))[idOf(named)].isPrivate, true, name);
    assert.equal(await publishedIn(root), undefined, name);
    await change(root, { 12: { rules: text.replace("voler", "décoller") } });
    assert.deepEqual([await publishedIn(root), await errorsIn(root)], [undefined, []], name);
  }
  // The name was in two versions, and goes with the second: the record of the first is in the file of another writer.
  const second = named.replace("voler", "décoller");
  const root = await repository(t, { ...placesOf({ 12: { rules: named } }), [PEOPLE]: { [idOf(named)]: byPerson("Paul Muster fragen.") } });
  await change(root, { 12: { rules: second } }, "7");
  assert.equal(Object.keys(await publishedIn(root)).length, 1);
  await change(root, { 12: { rules: second.replace("a Paul Muster ", "") } });
  assert.equal(await publishedIn(root), undefined);
  // The mark is in the file of the step alone, so that it conflicts with no other open pull request.
  assert.deepEqual([(await recorded(root, "7"))[idOf(named)].isPrivate, (await recorded(root))[idOf(named)].isPrivate], [undefined, true]);
  await change(root, { 12: { rules: "Demander avant de décoller là." } });
  assert.deepEqual([await publishedIn(root), await errorsIn(root)], [undefined, []]);

  // The same for a machine, whose record did not count any more when the name was taken out.
  const machine = await repository(t, { ...placesOf({ 12: { rules: named } }), [MACHINE]: { [idOf(named)]: "Paul Muster fragen." } });
  await change(machine, { 12: { rules: second } }, "repair");
  await addTranslations(machine, "de", [{ id: idOf(second), text: "Vor dem Start Paul Muster fragen." }]);
  await change(machine, { 12: { rules: second.replace("a Paul Muster ", "") } });
  await change(machine, { 12: { rules: "Demander avant de décoller là." } });
  assert.deepEqual([(await recorded(machine))[idOf(named)].isPrivate, await publishedIn(machine)], [true, undefined]);

  // The whole text goes, alone or beside another one, or for one that is too different, and comes back without the name.
  for (const [name, [before, between]] of Object.entries({
    alone: [named, undefined], "beside another": [[named, OTHER], OTHER], "beside a similar one": [[named, second], second], different: [named, OTHER],
  })) {
    const whole = await repository(t, { ...placesOf({ 12: { rules: before, access: OTHER } }), [PEOPLE]: { [idOf(named)]: byPerson("Paul Muster fragen.") } });
    await change(whole, { 12: { ...(between && { rules: between }), access: OTHER } });
    assert.deepEqual([(await recorded(whole))[idOf(named)].isPrivate, await publishedIn(whole)], [true, undefined], name);
    await change(whole, { 12: { rules: "Demander au club avant de voler ici.", access: OTHER } });
    assert.deepEqual([await publishedIn(whole), (await outdatedIn(whole)).length, await errorsIn(whole)], [undefined, 1, []], name);
  }

  // The text with the name is at two places, and goes at one after the other. A former version of it is recorded for the first.
  const twice = await repository(t, { ...placesOf({ 12: { rules: named }, 13: { rules: second } }), [PEOPLE]: { [idOf(named)]: byPerson("Paul Muster fragen.") } });
  await change(twice, { 12: { rules: second } });
  await change(twice, { 12: { rules: "Demander avant de décoller ici." } });
  assert.equal(await publishedIn(twice), undefined);
  await change(twice, { 13: { rules: "Demander avant de décoller ici." } });
  assert.deepEqual([await publishedIn(twice), await errorsIn(twice)], [undefined, []]);

  // A record without the mark, as one from before there was any.
  const unmarked = await repository(t, {
    ...placesOf({ 12: { rules: named.replace("a Paul Muster ", "") } }), [PEOPLE]: { [idOf(named)]: byPerson("Paul Muster fragen.") },
    [`${OUTDATED}/own.json`]: { [idOf(named)]: { lang: "fr", text: named, places: ["own:12 rules"], by: "person" } },
  });
  assert.equal(await publishedIn(unmarked), undefined);
});

test("each changed text of a topic starts from its own old one, also beside one by a person", async (t) => {
  const more = "Parking au bord de la route.";
  const root = await repository(t, { ...placesOf({ 12: { rules: [OLD, OTHER] } }), [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) }, [MACHINE]: { [idOf(OTHER)]: "Parkplatz im Dorf." } });
  await change(root, { 12: { rules: [NEW, more] } });
  const found = Object.fromEntries((await missingTranslations(root, "de")).map(({ text, was }) => [text, was.by]));
  assert.deepEqual(found, { [NEW]: "person", [more]: "machine" });
  await assert.rejects(keepTranslation(root, "de", idOf(OTHER), idOf(more)), /by a machine take `add`/u);
});

test("each writer has a file of its own, and an import clears the merged ones of contributions away", async (t) => {
  const last = "Parking au bord de la route.";
  const start = { ...placesOf({ 12: { rules: OLD }, 13: { rules: OTHER } }), [MACHINE]: Object.fromEntries([[idOf(OLD), GERMAN], [idOf(OTHER), "Parkplatz"]].sort()) };
  const root = await repository(t, start);
  await change(root, { 12: { rules: NEW } }, "7");
  await change(root, { 13: { rules: last } }, "8");
  assert.deepEqual(await readdir(path.join(root, OUTDATED)), ["7.json", "8.json"]);
  assert.equal((await outdatedIn(root)).length, 2);
  await addTranslations(root, "de", [{ id: idOf(NEW), text: "Bei Ostwind verboten." }]);
  await change(root, { 12: { rules: "Interdit par vent du nord." } });
  assert.deepEqual(await readdir(path.join(root, OUTDATED)), ["8.json", "own.json"]);
  assert.deepEqual(Object.keys(await recorded(root)), [idOf(NEW)]);
  assert.deepEqual(await errorsIn(root), []);
});

test("an import records a translation by a person that came while a correction of its text was open", async (t) => {
  const root = await repository(t, {
    "sources/paraglidingearth/sites/at.json": [site("1", 47, 11, { flight_rules: OLD })], "languages/pge.json": { [idOfWords(OLD)]: "fr" },
    "corrections/pge.json": [{ id: "pge:1", field: "texts.rules", was: [{ source: "pge", lang: "und", text: OLD }], value: [{ source: "own", lang: "fr", text: NEW }], reason: "Seen", date: "2026-08-15", issue: 7 }],
    "translations/de/people/pge.json": { [idOf(OLD)]: byPerson(GERMAN) },
  });
  const input = await readSources(root);
  assert.equal((await errorsIn(root)).length, 1);
  await recordOutdated(root, "pge", input, input);
  assert.deepEqual(await recorded(root, "pge"), { [idOf(OLD)]: { lang: "fr", text: OLD, places: ["pge:1 rules"], by: "person" } });
  assert.deepEqual([await errorsIn(root), (await missingTranslations(root, "de"))[0].was.translation], [[], GERMAN]);
});

/** A repository with a translation of `old` by a machine, and the files of the contribution that corrects it. */
async function corrected(t, old, translation) {
  const machine = "Von der Maschine.";
  const root = await repository(t, { ...placesOf({ 12: { rules: old } }), [MACHINE]: { [idOf(old)]: machine } });
  const body = issueBody({
    "change-type": "translate", "place-kind": "launch", "place-id": "own:12", "text-id": idOf(old), "translation-language": "de",
    "replaced-translation": translationKey(machine), translation,
  }, CONSENT);
  const { problems, files } = planContribution({ body, issue: 7, input: await withTranslations(root, await readSources(root)) });
  assert.deepEqual(problems, []);
  const merge = () => Promise.all([...files].map(async ([file, text]) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }));
  return { root, merge };
}
/** An import and the contribution, in this order; the branch of the one that is merged last knows nothing of the other. */
const ORDERS = {
  "import first": async ({ root, merge }, places) => {
    await change(root, places);
    await merge();
  },
  "translation first": async ({ root, merge }, places) => {
    const branch = path.join(root, "branch");
    await cp(path.join(root, "translations"), branch, { recursive: true });
    await merge();
    const merged = path.join(root, "merged");
    await rename(path.join(root, "translations"), merged);
    await rename(branch, path.join(root, "translations"));
    await change(root, places);
    await cp(merged, path.join(root, "translations"), { recursive: true });
    await rm(merged, { recursive: true });
  },
};
const NAMED = "Demander toujours a Jean Dupont avant de voler depuis le sommet.";
const WITHOUT_NAME = "Demander toujours a la mairie avant de voler depuis le sommet.";

test("when the text of a corrected translation changes before its merge, the check stays green and the translation is listed", async (t) => {
  for (const [name, merges] of Object.entries(ORDERS)) for (const places of [{ 12: { rules: NEW } }, { 12: { access: OTHER } }, { 12: null }]) {
    const contribution = await corrected(t, OLD, GERMAN);
    await merges(contribution, places);
    assert.deepEqual(await errorsIn(contribution.root), [], name);
    assert.deepEqual((await outdatedIn(contribution.root)).map(({ id, translation }) => [id, translation.text]), [[idOf(OLD), GERMAN]], name);
  }
});

test("what an import has taken out is not published from the record that a corrected translation brings, also not after the next import", async (t) => {
  const cuts = [{ 12: { rules: "Demander toujours avant de voler depuis le sommet." } }, { 12: { access: OTHER } }];
  for (const [name, merges] of Object.entries(ORDERS)) for (const places of cuts) {
    const contribution = await corrected(t, NAMED, "Immer Jean Dupont fragen, bevor man startet.");
    const { root } = contribution;
    await merges(contribution, places);
    assert.equal(await publishedIn(root), undefined, name);
    await change(root, { 12: { rules: WITHOUT_NAME, access: OTHER } });
    assert.equal(await publishedIn(root), undefined, `${name}, later`);
    assert.deepEqual(await errorsIn(root), [], name);
  }
});

test("a corrected translation is published as outdated when an import after its merge changes the text, as without its record", async (t) => {
  const published = [];
  for (const hasRecord of [true, false]) {
    const { root, merge } = await corrected(t, OLD, GERMAN);
    await merge();
    // While the text is there the record counts nowhere.
    assert.deepEqual([await outdatedIn(root), await errorsIn(root), await publishedIn(root)], [[], [], undefined]);
    if (!hasRecord) await rm(path.join(root, OUTDATED, "7.json"));
    await change(root, { 12: { rules: NEW } });
    assert.deepEqual(await recorded(root), { [idOf(OLD)]: { lang: "fr", text: OLD, places: ["own:12 rules"], by: "person" } });
    published.push(await publishedIn(root));
  }
  assert.deepEqual(published[0], { [idOf(NEW)]: { text: GERMAN, original: OLD, by: "person" } });
  assert.deepEqual(published[0], published[1]);
});

test("when the text or the place is gone, only the translation of a person is kept", async (t) => {
  for (const [name, places] of Object.entries({ text: { 12: { access: OTHER } }, place: { 12: null } })) {
    const start = { ...placesOf({ 12: { rules: OLD, access: OTHER }, 13: { access: OTHER } }), [MACHINE]: { [idOf(OLD)]: GERMAN } };
    const machine = await repository(t, start);
    assert.deepEqual([await change(machine, places), await recorded(machine)], [[], "ENOENT"], name);
    const person = await repository(t, { ...start, [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) } });
    await change(person, places);
    assert.match(outdatedLines(await outdatedIn(person), "de")[0], /^now: gone, no text waits there$/mu, name);
    assert.deepEqual(await errorsIn(person), []);
  }
});

test("a text at several places is outdated when the last one has changed; then all its last places count", async (t) => {
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD }, 13: { rules: OLD }, 14: { access: OLD } }), [MACHINE]: { [idOf(OLD)]: GERMAN } });
  assert.deepEqual(await change(root, { 12: { rules: NEW } }), []);
  assert.equal(await recorded(root), "ENOENT");
  const [one, two] = ["Interdit par vent du nord.", "Interdit par vent du sud."];
  await change(root, { 13: { rules: one }, 14: { access: two } });
  assert.deepEqual((await recorded(root))[idOf(OLD)].places, ["own:13 rules", "own:14 access"]);
  assert.deepEqual((await missingTranslations(root, "de")).filter(({ was }) => was).map(({ text }) => text).sort(), [one, two]);
  await addTranslations(root, "de", [{ id: idOf(one), text: "Bei Nordwind verboten." }]);
  assert.deepEqual((await outdatedIn(root)).map(({ now }) => now.map(({ text }) => text)), [[two]]);
});

test("white space changes nothing; another language makes another text, and the words stay for the repair", async (t) => {
  const root = await repository(t, {
    ...placesOf({ 12: { rules: OLD } }), [MACHINE]: { [idOf(OLD)]: GERMAN },
    "sources/paraglidingearth/sites/at.json": [site("1", 47, 11, { flight_rules: OTHER })],
    "translations/de/people/pge.json": { [idOf(OTHER, "und")]: byPerson("Parkplatz im Dorf.") },
  });
  assert.deepEqual(await change(root, { 12: { rules: OLD.replace(" ", "\n\n") } }), []);
  await addLanguages(root, [{ id: idOfWords(OTHER), lang: "fr" }]);
  assert.deepEqual(await recorded(root, "repair"), { [idOf(OTHER, "und")]: { lang: "und", text: OTHER, places: ["pge:1 rules"], by: "person" } });
  assert.deepEqual((await missingTranslations(root, "de")).find(({ id }) => id === idOf(OTHER)).was, { lang: "und", text: OTHER, translation: "Parkplatz im Dorf.", by: "person" });
});

test("a changed text without a language keeps the record until it has one and is translated", async (t) => {
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD } }), [MACHINE]: { [idOf(OLD)]: GERMAN } });
  await change(root, { 12: { rules: { lang: "und", text: NEW } } });
  assert.deepEqual([(await outdatedIn(root)).length, await missingTranslations(root, "de")], [1, []]);
  await addLanguages(root, [{ id: idOfWords(NEW), lang: "fr" }]);
  const [{ id, was }] = await missingTranslations(root, "de");
  assert.deepEqual([id, was.translation], [idOf(NEW), GERMAN]);
  await addTranslations(root, "de", [{ id, text: "Bei Ostwind verboten." }]);
  assert.deepEqual(await outdatedIn(root), []);
});

test("a text that comes back has its translation again, and its record does not count", async (t) => {
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD } }), [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) } });
  await change(root, { 12: { rules: NEW } });
  await change(root, { 12: { rules: OLD } });
  assert.deepEqual([await outdatedIn(root), await missingTranslations(root, "de")], [[], []]);
});

test("the check finds a translation of a person that nobody has recorded, and a checkout from before repairs it", async (t) => {
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD } }), [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) } });
  const before = path.join(await temporary(t), "before");
  await cp(root, before, { recursive: true });
  for (const name of ["src", "site"]) await symlink(path.join(import.meta.dirname, "..", name), path.join(before, name));
  await writeFile(path.join(root, fileOf(12)), formatJson([record("12", { rules: NEW })]));
  assert.match((await errorsIn(root)).join(), new RegExp(`^de: ${idOf(OLD)} by a person has no original any more.* record <folder>`, "u"));
  assert.equal((await recordSince(root, before)).length, 1);
  assert.deepEqual(await errorsIn(root), []);
});

test("the file is checked, and a contact that a new rule removes does not stay in it", async (t) => {
  const good = { lang: "fr", text: OLD, places: ["own:12 rules"], by: "person" };
  const errorsOf = async (entry) => (await checkTranslations(await repository(t, { [`${OUTDATED}/pge.json`]: { [idOf(OLD)]: entry } }), ["own"])).join();
  assert.equal(await errorsOf(good), "");
  assert.match(await errorsOf({ ...good, places: [] }), /^de\/outdated\/pge\.json .*invalid places/u);
  assert.match(await errorsOf({ ...good, more: 1 }), /unknown fields/u);
  assert.match(await errorsOf({ ...good, text: NEW }), /another text than its id/u);
  const withPhone = `${OLD} Tel. +43 660 0100100`;
  assert.match(await errorsOf({ ...good, text: withPhone }), /contact data/u);

  const root = await repository(t, { ...placesOf({ 12: { rules: OLD } }), [PEOPLE]: { [idOf(withPhone)]: byPerson(GERMAN) } });
  const after = await readSources(root);
  const before = structuredClone(after.sources.map(({ key, launches, landings }) => ({ key, launches, landings })));
  before.find(({ key }) => key === "own").launches[0].texts.rules[0].text = withPhone;
  await recordOutdated(root, "own", { sources: before }, after);
  assert.doesNotMatch(await readFile(path.join(root, OUTDATED, "own.json"), "utf8"), /660/u);
  assert.deepEqual(await errorsIn(root), []);
});

test("an import records them and says so; without a changed text it writes no file of translations", async (t) => {
  const PGE = "sources/paraglidingearth";
  const sites = (rules, name = "Hill") => [1, 2, 3].map((id) => site(String(id), 47, 11 + id, { name, flight_rules: id === 1 ? rules : "" }));
  const root = await repository(t, {
    [`${PGE}/sites/at.json`]: sites(OLD), "languages/pge.json": Object.fromEntries([OLD, NEW].map((text) => [idOfWords(text), "fr"]).sort()),
    "translations/de/people/pge.json": { [idOf(OLD)]: byPerson(GERMAN) }, "translations/en/pge.json": { [idOf(OLD)]: "Forbidden in west wind." },
  });
  const run = (list, day) => importSource({ root, dir: path.join(root, PGE), adapter: pge, answer: { raw: geoJson(list), date: new Date(`2026-02-0${day}T00:00:00Z`) } });
  const quiet = await run(sites(OLD, "Other"), 1);
  assert.doesNotMatch(quiet.summary, /outdated/u);
  assert.deepEqual([await readdir(path.join(root, "translations/de")), await readdir(path.join(root, "translations/en"))], [["people"], ["pge.json"]]);
  const { summary } = await run(sites(NEW, "Other"), 2);
  assert.match(summary, /makes outdated: 1 by people and 0 by machines into de; 0 by people and 1 by machines into en\./u);
  assert.match(summary, new RegExp(`was: \\(fr\\) ${OLD}\nnow ${idOf(NEW)}: \\(fr\\) ${NEW}\ntranslation: ${GERMAN}`, "u"));
  assert.doesNotMatch(summary, /Forbidden/u);
});

test("the pull request of a contribution has the records and names them", async (t) => {
  const root = await repository(t, { ...placesOf({ 12: { rules: OLD } }), [PEOPLE]: { [idOf(OLD)]: byPerson(GERMAN) } });
  const before = await readSources(root);
  const plan = { files: new Map([[fileOf(12), formatJson([record("12", { rules: NEW })])]]), title: "Correct", summary: "Summary", notes: [] };
  const [added, bodies] = [[], []];
  const api = async (method, name, body) => {
    if (method === "POST") bodies.push(body.body);
    return name.startsWith("issues/") ? { state: "open", body: "" } : method === "POST" ? { number: 50 } : [];
  };
  await proposeContribution({
    api, owner: "owner", issue: { number: 12, body: "" }, plan,
    git: async (...args) => (args[0] === "add" ? added.push(...args) : "abc"),
    write: async (files) => { for (const [name, text] of files) await writeFile(path.join(root, name), text); },
    recordTranslations: async (room) => noteOutdated(root, "12", before, await readSources(root), room),
  });
  assert.deepEqual(added.slice(-2), [fileOf(12), "translations"]);
  assert.match(bodies[0], new RegExp(`^Summary\n[^]*1 by people[^]*translation: ${GERMAN}`, "u"));
  assert.equal(Object.keys(await recorded(root, "12")).length, 1);
});

test("a description is never too long, and its texts mention nobody", () => {
  const entry = { id: "0".repeat(16), record: { lang: "fr", text: `@somebody #1 ${"x".repeat(900)}`, places: ["own:12 rules"] }, translation: { ...byPerson("y".repeat(900)), isByPerson: true }, now: [] };
  const changes = [{ lang: "de", outdated: Array.from({ length: 3000 }, () => entry) }];
  const note = outdatedNote(changes);
  assert.ok(note.length <= 20_000);
  assert.match(note, /^[^@#]*3000 by people and 0 by machines into de[^@#]*\d+ more by people: [^@#]*$/u);
  assert.ok(outdatedNote(changes, 500).length <= 500);
  assert.equal(outdatedNote([]), "");
});

test("a new rule can change thousands of texts at once", async (t) => {
  const texts = Array.from({ length: 3000 }, (_, index) => `Interdit par vent d'ouest, règle ${index}.`);
  const places = (list) => ({ sources: [{ key: "own", launches: list.map((text, index) => ({ id: `own:${index}`, texts: { rules: [{ source: "own", lang: "fr", text }] } })), landings: [] }] });
  const root = await repository(t, { [MACHINE]: Object.fromEntries(texts.map((text) => [idOf(text), GERMAN]).sort()) });
  const [{ outdated }] = await recordOutdated(root, "own", places(texts), places(texts.map((text) => text.replace(".", " !"))));
  assert.equal(outdated.length, texts.length);
  assert.ok(outdated.every(({ record: { text }, now }) => now.length === 1 && now[0].text === text.replace(".", " !")));
});
