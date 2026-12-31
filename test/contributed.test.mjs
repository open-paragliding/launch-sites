// The translations that other people send: what the build chooses, what a file may hold, and the commands to make and to review one.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { checkContributed, deliver, listParts, writeReview, writeWork } from "../src/contributed.mjs";
import { buildTranslations } from "../src/formats/translations.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { formatJson, readJson } from "../src/source.mjs";
import { idInLanguage, idOfWords } from "../src/text-files.mjs";
import { contributedTextErrors } from "../src/translation-texts.mjs";
import { checkTranslations, readTranslations } from "../src/translations.mjs";
import { addTranslations, missingTranslations, readState, unusedTranslations } from "../src/update-translations.mjs";
import { repository, site } from "./sites.mjs";

const PLAIN = "Pré vert de 300 m derrière le village.";
const GERMAN = "Grüne Wiese von 300 m hinter dem Dorf.";
const BAN = "Interdit par vent d'ouest.";
const GERMAN_BAN = "Bei Westwind verboten.";
const FOLDER = "translations/de/contributed";
const textId = (text) => idInLanguage({ lang: "fr", text });
const PART = textId(PLAIN)[0];
const NAME = `${PART}-2027-01-10-gpt-6-00000000.json`;
const NOW = new Date("2027-01-10T12:00:00.000Z");

const record = (id, texts) => ({
  id, place: "launch", lat: 48, lon: 12, observed: "2026-08-15", issue: Number(id),
  texts: Object.fromEntries(Object.entries(texts).map(([topic, text]) => [topic, [{ source: "own", lang: "fr", text }]])),
});
const SITES = { "sources/own/sites/12.json": [record("12", { description: PLAIN, rules: BAN })] };
const contribution = (translations, more) => ({ lang: "de", model: "gpt-6", effort: "high", date: "2027-01-10", ...more, translations });
const temporary = async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-contributed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
/** Texts whose ids are all in one part, in the order of the ids. */
const textsOfPart = (part, count) => {
  const texts = [];
  for (let index = 0; texts.length < count; index += 1) if (textId(`Texte ${index}`).startsWith(part)) texts.push(`Texte ${index}`);
  return texts;
};
const checked = async (root) => checkContributed(root, "de", (await readState(root, "de")).wanted);
const errorsOf = async (root) => (await checked(root)).errors.join("\n");

test("a person counts first, then our own file, then the contributed files in the order of their names", async (t) => {
  const id = textId(PLAIN);
  const files = [["2027-01-10-gpt-6-00000000", "Erste"], ["2027-01-11-claude-5-00000000", "Zweite"]].map(([name, text]) => {
    const [, date, model] = /^(.{10})-(.+)-/u.exec(name);
    return [`${FOLDER}/${PART}-${name}.json`, contribution({ [id]: text }, { date, model })];
  });
  const root = await repository(t, { ...SITES, ...Object.fromEntries(files) });
  const shown = async () => {
    const { wanted, choose } = await readState(root, "de");
    return choose(wanted.find((entry) => entry.id === id));
  };
  assert.deepEqual([await checkTranslations(root, ["pge", "own"]), await errorsOf(root)], [[], ""]);
  assert.deepEqual(await shown(), { text: "Erste", isByPerson: false });
  assert.deepEqual((await missingTranslations(root, "de")).map(({ text }) => text), [BAN]);
  await rm(path.join(root, files[0][0]));
  assert.equal((await shown()).text, "Zweite");

  await addTranslations(root, "de", [{ id, text: "Unsere" }]);
  assert.equal((await shown()).text, "Unsere");
  await mkdir(path.join(root, "translations/de/people"));
  await writeFile(path.join(root, "translations/de/people/own.json"), formatJson({ [id]: { text: "Person", date: "2027-01-15", issue: 7 } }));
  assert.deepEqual(await shown(), { text: "Person", isByPerson: true });

  for (const file of ["translations/de/people/own.json", "translations/de/own.json", files[1][0]]) await rm(path.join(root, file));
  assert.equal(await shown(), undefined);
  assert.equal((await missingTranslations(root, "de")).length, 2);
});

