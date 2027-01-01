// A corrected translation from the values of the form, over the entry of the queue and the issue, to the files.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { ANSWERS } from "../site/contribute/answers.js";
import { cleanValues, CONSENT, readValues, translationKey } from "../site/contribute/form.js";
import { withoutContacts } from "../site/contribute/personal-data.js";
import { entryKey } from "../site/contribute/queue.js";
import { planContribution } from "../src/contribution.mjs";
import { proposeContribution } from "../src/contribution-pull-request.mjs";
import { issueBody, planEntry, readContent } from "../src/queue-worker.mjs";
import { idInLanguage } from "../src/text-files.mjs";
import { chooseTranslations } from "../src/translations.mjs";
import { makeSets } from "../src/pipeline.mjs";

const NOW = new Date("2026-12-28T12:00:00Z");
const CONFIG = JSON.parse(await readFile(new URL("../sets.json", import.meta.url), "utf8"));
const ORIGINAL = "Décollage à 1200 m. @club <img> ## Attention aux câbles.";
const MACHINE = "Launch at 1200 m. Attention to the cables.";
const BETTER = "Launch at 1200 m. Mind the cables.";
const ID = idInLanguage({ lang: "fr", text: ORIGINAL });
const OTHER_ID = "ffffffffffffffff";

const source = (key, licence, text) => {
  const places = { launches: [{ id: `${key}:1`, name: "Hill", lat: key === "pge" ? 47 : 48, lon: 11, texts: { warnings: [{ source: key, lang: "fr", text }] } }], landings: [] };
  return {
    key, name: key, url: "https://example.org/", grants: [{ licence, scope: "all" }], attribution: key, attributionShort: key, changes: "None.", folder: `sources/${key}`,
    dataDate: "2026-01-02T03:04:05.678Z", ...places, originals: places, stored: places, corrections: [], report: { dropped: [], applied: 0, outdated: [], unlinked: [] },
  };
};
const inputOf = ({ original = ORIGINAL, ffvl = original, machine = MACHINE, people = {} } = {}) => ({
  config: CONFIG,
  sources: [source("pge", "CC-BY-SA-3.0", original), source("ffvl", "etalab-2.0", ffvl)],
  decisions: [],
  translations: new Map([["en", { machine: new Map([["pge", { [idInLanguage({ lang: "fr", text: original })]: machine }], ["ffvl", {}]]), people: new Map(Object.entries(people)), contributed: [], outdated: {} }]]),
});
const VALUES = {
  "change-type": "translate", "place-kind": "launch", "place-id": "pge:1", "text-id": ID, "translation-language": "en",
  "replaced-translation": translationKey(MACHINE), translation: BETTER,
};
const entryOf = (values, input = inputOf()) => planEntry({ content: JSON.stringify(values), consent: CONSENT }, { input, now: NOW });
const planOf = (body, input = inputOf()) => planContribution({ body, issue: 12, input, now: NOW });
const filesOf = ({ files }) => Object.fromEntries([...files].map(([file, text]) => [file, JSON.parse(text)]));

test("a corrected translation goes through the queue and the issue into the files of all sources with its text", () => {
  const entry = entryOf(VALUES);
  assert.deepEqual([entry.problems, entry.action, entry.kind, entry.notes], [[], "translate", "launch", []]);
  // Who reads the issue finds all there, and nothing of it works as markup but the link of our own.
  for (const text of ["#map=15/47/11&place=pge:1", "warnings", "Attention to the cables", "Mind the cables", "Attention aux câbles"]) assert.ok(entry.body.includes(text), text);
  assert.doesNotMatch(entry.body, /@club|<img/u);
  const plan = planOf(entry.body);
  assert.deepEqual([plan.problems, plan.notes], [[], []]);
  const own = { [ID]: { text: BETTER, date: "2026-12-28", issue: 12 } };
  const record = { [ID]: { lang: "fr", text: ORIGINAL, places: ["pge:1 warnings", "ffvl:1 warnings"], by: "person", isInAdvance: true } };
  assert.deepEqual(filesOf(plan), { "translations/en/people/pge.json": own, "translations/en/people/ffvl.json": own, "translations/en/outdated/12.json": record });
  for (const text of [`original (fr): `, `before (en, by a machine): ${MACHINE}`, `after (en): ${BETTER}`, "topic: warnings", "place=pge:1)"]) assert.ok(plan.summary.includes(text), text);
  // The build publishes it in place of the machine's.
  const input = inputOf({ people: { pge: own, ffvl: own } });
  const stored = input.translations.get("en");
  assert.deepEqual(chooseTranslations(makeSets(input), "en", stored).choose({ lang: "fr", text: ORIGINAL }), { text: BETTER, isByPerson: true });
});

