// Contacts in the texts of a contribution: which are found, and which stay because they are published already. All are invented.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { CONSENT, CONTACT_CONSENT, FIELDS, labelOf, TEXT_TOPICS, textKey } from "../site/contribute/form.js";
import { findContacts, withoutContacts, withoutHiddenPersonalData } from "../site/contribute/personal-data.js";
import { planContribution, summaryOf } from "../src/contribution.mjs";
import { correctionErrors, correctionsFileErrors } from "../src/corrections.mjs";
import { issueBody as queueBody, planEntry } from "../src/queue-worker.mjs";
import { issueBody } from "./sites.mjs";

const NOW = new Date("2026-12-28T12:00:00Z");
const CONFIG = JSON.parse(await readFile(new URL("../sets.json", import.meta.url), "utf8"));
const GITHUB_LIMIT = 65_536;

const CLUB = "Club: +43 660 1234567, club@example.org";
const text = (source, value, lang = "und") => ({ source, lang, text: value });
const PGE = { id: "pge:1", name: "Test hill", lat: 47, lon: 11, texts: { rules: [text("pge", `Ask the club. ${CLUB}`)], access: [text("pge", "Tower: +43 660 5550001")] } };
const FFVL = { id: "ffvl:7", name: "Test hill", lat: 47, lon: 11, texts: { rules: [text("ffvl", "Mairie: +33 4 50 11 22 33", "fr")] } };

function source(key, licence, launches) {
  const lists = { launches, landings: [] };
  return {
    key, name: key, url: "https://example.org/", grants: [{ licence, scope: "all" }], attribution: key, attributionShort: key, changes: "None.",
    folder: `sources/${key}`, dataDate: "2026-01-02T03:04:05.678Z", ...lists, originals: lists, stored: lists, corrections: [],
    report: { dropped: [], applied: 0, outdated: [], unlinked: [] },
  };
}
const inputOf = (pge = PGE) => ({ config: CONFIG, sources: [source("pge", "CC-BY-SA-3.0", [pge]), source("ffvl", "etalab-2.0", [FFVL])], decisions: [] });
const edit = (rules, entry = PGE.texts.rules[0]) => ({
  "change-type": "correct", "place-kind": "launch", "place-id": "pge:1", observed: "2026-08-15", basis: "I flew there",
  "place-rules": rules, ...(entry && { "replaced-texts": `rules ${textKey(entry)}` }),
});

/** The new text of the rules and the notes, after all ways that it goes; they have to give the same. */
function rulesAfter(values, input = inputOf()) {
  const plan = planContribution({ body: issueBody(values), issue: 12, input, now: NOW });
  assert.deepEqual(plan.problems, []);
  const [[name, content]] = plan.files;
  assert.deepEqual(correctionsFileErrors(content, name.match(/(\w+)\.json$/u)[1]), []);
  const result = JSON.parse(content)[0].value.find((entry) => entry.source === "own").text;

  const queued = planEntry({ content: JSON.stringify(values), consent: CONSENT }, { input, now: NOW });
  // The worker tells only what was removed.
  assert.deepEqual([queued.problems, queued.notes], [[], plan.notes.filter((note) => note.startsWith("Contact data"))]);
  const again = planContribution({ body: queued.body, issue: 12, input, now: NOW });
  assert.deepEqual([...again.files], [...plan.files]);
  assert.ok(!again.notes.some((note) => queued.notes.includes(note)));

  const texts = { ...PGE.texts, rules: [...PGE.texts.rules, ...FFVL.texts.rules] };
  assert.equal(withoutContacts(values, texts).values["place-rules"], result);
  return { text: result, notes: plan.notes };
}

test("a contact in the published text that is corrected stays, also when it is written a little differently", () => {
  for (const rules of [`Please ask the club. ${CLUB}`, "Ask the club first: +43 (660) 123-4567 or Club@example.org"]) {
    assert.deepEqual(rulesAfter(edit(rules)), { text: rules, notes: [] });
  }
});

test("a new contact, one of another text, source or place, and one beside a text that stays are removed", () => {
  for (const [rules, expected, entry] of [
    [`${CLUB}, Mrs Berger +43 660 7654321`, `${CLUB}, [name removed] [phone removed]`],
    [`${CLUB}, ＋４３ ６６０ ７６５４３２１`, `${CLUB}, [phone removed]`],
    [`${CLUB}, clu.b@example.org`, `${CLUB}, [e-mail removed]`],
    ["Tower: +43 660 5550001", "Tower: [phone removed]"],
    ["Mairie: +33 4 50 11 22 33", "Mairie: [phone removed]"],
    ["Club: +43 660 1234567", "Club: [phone removed]", null],
    ["Club: +43 660 1234567", "Club: [phone removed]", text("pge", "Not published")],
  ]) {
    const { text: found, notes } = rulesAfter(edit(rules, entry));
    assert.equal(found, expected);
    assert.ok(notes.includes("Contact data or a name was removed from “Rules and permission”."));
  }
  // Only the text itself, not what else the contribution says.
  const { values, changed } = withoutContacts({ ...edit(CLUB), "place-access": CLUB, basis: CLUB }, PGE.texts);
  assert.equal(values["place-rules"], CLUB);
  assert.deepEqual(changed, ["place-access", "basis"]);
  assert.doesNotMatch(`${values["place-access"]}${values.basis}`, /1234567|example\.org/u);
});

