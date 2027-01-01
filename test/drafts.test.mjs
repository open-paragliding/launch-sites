// The drafts of the page, with a storage of the browser in memory.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { draftFor, draftsFor, endDraft, readDrafts, saveDraft, takeDraft } from "../site/contribute/drafts.js";
import { cleanValues, textKey, textOfKey } from "../site/contribute/form.js";
import { publicTests, withoutContacts } from "../site/contribute/personal-data.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const PLACE = { lat: 47.1, lon: 11.2 };
const correct = (id, changes, more = {}) => saveDraft({ id, action: "correct", kind: "launch", site: "pge:1", place: PLACE, title: "Correct a launch: Hill", changes, ...more });
const add = (id, place, changes) => saveDraft({ id, action: "add", kind: "launch", place, title: "Add a launch", changes });
const ids = () => readDrafts().map(({ id }) => id);

let stored;
beforeEach(() => {
  stored = new Map();
  globalThis.localStorage = {
    getItem: (name) => stored.get(name) ?? null,
    setItem: (name, value) => stored.set(name, value),
    removeItem: (name) => stored.delete(name),
  };
});

test("a draft has no contact data, also not in a field that would be refused for it", () => {
  correct("a", {
    "text place-rules": "Call +43 660 1234567", "text basis": "ask fly＠example．org", "text other-name": "Hill, +43 660 1234567",
    "text radio-channel": "0660 1234567", "text level-value": "0660 1234567", "text level-name": "0660123456", "text position": "0660 1234567", "parking 0": "fly@example.org",
    "wind N": "good",
  }, { title: "Add a launch: +43 660 1234567" });
  assert.doesNotMatch([...stored.values()].join(), /1234567|123456|example/u);
  const [{ changes, title }] = readDrafts();
  assert.deepEqual(changes, { "text place-rules": "Call [phone removed]", "text basis": "ask [e-mail removed]", "text other-name": "Hill, [phone removed]", "wind N": "good" });
  assert.equal(title, "Add a launch: [phone removed]");
  correct("b", { "text radio-channel": "143.9875 MHz", "text position": "47.1, 11.3", "text altitude": "" });
  assert.deepEqual(readDrafts()[0].changes, { "text radio-channel": "143.9875 MHz", "text position": "47.1, 11.3", "text altitude": "" });
});

test("a contact stays in a draft only where it is published already", () => {
  const isPublicIn = (id) => (id === "place-rules" ? (contact) => contact === "+43 660 1234567" : undefined);
  const text = "Club +43 660 1234567, Tel. +43 660 7654321";
  correct("a", { "text place-rules": text, "text place-access": text }, { isPublicIn });
  assert.deepEqual(readDrafts()[0].changes, { "text place-rules": "Club +43 660 1234567, Tel. [phone removed]", "text place-access": "Club [phone removed], Tel. [phone removed]" });
});

test("a draft keeps the same contacts as the page, also with spaces or invisible signs around", () => {
  const texts = { rules: [{ source: "pge", lang: "und", text: "Club +43 660 1234567" }] };
  const values = (rules) => cleanValues({ "change-type": "correct", "place-kind": "launch", "place-id": "pge:1", "place-rules": rules, "replaced-texts": `rules ${textKey(texts.rules[0])}` });
  for (const rules of [" Club +43 660 1234567", "\nClub +43 660 1234567\nopen ", "Club \u200b+43 660 1234567", " Club +43 660 1234567 open"]) {
    correct("a", { "text place-rules": rules }, { isPublicIn: publicTests(values(rules), texts) });
    assert.equal(readDrafts()[0].changes["text place-rules"], withoutContacts(values(rules), texts).values["place-rules"]);
    assert.equal(/1234567/u.test(readDrafts()[0].changes["text place-rules"]), !rules.includes("567 open"));
  }
});

test("a draft keeps the new landing places of a launch", () => {
  const changes = { "landing 47.123456, 11.2": "yes", "landing pge:landing-1": "" };
  correct("a", changes);
  assert.deepEqual(readDrafts()[0].changes, changes);
});

test("what the check refuses in a short field is not kept", () => {
  correct("a", { "text radio-channel": "Mr Smith 1", "text level-value": "Mr Smith", "text level-name": "Mr Smith", "wind N": "good" });
  assert.deepEqual(readDrafts()[0].changes, { "wind N": "good" });
  assert.doesNotMatch([...stored.values()].join(), /Smith/u);
});

test("spaces around a short value do not lose it", () => {
  const changes = { "text level-name": " BHPA", "text level-value": "Club Pilot ", "text radio-channel": "143.9875 MHz ", "text altitude": " 1250 " };
  correct("a", changes);
  assert.deepEqual(readDrafts()[0].changes, changes);
});

test("a form that goes on with a draft takes it over; the tab that had it before keeps its own", () => {
  correct("a", { "text basis": "first" });
  correct("b", { "text basis": "b" });
  const before = readDrafts().find(({ id }) => id === "a");
  assert.deepEqual(takeDraft("a", "c"), { ...before, id: "c" });
  assert.deepEqual(ids(), ["b", "c"]);
  assert.equal(takeDraft("a", "d"), undefined);
  assert.deepEqual(ids(), ["b", "c"]);
  correct("c", { "text basis": "newer" });
  correct("a", { "text basis": "older, changed" });
  assert.deepEqual(readDrafts().map(({ id, changes }) => [id, changes["text basis"]]), [["a", "older, changed"], ["c", "newer"], ["b", "b"]]);
  endDraft("a");
  assert.deepEqual(ids(), ["c", "b"]);
});

