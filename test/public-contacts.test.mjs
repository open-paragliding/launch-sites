// Contacts in the texts of a contribution: which are found, and which stay because they are published already. All are invented.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { CONSENT, CONTACT_CONSENT, FIELDS, labelOf, plainText, TEXT_TOPICS, textKey } from "../site/contribute/form.js";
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
function rulesAfter(values, input = inputOf(), texts = { ...PGE.texts, rules: [...PGE.texts.rules, ...FFVL.texts.rules] }) {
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

  assert.equal(withoutContacts(values, texts).values["place-rules"], result);
  return { text: result, notes: plan.notes };
}

test("a contact in the published text that is corrected stays as it is written there, not in another form", () => {
  const rules = `Please do not fly alone. Ask the club. ${CLUB}`;
  assert.deepEqual(rulesAfter(edit(rules)), { text: rules, notes: [] });
  const { text: other, notes } = rulesAfter(edit("Ask the club first: +43 (660) 123-4567 or Club@example.org"));
  assert.equal(other, "Ask the club first: [phone removed] or [e-mail removed]");
  assert.equal(notes.length, 1);
});

test("a contact beside a tab in the published text stays, as the form has a space there", () => {
  const entry = text("pge", "Ask the club.\nClub:\t+43 660 1234567");
  const rules = "Ask the club first.\nClub: +43 660 1234567";
  assert.deepEqual(rulesAfter(edit(rules, entry), inputOf({ ...PGE, texts: { rules: [entry] } }), { rules: [entry] }), { text: rules, notes: [] });
});

