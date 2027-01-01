// The translations whose original has changed: what is recorded, who gets it, and when it goes.

import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { deliver, writeWork } from "../src/contributed.mjs";
import { proposeContribution } from "../src/contribution-pull-request.mjs";
import { importSource } from "../src/import.mjs";
import { checkOutdated, keepTranslation, noteOutdated, outdatedLines, outdatedNote, recordOutdated } from "../src/outdated.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { formatJson, readJson } from "../src/source.mjs";
import * as pge from "../src/sources/pge.mjs";
import { idInLanguage, idOfWords } from "../src/text-files.mjs";
import { checkTranslations, readTranslations } from "../src/translations.mjs";
import { buildTranslations } from "../src/formats/translations.mjs";
import { addLanguages } from "../src/update-languages.mjs";
import { addTranslations, missingTranslations, readState, recordSince, unusedTranslations } from "../src/update-translations.mjs";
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
  texts: Object.fromEntries(Object.entries(texts).map(([topic, list]) => [topic, [list].flat().map((text) => ({ source: "own", lang: "fr", text, ...text }))])),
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
  // Nothing of it is published.
  const input = await readSources(root);
  const { files } = buildTranslations(makeSets(input), await readTranslations(root, input.sources));
  assert.doesNotMatch([...files.values()].join(), new RegExp(`${idOf(OLD)}|${GERMAN}`, "u"));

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