test("each form has one draft, five at most, for thirty days; without changes there is none", () => {
  correct("a", { "text basis": "a" });
  correct("b", { "text basis": "b" });
  correct("a", { "text basis": "c" });
  assert.deepEqual(readDrafts().map(({ id, changes }) => [id, changes["text basis"]]), [["a", "c"], ["b", "b"]]);
  correct("a", {});
  assert.deepEqual(ids(), ["b"]);
  correct("a", { "text basis": "again" });
  for (const id of ["c", "d", "e", "f", "g"]) correct(id, { "text basis": "x" });
  assert.deepEqual(ids(), ["g", "f", "e", "d", "c"]);
  assert.deepEqual(readDrafts(Date.now() + 31 * DAY_MS), []);
});

test("sending one draft deletes only this one, also when another new place has moved to the same position", () => {
  const moved = { "text position": "49, 11" };
  add("a", { lat: 47, lon: 11 }, moved);
  add("b", { lat: 48, lon: 11 }, moved);
  endDraft("a");
  assert.deepEqual(ids(), ["b"]);
});

test("a draft is found for its action and place, also when the place was joined with others meanwhile", () => {
  const about = { action: "correct", kind: "launch" };
  correct("a", { "text basis": "a" }, { site: "ffvl:7" });
  assert.equal(draftFor({ ...about, site: { id: "pge:1", members: ["pge:1", "ffvl:7"] } }).id, "a");
  assert.equal(draftFor({ ...about, site: { id: "pge:1" } }), undefined);
  assert.equal(draftFor({ ...about, action: "gone", site: { id: "ffvl:7" } }), undefined);
  add("b", PLACE, { "text position": "47.2, 11.2" });
  assert.equal(draftFor({ action: "add", kind: "launch", place: { ...PLACE } }).id, "b");
  assert.equal(draftFor({ action: "add", kind: "landing", place: PLACE }), undefined);
});

test("a storage that is off, full or has something else in it does no harm", () => {
  const good = { id: "a", action: "correct", kind: "launch", site: "pge:1", title: "", time: Date.now(), place: PLACE, changes: { a: "1" } };
  stored.set("launch-sites-drafts", JSON.stringify([good]));
  assert.deepEqual(ids(), ["a"]);
  const wrong = [
    { action: "move" }, { action: "toString" }, { action: "add" }, { kind: "tower" }, { kind: "landing" }, { site: "pge:landing-1" }, { site: undefined }, { site: "<b>" },
    { id: 1 }, { changes: { a: 1 } }, { place: { lat: "1", lon: 2 } },
  ];
  for (const text of ["{", "null", "{}", "[null, 1, {}]", ...wrong.map((changes) => JSON.stringify([{ ...good, ...changes }]))]) {
    stored.set("launch-sites-drafts", text);
    assert.deepEqual(readDrafts(), [], text);
  }
  localStorage.setItem = () => {
    throw new Error("full");
  };
  // A full storage loses no other draft, and a form can still go on with one.
  stored.set("launch-sites-drafts", JSON.stringify([good]));
  correct("b", { "text basis": "b" });
  assert.deepEqual(takeDraft("a", "c"), { ...good, id: "c" });
  correct("c", { "text basis": "c" });
  assert.deepEqual(readDrafts(), [good]);
  delete globalThis.localStorage;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new Error("off"); } });
  correct("a", { "text basis": "a" });
  endDraft("a");
  assert.equal(takeDraft("a", "b"), undefined);
  assert.deepEqual(readDrafts(), []);
  delete globalThis.localStorage;
});

test("a draft finds its text again when the language of the text has become known", () => {
  const texts = [{ source: "pge", lang: "de", text: "Steile Wiese" }, { source: "pge", lang: "en", text: "Steep meadow" }];
  const unknown = textKey({ ...texts[0], lang: "und" });
  assert.equal(textOfKey(texts, unknown), texts[0]);
  assert.equal(textOfKey(texts, textKey(texts[1])), texts[1]);
  assert.equal(textOfKey(texts, textKey({ ...texts[0], text: "Flache Wiese" })), undefined);
  // Another source has the same text now, and is named first.
  const joined = { ...texts[0], source: "pge", sources: ["pge", texts[0].source] };
  for (const key of [unknown, textKey(texts[0]), textKey(joined)]) assert.equal(textOfKey([joined], key), joined);
});

test("a draft of a translation is found by its text and language, and without them there is none", () => {
  const translate = (id, more) => saveDraft({ id, action: "translate", kind: "launch", site: "pge:1", place: PLACE, title: "Correct a translation: Hill", changes: { "text translation": `Words ${id}` }, ...more });
  const text = "0123456789abcdef";
  const key = "01234567";
  translate("a", { text, into: "en", key });
  translate("b", { text, into: "de", key });
  translate("c", {});
  translate("d", { text, into: "de" });
  assert.deepEqual(ids(), ["b", "a"]);
  const about = { action: "translate", kind: "launch", site: { id: "pge:1" } };
  assert.equal(draftFor({ ...about, text, into: "en" }).id, "a");
  assert.equal(draftFor({ ...about, text: "fedcba9876543210", into: "en" }), undefined);
  assert.equal(draftFor(about).id, "b");
  assert.deepEqual(draftsFor(about).map(({ id }) => id), ["b", "a"]);
  assert.equal(takeDraft("a", "e").key, key, "the translation that the person has begun with");
});