test("a new contact, one of another text, source or place, and one beside a text that stays are removed", () => {
  for (const [rules, expected, entry] of [
    [`${CLUB}\nor Mrs Berger +43 660 7654321`, `${CLUB}\nor [name removed] [phone removed]`],
    [`${CLUB}\nor clu.b@example.org`, `${CLUB}\nor [e-mail removed]`],
    // In the same sentence, all go. The same where only the plain form of the text shows the new one.
    [`${CLUB}, clu.b@example.org`, "Club: [phone removed], [e-mail removed], [e-mail removed]"],
    [`${CLUB}\nor ＋４３ ６６０ ７６５４３２１`, "Club: [phone removed], [e-mail removed]\nor [phone removed]"],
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

/** The corrections that come out of the queue, by field. */
function queuedCorrections(values, input = inputOf()) {
  const { body, problems } = planEntry({ content: JSON.stringify(values), consent: CONSENT }, { input, now: NOW });
  assert.deepEqual(problems, []);
  const plan = planContribution({ body, issue: 12, input, now: NOW });
  assert.deepEqual(plan.problems, []);
  return Object.fromEntries([...plan.files.values()].flatMap((content) => JSON.parse(content)).map(({ field, value }) => [field, value]));
}

test("telling only the language keeps the published text with its contact", () => {
  const [published] = PGE.texts.rules;
  assert.deepEqual(queuedCorrections({ ...edit(published.text), "text-language": "en" }), { "texts.rules": [{ ...published, lang: "en" }] });
});

test("a published contact that the person has left out is gone, alone, with another change and with a language", () => {
  for (const [lang, contact] of [["en", "Telegram: @club_pilot"], ["und", "Telegram: @club_pilot"], ["en", "Call +43 660 1234567"], ["und", "Call +43 660 1234567"]]) {
    const entry = text("pge", contact, lang);
    const input = inputOf({ ...PGE, texts: { rules: [entry] } });
    const left = withoutHiddenPersonalData(contact);
    const values = edit(left, entry);
    assert.deepEqual(queuedCorrections(values, input), { "texts.rules": [text("own", left, "und")] });
    assert.deepEqual(queuedCorrections({ ...values, "text-language": "en" }, input), { "texts.rules": [text("own", left, "en")] });
    assert.deepEqual(queuedCorrections({ ...values, "place-description": "Wide meadow", "text-language": "en" }, input), {
      "texts.description": [text("own", "Wide meadow", "en")], "texts.rules": [text("own", left, "en")],
    });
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
    // Other digits, and an invisible character in the number: the plain form of the text shows them.
    ["Cafe\u0301 ＋４３ ６６０ １２３４５６７ é", [["phone", "+43 660 1234567"]]],
    ["🪂 Call 06\u200b12 34 56 78 now", [["phone", "0612 34 56 78"]]],
    ["+43 660 1234567 and +43 660 1234567", [["phone", "+43 660 1234567"], ["phone", "+43 660 1234567"]]],
  ];
  for (const [given, expected] of cases) {
    const { text: read, cleaned, contacts } = findContacts(given);
    assert.deepEqual(contacts.map((it) => [it.kind, it.text]), expected);
    let result = "";
    let done = 0;
    for (const { kind, start, end } of contacts) {
      result += read.slice(done, start) + NOTES[kind];
      done = end;
    }
    assert.equal(result + read.slice(done), cleaned);
    assert.equal(withoutHiddenPersonalData(given), cleaned);
  }
  // One address, although the number in it is found first.
  assert.deepEqual(findContacts("See https://wa.me/+436601234567 there").contacts.map(({ kind, start, end }) => [kind, start, end]), [["messenger", 4, 31]]);
  assert.deepEqual(findContacts(`${CLUB}, 06 12 34 56 78`, (contact) => CLUB.includes(contact)).contacts.map((it) => it.text), ["06 12 34 56 78"]);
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
  const values = { ...edit(`${CLUB}\nTel. +43 660 7654321`), basis: "Mrs Berger said it", "place-access": "By bus" };
  assert.deepEqual(contactsIn(values, PGE.texts).map(({ id, cleaned, contacts }) => [id, cleaned, contacts.map((it) => it.text)]), [
    ["place-rules", `${CLUB}\nTel. [phone removed]`, ["+43 660 7654321"]],
    ["basis", "[name removed] said it", ["Mrs Berger"]],
  ]);
  assert.deepEqual(contactsIn(withoutContacts(values, PGE.texts).values, PGE.texts), []);
});

test("a contact is moved from a text to its fields as far as it fits, and never one that would be refused there", () => {
  const EMPTY = { "contact-note": "", "contact-name": "", "contact-phone": "", "contact-email": "", "contact-url": "" };
  const move = (given, contact = {}) => {
    const moved = moveContacts(findContacts(given), { ...EMPTY, ...contact });
    return moved && [moved.text, moved.values];
  };
  const phone = "+43 660 1234567";
  for (const [given, expected, values] of [
    [`Call Mrs Berger, Tel. ${phone} or a.b (at) example.org first.`, "Call [see contacts], Tel. [see contacts] or [see contacts] first.", { "contact-name": "Mrs Berger", "contact-phone": phone, "contact-email": "a.b@example.org" }],
    [`Mornings ${phone}, evenings in the hut ${phone}`, "Mornings [see contacts], evenings in the hut [see contacts]", { "contact-phone": phone }],
    [`${phone}, +43 660 7654321`, "[see contacts], +43 660 7654321", { "contact-phone": phone }],
    ["Call ＋４３ ６６０ １２３４５６７", "Call [see contacts]", { "contact-phone": phone }],
    ["https://t.me/hill", "[see contacts]", { "contact-url": "https://t.me/hill" }],
    ["Instagram @hill.pilots", "Instagram [see contacts]", { "contact-note": "Instagram: @hill.pilots" }],
    ["ｹﾞｰﾄ 閉鎖時:+436607654321。翌朝まで入場禁止", "ｹﾞｰﾄ 閉鎖時:[see contacts]。翌朝まで入場禁止", { "contact-phone": "+436607654321" }],
    ["WhatsApp: hill_pilots", "WhatsApp: [see contacts]", { "contact-note": "WhatsApp: hill_pilots" }],
  ]) assert.deepEqual(move(given), [expected, values]);
  assert.deepEqual(move(`Call ${phone}`, { "contact-phone": phone, "contact-name": "Club" }), ["Call [see contacts]", { "contact-phone": phone }]);
  assert.equal(move(`Call ${phone}`, { "contact-name": "Club" }), undefined);
  assert.equal(move("Write to fly@example"), undefined);
});

/** The new rules after the removal, where `published` are the ones before. */
const cleanedFor = (published, rules) => {
  const entry = text("pge", published);
  return withoutContacts(edit(rules, entry), { rules: [entry] }).values["place-rules"];
};

test("another service or another kind is another contact, also with the same name or number", () => {
  assert.equal(cleanedFor("Ask on Telegram: @hill_pilot", "New hut. Ask on Telegram: @hill_pilot"), "New hut. Ask on Telegram: @hill_pilot");
  for (const rules of ["Ask on telegram: hill_pilot", "Instagram: hill_pilot"]) assert.match(cleanedFor("Telegram: hill_pilot", rules), /: \[contact removed\]$/u);
  for (const rules of ["QQ:  1234567890", "QQ (1234567890)", "QQ号 1234567890"]) assert.doesNotMatch(cleanedFor("Phone 1234567890", rules), /\d/u);
  // The line before says what it is.
  assert.equal(cleanedFor("Telegram:\n@hill_pilot", "Instagram:\n@hill_pilot"), "Instagram:\n[contact removed]");
  assert.equal(cleanedFor("Tel+49\n(0) 2079460123", "Tel+44\n(0) 2079460123"), "Tel+44\n(0) [phone removed]");
  assert.equal(cleanedFor("QQ: 12345678", "Call 12345678"), "Call [phone removed]");
  for (const number of ["055501234", "0555010012"]) assert.match(cleanedFor(`Tel. ${number}`, `QQ: ${number}`), /^QQ: \[(?:contact|phone) removed\]$/u);
});

test("a name with @ after the name of a messenger is a contact, in a contribution and in a source", () => {
  for (const [given, found] of [["Telegram: @hill_pilots", "@hill_pilots"], ["Instagram @hillpilots.", "@hillpilots"], ["Telegram:  @hill_pilots", "@hill_pilots"], ["Instagram (@hill.pilots)", "@hill.pilots"]]) {
    assert.deepEqual(findContacts(given).contacts.map(({ kind, text: it }) => [kind, it]), [["messenger", found]]);
    assert.doesNotMatch(withoutPersonalData(given), /hill/u);
  }
  assert.deepEqual(findContacts("Meet @ the telegram office").contacts, []);
  // An address with the name of a messenger in it.
  for (const address of ["club+telegram@sky-club.example", "club+telegram @sky-club.example"]) {
    assert.deepEqual(findContacts(`Write to ${address} first`).contacts.map(({ kind, text: it }) => [kind, it]), [["email", address]]);
  }
  for (const link of ["https://t.me/[hill_pilots]", "https://wa.me/[12345678]"]) assert.equal(withoutHiddenPersonalData(`Message ${link}`), "Message [contact removed]");
});

test("the page asks about all that the removal takes out, also when a digit of another script makes a new number", () => {
  const values = edit("Ask +43 660 1234567４ after 5pm.\nCall +43 660 1234567.");
  const texts = { rules: [text("pge", "Call +43 660 1234567.")] };
  values["replaced-texts"] = `rules ${textKey(texts.rules[0])}`;
  assert.deepEqual(contactsIn(values, texts).map(({ contacts }) => contacts.map((it) => it.text)), [["+43 660 1234567"]]);
  assert.equal(withoutContacts(values, texts).values["place-rules"], "Ask [phone removed]４ after 5pm.\nCall +43 660 1234567.");
});

test("a published contact with other digits behind it can be another one", () => {
  for (const next of [". 2 km from the hut.", " 2–3 km away.", "\n2) Start here", "\n789 now", "\n78 90 now", ", 15 minutes on foot"]) {
    assert.match(cleanedFor("Call +49 30 123456.", `Call +49 30 123456${next}`), /^Call \[phone removed\]/u);
  }
  const range = "Call +49 30 123456. 2 km from the hut.";
  assert.equal(cleanedFor(range, `Closed! ${range} Come early.`), `Closed! ${range} Come early.`);
  assert.match(cleanedFor(range, "Call +49 30 123456. 2 kg of food."), /^Call \[phone removed\]/u);
  // It can go on in the next line.
  for (const [published, rules] of [["Tel. 030 123 4567-\n10", "Tel. 030 123 4567-\n89"], ["Tel. 0123456789", "Tel. 0123456789\n78"]]) {
    assert.equal(cleanedFor(published, rules), withoutHiddenPersonalData(rules));
    assert.equal(cleanedFor(published, `${published}\nLand in the south.`), `${published}\nLand in the south.`);
  }
  // One that is only broken in two is one.
  assert.equal(withoutHiddenPersonalData("Call +43 660\n1234567 or come"), "Call [phone removed] or come");
  assert.equal(cleanedFor("Call +43 660\n1234567", "Call +43 660\n7654321"), "Call [phone removed]");
});

test("a contact that only holds a published one is another contact", () => {
  for (const [published, rules, expected] of [
    ["Write to hill@example.org", "Write to max.hill@example.org", "Write to [e-mail removed]"],
    ["Write to hill@example.org", "Write to max-hill@example.org", "Write to [e-mail removed]"],
    ["Write to hill@example.org", "Write to hill@example.org.au", "Write to [e-mail removed]"],
    ["Call 1234567", "Call +49 30 1234567", "Call [phone removed]"],
    ["Telegram: @hill_pilots", "Telegram: @hill_pilots.max", "Telegram: [contact removed]"],
    ["Instagram: hill_pilot", "Instagram: hill_pilot.eu", "Instagram: [contact removed].eu"],
    ["Write to neill@example.org", "Write to o'neill@example.org", "Write to o'[e-mail removed]"],
    ["Phone 0123456789", "Phone 0123456789-42", "Phone [phone removed]-42"],
    // Characters of half width, which together become others.
    ["Call +436601234567", "ｹﾞｰﾄ +436607654321;+436601234567", "ｹﾞｰﾄ [phone removed];[phone removed]"],
    // There is no exception in a plain form.
    ["Call ＋４３６６０１２３４５６７", "Call ＋４３６６０１２３４５６７", "Call [phone removed]"],
    ["Write to fly@example.org", "Write to ﬂy@example.org", "Write to [e-mail removed]"],
    ["Tel+49 (0) 2079460123", "Tel+44 (0) 2079460123", "Tel+44 (0) [phone removed]"],
  ]) assert.equal(cleanedFor(published, rules), expected);
});

test("a published contact stays only in an unchanged sentence", () => {
  for (const [published, token] of [
    ["Please call +43 660 1234567 before", "+43 660 1234567"], ["Tel. 0123456789 before", "0123456789"], ["Write to hill@example.org before", "hill@example.org"],
    ["On Telegram: @hill_pilots before", "@hill_pilots"], ["On Instagram: hill_pilot before", "hill_pilot"], ["Ask by https://t.me/hill before", "https://t.me/hill"],
  ]) {
    for (const rules of [`Closed on Monday. ${published}\nLand in the south.`, `Closed!\n  ${published}  \n`]) assert.equal(cleanedFor(published, rules), rules);
    const changes = ["a", "7", ".a", "-a", "'a", "+", "_", "@", "/", "é", "４"].flatMap((sign) => [`${sign}${token}`, `${token}${sign}`]);
    for (const rules of [`${published} noon`, ...[...changes, `${token}\n78`, `${token} 78`, `or ${token}`, `QQ: ${token}`].map((change) => published.replace(token, () => change))]) {
      // A pattern can miss what has become no contact at all: then nothing is found without the published text either.
      assert.equal(cleanedFor(published, rules), withoutHiddenPersonalData(rules), rules);
    }
  }
});

test("when removing something changes a sentence, no contact stays that needs it", () => {
  assert.equal(cleanedFor("Hut\nx@example.org\n0123456789", "Club\nx@example.org\n0123456789"), "Club\n[e-mail removed]\n[phone removed]");
  assert.equal(cleanedFor("Call Mrs Berger 0123456789", "Call Mrs Berger 0123456789"), "Call [name removed] [phone removed]");
});

test("a private character of the writer is never read as a mark of the detection", () => {
  const EMPTY = { "contact-note": "", "contact-name": "", "contact-phone": "", "contact-email": "", "contact-url": "" };
  for (const note of ["[contact removed]\ue000", "［contact removed］\ue000", "[phone removed\ue000", "\ue000"]) {
    const given = `${note} Call 0123456789 NO SUNDAYS. \ue001`;
    const found = findContacts(given);
    assert.deepEqual(found.contacts.map((it) => it.text), ["0123456789"]);
    assert.deepEqual([found.text, found.cleaned], [given, given.replace("0123456789", "[phone removed]")]);
    assert.equal(moveContacts(found, EMPTY).text, given.replace("0123456789", "[see contacts]"));
    assert.equal(withoutPersonalData(given).replace(/[\ue000\ue001]/gu, " "), found.cleaned.replace(/[\ue000\ue001]/gu, " "));
  }
});

test("for random texts the question is the removal, nothing is found after it, and only published contacts are left", () => {
  const parts = [
    "+43 660 1234567", "1234567", "0612345678", "+43 660 7654321", "＋４３ ６６０ ７６５４３２１", "２", "12", " 2 km", "\n", ". ", ", ", " ", "Tel. ", "Telegram: ", "Telegram ", "Instagram ",
    "QQ (", "@hill_pilots", "@hill.pilots", "hill_pilot", "a.b@example.org", "max.", ".au", "－", "Mrs Berger", "ｹﾞｰﾄ", "é", "²", "or",
  ];
  const published = ["+43 660 1234567", "1234567", "a.b@example.org", "@hill_pilots"];
  const known = contactsOf(["+43 660 1234567", "Tel. +43 660 1234567", "Tel. 1234567", "a.b@example.org", "or a.b@example.org", "Telegram: @hill_pilots"]);
  let state = 7;
  const next = (count) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % count;
  };
  for (let round = 0; round < 3_000; round += 1) {
    const given = Array.from({ length: 2 + next(8) }, () => parts[next(parts.length)]).join("");
    for (const isPublic of [undefined, known]) {
      const { text: read, cleaned, contacts } = findContacts(given, isPublic);
      if (contacts.length === 0) assert.deepEqual([read, cleaned], [given, given]);
      assert.equal(plainText(read), plainText(given));
      for (const { start, end, text: it } of contacts) assert.equal(read.slice(start, end), it);
      assert.deepEqual(findContacts(cleaned, isPublic).contacts, [], given);
      const left = findContacts(cleaned).contacts.map((it) => it.text);
      assert.ok(left.every((it) => isPublic && published.includes(it)), given);
    }
  }
});

test("moving takes away only the contacts, and nothing between them", () => {
  const EMPTY = { "contact-note": "", "contact-name": "", "contact-phone": "", "contact-email": "", "contact-url": "" };
  for (const [given, expected] of [
    ["Call 0612345678, not hill@example.org", "Call [see contacts], not [see contacts]"],
    ["Call 0612345678. Email hill@example.org only on Sundays.", "Call [see contacts]. Email [see contacts] only on Sundays."],
    ["Call 0612345678 (or hill@example.org after 5 pm).", "Call [see contacts] (or [see contacts] after 5 pm)."],
  ]) assert.equal(moveContacts(findContacts(given), EMPTY).text, expected);
});

test("a hostile correction of all long texts, with a published contact many times, is checked in a short time", () => {
  const topics = Object.entries(TEXT_TOPICS);
  const dense = "\u0669@\u0669.co,".repeat(500);
  for (const [published, sent] of [
    ["a@b.co a@b.co", "a@b.co ".repeat(285) + "\u0669".repeat(4000)], ["a@b.co a@b.co", "a@b.co ".repeat(285) + "\u3316".repeat(280)], ["a@b.co a@b.co", "a@b.co,".repeat(285) + ".".repeat(4000)],
    [dense, `${dense} evening`], ["a@b.co. ".repeat(498), `${"a@b.co. ".repeat(498)}open`], ["0123456789\n".repeat(360), `${"0123456789\n".repeat(360)}open`], ["a@b.co.", "a@b.co. ".repeat(499)],
  ]) {
    const entry = text("pge", published);
    const input = inputOf({ ...PGE, texts: Object.fromEntries(topics.map(([, topic]) => [topic, [entry]])) });
    const values = {
      ...edit(sent.slice(0, 4000)), ...Object.fromEntries(topics.map(([id]) => [id, sent.slice(0, 4000)])),
      "replaced-texts": topics.map(([, topic]) => `${topic} ${textKey(entry)}`).join("; "),
    };
    const start = performance.now();
    const { problems } = planEntry({ content: JSON.stringify(values), consent: CONSENT }, { input, now: NOW });
    const time = performance.now() - start;
    assert.ok(time < 2000, `${sent.slice(0, 12)} ${time} ms`);
    // The notes in the place of the contacts can make a text too long.
    assert.ok(problems.every((it) => it.includes("too long")));
  }
});

test("many places nearby do not make the pull request too long", () => {
  const near = Array.from({ length: 600 }, (_, index) => ({ site: { id: `pge:${index + 10}`, name: "n".repeat(100) }, distance: index / 3 }));
  const summary = summaryOf({ issue: 12, kind: "launch", lines: ["pge:1: Hill"], places: [], near, notes: [] });
  assert.ok(summary.length < 5_000);
  assert.match(summary, /pge:29 .*\nand 580 more\n/u);
  assert.doesNotMatch(summary, /left out|pge:30 /u);
});

/**
 * Cases by what they show: a text, the text without its contacts, the values that are moved to the fields, and the text after
 * that where not all contacts fit. In the text alone nothing is found.
 */
const CASES = {
  "a frequency, a position, an altitude or a day behind a word stays, also in brackets, in a row and with its unit": [
    ["Signal 143.9875 MHz"],
    ["Signal 47.12345 N, 11.12345 E"],
    ["Signal (143.9875 MHz)"],
    ["Signal: (47.12345, 11.12345)"],
    ["Signal 143.9875-145.500 MHz"],
    ["Signal 143.9875 / 145.500 MHz"],
    ["Signal: 143.9875MHz"],
    ["Телефон 143.9875 МГц"],
    ["Signal: N47.12345 E11.12345"],
    ["Signal: -22.30771, 166.45812"],
    ["Signal: 47.12345N 11.12345E"],
    ["Signal: 47.12345N, 11.12345E"],
    ["Signal: 47.1234567N"],
    ["Telefonnetz nur oben, 47.2692124, 11.4041024"],
    ["Handy (47.2692124 11.4041024)"],
    ["Handy: N 47 07.123 E 011 22.456"],
    ["Mobil 47 07 24.5 N 11 07 24.5 E"],
    ["Der Hang ist mobil erreichbar, 1 200 000 m² Wiese."],
    ["Handy: 24.12.2026"],
    ["Portable 24/12/2026"],
    ["Nummer 01.05.-30.09.2026"],
    ["Llamar al club. Abierto 1/5/2026 - 30/9/2026"],
    ["Gelände Nummer 2023/2024"],
    ["Vor dem Flug anrufen, Funk 143.9875 MHz."],
    ["Telegram: 143.9875 MHz"],
    ["WhatsApp: (2026-12-24)"],
  ],
  "a number behind a word is one phone number, whole, and never a name in the service": [
    ["Signal: 0171/1234567", "Signal: [phone removed]", { "contact-phone": "0171/1234567" }],
    ["Signal: 0171 1234567", "Signal: [phone removed]", { "contact-phone": "0171 1234567" }],
    ["Ватсап: 8916 123 45 67", "Ватсап: [phone removed]", { "contact-phone": "8916 123 45 67" }],
    ["Zap: 912345678", "Zap: [phone removed]", { "contact-phone": "912345678" }],
    ["WhatsApp: 0171 1234567", "WhatsApp: [phone removed]", { "contact-phone": "0171 1234567" }],
    ["Signal :   0171 1234567", "Signal :   [phone removed]", { "contact-phone": "0171 1234567" }],
    ["Signal (0171 1234567)", "Signal ([phone removed])", { "contact-phone": "0171 1234567" }],
    ["celular (11) 91234-5678", "celular [phone removed]", { "contact-phone": "(11) 91234-5678" }],
    ["Vorher anrufen unter 08041/123456", "Vorher anrufen unter [phone removed]", { "contact-phone": "08041/123456" }],
    ["chiamare il 347.1234567", "chiamare il [phone removed]", { "contact-phone": "347.1234567" }],
    ["Handy 0171 1234567 0172 7654321", "Handy [phone removed] [phone removed]", { "contact-phone": "0171 1234567" }, "Handy [see contacts] 0172 7654321"],
    ["Móvil 612 345 678 / 612 345 679", "Móvil [phone removed]", { "contact-phone": "612 345 678 / 612 345 679" }],
  ],
  "a number that only looks like a frequency, a position or a day is a phone number": [
    ["Handy 0664.1234567", "Handy [phone removed]", { "contact-phone": "0664.1234567" }],
    ["Cellulare 347.1234567 e Mario", "Cellulare [phone removed] e Mario", { "contact-phone": "347.1234567" }],
    ["Ligar 21.12345678 e", "Ligar [phone removed] e", { "contact-phone": "21.12345678" }],
    ["Teléfono 91.1234567", "Teléfono [phone removed]", { "contact-phone": "91.1234567" }],
    ["Telefon 143.987.512", "Telefon [phone removed]", { "contact-phone": "143.987.512" }],
    ["Signal: 143.987.5123", "Signal: [phone removed]", { "contact-phone": "143.987.5123" }],
    ["Signal 06/12/34/56", "Signal [phone removed]", { "contact-phone": "06/12/34/56" }],
    ["Cellulare 347.123456 E-mail", "Cellulare [phone removed] E-mail", { "contact-phone": "347.123456" }],
    ["Móvil 612 345 678 Mo-Fr", "Móvil [phone removed] Mo-Fr", { "contact-phone": "612 345 678" }],
  ],
  "a value with a letter or @ is a name in the service, whatever it starts with": [
    ["Instagram: 47.12345_pilot", "Instagram: [contact removed]", { "contact-note": "Instagram: 47.12345_pilot" }],
    ["Instagram: 2024_2025_pilots", "Instagram: [contact removed]", { "contact-note": "Instagram: 2024_2025_pilots" }],
    ["Signal: 47.12345N_fly", "Signal: [contact removed]", { "contact-note": "Signal: 47.12345N_fly" }],
    ["Signal: 47.12345Nord", "Signal: [contact removed]", { "contact-note": "Signal: 47.12345Nord" }],
    ["Signal: N47.12345_fly", "Signal: [contact removed]", { "contact-note": "Signal: N47.12345_fly" }],
    ["Instagram: 8000m", "Instagram: [contact removed]", { "contact-note": "Instagram: 8000m" }],
    ["-Телеграм @ivanov", "-Телеграм [contact removed]", { "contact-note": "Телеграм: @ivanov" }],
    ["-Telegram @ivanov", "-Telegram [contact removed]", { "contact-note": "Telegram: @ivanov" }],
    ["Телеграм    @ivanov", "Телеграм    [contact removed]", { "contact-note": "Телеграм: @ivanov" }],
    ["Signal@hill_79", "Signal[contact removed]", { "contact-note": "Signal: @hill_79" }],
    ["Signal (@hans)", "Signal ([contact removed])", { "contact-note": "Signal: @hans" }],
    ["Телеграм @ivanov", "Телеграм [contact removed]", { "contact-note": "Телеграм: @ivanov" }],
    ["Signal: @hans.79", "Signal: [contact removed]", { "contact-note": "Signal: @hans.79" }],
    ["телеграм: ivanov_79", "телеграм: [contact removed]", { "contact-note": "телеграм: ivanov_79" }],
    ["t.me/ivanov79", "[contact removed]", { "contact-url": "https://t.me/ivanov79" }],
    ["vk.com/id12345", "[contact removed]", { "contact-url": "https://vk.com/id12345" }],
  ],
  "what master finds stays as it is there": [
    ["QQ/wechat: 123456789, Instagram:test_pilot", "QQ/wechat: [contact removed], Instagram:[contact removed]", { "contact-note": "wechat: 123456789" }, "QQ/wechat: [see contacts], Instagram:test_pilot"],
    ["Telegram: 12345", "Telegram: [contact removed]", { "contact-note": "Telegram: 12345" }],
    ["Telegram @ivanov", "Telegram [contact removed]", { "contact-note": "Telegram: @ivanov" }],
    ["Tel. 143.9875 MHz", "Tel. [phone removed] MHz", { "contact-phone": "143.9875" }],
    ["Telegram 2026-12-24", "Telegram [phone removed]", { "contact-phone": "2026-12-24" }],
    ["Signal@hans.79", "[e-mail removed]", { "contact-email": "Signal@hans.79" }],
  ],
};
for (const [title, cases] of Object.entries(CASES)) {
  test(title, () => {
    for (const [given, cleaned = given, values, left = cleaned.replace(/\[[a-z-]+ removed\]/gu, "[see contacts]")] of cases) {
      const found = findContacts(given);
      assert.equal(found.cleaned, cleaned, given);
      const moved = moveContacts(found, {});
      assert.deepEqual(moved?.values, values, given);
      if (moved) assert.equal(moved.text, left, given);
    }
  });
}

test("contacts are found as pilots write them in the languages of the page", () => {
  const samples = {
    phone: [
      "Telefon: 0171 1234567", "Bitte Hans anrufen: 0664 123 45 67", "Nummer 0171-123 4567", "Téléphone 06 12 34 56 78", "portable : 0612345678", "Appelez Jean au 612 34 56 78", "cellulare 347 123 4567",
      "Teléfono 612 34 56 78", "llamar al 612 345 678", "telemóvel: 912345678", "ligar para 21 91234 5678", "Zap 11 91234-5678", "O dono: 21 91234-5678", "тел. 8 (916) 123-45-67", "Хозяин 8 916 123-45-67",
      "звонить Ивану 916 123 45 67", "моб. 067 123 45 67", "вайбер 916-123-45-67", "Handy 664.1234567",
    ],
    messenger: ["Ask at m.me/club.79 first"],
    name: ["Herr Huber fragen", "Bei Frau Maria Huber melden", "Sig. Rossi, chiedere prima", "Señor García", "a Sra. Silva", "спросить у г-на Иванова"],
  };
  for (const [kind, texts] of Object.entries(samples)) {
    for (const it of texts) assert.deepEqual(findContacts(it).contacts.map((contact) => contact.kind), [kind], it);
  }
});

test("altitudes, days, frequencies, positions and places are no contacts in any language", () => {
  const texts = [
    "Startplatz auf 1250 m, Landeplatz 640 m.", "Nummer 7, gesperrt vom 01.02.2026 bis 31.07.2026.", "Der Frauenberg und die Herrgottswand.", "Appeler le club avant de voler, 1850 m, vent 15-20 km/h.",
    "Chiamare il club; quota 1.250 m, dislivello 800 m, 46.12345 N 11.12345 E.", "Santuário Nossa Senhora Aparecida, 1.100 m.", "Virgen Nuestra Señora Candelaria", "Звонить в клуб. Высота 1 850 м, перепад 900 м.",
    "Старт 8 900 м от посёлка, 43.12345, 42.12345.", "номер стоянки 12, с 01.05.2026",
  ];
  for (const it of texts) assert.deepEqual(findContacts(it).contacts, [], it);
});

test("a frequency, a position, an altitude or a day stays behind every name of a messenger and every word for calling", () => {
  const words = [
    "Signal", "Zap", "Telegram", "WhatsApp", "Viber", "Skype", "Instagram", "Телеграм", "Вайбер", "Ватсап", "Скайп", "Handy", "Mobil", "Nummer", "Anrufen", "Portable", "Appeler", "Cellulare", "Chiamare",
    "Móvil", "Celular", "Llamar", "Telemóvel", "Ligar", "Тел", "Телефон", "Номер", "Звонить",
  ];
  const facts = [
    "143.9875 MHz", "143,9875 MHz", "446.00625 MHz", "143.9875", "143.9875 / 145.500 MHz", "143.9875 145.5000 MHz", "47.12345 N, 11.12345 E", "47.12345, 11.12345", "47,12345 11,12345", "N47.12345 E11.12345",
    "-22.30771, 166.45812", "47.6634", "47 07 24 N 11 07 24 E", "47°07'24\"N 11°07'24\"E", "1.250 m", "1 250 м", "24.12.2026", "2026-12-24", "2024-2025",
  ];
  for (const word of words) {
    // After "Tel" and "Cel" a day or two years with "-" are read as a number, in every text.
    for (const fact of facts.filter((it) => !/^(?:tel|cel)/iu.test(word) || !/^\d{4}-/u.test(it))) {
      for (const it of [`${word} ${fact}`, `${word}: ${fact}`, `${word} (${fact})`, `${word}: (${fact})`]) assert.deepEqual(findContacts(it).contacts, [], it);
    }
  }
});

test("the time for a row of days, decimals or measures grows only with its length, whatever stands in it and at its end", () => {
  const parts = ["12.12", "01.05.", "24.12.2026", "1/5/2026", "24-12-2026", "2024", "2024-12-24", "2024/12/24", "143.9875", "47.1234567", "100.100", "1 200 000", "1250"];
  const separators = [" ", "  ", "   ", "-", " - ", "/", " / "];
  // Two parts in turn, so that also a year and a day stand side by side in both orders: "2024-12-24-2024".
  for (const one of parts) for (const other of parts) for (const separator of separators) {
    const row = `${one}${separator}${other}${separator}`;
    for (const length of [500, 1000, 2000, 4000]) for (const end of ["2024", "1", "1.1.1 m"]) {
      const given = `Handy ${row.repeat(Math.ceil(length / row.length))}`.slice(0, length - end.length) + end;
      const start = performance.now();
      findContacts(given);
      assert.ok(performance.now() - start < 1000, `${length} characters of "${row}" and "${end}"`);
    }
  }
});
