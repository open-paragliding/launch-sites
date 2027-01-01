import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { CONSENT, CONSENT_LABEL, CONTACT_CONSENT, contactKey, FIELDS, levelText, ORGANISATION_CONSENT, otherNameKey, readValues, SAME_LANDING_METRES, textKey } from "../site/contribute/form.js";
import { LANGUAGE_NAMES, LANGUAGES } from "../site/contribute/languages.js";
import { entryLists } from "../site/contribute/lists.js";
import { contactProblems, withoutContacts } from "../site/contribute/personal-data.js";
import { planContribution } from "../src/contribution.mjs";
import { answerIssue, answerText, contributorTitle, openPullsByPerson, proposeContribution, withdrawContribution } from "../src/contribution-pull-request.mjs";
import { applyCorrections, correctionErrors, correctionsFileErrors, placeHashOf } from "../src/corrections.mjs";
import { LANDING_LIMITS } from "../src/match.mjs";
import { mergeSites } from "../src/merge.mjs";
import { launchErrors } from "../src/model.mjs";
import { makeSets } from "../src/pipeline.mjs";
import { checkRecord, landingsOf, normalize, recordOfSite } from "../src/sources/own.mjs";
import { issueBody } from "./sites.mjs";

const NOW = new Date("2026-12-28T12:00:00Z");
const KNOWN = { observed: "2026-08-15", basis: "I flew there" };
const ADD = { "change-type": "add", "place-kind": "launch", "site-name": "New hill", position: "48.5, 12.25", ...KNOWN };

const CORRECT = { "change-type": "correct", "place-kind": "launch", ...KNOWN };
const GONE = { ...CORRECT, "change-type": "gone" };

const launch = (id, changes = {}) => ({ id, name: "Test hill", lat: 47, lon: 11, ...changes });
const landing = (id, changes = {}) => ({ id: id.replace(":", ":landing-"), lat: 47.02, lon: 11, ...changes });
const source = (key, licence, { launches = [], landings = [] }, changes = {}) => ({
  key,
  name: key,
  url: "https://example.org/",
  grants: [{ licence, scope: "all" }],
  attribution: key,
  attributionShort: key,
  changes: "None.",
  folder: `sources/${key}`,
  dataDate: "2026-01-02T03:04:05.678Z",
  launches,
  landings,
  originals: { launches, landings },
  stored: { launches, landings },
  corrections: [],
  report: { dropped: [], applied: 0, outdated: [], unlinked: [] },
  ...changes,
});
const PGE = {
  launches: [
    launch("pge:1", { elevation: 900, wind: { good: ["W"], bad: ["E", "SW"] }, landings: [{ id: "pge:landing-1" }] }),
    launch("pge:2", { lat: 47.5 }),
  ],
  landings: [landing("pge:1", { elevation: 500 })],
};
const FFVL = {
  launches: [launch("ffvl:7", { elevation: 910, wind: { good: ["W"] } })],
  landings: [landing("ffvl:8", { elevation: 505, name: "Meadow" })],
};
const CONFIG = JSON.parse(await readFile(new URL("../sets.json", import.meta.url), "utf8"));
const inputOf = (pge = {}) => ({
  config: CONFIG,
  sources: [
    source("pge", "CC-BY-SA-3.0", PGE, pge),
    source("ffvl", "etalab-2.0", FFVL),
    source("osm", "ODbL-1.0", {
      launches: [launch("osm:n5", { lat: 48.501, lon: 12.25, name: "Hill @all #3 ``` <img>" })],
      landings: [landing("osm:n9", { lat: 48.502, lon: 12.25, name: "Field" })],
    }),
  ],
  decisions: [],
});
const plan = (values, { input = inputOf(), consent } = {}) =>
  planContribution({ body: issueBody(values, consent), issue: 12, input, now: NOW });
/** The corrections of a plan, by their files; every file has to pass the check. */
function correctionsOf({ problems, files }) {
  assert.deepEqual(problems, []);
  return Object.fromEntries(
    [...files].map(([name, text]) => {
      if (text !== null) assert.deepEqual(correctionsFileErrors(text, name.match(/(\w+)\.json$/u)[1]), []);
      return [name, JSON.parse(text)];
    }),
  );
}

test("the issue form has the fields and the consent of the page, in the same order", async () => {
  const form = await readFile(new URL("../.github/ISSUE_TEMPLATE/launch.yml", import.meta.url), "utf8");
  const found = [...form.matchAll(/^ {4}id: (.+)\n {4}attributes:\n {6}label: (.+)$/gmu)].map(([, id, label]) => [id, label]);
  // Only the page asks for the country, where a border is close, and has a field for the words about a contact beside what is removed.
  assert.deepEqual(found, [...FIELDS.filter(({ id }) => !["country", "contact-note"].includes(id)).map(({ id, label }) => [id, label]), ["consent", CONSENT_LABEL]]);
  assert.ok(form.includes(`- label: "${CONSENT}"\n          required: true`));
  assert.ok(form.includes(`- label: "${CONTACT_CONSENT}"\n        - label: "${ORGANISATION_CONSENT}"\n  - type`));
  const required = [...form.matchAll(/^ {4}id: (.+)\n(?: {4}attributes:\n(?: {6}.+\n)*) {4}validations:\n {6}required: true$/gmu)];
  assert.deepEqual(required.map(([, id]) => id), ["change-type", "place-kind", "observed"]);
  assert.ok((await readFile(new URL("../CONTRIBUTING.md", import.meta.url), "utf8")).replace(/\n> ?/gu, " ").includes(CONSENT));
});