test("the other entries of a file stay, in the order of the ids, and an older one of any source is replaced", () => {
  const old = { text: "Old words", date: "2026-12-28", issue: 3 };
  const people = { pge: { [OTHER_ID]: old }, ffvl: { [ID]: old } };
  const plan = planOf(entryOf(VALUES, inputOf({ people, ffvl: "Autre texte" })).body, inputOf({ people, ffvl: "Autre texte" }));
  const files = filesOf(plan);
  assert.deepEqual(Object.keys(files["translations/en/people/pge.json"]), [ID, OTHER_ID]);
  assert.equal(files["translations/en/people/ffvl.json"][ID].text, BETTER);
  // Somebody has corrected it since the page was opened: it counts all the same, and the pull request says so.
  assert.match(plan.notes.join(), /changed since the person opened the page/u);
  assert.match(plan.summary, /by a person\): Old words/u);
});

test("without its text, its language or a change a translation is refused", () => {
  const problemsOf = (changes, input) => entryOf({ ...VALUES, ...changes }, input).problems;
  assert.deepEqual(problemsOf({}, inputOf({ original: "Un autre texte." })), [ANSWERS.textGone]);
  assert.deepEqual(problemsOf({ "place-id": "pge:99" }), [ANSWERS.textGone]);
  assert.deepEqual(problemsOf({ "text-id": OTHER_ID }), [ANSWERS.textGone]);
  for (const lang of ["de", "fr"]) assert.deepEqual(problemsOf({ "translation-language": lang }), [ANSWERS.noTranslation], lang);
  for (const lang of ["../en", "__proto__", "EN/", "constructor"]) assert.match(problemsOf({ "translation-language": lang }).join(), /cannot be read/u, lang);
  for (const text of [MACHINE, `  ${MACHINE}\n`]) assert.deepEqual(problemsOf({ translation: text }), [ANSWERS.sameTranslation]);
  assert.match(problemsOf({ translation: " " }).join(), /is missing/u);
  for (const text of ["<b>Mind</b> the cables", "Mind &amp; look", "Mind \uFFFD"]) assert.match(problemsOf({ translation: text }).join(), /Write plain text/u, text);
  assert.match(problemsOf({ "place-id": "pge:landing-1" }).join(), /do not fit together/u);
});

test("a contact is removed from a translation unless its original has it, and the person is told", () => {
  const entry = entryOf({ ...VALUES, translation: `${BETTER} Call +43 660 1234567.` });
  assert.deepEqual(entry.problems, []);
  assert.equal(entry.notes.length, 1);
  assert.doesNotMatch(entry.body, /1234567/u);
  // The page keeps one of the original, in another form too.
  const published = { warnings: [{ id: ID, lang: "fr", text: "Appeler le +43 660 1234567." }] };
  const keep = { ...VALUES, translation: "Call +43 (660) 123-45-67." };
  assert.equal(withoutContacts(keep, published).changed.length, 0);
  assert.equal(withoutContacts({ ...keep, translation: "Call +43 660 7654321." }, published).changed.length, 1);
  // An issue written by hand passes no check of the queue: the plan removes it too.
  const plan = planOf(issueBody({ ...VALUES, translation: `${BETTER} Call +43 660 1234567.` }, CONSENT));
  assert.deepEqual(plan.problems, []);
  assert.doesNotMatch([...plan.files.values()].join() + plan.summary, /1234567/u);
});

test("other numbers than in the original are pointed out and block nothing", () => {
  const plan = planOf(entryOf({ ...VALUES, translation: "Launch at 1300 m. Mind the cables." }).body);
  assert.deepEqual(plan.problems, []);
  assert.match(plan.notes.join(), /numbers in the original/u);
  assert.match(plan.summary, /only in the original: .*1200[\s\S]*only in the translation: .*1300/u);
});

