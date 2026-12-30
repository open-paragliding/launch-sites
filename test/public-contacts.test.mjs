// Contacts in the texts of a contribution: which are found, and which stay because they are published already. All are invented.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { CONSENT, CONTACT_CONSENT, FIELDS, labelOf, TEXT_TOPICS, textKey } from "../site/contribute/form.js";
import { contactsIn, contactsOf, findContacts, moveContacts, withoutContacts, withoutHiddenPersonalData, withoutPersonalData } from "../site/contribute/personal-data.js";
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

test("the longest contribution fits into an issue, with a sign to break up at each", () => {
  const values = Object.fromEntries(FIELDS.map(({ id, max }) => [id, "#".repeat(max)]));
  const body = queueBody({ ...values, "contact-consent": CONTACT_CONSENT }, CONSENT);
  assert.ok(body.includes(labelOf("basis")) && body.length <= GITHUB_LIMIT, `${body.length}`);
});

test("the page asks about each text that would lose something, not about a published contact", () => {
  const values = { ...edit(`${CLUB}, Tel. +43 660 7654321`), basis: "Mrs Berger said it", "place-access": "By bus" };
  assert.deepEqual(contactsIn(values, PGE.texts).map(({ id, cleaned, contacts }) => [id, cleaned, contacts.map((it) => it.text)]), [
    ["place-rules", `${CLUB}, Tel. [phone removed]`, ["+43 660 7654321"]],
    ["basis", "[name removed] said it", ["Mrs Berger"]],
  ]);
  assert.deepEqual(contactsIn(withoutContacts(values, PGE.texts).values, PGE.texts), []);
});

test("a contact is moved from a text to its fields as far as it fits, and never one that would be refused there", () => {
  const EMPTY = { "contact-name": "", "contact-phone": "", "contact-email": "", "contact-url": "" };
  const move = (given, contact = {}) => {
    const moved = moveContacts({ text: given, contacts: findContacts(given) }, { ...EMPTY, ...contact });
    return moved && [moved.text, moved.values];
  };
  const phone = "+43 660 1234567";
  for (const [given, expected, values] of [
    [`Call Mrs Berger, Tel. ${phone} or a.b (at) example.org first.`, "Call [see contacts] first.", { "contact-name": "Mrs Berger", "contact-phone": phone, "contact-email": "a.b@example.org" }],
    [`Mornings ${phone}, evenings in the hut ${phone}`, "Mornings [see contacts], evenings in the hut [see contacts]", { "contact-phone": phone }],
    [`${phone}, +43 660 7654321`, "[see contacts], +43 660 7654321", { "contact-phone": phone }],
    ["Call ＋４３ ６６０ １２３４５６７", "Call [see contacts]", { "contact-phone": phone }],
    ["https://t.me/hill", "[see contacts]", { "contact-url": "https://t.me/hill" }],
    ["WhatsApp: hill_pilots", "WhatsApp: [see contacts]", { "contact-name": "WhatsApp: hill_pilots" }],
  ]) assert.deepEqual(move(given), [expected, values]);
  assert.deepEqual(move(`Call ${phone}`, { "contact-phone": phone, "contact-name": "Club" }), ["Call [see contacts]", { "contact-phone": phone }]);
  assert.equal(move(`Call ${phone}`, { "contact-name": "Club" }), undefined);
  assert.equal(move("Write to fly@example"), undefined);
});

test("another service or another kind is another contact, also with the same name or number", () => {
  const cleanedFor = (published, rules) => {
    const entry = text("pge", published);
    return withoutContacts(edit(rules, entry), { rules: [entry] }).values["place-rules"];
  };
  assert.equal(cleanedFor("Telegram: hill_pilot", "Ask on telegram: @hill_pilot"), "Ask on telegram: @hill_pilot");
  assert.equal(cleanedFor("Telegram: hill_pilot", "Instagram: hill_pilot"), "Instagram: [contact removed]");
  for (const number of ["055501234", "0555010012"]) assert.match(cleanedFor(`Tel. ${number}`, `QQ: ${number}`), /^QQ: \[(?:contact|phone) removed\]$/u);
});

test("a name with @ after the name of a messenger is a contact, in a contribution and in a source", () => {
  for (const [given, found] of [["Telegram: @hill_pilots", "@hill_pilots"], ["Instagram @hillpilots.", "@hillpilots"]]) {
    assert.deepEqual(findContacts(given).map(({ kind, text: it }) => [kind, it]), [["messenger", found]]);
    assert.doesNotMatch(withoutPersonalData(given), /hill/u);
  }
  assert.deepEqual(findContacts("Meet @ the telegram office"), []);
});

test("the page asks about all that the removal takes out, also when a digit of another script makes a new number", () => {
  const values = edit("Call +43 660 1234567４ after 5pm, or +43 660 1234567");
  const texts = { rules: [text("pge", "Call +43 660 1234567.")] };
  values["replaced-texts"] = `rules ${textKey(texts.rules[0])}`;
  assert.deepEqual(contactsIn(values, texts).map(({ contacts }) => contacts.map((it) => it.text)), [["+43 660 1234567４"]]);
  assert.equal(withoutContacts(values, texts).values["place-rules"], "Call [phone removed] after 5pm, or +43 660 1234567");
});

test("a number does not go on in the next sentence, line or part of a list", () => {
  const known = contactsOf(["Call +43 660 1234567."]);
  for (const next of [". 2 km from the hut.", ".\n2 km from the hut.", "\n10:00 to 12:00 only", ", 15 minutes on foot"]) {
    assert.deepEqual(findContacts(`Call +43 660 1234567${next}`, known), []);
    assert.equal(withoutHiddenPersonalData(`Call +43 660 7654321${next}`, known), `Call [phone removed]${next}`);
  }
  // But one that is only broken in two is one.
  assert.equal(withoutHiddenPersonalData("Call +43 660\n1234567 or come"), "Call [phone removed] or come");
});

test("moving takes away only what says nothing between two parts of a contact", () => {
  const EMPTY = { "contact-name": "", "contact-phone": "", "contact-email": "", "contact-url": "" };
  const moved = (given) => moveContacts({ text: given, contacts: findContacts(given) }, EMPTY).text;
  assert.equal(moved("Call 0612345678, not hill@example.org"), "Call [see contacts], not [see contacts]");
  assert.equal(moved("Call 0612345678. Fly hill@example.org"), "Call [see contacts]. Fly [see contacts]");
  for (const between of [" or ", ", ", " / ", ", E-mail: ", " and mail "]) assert.equal(moved(`Call 0612345678${between}hill@example.org.`), "Call [see contacts].");
});

test("many places nearby do not make the pull request too long", () => {
  const near = Array.from({ length: 600 }, (_, index) => ({ site: { id: `pge:${index + 10}`, name: "n".repeat(100) }, distance: index / 3 }));
  const summary = summaryOf({ issue: 12, kind: "launch", lines: ["pge:1: Hill"], places: [], near, notes: [] });
  assert.ok(summary.length < 5_000);
  assert.match(summary, /pge:29 .*\nand 580 more\n/u);
  assert.doesNotMatch(summary, /left out|pge:30 /u);
});