test("a new launch becomes a record of own, and launches close to it are listed, also those of OpenStreetMap", () => {
  const values = { ...ADD, altitude: "1250", sports: "paragliding", "wind-good": "SW, S", "place-access": "By bus\nor on foot" };
  const { files, title, summary } = plan(values);
  const [[file, text]] = files;
  assert.equal(file, "sources/own/sites/12.json");
  assert.deepEqual(JSON.parse(text), [
    {
      id: "12",
      place: "launch",
      name: "New hill",
      lat: 48.5,
      lon: 12.25,
      elevation: 1250,
      country: "DE",
      sports: ["paragliding"],
      wind: { good: ["S", "SW"] },
      texts: { access: [{ source: "own", lang: "und", text: "By bus\nor on foot" }] },
      observed: "2026-08-15",
      issue: 12,
    },
  ]);
  assert.equal(title, "Add a launch from issue 12");
  assert.match(summary, /^Closes #12\n/u);
  assert.doesNotMatch(summary, /landing-n9/u);
  assert.match(summary, /111 m {2}osm:n5 .+\(set osm: osm\)/u);
  assert.match(summary, /mlat=48\.500000&mlon=12\.250000/u);
});

test("a launch or landing place of a person beside one of OpenStreetMap gets into the combined set, and the set of OpenStreetMap stays as it is", () => {
  const before = inputOf();
  const osmOf = (input) => makeSets(input).find(({ id }) => id === "osm");
  for (const [kind, list, id, at] of [["launch", "launches", "own:12", { lat: 48.501, lon: 12.25 }], ["landing", "landings", "own:landing-12", { lat: 48.502, lon: 12.25 }]]) {
    // At the very same place, so nothing but the source keeps them apart.
    const values = { ...ADD, "place-kind": kind, position: `${at.lat}, ${at.lon}` };
    const [record] = JSON.parse(plan(values).files.get("sources/own/sites/12.json"));
    assert.doesNotMatch(JSON.stringify(record), /osm|openstreetmap|Hill @all|Field/iu);
    const places = { launches: [normalize(record)].filter(Boolean), landings: landingsOf(record) };
    const input = { ...before, sources: [...before.sources, source("own", "CC-BY-SA-4.0", places)] };
    const combined = makeSets(input).find((set) => set.id === "combined-by-sa");
    const { members, from, lat, lon } = combined[list].find((site) => site.id === id);
    assert.deepEqual([members, from, { lat, lon }], [[id], { "*": ["own"] }, at]);
    assert.doesNotMatch(JSON.stringify([combined.launches, combined.landings]), /osm/u);
    assert.deepEqual(osmOf(input), osmOf(before));
  }
});

test("the rules of a place are added and corrected; a permission needs a text that says which one", () => {
  const recordOf = (values) => JSON.parse(plan(values).files.get("sources/own/sites/12.json"))[0];
  const rules = "Register at the club, tel. 0660 123 45 67";
  for (const kind of ["launch", "landing"]) {
    const record = recordOf({ ...ADD, "place-kind": kind, "place-status": "restricted", "place-rules": rules });
    assert.equal(record.status, "restricted");
    assert.deepEqual(record.texts, { rules: [{ source: "own", lang: "und", text: "Register at the club, tel. [phone removed]" }] });
    assert.match(plan({ ...ADD, "place-kind": kind, "place-status": "restricted" }).problems.join(), /^Write under “Rules and permission”/u);
  }
  assert.equal(recordOf({ ...ADD, "place-status": "closed" }).status, "closed");
  assert.match(plan({ ...ADD, "place-status": "Yes, freely" }).problems.join(), /Use open, restricted or closed/u);
  assert.match(plan({ ...GONE, "place-id": "pge:1", "place-status": "closed" }).problems.join(), /Leave “May anyone fly/u);

  const text = (value) => [{ source: "pge", lang: "en", text: value }];
  const sites = { launches: [launch("pge:2", { status: "open", texts: { rules: text("Old") } })], landings: PGE.landings };
  const input = inputOf({ ...sites, originals: sites });
  const corrected = plan({ ...CORRECT, "place-id": "pge:2", "place-status": "restricted", "place-rules": "Ask" }, { input });
  assert.deepEqual(Object.values(correctionsOf(corrected)).flat().map(({ id, field, was, value }) => [id, field, was, value]), [
    ["pge:2", "status", "open", "restricted"],
    ["ffvl:7", "texts.rules", null, [{ source: "own", lang: "und", text: "Ask" }]],
  ]);
  // The published rules are enough; without any the text is asked for.
  assert.deepEqual(plan({ ...CORRECT, "place-id": "pge:2", "place-status": "restricted" }, { input }).problems, []);
  const landing = { ...CORRECT, "place-kind": "landing", "place-id": "pge:landing-1", "place-status": "restricted" };
  assert.match(plan(landing, { input }).problems.join(), /^Write under “Rules and permission”/u);
});

test("a text that is only the word null is not given, so it is no rule for a permission", () => {
  const rules = { "place-status": "restricted", "place-rules": " Null " };
  assert.match(plan({ ...ADD, ...rules }).problems.join(), /what to do before flying/u);
  assert.match(plan({ ...CORRECT, "place-id": "pge:1", "place-description": "null" }).problems.join(), /Nothing is changed/u);
  // Other fields keep their check: a wrong direction must not silently replace the wind.
  const wind = { "wind-good": "null", "wind-possible": "SW" };
  assert.match(plan({ ...CORRECT, "place-id": "pge:1", ...wind }).problems.join(), /“Good wind directions” cannot be read/u);
});

test("whoever adds a place need not say how it is known; a correction and a report do", () => {
  const { problems, files, summary } = plan({ ...ADD, basis: undefined });
  assert.deepEqual(problems, []);
  assert.deepEqual(checkRecord(JSON.parse(files.get("sources/own/sites/12.json"))[0]), []);
  assert.match(summary, /\nreason: -\n/u);
  for (const values of [{ ...CORRECT, "site-name": "New" }, GONE]) {
    assert.deepEqual(plan({ ...values, "place-id": "pge:1", basis: undefined }).problems, ["“How do you know it” is missing."]);
  }
});

const CLUB = { role: "club", name: "Anna Berger", phone: "+43 660 1234567", email: "anna@example.org", url: "https://example.org/club" };
const WITH_CONTACT = {
  ...Object.fromEntries(Object.entries({ ...CLUB, url: "example.org/club" }).map(([name, value]) => [`contact-${name}`, value])),
  "contact-consent": ORGANISATION_CONSENT,
};
/** One line, as the form had it at first. */
const LINE = "Anna Berger, +43 660 1234567, anna@example.org";
const WITH_LINE = { "place-contact": LINE, "contact-consent": CONTACT_CONSENT };
const own = (contact) => ({ source: "own", ...contact });
const recordFrom = (values) => JSON.parse(plan({ ...ADD, ...values }).files.get("sources/own/sites/12.json"))[0];

test("a contact is published as it is written, only with its consent, and the pull request does not repeat it", () => {
  for (const kind of ["launch", "landing"]) {
    for (const [values, contact] of [[WITH_CONTACT, CLUB], [WITH_LINE, { note: LINE }]]) {
      const { problems, files, summary, notes } = plan({ ...ADD, "place-kind": kind, ...values, "place-access": LINE });
      assert.deepEqual([problems, notes.length], [[], 1]);
      const [record] = JSON.parse(files.get("sources/own/sites/12.json"));
      assert.deepEqual(record.contacts, [own(contact)]);
      assert.doesNotMatch(record.texts.access[0].text, /1234567|@/u);
      assert.deepEqual(checkRecord(record), []);
      assert.match(summary, /\ncontacts: given, and its publication here is agreed to/u);
      assert.doesNotMatch(summary, /1234567|example/u);
    }
  }
  const refused = [
    ...[undefined, "I agree"].flatMap((consent) => [WITH_CONTACT, WITH_LINE].map((values) => ({ ...values, "contact-consent": consent }))),
    // The box for organisations is not enough for a person, nor for somebody without a role.
    { ...WITH_CONTACT, "contact-role": "owner" }, { ...WITH_CONTACT, "contact-role": undefined }, { ...WITH_LINE, "contact-consent": ORGANISATION_CONSENT },
  ];
  for (const values of refused) {
    const { problems, files } = plan({ ...ADD, ...values });
    assert.match(problems.join(), /Tick the box for the contact/u);
    assert.doesNotMatch(problems.join(), /1234567|Berger/u);
    assert.equal(files, undefined);
  }
  assert.deepEqual(recordFrom({ ...WITH_CONTACT, "contact-consent": CONTACT_CONSENT }).contacts, [own(CLUB)]);
  // The box alone says nothing, nor does a role; and “none” is no contact.
  assert.match(plan({ ...CORRECT, "place-id": "pge:1", "contact-consent": CONTACT_CONSENT }).problems.join(), /Nothing is changed/u);
  assert.match(plan({ ...ADD, "contact-role": "club", "contact-consent": ORGANISATION_CONSENT }).problems.join(), /Write how to get in touch/u);
  assert.equal(recordFrom({ "place-contact": "none" }).contacts, undefined);
  for (const [id, value] of [["contact-phone", "ask Jo"], ["contact-email", "a at b"], ["contact-url", "javascript:alert(1)"], ["contact-role", "friend"]]) {
    assert.match(plan({ ...ADD, ...WITH_CONTACT, [id]: value }).problems.join(), /cannot be read/u, id);
  }
});

test("only a ticked box is a consent for a contact", () => {
  const ticked = issueBody({ ...ADD, ...WITH_LINE });
  const TICKED = ticked.split("\n").find((line) => line.endsWith(CONTACT_CONSENT));
  const problemsOf = (line) => planContribution({ body: ticked.replace(TICKED, line), issue: 12, input: inputOf(), now: NOW }).problems;
  assert.deepEqual([problemsOf(`- [x] ${CONTACT_CONSENT}`), problemsOf(`- [X] ${CONTACT_CONSENT}`)], [[], []]);
  for (const line of [CONTACT_CONSENT, `- ${CONTACT_CONSENT}`, `- [ ] ${CONTACT_CONSENT}`, `- [ ]${CONTACT_CONSENT}`, `* [x] ${CONTACT_CONSENT}`]) {
    assert.match(problemsOf(line).join(), /Tick the box for the contact|“Consent for the contact” cannot be read/u, line);
  }
});

test("both boxes for a contact can be ticked on GitHub", () => {
  const body = issueBody({ ...ADD, ...WITH_CONTACT }).replace(`- [ ] ${CONTACT_CONSENT}`, `- [x] ${CONTACT_CONSENT}`);
  assert.deepEqual(planContribution({ body, issue: 12, input: inputOf(), now: NOW }).problems, []);
});

test("a contact is added to a joined place and removed from it, and the others stay", () => {
  const correct = (id, values, input) => plan({ ...CORRECT, "place-id": id, ...values }, { input });
  const [school, owner] = [own({ role: "school", phone: "+43 1 100" }), own({ role: "owner", email: "jo@example.org" })];
  // pge:1 and ffvl:7 are one launch; each has got a contact in a contribution.
  const entry = (id, contacts) => ({ id, field: "contacts", was: null, value: contacts, reason: "x", date: "2026-01-01", issue: 3 });
  const input = inputOf({
    launches: [{ ...PGE.launches[0], contacts: [school] }, PGE.launches[1]], corrections: [entry("pge:1", [school])],
  });
  input.sources[1] = source("ffvl", "etalab-2.0", { ...FFVL, launches: [{ ...FFVL.launches[0], contacts: [owner] }] }, { originals: FFVL, corrections: [entry("ffvl:7", [owner])] });
  const published = () => makeSets(input).find(({ id }) => id === "combined-by-sa").launches.find(({ id }) => id === "pge:1");
  assert.deepEqual(published().contacts, [school, owner]);

  const added = correct("pge:1", WITH_CONTACT, input);
  assert.deepEqual(correctionsOf(added), { "corrections/pge.json": [{ ...entry("pge:1", [school, own(CLUB)]), reason: KNOWN.basis, date: KNOWN.observed, issue: 12 }] });
  assert.match(added.summary, /pge:1 contacts: given/u);
  assert.doesNotMatch(added.summary, /1234567|100|example\.org\/club/u);

  const key = contactKey(owner);
  const removed = correct("pge:1", { "place-contact": `remove ${key}` }, input);
  assert.deepEqual([...removed.files], [["corrections/ffvl.json", null]]);
  assert.match(removed.summary, /ffvl:7 contacts: removed/u);
  assert.doesNotMatch(removed.summary, /jo@|jo＠/u);
  const replaced = correctionsOf(correct("pge:1", { ...WITH_CONTACT, "place-contact": `remove ${contactKey(school)}` }, input));
  assert.deepEqual(replaced["corrections/pge.json"].map(({ value }) => value), [[own(CLUB)]]);
  assert.deepEqual([...correct("pge:1", { "place-contact": "None" }, input).files], [["corrections/pge.json", null], ["corrections/ffvl.json", null]]);

  // One that is there already, in either record, and one that is not there change nothing.
  const same = { "contact-role": "owner", "contact-email": "jo@example.org", "contact-consent": CONTACT_CONSENT };
  for (const values of [same, { "place-contact": "remove 00000000" }]) assert.match(correct("pge:1", values, input).problems.join(), /these values already/u);
  assert.match(plan({ ...ADD, "place-contact": `remove ${key}` }).problems.join(), /Nothing can be removed from “Whom to ask/u);
});

test("the words about a contact get into the file as they are written, also beside what is removed", () => {
  const note = "Telegram @club, https://example.org/ask\nring Anna Berger in the evening: +43 660 1234567";
  const words = { "contact-note": note, "contact-consent": CONTACT_CONSENT };
  const { notes, summary } = plan({ ...ADD, ...words });
  assert.deepEqual(notes, []);
  assert.doesNotMatch(summary, /1234567|@club|Berger/u);
  const record = recordFrom(words);
  assert.deepEqual([record.contacts, checkRecord(record)], [[own({ note })], []]);
  const all = { ...CLUB, note };
  assert.deepEqual(recordFrom({ ...WITH_CONTACT, "contact-note": note }).contacts, [own(all)]);
  const input = inputOf();
  input.sources.push(source("own", "CC-BY-SA-4.0", { launches: [normalize(record)], landings: [] }));
  const published = makeSets(input).flatMap(({ launches = [] }) => launches).filter(({ contacts }) => contacts);
  assert.ok(published.length > 0);
  for (const { contacts } of published) assert.deepEqual(contacts, [own({ note })]);

  const correct = (values) => {
    const { problems, files } = plan({ ...CORRECT, "place-id": normalize(record).id, ...values }, { input });
    assert.deepEqual(problems, []);
    return JSON.parse(files.get("sources/own/sites/12.json"))[0].contacts;
  };
  const next = { "contact-note": "none", "contact-role": "club", "contact-consent": ORGANISATION_CONSENT };
  assert.deepEqual(correct(next), [own({ note }), own({ role: "club", note: "none" })], "here it is no word of the form");
  assert.deepEqual(correct({ ...next, "place-contact": `remove ${contactKey({ note })}` }), [own({ role: "club", note: "none" })]);
  assert.match(plan({ ...ADD, "contact-note": "a".repeat(201), "contact-consent": CONTACT_CONSENT }).problems.join(), /too long/u);
  assert.match(plan({ ...ADD, "contact-note": note }).problems.join(), /Tick the box for the contact/u);
});

test("a contact in a record of our own is changed in its file, so no old one stays there", () => {
  for (const kind of ["launch", "landing"]) {
    const record = recordFrom({ "place-kind": kind, ...WITH_CONTACT, "place-rules": "Ask" });
    const sites = { launches: [normalize(record)].filter(Boolean), landings: landingsOf(record) };
    const input = inputOf();
    input.sources.push(source("own", "CC-BY-SA-4.0", sites));
    const { id } = sites.launches[0] ?? sites.landings[0];
    const { contacts, ...rest } = record;
    const fileAfter = (values) => {
      const { problems, files } = plan({ ...CORRECT, "place-kind": kind, "place-id": id, ...values }, { input });
      assert.deepEqual([problems, [...files.keys()]], [[], ["sources/own/sites/12.json"]]);
      return JSON.parse(files.get("sources/own/sites/12.json"));
    };
    assert.deepEqual(fileAfter({ "place-contact": "none" }), [rest]);
    assert.deepEqual(fileAfter({ ...WITH_LINE, "place-contact": "The club" })[0].contacts, [own(CLUB), own({ note: "The club" })]);
  }
});

test("amenities, a radio channel and the pilot level are added and corrected", () => {
  const values = { "place-amenities": "windsock, toilet, drinkingWater, water", "place-radio": "143.9875 MHz (club); UHF CB 20", "pilot-level": "IPPI 4" };
  const record = recordFrom(values);
  assert.deepEqual([record.amenities, record.level], [["water", "drinkingWater", "toilet", "windsock"], [{ system: "ippi", value: "4" }]]);
  assert.deepEqual(record.radio, [own({ channel: "143.9875 MHz", use: "club" }), own({ channel: "UHF CB 20" })]);
  assert.deepEqual(recordFrom({ "place-kind": "landing", ...values }).amenities, record.amenities);
  for (const [text, level] of [["parapro 3", ["parapro", "PP3"]], ["BHPA CP + 10 h", ["bhpa", "CP + 10 h"]]]) {
    assert.deepEqual(recordFrom({ "pilot-level": text }).level.map(({ system, value }) => [system, value]), [level]);
  }
  // A phone number is no channel and no level: it would be published without a consent.
  for (const phone of ["0660 1234567", "+43 660 123 45 67", "06 12 34 56 78", "Tel 660 1234", "０６６０ １２３４５６７", "٠٦٦٠ ١٢٣٤٥٦٧", "०६६० १२३४५६७", "𝟎𝟔𝟔𝟎 𝟏𝟐𝟑𝟒𝟓𝟔𝟕"]) {
    assert.match(plan({ ...ADD, "place-radio": phone }).problems.join(), /“Radio” cannot be read/u, phone);
    assert.match(plan({ ...ADD, "pilot-level": `club ${phone}` }).problems.join(), /“Pilot level” cannot be read/u, phone);
  }
  for (const [id, text] of [["place-radio", "Mr Miller 145.5"], ["pilot-level", "remove club Mr Miller"]]) {
    assert.match(plan({ ...CORRECT, "place-id": "pge:2", [id]: text }).problems.join(), /has contact data or a name/u);
  }
  for (const wrong of [{ "place-amenities": "sauna" }, { "pilot-level": "ippi" }, { "pilot-level": "ippi 9" }, { "place-radio": "CB 20 (friends)" }]) {
    assert.match(plan({ ...ADD, ...wrong }).problems.join(), /cannot be read/u);
  }

  const place = { ...PGE.launches[1], amenities: ["toilet"], radio: [own({ channel: "CB 20" })] };
  const launches = [PGE.launches[0], place];
  const input = inputOf({ launches, originals: { ...PGE, launches } });
  const change = { "place-amenities": "none", "place-radio": "143.9875 MHz; remove CB 20", "pilot-level": "ippi 3" };
  const files = correctionsOf(plan({ ...CORRECT, "place-id": "pge:2", ...change }, { input }));
  assert.deepEqual(files["corrections/pge.json"].map(({ field, was, value }) => [field, was, value]), [
    ["level", null, [{ system: "ippi", value: "3" }]],
    ["amenities", ["toilet"], []],
    ["radio", place.radio, [own({ channel: "143.9875 MHz" })]],
  ]);
});

test("a level is added to those of a joined place or removed, and the others stay with their sport", () => {
  const [low, high, wings] = [{ system: "ippi", value: "3" }, { system: "ippi", value: "5" }, { system: "bhpa", value: "CP", sport: "hanggliding" }];
  const at = (site, level) => ({ ...site, level });
  const launches = [at(PGE.launches[0], [low, wings]), PGE.launches[1]];
  const input = inputOf({ launches, originals: { ...PGE, launches } });
  const [joined] = FFVL.launches.map((launch) => at(launch, [low, high]));
  input.sources[1] = source("ffvl", "etalab-2.0", { ...FFVL, launches: [joined] });
  const published = makeSets(input).find(({ id }) => id === "combined-by-sa").launches.find(({ id }) => id === "pge:1");
  assert.deepEqual([published.level, published.from.level], [[low, wings, high], ["pge", "ffvl"]]);

  const change = (text) => {
    const result = plan({ ...CORRECT, "place-id": "pge:1", "pilot-level": text }, { input });
    return Object.fromEntries(Object.values(correctionsOf(result)).flat().map(({ id, value }) => [id, value]));
  };
  assert.deepEqual(change("ippi 4"), { "pge:1": [low, wings, { system: "ippi", value: "4" }] });
  assert.deepEqual(change("remove ippi 3"), { "pge:1": [wings], "ffvl:7": [high] });
  assert.deepEqual(change("remove IPPI 3"), change("remove ippi 3"));
  assert.deepEqual(change("remove bhpa CP (hanggliding); ippi 4 (paragliding)"), { "pge:1": [low, { system: "ippi", value: "4", sport: "paragliding" }] });
});

test("every published level can be removed, also a whole expression of a known scale", () => {
  const levels = [
    { system: "parapro", value: "PP3 + 10 h", sport: "paragliding" }, { system: "parapro", value: "PP3/PP4" }, { system: "parapro", value: "3" },
    { system: "ippi", value: "4 or higher", sport: "hanggliding" }, { system: "dhv", value: "B-Schein, 100 h", sport: "rigid" },
  ];
  for (const level of levels) {
    const launches = [{ ...PGE.launches[1], level: [level] }];
    assert.deepEqual(launchErrors(launches[0]), []);
    const result = plan({ ...CORRECT, "place-id": "pge:2", "pilot-level": `remove ${levelText(level)}` }, { input: inputOf({ launches, originals: { ...PGE, launches } }) });
    assert.deepEqual(correctionsOf(result)["corrections/pge.json"].map(({ value }) => value), [[]]);
  }
  assert.match(plan({ ...ADD, "pilot-level": "parapro PP3 + 10 h" }).problems.join(), /cannot be read/u);
});

test("whether a place is official and its surface are added, corrected and joined", () => {
  const record = recordFrom({ "place-official": "no", "place-surface": "ramp, grass" });
  assert.deepEqual([record.official, record.surface], [false, ["grass", "ramp"]]);
  assert.deepEqual(checkRecord(record), []);
  assert.equal(recordFrom({}).official, undefined);
  for (const wrong of [{ "place-official": "si" }, { "place-surface": "lava" }]) assert.match(plan({ ...ADD, ...wrong }).problems.join(), /cannot be read/u);
  const launches = [{ ...PGE.launches[1], official: true, surface: ["grass"] }];
  const input = inputOf({ launches, originals: { ...PGE, launches } });
  const files = correctionsOf(plan({ ...CORRECT, "place-id": "pge:2", "place-official": "no", "place-surface": "none" }, { input }));
  assert.deepEqual(files["corrections/pge.json"].map(({ field, value }) => [field, value]), [["official", false], ["surface", []]]);
  const at = (id, values) => ({ id, lat: 47, lon: 11, ...values });
  const joined = mergeSites([at("pge:1", { surface: ["sand"] }), at("osm:2", { official: false, surface: ["grass", "sand"] }), at("own:3", { official: true })]);
  assert.deepEqual([joined.official, joined.from.official, joined.surface, joined.from.surface], [false, ["osm"], ["grass", "sand"], ["pge", "osm"]]);
});

test("the ways to get there are added, emptied and joined", () => {
  const record = recordFrom({ "place-access-by": "cableCar, 4wd" });
  assert.deepEqual([record.accessBy, checkRecord(record)], [["4wd", "cableCar"], []]);
  assert.match(plan({ ...ADD, "place-access-by": "boat" }).problems.join(), /cannot be read/u);
  const launches = [{ ...PGE.launches[1], accessBy: ["foot"] }];
  const result = plan({ ...CORRECT, "place-id": "pge:2", "place-access-by": "none" }, { input: inputOf({ launches, originals: { ...PGE, launches } }) });
  assert.deepEqual(correctionsOf(result)["corrections/pge.json"].map(({ field, value }) => [field, value]), [["accessBy", []]]);
  const joined = mergeSites([{ id: "pge:1", lat: 47, lon: 11, accessBy: ["shuttle"] }, { id: "own:3", lat: 47, lon: 11, accessBy: ["car", "shuttle"] }]);
  assert.deepEqual([joined.accessBy, joined.from.accessBy], [["car", "shuttle"], ["pge", "own"]]);
});

test("a list keeps a published value that the page does not know, and accepts no other one", () => {
  const values = { ...CORRECT, "place-id": "pge:2", "place-amenities": "toilet, sauna", "place-surface": "grass, lava" };
  const { contribution, problems } = readValues(values, new Date(), { amenities: ["sauna"], surface: ["lava"] });
  assert.deepEqual([problems, contribution.fields.amenities, contribution.fields.surface], [[], ["toilet", "sauna"], ["grass", "lava"]]);
  assert.deepEqual(readValues(values).problems.map(({ field }) => field), ["place-surface", "place-amenities"]);
});

test("a report that a place is gone takes its contact out of the files", () => {
  const entry = { id: "pge:2", field: "contacts", was: null, value: [own(CLUB)], reason: "x", date: "2026-01-01", issue: 3 };
  const other = { ...entry, field: "name", was: "Test hill", value: "Hill" };
  const { problems, files } = plan({ ...GONE, "place-id": "pge:2" }, { input: inputOf({ corrections: [other, entry] }) });
  assert.deepEqual(problems, []);
  assert.deepEqual(JSON.parse(files.get("corrections/pge.json")).map((it) => it.field ?? "gone"), ["gone", "name"]);

  for (const kind of ["launch", "landing"]) {
    const [record] = JSON.parse(plan({ ...ADD, "place-kind": kind, ...WITH_CONTACT }).files.get("sources/own/sites/12.json"));
    const sites = { launches: [normalize(record)].filter(Boolean), landings: landingsOf(record) };
    const input = inputOf();
    input.sources.push(source("own", "CC-BY-SA-4.0", sites));
    const { id } = sites.launches[0] ?? sites.landings[0];
    const gone = plan({ ...GONE, "place-kind": kind, "place-id": id }, { input });
    const { contacts, ...rest } = record;
    assert.deepEqual(JSON.parse(gone.files.get("sources/own/sites/12.json")), [rest]);
    assert.doesNotMatch([...gone.files.values(), gone.summary].join(), /1234567/u);
    assert.match(gone.files.get("corrections/own.json"), /"gone": true/u);
  }
});

test("an issue of the form before it had the rules and the contact stays valid; no other heading may be missing", () => {
  const without = (body, ...ids) =>
    FIELDS.filter(({ id }) => ids.includes(id)).reduce((text, { label }) => text.replace(new RegExp(`### ${label}\\n\\n[^#]*`, "u"), ""), body);
  const planBody = (body) => planContribution({ body, issue: 12, input: inputOf(), now: NOW });
  const later = [
    "country", "other-name", "other-name-language", "removed-names", "wind-bad", "text-language", "replaced-texts", "launch-type", "place-warnings", "place-access-by", "place-parking", "place-landings",
    "place-status", "place-rules", "place-official", "place-surface", "place-amenities", "place-radio", "pilot-level",
    "place-contact", "contact-note", "contact-role", "contact-name", "contact-phone", "contact-email", "contact-url", "contact-consent",
  ];
  const old = without(issueBody(ADD), ...later);
  assert.doesNotMatch(old, /May anyone|Rules and|Whom to ask|Consent for/u);
  assert.deepEqual(planBody(old).problems, []);
  assert.deepEqual([...planBody(old).files], [...plan(ADD).files]);
  for (const { id } of FIELDS.filter((field) => !later.includes(field.id))) assert.match(planBody(without(old, id)).problems.join(), /headings/u, id);
  assert.match(planBody(without(issueBody({ ...ADD, ...WITH_CONTACT }), "contact-consent")).problems.join(), /Tick the box for the contact/u);
  // The form with a contact in one line and one box.
  const line = without(issueBody({ ...ADD, ...WITH_LINE }), "place-access-by", "place-official", "place-surface", "place-amenities", "place-radio", "pilot-level", "contact-note", "contact-role", "contact-name", "contact-phone", "contact-email", "contact-url")
    .replace(`\n- [ ] ${ORGANISATION_CONSENT}`, "");
  assert.doesNotMatch(line, /organisation itself|Role of/u);
  assert.deepEqual(JSON.parse(planBody(line).files.get("sources/own/sites/12.json"))[0].contacts, [own({ note: LINE })]);
  assert.match(planBody(line.replace(`- [X] ${CONTACT_CONSENT}`, `- [ ] ${CONTACT_CONSENT}`)).problems.join(), /Tick the box for the contact/u);
  assert.match(planBody(`${old}\n\n### Rules and permission\n\nx`).problems.join(), /headings/u);
});

test("a contact comes only from a contribution", () => {
  for (const contacts of [[{ source: "pge", note: "x" }], [{ source: "own", role: "club" }], [{ source: "own" }], []]) {
    assert.match(launchErrors(launch("pge:1", { contacts })).join(), /invalid contacts/u);
  }
  const entry = { id: "pge:1", field: "contacts", was: null, value: [own({ note: "x" })], reason: "x", date: "2026-08-15", issue: 1 };
  assert.deepEqual(correctionErrors(entry, "pge"), []);
  assert.match(correctionErrors({ ...entry, issue: undefined }, "pge").join() + correctionErrors({ ...entry, was: "y" }, "pge").join(), /contact/u);
});

test("no text of an issue mentions somebody, names an issue or leaves its code block in the pull request", () => {
  const hostile = "@everyone fixes #1 ```\n```\n# Title <script> [x](javascript:1) $(id) `id`";
  const { title, summary, files } = plan({ ...ADD, "site-name": "@all fixes #2 ```", "place-description": hostile, basis: hostile });
  const outside = summary.replace(/```text\n[^`]*\n```/gu, "");
  assert.equal(outside.match(/#\d+/gu).filter((it) => it !== "#12" && it !== "#16").length, 0);
  assert.doesNotMatch(outside, /@|script|everyone|id\)|`/u);
  assert.doesNotMatch(summary.replace("Closes #12", ""), /@|(?:fixes|closes) #/iu);
  assert.doesNotMatch(title, /[@#`]/u);
  assert.equal(JSON.parse(files.get("sources/own/sites/12.json"))[0].texts.description[0].text, hostile);
});

test("a line of a text that looks like a heading of the form stays in its text", () => {
  const text = "Hill\n### Parking\nAt the gate\n### Warnings";
  // The queue writes an invisible character into it.
  const { problems, files } = plan({ ...ADD, "place-description": text.replaceAll("#", "$&\u200b") });
  assert.deepEqual(problems, []);
  assert.deepEqual(JSON.parse(files.get("sources/own/sites/12.json"))[0].texts, { description: [{ source: "own", lang: "und", text }] });
});

test("wrong issues are refused with our own words", () => {
  const problemsOf = (changes, options) => plan({ ...ADD, ...changes }, options).problems;
  const cases = [
    [{ position: "91, 0" }, /“Position” cannot be read/u],
    [{ position: "0, 0" }, /“Position” cannot be read/u],
    [{ position: "47,123" }, /“Position” cannot be read\. .+ for example: 47\.12345, 11\.12345/u],
    [{ "site-name": "x".repeat(101) }, /too long/u],
    [{ altitude: "1e3" }, /“Altitude in metres” cannot/u],
    [{ country: "XX" }, /“Country” cannot/u],
    [{ "wind-good": "S", "wind-possible": "S" }, /both good and possible/u],
    [{ observed: "2027-01-15" }, /not in the future/u],
    [{ observed: "2026-02-30" }, /“Date of the observation” cannot/u],
    [{ "place-id": "pge:1" }, /Leave “Id” empty/u],
    [{ "place-kind": "" }, /“Kind of place” is missing/u],
    [{ "place-kind": "toString" }, /Use launch or landing/u],
    [{ "place-kind": "landing", "wind-good": "S" }, /Leave “Good wind directions” empty for a landing/u],
    [{ "change-type": "correct", "place-id": "pge:landing-1" }, /do not fit together/u],
    [{ "change-type": "gone", "site-name": "", position: "", "place-kind": "landing", "place-id": "pge:landing-2" }, /not the id of a published landing place/u],
    [{ "change-type": "__proto__" }, /Use add, correct or gone/u],
    [{ "change-type": "correct", "place-id": "../../etc" }, /“Id” cannot be read/u],
    [{ "change-type": "correct", "place-id": "pge:999" }, /not the id of a published launch/u],
    [{ "change-type": "gone", "place-id": "pge:1" }, /Leave “Name” empty/u],
    [{ "place-description": "a\n### Position\n\n1, 1" }, /headings of the form/u],
  ];
  for (const [changes, expected] of cases) {
    const problems = problemsOf(changes);
    assert.match(problems.join("\n"), expected);
    assert.doesNotMatch(problems.join("\n"), /etc|proto|xxx/u);
  }
  for (const consent of [`- [ ] ${CONSENT}`, "- [x] I agree", ""]) assert.match(problemsOf({}, { consent }).join(), /Tick the box/u);
  assert.match(planContribution({ body: null, issue: 12, input: inputOf(), now: NOW }).problems.join(), /headings/u);
});

test("contact data and invisible characters are removed, and the contributor is told", () => {
  const { files, notes } = plan({ ...ADD, "place-description": "Call +43 660 0100100\u202e or fly@example.org" });
  const [{ texts }] = JSON.parse(files.get("sources/own/sites/12.json"));
  assert.equal(texts.description[0].text, "Call [phone removed] or [e-mail removed]");
  assert.deepEqual(notes, ["Contact data or a name was removed from “Description”."]);
});

test("contact data written with other characters to hide it is removed as well", () => {
  const descriptionOf = (text) => {
    const { files } = plan({ ...ADD, "place-description": text });
    return JSON.parse(files.get("sources/own/sites/12.json"))[0].texts.description[0].text;
  };
  for (const hidden of ["\u200c", "\u200d", "\u034f", "\u3164", "\ufe0f", "\u{e0100}", "\u{e01ef}"]) {
    assert.equal(descriptionOf(`fly${hidden}@exam${hidden}ple.org`), "[e-mail removed]");
  }
  assert.equal(descriptionOf("Ask fly＠example．org"), "Ask [e-mail removed]");
  assert.equal(descriptionOf("Call +４３ ６６０ ０１００１００"), "Call [phone removed]");
  // Without contact data the characters stay as they are written.
  assert.equal(descriptionOf("Größe ５０ m²"), "Größe ５０ m²");
  assert.equal(descriptionOf("\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645"), "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645");
});

test("a copied description makes no link and no reference in a commit message", () => {
  const { summary } = plan({ ...ADD, "place-description": "fixes GH-1, closes gh-2, https://example.org/a" });
  assert.match(summary, /example\.org/u);
  assert.doesNotMatch(summary, /GH-\d|https:\/\/example/iu);
});

test("a correction covers each record that has the field, else the first one, with the value of the source", () => {
  const files = correctionsOf(plan({ ...CORRECT, "place-id": "ffvl:7", altitude: "950", "wind-good": "SW", "place-access": "By bus" }));
  const short = (entries) => entries.map(({ id, field, was, value }) => [id, field, was, value]);
  const text = [{ source: "own", lang: "und", text: "By bus" }];
  assert.deepEqual(short(files["corrections/pge.json"]), [
    ["pge:1", "elevation", 900, 950],
    ["pge:1", "wind", { good: ["W"], bad: ["E", "SW"] }, { good: ["SW"], bad: ["E"] }],
    ["pge:1", "texts.access", null, text],
  ]);
  assert.deepEqual(short(files["corrections/ffvl.json"]), [
    ["ffvl:7", "elevation", 910, 950],
    ["ffvl:7", "wind", { good: ["W"] }, { good: ["SW"] }],
  ]);
  assert.equal(files["corrections/pge.json"][0].issue, 12);
});

test("bad wind directions are added and corrected; without them the published ones stay, and the wind can be cleared", () => {
  assert.deepEqual(recordFrom({ "wind-good": "W", "wind-possible": "NW", "wind-bad": "E, N" }).wind, { good: ["W"], possible: ["NW"], bad: ["N", "E"] });
  assert.deepEqual(recordFrom({ "wind-bad": "E" }).wind, { bad: ["E"] });
  // pge:1 has W as good, E and SW as bad; ffvl:7 has W as good.
  const windsOf = (values) =>
    Object.fromEntries(Object.values(correctionsOf(plan({ ...CORRECT, "place-id": "pge:1", ...values }))).flat().map(({ id, field, value }) => [id, field === "wind" && value]));
  const all = { "wind-good": "W, SW", "wind-possible": "none", "wind-bad": "E, SE" };
  assert.deepEqual(windsOf(all), { "pge:1": { good: ["SW", "W"], bad: ["E", "SE"] }, "ffvl:7": { good: ["SW", "W"], bad: ["E", "SE"] } });
  assert.deepEqual(windsOf({ ...all, "wind-good": "W", "wind-bad": "none" }), { "pge:1": { good: ["W"] } });
  // The form before had no field for them.
  assert.deepEqual(windsOf({ "wind-good": "SW", "wind-possible": "NW" })["pge:1"], { good: ["SW"], possible: ["NW"], bad: ["E"] });
  assert.deepEqual(windsOf({ "wind-bad": "N, W" })["pge:1"], { bad: ["N", "W"] });

  const none = { "wind-good": "none", "wind-possible": "none" };
  const cleared = correctionsOf(plan({ ...CORRECT, "place-id": "pge:1", ...none, "wind-bad": "none" }));
  assert.deepEqual(Object.values(cleared).flat().map(({ id, value }) => [id, value]), [["pge:1", {}], ["ffvl:7", {}]]);
  const input = inputOf();
  input.sources = input.sources.map((it) => ({ ...it, ...applyCorrections(it.originals, cleared[`corrections/${it.key}.json`] ?? [], it.key) }));
  const [published] = makeSets(input).find(({ id }) => id === "combined-by-sa").launches.filter(({ id }) => id === "pge:1");
  assert.ok(!Object.hasOwn(published, "wind"));

  for (const [values, expected] of [
    [none, /Choose at least one wind direction/u],
    [{ "wind-good": "W", "wind-bad": "W" }, /both bad and good or possible/u],
    [{ "wind-bad": "X" }, /“Bad wind directions” cannot be read/u],
  ]) assert.match(plan({ ...CORRECT, "place-id": "pge:1", ...values }).problems.join(), expected);
  assert.match(plan({ ...ADD, "place-kind": "landing", "wind-bad": "S" }).problems.join(), /Leave “Bad wind directions” empty for a landing/u);
});

test("a text has its language: it comes beside the published texts and replaces only the one that was edited", () => {
  const entry = (from, lang, text) => ({ source: from, lang, text });
  const [unknown, french, german] = [entry("pge", "und", "Steep"), entry("ffvl", "fr", "Raide"), entry("own", "de", "Steil")];
  const inputWith = (pge, ffvl) => {
    const withRules = ([first, ...rest], rules) => [rules ? { ...first, texts: { rules } } : first, ...rest];
    const sites = { launches: withRules(PGE.launches, pge), landings: PGE.landings };
    const input = inputOf({ ...sites, originals: sites });
    input.sources[1] = source("ffvl", "etalab-2.0", { ...FFVL, launches: withRules(FFVL.launches, ffvl) });
    return input;
  };
  /** The published rules after a correction. */
  const rulesAfter = (input, values) => {
    const files = correctionsOf(plan({ ...CORRECT, "place-id": "pge:1", "place-rules": "New", ...values }, { input }));
    const sources = input.sources.map((it) => ({ ...it, ...applyCorrections(it.originals, files[`corrections/${it.key}.json`] ?? [], it.key) }));
    return makeSets({ ...input, sources }).find(({ id }) => id === "combined-by-sa").launches.find(({ id }) => id === "pge:1").texts.rules;
  };
  const mine = (lang, text = "New") => entry("own", lang, text);
  const edit = (it) => ({ "replaced-texts": `rules ${textKey(it)}` });
  const both = inputWith([unknown, german], [french]);

  assert.deepEqual(rulesAfter(both, { "text-language": "en" }), [unknown, german, mine("en"), french]);
  // Somebody else's text in the same language stays.
  assert.deepEqual(rulesAfter(both, { "text-language": "fr" }), [unknown, german, mine("fr"), french]);
  assert.deepEqual(rulesAfter(both, { "text-language": "EN", ...edit(unknown) }), [mine("en"), german, french]);
  // A text in a known language that is edited into another one is a translation: nothing is lost.
  assert.deepEqual(rulesAfter(both, { "text-language": "en", ...edit(french) }), [unknown, german, mine("en"), french]);
  const withEnglish = inputWith([entry("pge", "en", "Steep")], [french]);
  assert.deepEqual(rulesAfter(withEnglish, { "text-language": "en", ...edit(french) }), [entry("pge", "en", "Steep"), mine("en"), french]);
  // The pull request says it when the edited text is not there any more, and only then.
  const planWith = (values) => plan({ ...CORRECT, "place-id": "pge:1", "place-rules": "New", "text-language": "en", ...values }, { input: withEnglish });
  const stale = planWith({ "replaced-texts": "rules 00000000" });
  assert.match(stale.summary, /edited for “Rules and permission” is not there any more/u);
  assert.equal(stale.notes.length, 1);
  for (const values of [edit(french), {}]) assert.deepEqual(planWith(values).notes, []);
  // The same text is there once, whatever language is told for it.
  for (const lang of ["en", "de"]) assert.match(planWith({ "place-rules": "Steep", "text-language": lang }).problems.join(), /these values already/u);
  assert.match(planWith({ "place-rules": "Steep", "replaced-texts": "rules 00000000" }).problems.join(), /these values already/u);
  // The edited text alone is replaced, also beside another one in its language.
  assert.deepEqual(rulesAfter(inputWith([entry("pge", "fr", "Pente")], [french]), { "text-language": "fr", ...edit(french) }), [entry("pge", "fr", "Pente"), mine("fr")]);
  // The same words of another source are the same text, which is published once: whichever is named, all records get the new one.
  const twins = inputWith([entry("pge", "und", "Steep")], [entry("ffvl", "en", "Steep")]);
  assert.deepEqual(rulesAfter(twins, { "text-language": "en", ...edit(entry("ffvl", "en", "Steep")) }), [mine("en")]);
  for (const lang of ["und", "en"]) assert.deepEqual(rulesAfter(twins, { "text-language": "en", ...edit(entry("pge", lang, "Steep")) }), [mine("en")]);
  // In two known languages they are two texts.
  const apart = inputWith([entry("pge", "de", "Start")], [entry("ffvl", "en", "Start")]);
  assert.deepEqual(rulesAfter(apart, { "text-language": "en", ...edit(entry("ffvl", "en", "Start")) }), [entry("pge", "de", "Start"), mine("en")]);
  // One that has changed meanwhile is not found: the new text comes beside it, also when there are others in its language.
  assert.deepEqual(rulesAfter(both, { "text-language": "fr", "replaced-texts": "rules 00000000" }), [unknown, german, mine("fr"), french]);
  assert.deepEqual(rulesAfter(both, { "text-language": "en", "replaced-texts": "rules 00000000" }), [unknown, german, mine("en"), french]);
  // Only the language is told: it stays the text of its source.
  assert.deepEqual(rulesAfter(both, { "text-language": "it", "place-rules": "Steep", ...edit(unknown) }), [{ ...unknown, lang: "it" }, german, french]);
  const tabbed = entry("pge", "und", "Level\tPG5");
  assert.deepEqual(rulesAfter(inputWith([tabbed]), { "text-language": "it", "place-rules": "Level PG5", ...edit(tabbed) }), [{ ...tabbed, lang: "it" }]);
  assert.match(plan({ ...CORRECT, "place-id": "pge:1", "place-rules": "Level PG5", "text-language": "en" }, { input: inputWith([tabbed]) }).problems.join(), /these values already/u);
  assert.deepEqual(rulesAfter(inputWith([entry("pge", "pt-BR", "Reto")]), { "text-language": "pt", ...edit(entry("pge", "pt-BR", "Reto")) }), [mine("pt-BR")]);
  // A record without the topic takes the new text, so it does not depend on the text of a source.
  const files = correctionsOf(plan({ ...CORRECT, "place-id": "pge:1", "place-rules": "New", "text-language": "en" }, { input: inputWith(undefined, [french]) }));
  assert.deepEqual(Object.values(files).flat().map(({ id, was, value }) => [id, was, value]), [["pge:1", null, [mine("en")]]]);
  // The form before did not ask for the language, and could not name a text: nothing is lost.
  assert.deepEqual(rulesAfter(both, {}), [unknown, german, mine("und"), french]);
  assert.deepEqual(rulesAfter(inputWith([unknown]), {}), [unknown, mine("und")]);
  assert.deepEqual(rulesAfter(inputWith([german], [french]), {}), [german, mine("und"), french]);

  assert.deepEqual(recordFrom({ "place-rules": "Fragen", "text-language": "de" }).texts, { rules: [mine("de", "Fragen")] });
  for (const lang of ["xx", "und", "english", "<b>"]) {
    assert.match(plan({ ...ADD, "place-rules": "Ask", "text-language": lang }).problems.join(), /“Language of the texts” cannot be read/u);
  }
  for (const keys of ["rules", "comments 00000000", "rules 0000000g"]) assert.match(plan({ ...ADD, "replaced-texts": keys }).problems.join(), /cannot be read/u);
  assert.match(plan({ ...CORRECT, "place-id": "pge:1", "text-language": "en", "replaced-texts": "rules 00000000" }).problems.join(), /Nothing is changed/u);
  for (const lang of LANGUAGES) assert.deepEqual(launchErrors(launch("pge:1", { texts: { rules: [mine(lang)] } })), [], lang);
});

// Plain borders of site/contribute/borders/, which test/borders.test.mjs tests with outlines of its own.
const INSIDE = "46.7, 7.75";
const AT_BORDER = "47.583, 12.18";
const THREE = "47.5895, 7.589";
const SEA = "0, -30";

test("a new place gets the country of the map, and what the person says counts only at a border", () => {
  const countryOf = (position, country) => {
    const record = recordFrom({ position, ...(country && { country }) });
    assert.deepEqual(checkRecord(record), []);
    return record.country;
  };
  for (const [position, country, expected] of [
    [INSIDE, undefined, "CH"], [INSIDE, "AT", "CH"], [SEA, undefined, undefined], [SEA, "PT", undefined],
    [AT_BORDER, undefined, "AT"], [AT_BORDER, "DE", "DE"], [AT_BORDER, "IT", "AT"], [THREE, "CH", "CH"], [THREE, "FR", "FR"],
  ]) assert.equal(countryOf(position, country), expected, `${position} ${country}`);
});

test("the country of a source changes only at a border, by what a person says, also when the place moves", () => {
  const at = (position, country) => {
    const [lat, lon] = position.split(", ").map(Number);
    const there = { ...PGE, launches: PGE.launches.map((site) => ({ ...site, lat, lon, country })) };
    return (values) => plan({ ...CORRECT, "place-id": "pge:1", ...values }, { input: inputOf({ ...there, originals: there }) });
  };
  const changesOf = (result) => Object.values(correctionsOf(result)).flat().map(({ field, value }) => [field, field === "position" ? "moved" : value]);
  assert.match(at(INSIDE, "FR")({ country: "CH" }).problems.join(), /has these values already/u);
  assert.deepEqual(changesOf(at(INSIDE, "FR")({ country: "CH", altitude: "950" })), [["elevation", 950]]);
  assert.deepEqual(changesOf(at(AT_BORDER, "AT")({ country: "DE" })), [["country", "DE"]]);
  assert.deepEqual(changesOf(at(AT_BORDER, undefined)({ altitude: "950" })), [["elevation", 950]]);
  assert.deepEqual(changesOf(at(AT_BORDER, "AT")({ position: INSIDE })), [["position", "moved"]]);
  assert.deepEqual(changesOf(at(INSIDE, "CH")({ position: AT_BORDER, country: "DE" })), [["position", "moved"], ["country", "DE"]]);
});

test("a place of our own that moves gets its country anew, in its record", () => {
  const moved = (country, values, corrections = []) => {
    const record = recordFrom({ position: AT_BORDER, country });
    const sites = { launches: [normalize(record)], landings: [] };
    const input = inputOf();
    input.sources.push(source("own", "CC-BY-SA-4.0", sites, { corrections }));
    const { files, problems } = plan({ ...CORRECT, "place-id": "own:12", ...values }, { input });
    assert.deepEqual(problems, []);
    const file = files.get("sources/own/sites/12.json");
    if (file) assert.deepEqual(JSON.parse(file), [{ ...record, country: JSON.parse(file)[0].country }].map((it) => JSON.parse(JSON.stringify(it))));
    const own = files.get("corrections/own.json");
    return [file ? (JSON.parse(file)[0].country ?? "none") : "as before", own ? JSON.parse(own).map(({ field }) => field).join() : own];
  };
  assert.deepEqual(moved("AT", { position: INSIDE }), ["CH", "position"]);
  assert.deepEqual(moved("AT", { position: SEA }), ["none", "position"], "a correction could not say that there is none");
  assert.deepEqual(moved("DE", { position: "47.5831, 12.18" }), ["as before", "position"], "still possible");
  assert.deepEqual(moved("DE", { position: "47.5831, 12.18", country: "AT" }), ["AT", "position"]);
  assert.deepEqual(moved("DE", { altitude: "950" }), ["as before", "elevation"]);
  const old = { id: "own:12", field: "country", was: "AT", value: "DE", reason: "x", date: "2026-08-15", issue: 11 };
  assert.deepEqual(moved("AT", { country: "DE" }, [old]), ["DE", null], "an older correction does not stand in its way");
});

test("no file of corrections is named that is neither there nor needed", () => {
  const record = recordFrom({ position: AT_BORDER, country: "AT" });
  const sites = { launches: [normalize(record)], landings: [] };
  const filesOf = (values, pge, corrections = []) => {
    const input = inputOf(pge);
    input.sources.push(source("own", "CC-BY-SA-4.0", sites, { corrections }));
    const { files, problems } = plan({ ...CORRECT, ...values }, { input });
    assert.deepEqual(problems, []);
    return Object.fromEntries([...files].map(([name, text]) => [name, text === null ? "deleted" : "written"]));
  };
  const file = "sources/own/sites/12.json";
  assert.deepEqual(filesOf({ "place-id": "own:12", country: "DE" }), { [file]: "written" });
  assert.deepEqual(filesOf({ "place-id": "own:12", ...WITH_CONTACT }), { [file]: "written" });
  assert.deepEqual(filesOf({ "place-id": "own:12", country: "DE", ...WITH_CONTACT }), { [file]: "written" });
  const old = { id: "own:12", field: "country", was: "DE", value: "AT", reason: "x", date: "2026-08-15", issue: 11 };
  assert.deepEqual(filesOf({ "place-id": "own:12", country: "DE" }, undefined, [old]), { [file]: "written", "corrections/own.json": "deleted" });
  // Joined with a record of a source at the same place.
  const same = { name: record.name, lat: record.lat, lon: record.lon };
  const joined = (country) => {
    const launches = [launch("pge:1", { ...same, country })];
    return { launches, landings: [], originals: { launches, landings: [] }, stored: { launches, landings: [] } };
  };
  assert.deepEqual(filesOf({ "place-id": "pge:1", country: "DE" }, joined("AT")), { [file]: "written", "corrections/pge.json": "written" });
  assert.deepEqual(filesOf({ "place-id": "pge:1", country: "DE" }, joined("DE")), { [file]: "written" });
});

test("a published text with the contact of an organisation stays beside a new one", () => {
  const club = { source: "pge", lang: "und", text: "Club: +43 660 1234567" };
  const entry = { id: "pge:1", field: "texts.rules", was: [club], value: [club, own({ lang: "de", text: "Fragen" })], reason: "x", date: "2026-08-15", issue: 12 };
  assert.deepEqual(correctionErrors(entry, "pge"), []);
  assert.match(correctionErrors({ ...entry, was: null }, "pge").join(), /contact data in texts\.rules/u);
  assert.match(correctionErrors({ ...entry, value: [club, own({ lang: "de", text: "Tel. +43 660 7654321" })] }, "pge").join(), /contact data/u);
});

test("a name in another language is added to the other names, one after the other, and can be removed", () => {
  const name = (lang, text) => own({ name: text, lang });
  for (const kind of ["launch", "landing"]) {
    const record = recordFrom({ "place-kind": kind, "site-name": "Fuji", "other-name": "富士山", "other-name-language": "ja" });
    assert.deepEqual([record.name, record.otherNames, checkRecord(record)], ["Fuji", [name("ja", "富士山")], []]);
  }
  const at = { ...CORRECT, "place-id": "pge:1" };
  const first = correctionsOf(plan({ ...at, "other-name": "Tést hill", "other-name-language": "fr" }));
  assert.deepEqual(first["corrections/pge.json"].map(({ field, was, value }) => [field, was, value]), [["otherNames", null, [name("fr", "Tést hill")]]]);

  // The next person, after the first correction is published.
  const input = inputOf();
  const [pge] = input.sources;
  input.sources[0] = { ...pge, ...applyCorrections(pge.originals, first["corrections/pge.json"], "pge"), corrections: first["corrections/pge.json"] };
  const publishedIn = (sources) => makeSets({ ...input, sources }).find(({ id }) => id === "combined-by-sa").launches.find(({ id }) => id === "pge:1");
  // It differs from the name only by an accent, and stays.
  assert.deepEqual([publishedIn(input.sources).name, publishedIn(input.sources).otherNames], ["Test hill", [name("fr", "Tést hill")]]);
  const second = (values) => correctionsOf(plan({ ...at, ...values }, { input }))["corrections/pge.json"];
  assert.deepEqual(second({ "other-name": "Testberg", "other-name-language": "de" })[0].value, [name("fr", "Tést hill"), name("de", "Testberg")]);
  const removal = { "removed-names": `remove ${otherNameKey(name("fr", "Tést hill"))}` };
  assert.equal(second(removal), null);
  assert.deepEqual(second({ ...removal, "other-name": "Colline", "other-name-language": "fr" })[0].value, [name("fr", "Colline")]);

  const problemsOf = (values) => plan({ ...at, ...values }, { input }).problems.join();
  assert.match(problemsOf({ "other-name": "Tést hill", "other-name-language": "fr" }), /these values already/u);
  assert.match(problemsOf({ "other-name": "Test hill", "other-name-language": "en" }), /is the published name/u);
  assert.match(problemsOf({ "other-name": "A", "other-name-language": "xx" }), /“Language of the other name” cannot be read/u);
  assert.match(problemsOf({ "other-name-language": "en" }), /Nothing is changed/u);
  // Removed and added again it stays.
  assert.match(problemsOf({ ...removal, "other-name": "Tést hill", "other-name-language": "fr" }), /these values already/u);
  // Without its language it is a problem.
  for (const base of [ADD, at]) assert.deepEqual(plan({ ...base, "other-name": "Berg" }).problems, ["Choose the language of the other name."]);
  assert.match(plan({ ...ADD, "other-name": "New hill" }).problems.join(), /is the same as “Name”/u);
  assert.match(plan({ ...ADD, ...removal }).problems.join(), /empty for a new place/u);
  assert.match(plan({ ...GONE, "place-id": "pge:1", "other-name": "A" }).problems.join(), /Leave “Another name” empty/u);
  const { files, notes } = plan({ ...ADD, "other-name": "Hill +43 660 0100100", "other-name-language": "en" });
  assert.equal(JSON.parse(files.get("sources/own/sites/12.json"))[0].otherNames[0].name, "Hill [phone removed]");
  assert.deepEqual(notes, ["Contact data or a name was removed from “Another name”."]);
});

test("the page and the check make the same lists: what is published already is not added again", () => {
  const berg = own({ name: "Berg", lang: "de" });
  const site = launch("pge:1", { otherNames: [berg], level: [{ system: "bhpa", value: "CP" }], radio: [{ source: "pge", channel: "UHF 1" }] });
  const listOf = (field, added, removed = []) => entryLists(field, { added, removed }, [site]).get("pge:1");
  assert.deepEqual(listOf("otherNames", [{ name: "Berg", lang: "de" }]), [berg]);
  assert.deepEqual(listOf("otherNames", [{ name: "Berg", lang: "en" }]), [berg, { name: "Berg", lang: "en" }]);
  assert.deepEqual(listOf("otherNames", [], [otherNameKey(berg)]), []);
  assert.deepEqual(listOf("level", [{ system: "bhpa", value: "cp" }]), site.level);
  assert.deepEqual(listOf("radio", [], [{ channel: "UHF 1" }]), []);
  const sites = { ...PGE, launches: [{ ...PGE.launches[0], otherNames: [berg] }, PGE.launches[1]] };
  const values = { ...CORRECT, "place-id": "pge:1", "other-name": "Berg", "other-name-language": "de" };
  assert.match(plan(values, { input: inputOf({ ...sites, originals: sites }) }).problems.join(), /these values already/u);
});

test("a contact that is removed and added again stays", () => {
  const school = own({ role: "school", phone: "+43 660 7654321" });
  const entry = { id: "pge:1", field: "contacts", was: null, value: [own(CLUB), school], reason: "x", date: "2026-01-01", issue: 3 };
  const input = inputOf({ launches: [{ ...PGE.launches[0], contacts: entry.value }, PGE.launches[1]], corrections: [entry], originals: PGE });
  const again = { ...WITH_CONTACT, ...CORRECT, "site-name": "", position: "", "place-id": "pge:1", "place-contact": `remove ${contactKey(CLUB)}` };
  const [{ value }] = correctionsOf(plan(again, { input }))["corrections/pge.json"];
  assert.deepEqual(value, [school, own(CLUB)]);
});

test("the languages are all of ISO 639-1 and some more, each with its own name", () => {
  const iso = (
    "aa ab ae af ak am an ar as av ay az ba be bg bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj " +
    "fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky " +
    "la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru " +
    "rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo " +
    "za zh zu"
  ).split(" ");
  assert.equal(iso.length, 183);
  assert.deepEqual([...iso, "ast", "ceb", "ckb", "crh", "fil", "fur", "gsw", "kab", "lld", "nds", "zgh"].filter((code) => !LANGUAGES.includes(code)), []);
  assert.equal(new Set(Object.values(LANGUAGE_NAMES)).size, LANGUAGES.length);
  assert.deepEqual(LANGUAGES.filter((code) => !/^[a-z]{2,3}$/u.test(code)), []);
});

test("what goes to GitHub has no contact data in its texts, and contact data in a short field is a problem", () => {
  const values = { ...ADD, "place-description": "Ask fly@example.org", "other-name": "Berg +43 660 1234567", basis: "Tel. +43 660 1234567", "contact-phone": "+43 660 7654321" };
  const { values: cleaned, changed } = withoutContacts(values);
  assert.deepEqual(changed, ["other-name", "place-description", "basis"]);
  assert.doesNotMatch(JSON.stringify({ ...cleaned, "contact-phone": "" }), /example\.org|1234567/u);
  assert.equal(cleaned["contact-phone"], values["contact-phone"]);
  assert.deepEqual(withoutContacts(cleaned), { values: cleaned, changed: [] });
  assert.deepEqual(contactProblems({ radio: { added: [{ channel: "143.9875 MHz" }], removed: [] } }), []);
});

test("a landing place is added, corrected and reported as gone like a launch, with ids of its own", () => {
  const added = plan({ ...ADD, "place-kind": "landing", "site-name": "", altitude: "480", "place-description": "Mown" });
  assert.deepEqual(added.problems, []);
  const [record] = JSON.parse(added.files.get("sources/own/sites/12.json"));
  assert.deepEqual([record.place, record.name, record.elevation], ["landing", undefined, 480]);
  assert.equal(added.title, "Add a landing place from issue 12");
  assert.match(added.summary, /222 m {2}osm:landing-n9 {2}Field/u);
  assert.doesNotMatch(added.summary, /osm:n5/u);

  const about = { "place-kind": "landing", "place-id": "pge:landing-1", ...KNOWN };
  const corrected = correctionsOf(plan({ "change-type": "correct", ...about, altitude: "490", position: "47.03, 11" }));
  const short = (entries) => entries.map(({ id, field, value }) => [id, field, value]);
  for (const [key, id] of [["pge", "pge:landing-1"], ["ffvl", "ffvl:landing-8"]]) {
    const expected = [[id, "position", { lat: 47.03, lon: 11 }], [id, "elevation", 490]];
    assert.deepEqual(short(corrected[`corrections/${key}.json`]), expected);
  }

  const gone = plan({ "change-type": "gone", ...about });
  assert.equal(gone.title, "Remove a landing place that is gone, from issue 12");
  assert.deepEqual(Object.values(correctionsOf(gone)).map(([{ id }]) => id), ["pge:landing-1", "ffvl:landing-8"]);
});

const DETAILS = {
  "launch-type": "winch",
  "place-warnings": "Power line in the east, call +43 660 0100100",
  "place-parking": "48.501, 12.251; 48.502, 12.252; 48.501,12.251",
};

test("a new launch has a winch, warnings, parking places and a published landing place; a landing place has no winch", () => {
  const sites = { launches: PGE.launches, landings: [...PGE.landings, landing("pge:2", { lat: 48.6, lon: 12.25 })] };
  const input = inputOf({ ...sites, originals: sites });
  const { problems, files, notes, summary } = plan({ ...ADD, ...DETAILS, "place-landings": "pge:landing-2" }, { input });
  assert.deepEqual(problems, []);
  const [record] = JSON.parse(files.get("sources/own/sites/12.json"));
  assert.deepEqual(record.launchBy, ["winch"]);
  assert.deepEqual(record.texts, { warnings: [{ source: "own", lang: "und", text: "Power line in the east, call [phone removed]" }] });
  assert.deepEqual(notes, ["Contact data or a name was removed from “Warnings”."]);
  assert.deepEqual(record.parking, [{ lat: 48.501, lon: 12.251 }, { lat: 48.502, lon: 12.252 }]);
  assert.deepEqual(record.landings, [{ id: "pge:landing-2" }]);
  assert.match(summary, /- Parking: .+mlat=48\.501000.+\n- Parking: .+\n- Landing place, 11120 m from the launch: .+mlat=48\.600000/u);

  const place = { ...ADD, "place-kind": "landing", ...DETAILS, "launch-type": undefined };
  const [landingRecord] = JSON.parse(plan(place).files.get("sources/own/sites/12.json"));
  assert.deepEqual([landingRecord.place, landingRecord.parking.length], ["landing", 2]);
  for (const [id, value] of [["launch-type", "winch"], ["place-landings", "pge:landing-1"]]) {
    assert.match(plan({ ...place, [id]: value }).problems.join(), /empty for a landing place/u);
  }
  const methodsOf = (value) => JSON.parse(plan({ ...ADD, "launch-type": value }).files.get("sources/own/sites/12.json"))[0].launchBy;
  assert.deepEqual([methodsOf("winch, hill"), methodsOf(undefined)], [["hill", "winch"], undefined]);
  const wrong = [
    [{ "launch-type": "takeoff" }, /Use hill, winch or both/u],
    [{ "place-parking": "48.5; 12.25" }, /“Parking” cannot be read/u],
    [{ "place-parking": "remove 48.5, 12.25" }, /Nothing can be removed from “Parking”/u],
    [{ "place-landings": "pge:landing-1, pge:landing-2" }, /“Landing places of this launch” cannot be read/u],
    [{ "place-landings": "pge:1" }, /“Landing places of this launch” cannot be read/u],
    [{ "place-landings": "pge:landing-99" }, /not one of a published landing place/u],
    // OpenStreetMap is not in the combined set.
    [{ "place-landings": "osm:landing-n9" }, /not one of a published landing place/u],
    [{ "place-landings": "pge:landing-1" }, /at most 20 km/u],
  ];
  for (const [values, expected] of wrong) assert.match(plan({ ...ADD, ...values }, { input }).problems.join(), expected);
});

const ownFile = (id) => `sources/own/sites/${id}.json`;
const recordIn = ({ files, problems }, id) => {
  assert.deepEqual(problems, []);
  return JSON.parse(files.get(ownFile(id)))[0];
};
const landingsIn = (result, file) => JSON.parse(result.files.get(file)).find(({ field }) => field === "landings").value.map(({ id }) => id);
/** `metres` north of a latitude. */
const north = (lat, metres) => Number((lat + metres / 111_195).toFixed(6));

test("a record of a landing place that came with a launch is read and written with its own number", () => {
  const record = { id: "12-2", place: "landing", lat: 48.51, lon: 12.25, observed: "2026-08-15", issue: 12 };
  for (const it of [record, { ...record, id: "12-1" }, { ...record, id: "12" }]) {
    assert.deepEqual(checkRecord(it), []);
    assert.deepEqual(recordOfSite(landingsOf(it)[0]), it);
  }
  assert.equal(landingsOf(record)[0].id, "own:landing-12-2");
  for (const id of ["13-1", "12-0", "12-", "12-1-1", "12-x"]) assert.match(checkRecord({ ...record, id }).join(), /not the number of its issue/u, id);
  assert.match(checkRecord({ ...record, place: "launch", name: "Hill" }).join(), /not the number of its issue/u);
  assert.equal(SAME_LANDING_METRES, LANDING_LIMITS.touching);
});

test("a new launch brings new landing places with it, beside a published one", () => {
  const sites = { launches: PGE.launches, landings: [...PGE.landings, landing("pge:2", { lat: 48.6, lon: 12.25 })] };
  const input = inputOf({ ...sites, originals: sites });
  const result = plan({ ...ADD, "place-landings": "48.51, 12.25; pge:landing-2; 48.52, 12.26" }, { input });
  assert.deepEqual([...result.files.keys()], ["12", "12-1", "12-2"].map(ownFile));
  assert.deepEqual(recordIn(result, "12").landings.map(({ id }) => id), ["pge:landing-2", "own:landing-12-1", "own:landing-12-2"]);
  assert.deepEqual(recordIn(result, "12-1"), { id: "12-1", place: "landing", lat: 48.51, lon: 12.25, country: "DE", observed: "2026-08-15", issue: 12 });
  assert.deepEqual([recordIn(result, "12-2").lat, result.title, result.notes], [48.52, "Add a launch with 2 new landing places from issue 12", []]);
  assert.match(result.summary, /\*\*New landing place own:landing-12-1\*\*, 48\.51, 12\.25, 1112 m from the launch, country DE: .+mlat=48\.510000/u);
  assert.match(plan({ ...ADD, "place-landings": "48.5025, 12.25" }).summary, /56 m {2}osm:landing-n9 {2}Field {2}\(set osm: osm\)/u, "one of OpenStreetMap is another one, and is listed");

  // The launch names them in the set, until one is gone.
  const added = { launches: [normalize(recordIn(result, "12"))], landings: ["12-1", "12-2"].flatMap((id) => landingsOf(recordIn(result, id))) };
  const next = { ...input, sources: [...input.sources, source("own", "CC-BY-SA-4.0", added)] };
  const { launches } = makeSets(next).find(({ id }) => id === "combined-by-sa");
  assert.deepEqual(launches.find(({ id }) => id === "own:12").landings.map(({ id }) => id), ["pge:landing-2", "own:landing-12-1", "own:landing-12-2"]);
  const about = { "place-kind": "landing", "place-id": "own:landing-12-1" };
  const moved = planContribution({ body: issueBody({ ...CORRECT, ...about, position: INSIDE, "contact-role": "club", "contact-phone": "+43 660 0100100", "contact-consent": ORGANISATION_CONSENT }), issue: 14, input: next, now: NOW });
  const { country, contacts, issue } = recordIn(moved, "12-1");
  assert.deepEqual([country, contacts[0].role, issue], ["CH", "club", 12]);
  const gone = planContribution({ body: issueBody({ ...GONE, ...about }), issue: 15, input: next, now: NOW });
  assert.deepEqual(correctionsOf(gone)["corrections/own.json"].map(({ id }) => id), ["own:landing-12-1"]);
});

test("a correction brings a new landing place with it", () => {
  const result = plan({ ...CORRECT, "place-id": "pge:1", "place-landings": "47.05, 11" });
  assert.equal(result.title, "Correct a launch with 1 new landing place from issue 12");
  assert.deepEqual([...result.files.keys()], [ownFile("12-1"), "corrections/pge.json"]);
  assert.deepEqual(landingsIn(result, "corrections/pge.json"), ["pge:landing-1", "own:landing-12-1"]);
  assert.match(result.summary, /own:landing-12-1\*\*, 47\.05, 11, 5560 m from the launch/u);

  const moved = { ...CORRECT, "place-id": "pge:1", position: "47.2, 11" };
  assert.match(plan({ ...moved, "place-landings": "47.35, 11" }).summary, /47\.35, 11, 16679 m from the launch/u, "from the new position");
  for (const values of [{ ...moved, "place-landings": "47.01, 11" }, { ...CORRECT, "place-id": "pge:1", "place-landings": "47.19, 11" }, { ...ADD, "place-landings": "48.51, 12.25; 48.7, 12.25" }]) {
    const { problems, files } = plan(values);
    assert.match(problems.join(), /at most 20 km/u);
    assert.equal(files, undefined);
  }
  assert.match(plan({ ...CORRECT, "place-id": "osm:n5", "place-landings": "48.51, 12.25" }).problems.join(), /no new landing place for a launch of OpenStreetMap/u);
  assert.match(plan({ ...CORRECT, "place-id": "pge:1", "place-landings": "remove 47.02, 11" }).problems.join(), /cannot be read/u);
});

test("a new landing place where one is already is that one", () => {
  // The joined place has records of two sources: the nearest one counts.
  const at = (metres) => plan({ ...ADD, position: "47.03, 11", "place-landings": `${north(47.02, metres)}, 11` });
  const same = at(49);
  assert.deepEqual([...same.files.keys()], [ownFile("12")]);
  assert.match(recordIn(same, "12").landings[0].id, /^(?:pge|ffvl):landing-/u);
  assert.match(same.notes.join(), /^A published landing place, \S+, is within 50 m of 47\.020441, 11\. It is linked/u);
  assert.ok(same.summary.includes(same.notes[0]));
  assert.deepEqual([recordIn(at(51), "12").landings, at(51).notes], [[{ id: "own:landing-12-1" }], []]);

  const twins = plan({ ...ADD, "place-landings": `48.51, 12.25; ${north(48.51, 49)}, 12.25; ${north(48.51, 60)}, 12.25` });
  assert.deepEqual(recordIn(twins, "12").landings, [{ id: "own:landing-12-1" }, { id: "own:landing-12-2" }]);
  assert.match(twins.notes.join(), /^Two of the new landing places are within 50 m/u);

  const removed = plan({ ...CORRECT, "place-id": "pge:1", "place-landings": "remove pge:landing-1; 47.0201, 11" });
  assert.match(removed.problems.join(), /names the same entry to add and to remove/u);
});

test("a new landing place gets its own country, and the pull request says where a border is close", () => {
  const { summary, ...result } = plan({ ...ADD, position: "47.65, 12.18", "place-landings": "47.583, 12.18" });
  assert.deepEqual([recordIn(result, "12").country, recordIn(result, "12-1").country], ["DE", "AT"]);
  assert.match(summary, /country AT by the map, but a border is so close that another one is possible/u);
});

test("a correction of one field leaves the lists of several parking and landing places as they are", () => {
  const files = correctionsOf(plan({ ...CORRECT, "place-id": "pge:1", "place-warnings": "Rotor in the lee", "launch-type": "winch" }));
  const short = Object.values(files).flat().map(({ id, field, value }) => [id, field, value]);
  const text = [{ source: "own", lang: "und", text: "Rotor in the lee" }];
  assert.deepEqual(short, [["pge:1", "launchBy", ["winch"]], ["pge:1", "texts.warnings", text]]);
});

test("an empty list as a correction takes the value away", () => {
  const sites = { launches: [launch("pge:2", { parking: [{ lat: 47, lon: 11 }] })], landings: [] };
  const entry = { id: "pge:2", field: "parking", was: sites.launches[0].parking, value: [], reason: "x", date: "2026-08-15", issue: 12 };
  assert.ok(!Object.hasOwn(applyCorrections(sites, [entry], "pge").launches[0], "parking"));
});

test("a second correction replaces the first, and one back to the source deletes it", () => {
  const old = { id: "pge:2", field: "name", was: "Test hill", value: "Wrong hill", reason: "x", date: "2026-01-01", issue: 3 };
  const input = inputOf({ launches: [PGE.launches[0], { ...PGE.launches[1], name: "Wrong hill" }], corrections: [old] });
  const correct = (name) => plan({ ...CORRECT, "place-id": "pge:2", "site-name": name }, { input });
  const [entry, ...others] = correctionsOf(correct("Right hill"))["corrections/pge.json"];
  assert.deepEqual([entry.was, entry.value, entry.issue, others.length], ["Test hill", "Right hill", 12, 0]);
  assert.equal(correct("Test hill").files.get("corrections/pge.json"), null);
  assert.match(correct("Wrong hill").problems.join(), /these values already/u);
});

test("a corrected name replaces the published one in every record that has it and leaves the other names", () => {
  const input = { ...inputOf(), decisions: [{ same: ["pge:1", "ffvl:7", "ffvl:8"], date: "2026-01-01", note: "x" }] };
  input.sources[0] = source("pge", "CC-BY-SA-3.0", { launches: [launch("pge:1", { name: "Tset hill" })] });
  const others = [launch("ffvl:7", { name: "TSET-HILL" }), launch("ffvl:8", { name: "Beach" })];
  input.sources[1] = source("ffvl", "etalab-2.0", { launches: others });
  const files = correctionsOf(plan({ ...CORRECT, "place-id": "pge:1", "site-name": "Test hill" }, { input }));
  assert.deepEqual(Object.values(files).flat().map(({ id, value }) => [id, value]), [["pge:1", "Test hill"], ["ffvl:7", "Test hill"]]);
});

test("a contributed altitude takes effect when the record of the chosen position has none", () => {
  const ffvl = launch("ffvl:7", { lat: 47.3 });
  const input = { ...inputOf(), decisions: [{ same: ["pge:1", "ffvl:7"], position: "ffvl:7", date: "2026-01-01", note: "x" }] };
  input.sources[1] = source("ffvl", "etalab-2.0", { launches: [ffvl] });
  const setOf = (sources) => makeSets({ ...input, sources }).find(({ id }) => id === "combined-by-sa").launches.find(({ id }) => id === "pge:1");
  assert.equal(setOf(input.sources).elevation, undefined);
  // 900 is the altitude of pge:1, which is not published.
  for (const altitude of ["900", "950"]) {
    const files = correctionsOf(plan({ ...CORRECT, "place-id": "pge:1", altitude }, { input }));
    const corrected = input.sources.map((it) => ({
      ...it,
      ...applyCorrections(it.originals, files[`corrections/${it.key}.json`] ?? [], it.key),
    }));
    assert.equal(setOf(corrected).elevation, Number(altitude));
  }
});

test("a report about a launch that is gone names the launches close to it in other sets, which stay", () => {
  const input = inputOf();
  const near = launch("osm:n6", { lat: 47.0005, name: "Neighbour" });
  input.sources[2] = source("osm", "ODbL-1.0", { launches: [near] });
  const { files, summary } = plan({ ...GONE, "place-id": "ffvl:7" }, { input });
  assert.match(summary, /report of its own\.\n\n```text\n56 m {2}osm:n6 {2}Neighbour {2}\(set osm: osm\)\n```/u);
  assert.ok(!files.has("corrections/osm.json"));
});

test("a launch that is gone is removed with all its records", () => {
  const files = correctionsOf(plan({ ...GONE, "place-id": "pge:1" }));
  const removalOf = ([place]) => ({ id: place.id, gone: true, reason: "I flew there", date: "2026-08-15", issue: 12, textHash: placeHashOf(place) });
  assert.deepEqual(files, {
    "corrections/pge.json": [removalOf(PGE.launches)],
    "corrections/ffvl.json": [removalOf(FFVL.launches)],
  });
});

// --- The pull request, with a fake API ---

const BRANCH = "contribution/12";
const USER = { id: 77, login: "somebody" };
const pull = (number, ref, changes = {}) => ({
  number,
  state: "open",
  head: { ref, repo: { id: 1 } },
  base: { repo: { id: 1 } },
  auto_merge: null,
  ...changes,
});

/** Runs proposeContribution on a repository with these pull requests, issues and reviews. */
async function propose({ pulls = [], current = {}, owners = {}, reviews = [], missing = {}, closers = {}, problemsOf, onWait, onClose, isManual, event = {}, status = " M file" } = {}) {
  const issue = { number: 12, state: "open", body: issueBody(ADD), user: USER, ...event };
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([`${method} ${path}`, body]);
    const [name, query = ""] = path.split("?");
    if (method === "GET" && missing[name]) throw Object.assign(new Error("missing"), { status: missing[name] });
    if (method === "GET" && name === "issues/12") return { ...issue, ...current };
    if (method === "GET" && name.startsWith("issues/")) {
      const number = name.slice(7);
      return { user: { id: owners[number] ?? USER.id }, closed_by: { login: closers[number] ?? "maintainer" } };
    }
    // The others are asked for one by one, as those that are closed or gone.
    if (method === "GET" && name === "issues") return [1, 3].map((number) => ({ number, user: { id: owners[number] ?? USER.id } }));
    if (method === "GET" && name === "pulls") {
      const head = new URLSearchParams(query).get("head");
      return pulls.filter(({ state, head: { ref } }) => (head ? head === `owner:${ref}` : state === "open"));
    }
    if (method === "GET" && name.endsWith("/reviews")) return reviews;
    if (method === "POST" && name === "pulls") return { number: 50 };
    if (method === "GET" && /^pulls\/\d+$/u.test(name)) return pulls.find(({ number }) => name === `pulls/${number}`);
    if (method === "PATCH" && body.state === "closed") return onClose?.() ?? {};
    if (method === "PATCH" || method === "PUT" || name.endsWith("/comments")) return {};
    if (method === "DELETE") {
      if (missing[name]) throw Object.assign(new Error("missing"), { status: missing[name] });
      return null;
    }
    throw new Error(`Unexpected ${method} ${path}`);
  };
  const commands = [];
  const git = async (...args) => {
    commands.push(args);
    return args[0] === "status" ? status : "abc";
  };
  const texts = new Map();
  const wait = async () => onWait?.({ pulls, current });
  const result = problemsOf ? await withdrawContribution({ api, owner: "owner", issue, problemsOf, wait }) : await proposeContribution({
    api,
    git,
    write: async (files) => files.forEach((text, file) => texts.set(file, text)),
    owner: "owner",
    issue,
    plan: plan(ADD),
    isManual,
  });
  const changes = calls.filter(([call]) => !call.startsWith("GET"));
  return { ...result, changes, commands, texts, written: [...texts.keys()] };
}

test("a new issue gets a branch and a pull request that waits for a person", async () => {
  const { sha, answer, changes, commands, written } = await propose();
  assert.equal(sha, "abc");
  assert.match(answer, /#50 has your data/u);
  assert.deepEqual(written, ["sources/own/sites/12.json"]);
  assert.deepEqual(changes.map(([call]) => call), ["POST pulls"]);
  assert.equal(changes[0][1].head, BRANCH);
  assert.deepEqual(commands.find((args) => args.includes("add")).slice(-2), ["--", "sources/own/sites/12.json"]);
  assert.deepEqual(commands.filter((args) => args.includes("push")).map((args) => args.at(-1)), [`HEAD:refs/heads/${BRANCH}`]);
  assert.ok(!JSON.stringify([changes, commands]).includes(USER.login));
});

test("an edit updates the same pull request and takes back the approvals of what was there before", async () => {
  const reviews = [
    { id: 1, state: "APPROVED", commit_id: "old" },
    { id: 2, state: "COMMENTED", commit_id: "old" },
    { id: 3, state: "APPROVED", commit_id: "abc" },
  ];
  const { sha, changes } = await propose({ pulls: [pull(40, BRANCH)], reviews });
  assert.equal(sha, "abc");
  assert.deepEqual(changes.map(([call]) => call), ["PATCH pulls/40", "PUT pulls/40/reviews/1/dismissals"]);
});

test("nothing is pushed for an old text, a closed pull request, or one that merges by itself", async () => {
  const quiet = [
    [{ current: { body: "newer" } }, undefined],
    [{ current: { state: "closed" } }, undefined],
    [{ missing: { "issues/12": 410 } }, undefined],
    [{ pulls: [pull(40, BRANCH, { state: "closed" })] }, /#40, is closed/u],
    [{ pulls: [pull(40, BRANCH, { auto_merge: {} })] }, /#40 is about to be merged/u],
  ];
  for (const [options, expected] of quiet) {
    const { sha, answer, changes, commands } = await propose(options);
    assert.deepEqual([sha, changes, commands], [undefined, [], []]);
    if (expected) assert.match(answer, expected);
    else assert.equal(answer, undefined);
  }
});

test("a contribution whose consent is taken back closes its pull request; a valid edit makes a new one", async () => {
  const text = issueBody({ ...ADD, ...WITH_CONTACT, "contact-consent": undefined });
  const problemsOf = (body) => planContribution({ body, issue: 12, input: inputOf(), now: NOW }).problems;
  const withdraw = (options) => propose({ problemsOf, current: { body: text }, ...options });
  const remove = `DELETE git/refs/heads/${BRANCH}`;

  // Also one that is about to be merged.
  for (const changes of [{}, { auto_merge: {} }]) {
    const { answer, changes: calls, commands } = await withdraw({ pulls: [pull(40, BRANCH, changes)] });
    assert.deepEqual(calls.map(([call]) => call), ["PATCH pulls/40", "POST issues/40/comments", remove]);
    assert.deepEqual(calls[0][1], { state: "closed" });
    assert.match(answer, /Tick the box for the contact[^]+#40 is closed until then/u);
    assert.doesNotMatch(JSON.stringify([answer, calls]), /1234567|Berger/u);
    assert.deepEqual(commands, []);
  }
  // Without the form in it the text is as invalid.
  assert.equal((await withdraw({ pulls: [pull(40, BRANCH)], current: { body: "" } })).changes.length, 3);

  const closed = pull(40, BRANCH, { state: "closed" });
  const closers = { 40: "github-actions[bot]" };
  // A run that stopped after the closing is finished by the next one, also when the branch is gone.
  const again = await withdraw({ pulls: [closed], closers, missing: { [`git/refs/heads/${BRANCH}`]: 422 } });
  assert.deepEqual(again.changes.map(([call]) => call), [remove]);
  const failing = withdraw({ pulls: [closed], closers, missing: { [`git/refs/heads/${BRANCH}`]: 500 } });
  await assert.rejects(failing, /missing/u);
  // Nothing to close: none yet, one that a person has closed or merged, a newer text that is valid.
  for (const options of [{}, { pulls: [closed] }, { pulls: [{ ...closed, merged_at: "x" }], closers }]) {
    const { answer, changes } = await withdraw(options);
    assert.deepEqual(changes, []);
    assert.match(answer, /Until then nothing changes/u);
  }
  const valid = await withdraw({ pulls: [pull(40, BRANCH)], current: { body: issueBody(ADD) } });
  assert.deepEqual([valid.answer, valid.changes], [undefined, []]);

  const { answer, changes } = await propose({ pulls: [closed], closers });
  assert.deepEqual(changes.map(([call]) => call), ["POST pulls"]);
  assert.match(answer, /#50 has your data/u);
  assert.match((await propose({ pulls: [{ ...closed, merged_at: "x" }], closers })).answer, /#40, is closed/u);
});

test("a pull request is open only while its issue is open; a merge, which closes the issue too, is left alone", async () => {
  const valid = issueBody(ADD);
  const unticked = issueBody({ ...ADD, ...WITH_CONTACT, "contact-consent": undefined });
  const problemsOf = (body) => planContribution({ body, issue: 12, input: inputOf(), now: NOW }).problems;
  const withdraw = (options) => propose({ problemsOf, ...options });
  const closing = ["PATCH pulls/40", "POST issues/40/comments", `DELETE git/refs/heads/${BRANCH}`];
  const callsOf = ({ answer, changes }) => {
    assert.equal(answer, undefined);
    return changes.map(([call]) => call);
  };
  // Closed, unticked and then closed, closed and then unticked: the run finds one of these texts.
  for (const body of [valid, unticked, ""]) {
    assert.deepEqual(callsOf(await withdraw({ pulls: [pull(40, BRANCH)], current: { state: "closed", body } })), closing);
  }
  assert.deepEqual(callsOf(await withdraw({ pulls: [pull(40, BRANCH, { auto_merge: {} })], current: { state: "closed", body: valid } })), closing);
  assert.deepEqual(callsOf(await withdraw({ current: { state: "closed", body: valid } })), []);
  // The next run of the same story finds it closed and changes nothing but the branch.
  const done = { pulls: [pull(40, BRANCH, { state: "closed" })], closers: { 40: "github-actions[bot]" } };
  assert.deepEqual(callsOf(await withdraw({ ...done, current: { state: "closed", body: unticked } })), closing.slice(2));
  // Opened again it gets a new one; opened again before the first run is done, it keeps its own.
  assert.deepEqual(callsOf({ ...(await propose(done)), answer: undefined }), ["POST pulls"]);
  const reopen = ({ current }) => (current.state = "open");
  assert.deepEqual(callsOf(await withdraw({ pulls: [pull(40, BRANCH)], current: { state: "open", body: valid } })), []);
  assert.deepEqual(callsOf(await withdraw({ pulls: [pull(40, BRANCH)], current: { state: "closed", body: valid }, onWait: reopen })), []);
  const still = await withdraw({ pulls: [pull(40, BRANCH)], current: { state: "closed", body: unticked }, onWait: reopen });
  assert.deepEqual(still.changes.map(([call]) => call), closing);
  assert.match(still.answer, /#40 is closed until then/u);

  // Merged: seen at once, only after a while, or only in the answer to the closing.
  const merged = { state: "closed", merged_at: "2026-08-15T00:00:00Z" };
  const current = { state: "closed", body: valid };
  assert.deepEqual(callsOf(await withdraw({ pulls: [pull(40, BRANCH, merged)], current })), []);
  const merge = ({ pulls }) => Object.assign(pulls[0], merged);
  assert.deepEqual(callsOf(await withdraw({ pulls: [pull(40, BRANCH)], current: { ...current }, onWait: merge })), []);
  assert.deepEqual(callsOf(await withdraw({ pulls: [pull(40, BRANCH)], current, onClose: () => merged })), closing.slice(0, 1));
});

test("after five pull requests of one issue only a maintainer can start another one", async () => {
  const closers = Object.fromEntries([41, 42, 43, 44, 45].map((number) => [number, "github-actions[bot]"]));
  const closed = Object.keys(closers).map((number) => pull(Number(number), BRANCH, { state: "closed" })).reverse();
  const { answer, changes, commands } = await propose({ pulls: closed, closers });
  assert.deepEqual([changes, commands], [[], []]);
  assert.match(answer, /has had 5 pull requests.+maintainer/u);
  assert.equal((await propose({ pulls: closed, closers, isManual: true })).sha, "abc");
  assert.equal((await propose({ pulls: closed.slice(1), closers })).sha, "abc");
  // The fifth one can still be edited.
  assert.equal((await propose({ pulls: [pull(45, BRANCH), ...closed.slice(1)], closers })).sha, "abc");
});

test("a person has at most five open contributions; those of others and of forks do not count", async () => {
  const five = [1, 2, 3, 4, 5].map((issue) => pull(100 + issue, `contribution/${issue}`));
  const refused = await propose({ pulls: five });
  assert.equal(refused.sha, undefined);
  assert.match(refused.answer, /5 open contributions/u);
  assert.equal((await propose({ pulls: five, owners: { 3: 78 } })).sha, "abc");
  const fork = pull(103, "contribution/3", { head: { ref: "contribution/3", repo: { id: 2 } } });
  assert.equal((await propose({ pulls: [...five.slice(0, 2), fork, ...five.slice(3)] })).sha, "abc");
  // Deleted and transferred issues count for nobody and stop nobody.
  assert.equal((await propose({ pulls: five, missing: { "issues/2": 410 } })).sha, "abc");
  assert.equal((await propose({ pulls: five, missing: { "issues/4": 404 } })).sha, "abc");
  assert.match((await propose({ pulls: five, missing: { "issues/4": 500 } }).catch((error) => error)).message, /missing/u);
  // An issue that has its pull request already can be edited.
  assert.equal((await propose({ pulls: [...five, pull(40, BRANCH)] })).sha, "abc");
});

test("contributions from the queue count for the contributor, not for the account that makes the issues", async () => {
  const five = [1, 2, 3, 4, 5].map((issue) => pull(100 + issue, `contribution/${issue}`));
  const bot = { id: 1, login: "github-actions[bot]" };
  const open = await openPullsByPerson(async (method, path) => {
    if (path.startsWith("pulls?")) return five;
    if (path.startsWith("issues?")) return [];
    const number = Number(path.slice(7));
    return { user: bot, title: contributorTitle({ action: "add", kind: "launch" }, number < 4 ? 7 : 8, number) };
  });
  assert.deepEqual([...open], [["contributor 7", 3], ["contributor 8", 2]]);
});

test("a run that is started with a number reads this issue, if it is one that is open", async () => {
  const issues = { 12: { number: 12, state: "open", body: issueBody(ADD) }, 13: { number: 13, state: "closed", body: issueBody(ADD) } };
  const server = createServer(({ url }, response) => {
    const issue = issues[url.split("/").at(-1)];
    response.writeHead(issue ? 200 : 404);
    response.end(JSON.stringify(issue ?? {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const folder = await mkdtemp(path.join(tmpdir(), "contribution-"));
  const read = async (issue) => {
    const event = path.join(folder, "event.json");
    const output = path.join(folder, "output");
    await writeFile(event, JSON.stringify({ inputs: { issue } }));
    await writeFile(output, "");
    const env = {
      ...process.env, GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output, GITHUB_REPOSITORY: "owner/name", GH_TOKEN: "token",
      GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
    };
    const script = fileURLToPath(new URL("../src/contribution-pull-request.mjs", import.meta.url));
    await promisify(execFile)(process.execPath, [script, "read"], { env });
    return readFile(output, "utf8");
  };
  try {
    assert.equal(await read("12"), "outcome=valid\n");
    for (const issue of ["13", "14", "../pulls/12", ""]) await assert.rejects(read(issue), { code: 1 });
  } finally {
    server.close();
    await rm(folder, { recursive: true });
  }
});

test("the issue has one comment, which is updated; a comment of somebody else stays", async () => {
  const issue = { number: 12, state: "open", body: "text" };
  const run = async (comments, current = issue) => {
    const calls = [];
    const api = async (method, path, body) => {
      if (method === "GET") return path === "issues/12" ? current : comments;
      calls.push([`${method} ${path}`, body.body]);
      return {};
    };
    await answerIssue({ api, issue, text: "Fix it" });
    return calls;
  };
  const text = "<!-- contribution -->\nFix it";
  assert.deepEqual(await run([{ id: 1, user: USER, body: text }]), [["POST issues/12/comments", text]]);
  const mine = { id: 2, user: { login: "github-actions[bot]" }, body: "<!-- contribution -->\nold" };
  assert.deepEqual(await run([mine]), [["PATCH issues/comments/2", text]]);
  assert.deepEqual(await run([{ ...mine, body: text }]), []);
  assert.deepEqual(await run([], { ...issue, body: "newer" }), []);
  // A job that failed gives no text.
  assert.equal(answerText('"Fix it"'), "Fix it");
  assert.match(answerText(""), /error on our side/u);
});

test("the pull request of a contribution from the queue has a file with the number of the contributor", async () => {
  const fromQueue = { user: { login: "github-actions[bot]" }, title: "Add a launch (contributor 3, contribution 1)" };
  const files = ["sources/own/sites/12.json", "contributions/12.json"];
  for (const pulls of [[], [pull(40, BRANCH)]]) {
    const { texts, commands } = await propose({ event: fromQueue, pulls });
    assert.deepEqual([...texts.keys()], files);
    assert.deepEqual(JSON.parse(texts.get(files[1])), { contributor: 3, action: "add", kind: "launch" });
    assert.deepEqual(commands.find((args) => args.includes("add")).slice(-3), ["--", ...files]);
  }
  // Somebody with an account of their own has no number, whatever the title says.
  assert.deepEqual((await propose({ event: { title: fromQueue.title } })).written, files.slice(0, 1));
  // The file alone is no contribution.
  await assert.rejects(propose({ event: fromQueue, status: "" }), /changes nothing/u);
});