test("a contributed file is for the texts of all sources", async (t) => {
  const root = await repository(t, {
    ...SITES,
    "sources/paraglidingearth/sites/at.json": [site("1", 47, 11, { takeoff_description: PLAIN })],
    "languages/pge.json": { [idOfWords(PLAIN)]: "fr" },
    [`${FOLDER}/${NAME}`]: contribution({ [textId(PLAIN)]: GERMAN }),
  });
  const input = await readSources(root);
  const { files } = buildTranslations(makeSets(input), await readTranslations(root, input.sources));
  const holding = [...files].filter(([, text]) => text.includes(GERMAN)).map(([file]) => file.split("/")[1]);
  assert.deepEqual(holding.sort(), ["own", "pge"]);
});

test("what has no text any more is taken out, and a file without anything else with it", async (t) => {
  const gone = textsOfPart(PART, 1)[0];
  const [mixed, old] = [NAME, NAME.replace("gpt-6", "gpt-7")];
  const root = await repository(t, {
    ...SITES,
    [`${FOLDER}/${mixed}`]: contribution(Object.fromEntries([[textId(PLAIN), GERMAN], [textId(gone), "Alt"]].sort())),
    [`${FOLDER}/${old}`]: contribution({ [textId(gone)]: "Alt" }, { model: "gpt-7" }),
  });
  const expected = [mixed, old].map((name) => ({ source: `contributed/${name}`, id: textId(gone) }));
  assert.deepEqual(await checked(root), { errors: [], notices: expected.map(({ source }) => `de/${source} has 1 translations without an original to translate`) });
  assert.deepEqual(await unusedTranslations(root, "de"), expected);
  assert.deepEqual(await unusedTranslations(root, "de", { isRemoved: true }), expected);
  assert.deepEqual(await readdir(path.join(root, FOLDER)), [mixed]);
  assert.deepEqual((await readJson(path.join(root, FOLDER, mixed))).translations, { [textId(PLAIN)]: GERMAN });
  assert.equal(await errorsOf(root), "");
});

test("from the batches of a part to one file, with a gap, corrected, and then read beside the originals", async (t) => {
  const texts = textsOfPart("3", 170);
  const [ban] = texts;
  const sites = texts.map((text, index) => [`sources/own/sites/${index + 20}.json`, [record(String(index + 20), { [text === ban ? "rules" : "access"]: text })]]);
  const root = await repository(t, { ...SITES, ...Object.fromEntries(sites) });
  const dir = path.join(await temporary(t), "work");
  const state = await readState(root, "de");
  assert.equal(listParts(state).find(({ part }) => part === "3").count, texts.length + [PLAIN, BAN].filter((text) => textId(text).startsWith("3")).length);
  await assert.rejects(writeWork("de", dir, "3aa", state), /first sign or the first two/u);
  const written = await writeWork("de", dir, "3", state);
  assert.deepEqual(written.map(({ name }) => name), ["de-001.json", "de-002.json", "de-003.json"]);
  await assert.rejects(writeWork("de", dir, "3", state), /not empty/u);

  const answer = async (number, change = (list) => list) => {
    const batch = await readJson(path.join(dir, `de-00${number}.json`));
    await writeFile(path.join(dir, `de-00${number}.out.json`), formatJson(change(batch.map(({ id, text }) => ({ id, text: `${text} auf Deutsch\r\n` })))));
    return batch;
  };
  const send = (options) => deliver(root, "de", dir, state, { model: "gpt-6", effort: "high", now: NOW, ...options });
  assert.equal((await answer(1))[0].text, ban);
  // The last one is without an answer.
  await answer(3, (list) => list.slice(1));
  const first = await send();
  assert.deepEqual([Object.keys(first.translations).length, first.askedCount], [written[0].count + written[2].count - 1, written.reduce((sum, { count }) => sum + count, 0)]);
  assert.match(path.basename(first.file), /^3-2027-01-10-gpt-6-[\da-f]{8}\.json$/u);
  assert.equal(first.translations[textId(ban)], `${ban} auf Deutsch`);

  await answer(2);
  await answer(3);
  const second = await send({ now: new Date("2027-01-11T12:00:00.000Z") });
  assert.notEqual(second.file, first.file);
  assert.deepEqual(await readdir(path.join(root, FOLDER)), [path.basename(second.file)]);
  assert.equal(await errorsOf(root), "");
  // Somebody corrects the file, so it is not replaced.
  const file = path.join(root, second.file);
  const delivered = await readFile(file, "utf8");
  await writeFile(file, delivered.replace(`${ban} auf Deutsch`, "Besser"));
  await assert.rejects(send(), /was changed after it was delivered/u);
  assert.match(await readFile(file, "utf8"), /Besser/u);
  await writeFile(file, delivered);
  assert.equal(listParts(await readState(root, "de")).some(({ part }) => part === "3"), false);

  const review = path.join(await temporary(t), "review");
  const { lang, written: pairs, goneCount } = await writeReview(path.join(root, second.file), review, (it) => readState(root, it));
  assert.deepEqual([lang, pairs.length, goneCount], ["de", 3, 0]);
  assert.deepEqual((await readJson(path.join(review, "review-001.json")))[0], { id: textId(ban), lang: "fr", topic: "rules", text: ban, translation: `${ban} auf Deutsch` });
});