test("telling only the language keeps the published text, with its contact or with the note that the page has put there", () => {
  const [published] = PGE.texts.rules;
  for (const rules of [published.text, withoutHiddenPersonalData(published.text)]) {
    const values = { ...edit(rules), "text-language": "en" };
    const { files } = planContribution({ body: issueBody(values), issue: 12, input: inputOf(), now: NOW });
    assert.deepEqual(JSON.parse([...files.values()][0])[0].value, [{ ...published, lang: "en" }]);
  }
});

test("a correction may keep a contact of the text before, in a text only", () => {
  const entry = { id: "pge:1", field: "texts.rules", was: PGE.texts.rules, value: [text("own", CLUB)], reason: "seen", date: "2026-08-15", issue: 12 };
  assert.deepEqual(correctionErrors(entry, "pge"), []);
  assert.match(correctionErrors({ ...entry, value: [text("own", "Tel. +43 660 7654321")] }, "pge").join(), /contact data in texts\.rules/u);
  assert.match(correctionErrors({ ...entry, reason: CLUB }, "pge").join(), /contact data in reason/u);
  assert.match(correctionErrors({ ...entry, field: "name", was: CLUB, value: `${CLUB}!` }, "pge").join(), /contact data in name/u);
});

test("what is found has its kind and place, and is what the removal takes out", () => {
  const NOTES = { phone: "[phone removed]", email: "[e-mail removed]", messenger: "[contact removed]", name: "[name removed]" };
  const cases = [
    ["Nothing here, 1250 m", []],
    ["Mrs Berger: +43 660 1234567, or a.b@example.org.", [["name", "Mrs Berger"], ["phone", "+43 660 1234567"], ["email", "a.b@example.org"]]],
    ["Telegram: hill_pilots\nor 06 12 34 56 78", [["messenger", "hill_pilots"], ["phone", "06 12 34 56 78"]]],
    // Other digits, and an invisible character in the number.
    ["Cafe\u0301 ＋４３ ６６０ １２３４５６７ é", [["phone", "＋４３ ６６０ １２３４５６７"]]],
    ["🪂 Call 06\u200b12 34 56 78 now", [["phone", "06\u200b12 34 56 78"]]],
    ["+43 660 1234567 and +43 660 1234567", [["phone", "+43 660 1234567"], ["phone", "+43 660 1234567"]]],
  ];
  for (const [given, expected] of cases) {
    const found = findContacts(given);
    assert.deepEqual(found.map((it) => [it.kind, it.text]), expected);
    let result = "";
    let done = 0;
    for (const { kind, start, end } of found) {
      result += given.slice(done, start) + NOTES[kind];
      done = end;
    }
    const plain = (it) => it.normalize("NFKC");
    assert.equal(plain(result + given.slice(done)), plain(withoutHiddenPersonalData(given)));
  }
  // One address, although the number in it is found first.
  assert.deepEqual(findContacts("See https://wa.me/+436601234567 there").map(({ kind, start, end }) => [kind, start, end]), [["messenger", 4, 31]]);
  assert.deepEqual(findContacts(`${CLUB}, 06 12 34 56 78`, (contact) => CLUB.includes(contact)).map((it) => it.text), ["06 12 34 56 78"]);
});

test("a pull request with very long texts is shortened for the reader and says so; the data stays whole", () => {
  const long = (letter) => `${`${letter}\n`.repeat(9_000)}end`;
  const pge = { ...PGE, texts: Object.fromEntries(Object.values(TEXT_TOPICS).map((topic) => [topic, [text("pge", long("a"))]])) };
  const values = { ...edit("New rules", pge.texts.rules[0]) };
  for (const [id, topic] of Object.entries(TEXT_TOPICS)) values[id] = `New ${topic}`;
  values["replaced-texts"] = Object.values(TEXT_TOPICS).map((topic) => `${topic} ${textKey(pge.texts[topic][0])}`).join("; ");
  const { summary, files } = planContribution({ body: issueBody(values), issue: 12, input: inputOf(pge), now: NOW });
  assert.ok(summary.length <= GITHUB_LIMIT);
  assert.match(summary, /\*\*Not everything is shown here\.\*\*/u);
  assert.equal(summary.match(/\(\d+ characters are left out here\)/gu).length, 4);
  for (const topic of Object.values(TEXT_TOPICS)) assert.match(summary, new RegExp(`new: .*New ${topic}`, "u"));
  assert.match(summary, /^Closes #12\n[^]+\nreason: I flew there\n/u);
  const stored = JSON.parse([...files.values()][0]);
  assert.deepEqual(stored.map(({ was }) => was[0].text), stored.map(() => long("a")));

  const plan = { issue: 12, kind: "launch", lines: ["x".repeat(20_000)], places: [], notes: [] };
  assert.ok(summaryOf(plan).includes(plan.lines[0]));
  assert.doesNotMatch(summaryOf(plan), /left out/u);
});

test("the longest contribution fits into an issue, with texts of 4,000 characters and a sign to break up at each", () => {
  const values = Object.fromEntries(FIELDS.map(({ id, max }) => [id, "#".repeat(TEXT_TOPICS[id] ? 4_000 : max)]));
  const body = queueBody({ ...values, "contact-consent": CONTACT_CONSENT }, CONSENT);
  assert.ok(body.includes(labelOf("basis")) && body.length <= GITHUB_LIMIT, `${body.length}`);
});