test("a link that neither the original nor the translation before has is pointed out", () => {
  const original = "Voir https://club.example/regles avant de voler.";
  const input = inputOf({ original, machine: "See https://club.example/regles first, or www.old.example." });
  const about = { ...VALUES, "text-id": idInLanguage({ lang: "fr", text: original }) };
  const planWith = (translation) => planOf(entryOf({ ...about, translation }, input).body, input);
  assert.doesNotMatch(planWith("Read https://club.example/regles or www.old.example before you fly.").notes.join(), /link/u);
  const plan = planWith("Read https://club.example/regles and https://other.example/x before you fly.");
  assert.deepEqual(plan.problems, []);
  assert.match(plan.notes.join(), /has a link that neither/u);
  assert.match(plan.summary, /new links: \S*other\.example\/x$/mu);
});

test("a tab in a translation or another text becomes a space, and alone it is no change", () => {
  const input = inputOf({ machine: "Level\tPG5. Attention." });
  const values = { ...VALUES, translation: "Level\tPG5. Mind it." };
  const plan = planOf(entryOf(values, input).body, input);
  assert.equal(filesOf(plan)["translations/en/people/pge.json"][ID].text, "Level PG5. Mind it.");
  assert.deepEqual(entryOf({ ...values, translation: "Level PG5. Attention." }, input).problems, [ANSWERS.sameTranslation]);
  assert.deepEqual(cleanValues({ "site-name": "New\thill", "place-rules": "a\tb\nc", position: "47.1,\t11.2" }), { "site-name": "New hill", "place-rules": "a b\nc", position: "47.1, 11.2" });
});

test("what an issue written by hand says for the reader counts nowhere, and it can change no other file", () => {
  const body = issueBody(VALUES, CONSENT, { "place-link": "https://example.org/", "text-topic": "rules", "original-text": "Lies", "translation-before": "Lies" });
  const plan = planOf(body);
  assert.deepEqual(plan.problems, []);
  assert.doesNotMatch(plan.summary, /Lies|example\.org/u);
  assert.match(plan.summary, /topic: warnings/u);
  for (const file of plan.files.keys()) assert.match(file, /^translations\/en\/(?:people\/(?:pge|ffvl)|outdated\/12)\.json$/u);
  assert.notDeepEqual(planOf(body.replace("- [x]", "- [ ]")).problems, []);
  // The fields of a place are not for a translation, and those for the reader are not for the queue.
  for (const id of ["position", "original-text", "place-link"]) assert.equal(readContent(JSON.stringify({ ...VALUES, [id]: "1, 1" })), null, id);
});

test("the same translation sent twice is one entry, and after its publication it is nothing new", async () => {
  assert.equal(await entryKey(VALUES), await entryKey({ ...VALUES }));
  assert.notEqual(await entryKey(VALUES), await entryKey({ ...VALUES, translation: "Other words" }));
  const own = { [ID]: { text: BETTER, date: "2026-12-28", issue: 12 } };
  assert.deepEqual(entryOf(VALUES, inputOf({ people: { pge: own } })).problems, [ANSWERS.sameTranslation]);
});

test("the longest translation fits into an issue, with a sign to break up at each", () => {
  const long = (sign, count) => sign.repeat(count);
  const body = issueBody({ ...VALUES, translation: long("#", 12_000) }, CONSENT, { "original-text": long("#", 7_500), "translation-before": long("#", 7_500) });
  assert.ok(body.length <= 65_536, `${body.length}`);
  assert.match(readValues({ ...VALUES, translation: long("a", 12_001) }).problems[0].text, /too long/u);
});

test("the pull request names the contributor and has the file for it", async () => {
  const user = { login: "github-actions[bot]" };
  const issue = { number: 12, state: "open", user, title: "Correct a translation (contributor 3, contribution 1)", body: entryOf(VALUES).body };
  const sent = [];
  const api = async (method, path, body) => {
    if (method === "GET") return path.startsWith("issues/") ? issue : [];
    sent.push(body);
    return { number: 50 };
  };
  const written = new Map();
  await proposeContribution({
    api, issue, owner: "owner", plan: planOf(issue.body),
    git: async (...args) => (args[0] === "status" ? " M file" : "abc"),
    write: async (files) => files.forEach((text, file) => written.set(file, text)),
  });
  assert.deepEqual([...written.keys()].toSorted(), ["contributions/12.json", "translations/en/outdated/12.json", "translations/en/people/ffvl.json", "translations/en/people/pge.json"]);
  assert.deepEqual(JSON.parse(written.get("contributions/12.json")), { contributor: 3, action: "translate", kind: "launch" });
  assert.match(sent.find((it) => it?.head)?.body ?? "", /contributor 3/u);
});