test("answers that do not fit write nothing, and the message says where", async (t) => {
  const root = await repository(t, SITES);
  const dir = path.join(await temporary(t), "work");
  const state = await readState(root, "de");
  await writeWork("de", dir, PART, state);
  const id = textId(PLAIN);
  const send = async (answers, { lang = "de", model = "gpt-6", effort = "high" } = {}) => {
    await writeFile(path.join(dir, "de-001.out.json"), typeof answers === "string" ? answers : formatJson(answers));
    return deliver(root, lang, dir, state, { model, effort });
  };
  const good = [{ id, text: GERMAN }];
  await assert.rejects(send([{ id: "0".repeat(16), text: "x" }]), /de-001\.out\.json: answer 1 has an id that is not in the batch/u);
  await assert.rejects(send([null]), /not in the batch/u);
  await assert.rejects(send([{ ...good[0], by: "me" }]), /other fields/u);
  await assert.rejects(send([...good, ...good]), /answer 2 is a second one/u);
  await assert.rejects(send([{ id, text: 5 }]), /empty or no text/u);
  await assert.rejects(send("[{"), /no valid JSON list/u);
  await assert.rejects(send([]), /has no translations/u);
  await assert.rejects(send(good, { model: "GPT 6" }), /full name/u);
  await assert.rejects(send(good, { effort: "much" }), /effort is one of/u);
  await assert.rejects(send(good, { lang: "fr" }), /no folder that/u);
  await assert.rejects(readdir(path.join(root, FOLDER)), /ENOENT/u);

  for (const link of ["evil.de", "evil.ch/pay", "EVIL.APP", "Evil.De", "ftp://evil.example/x", "evil.xn--p1ai", "Infos...evil.de/pay", ".evil.de", "abc.Com", "evil\u3002de", "evil\uFF0Ede", "bzw.evil.de"]) await assert.rejects(send([{ id, text: `Info: ${link}` }]), /other links/u, link);
  for (const text of ["Z.B. am Mt.Howard, 300 m ü.NN, d.h. St.Gallen.", "Um 9.30 Uhr, usw.", "Süd bzw.nach Ost.", "Info: x.Dann..."]) await send([{ id, text }]);
  await assert.rejects(send([{ id, text: "Wiese ".repeat(60) }]), /much longer/u);
  assert.equal((await send(good, { model: "kimi-k2.thinking" })).translations[id], GERMAN);
  // A link of the original stays; that its full stop has no space behind it need not.
  const original = "Voir club.fr, vhpa.org.au/Mt%20Emu.html et vent.Ensuite";
  assert.deepEqual(contributedTextErrors("Siehe club.fr, vhpa.org.au/Mt%20Emu.html und Wind. Danach", original), []);
  assert.match(contributedTextErrors("Siehe den Klub, vhpa.org.au/Mt%20Emu.html", original).join(), /other links/u);
});

test("the check refuses broken and hostile files, and repeats nothing of them", async (t) => {
  const PHONE = "+43 660 0100100";
  const id = textId(PLAIN);
  const good = contribution({ [id]: GERMAN });
  const root = await repository(t, SITES);
  const { wanted } = await readState(root, "de");
  const dir = path.join(root, FOLDER);
  await mkdir(dir, { recursive: true });
  const found = async (content, name = NAME) => {
    await writeFile(path.join(dir, name), typeof content === "string" ? content : formatJson(content));
    const errors = (await checkContributed(root, "de", wanted)).errors.join("\n");
    await rm(path.join(dir, name));
    assert.doesNotMatch(errors, /660|evil|example|\u0007|::error/u);
    return errors;
  };
  assert.equal(await found(good), "");
  assert.match(await found("{ evil"), /not valid JSON/u);
  assert.match(await found("[]"), /not an object/u);
  assert.match(await found(JSON.stringify(good)), /canonical/u);
  // Only the last of two equal keys is read: the first could hold anything.
  assert.match(await found(formatJson(good).replace('"model"', `"model": "${PHONE}",\n  "model"`)), /canonical/u);
  assert.match(await found(" ".repeat(2 * 1024 * 1024 + 1)), /more than 2097152 bytes/u);
  assert.match(await found(good, `::error::evil ${PHONE}\u0007.json`), /file 1 by name is not called/u);
  assert.match(await found(good, NAME.replace("gpt-6", "gpt-7")), /another date or model in its name/u);
  assert.match(await found(good, NAME.replace(/^./u, PART === "0" ? "1" : "0")), /ids of another part/u);
  assert.match(await found({ ...good, evil: 1 }), /other fields/u);
  assert.match(await found({ ...good, lang: "fr" }), /not of the language/u);
  assert.match(await found({ ...good, effort: "evil" }), /no valid effort/u);
  assert.match(await found({ ...good, date: "2027-02-30" }), /no valid date/u);
  for (const model of [`gpt-${PHONE}`, "gpt-4366001001000", "../evil", "evil.com", 6]) assert.match(await found({ ...good, model }), /no valid model/u);
  assert.match(await found({ ...good, translations: [] }), /no valid translations/u);
  assert.match(await found({ ...good, translations: { evil: "x" } }), /invalid id/u);
  assert.match(await found({ ...good, translations: { [`${PART}${"f".repeat(15)}`]: "x", [`${PART}${"0".repeat(15)}`]: "x" } }), /order of the ids/u);
  const wrongTexts = [[`Ruf ${PHONE}`, /contact data/u], ["<b>evil</b>", /markup/u], ["evil\u0007", /signs that cannot/u], ["a\u202Eevil", /hidden signs/u], ["a\u{E0041}", /hidden signs/u], ["a\u200Bb", /hidden signs/u], ["https://evil.example/", /other links/u], [{ evil: 1 }, /no text/u]];
  for (const [text, error] of wrongTexts) assert.match(await found({ ...good, translations: { [id]: text } }), error);

  const outside = await temporary(t);
  await writeFile(path.join(outside, NAME), formatJson(good));
  await symlink(path.join(outside, NAME), path.join(dir, NAME));
  assert.match((await checkContributed(root, "de", wanted)).errors.join(), /is no file/u);
  await assert.rejects(readState(root, "de"), /broken translations/u);
  await rm(dir, { recursive: true });
  await symlink(outside, dir);
  assert.match((await checkContributed(root, "de", wanted)).errors.join(), /is no folder/u);
  assert.equal(await readFile(path.join(outside, NAME), "utf8"), formatJson(good));
});
