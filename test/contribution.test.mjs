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

import { CONSENT, CONSENT_LABEL, CONTACT_CONSENT, FIELDS, issueUrl, readPosition, readValues } from "../site/contribute/form.js";
import { planContribution } from "../src/contribution.mjs";
import { answerIssue, answerText, contributorTitle, openPullsByPerson, proposeContribution, withdrawContribution } from "../src/contribution-pull-request.mjs";
import { applyCorrections, correctionErrors, correctionsFileErrors } from "../src/corrections.mjs";
import { launchErrors } from "../src/model.mjs";
import { makeSets } from "../src/pipeline.mjs";
import { checkRecord, landingsOf, normalize } from "../src/sources/own.mjs";
import { issueBody } from "./sites.mjs";

const NOW = new Date("2026-12-28T12:00:00Z");
const KNOWN = { observed: "2026-08-15", basis: "I flew there" };
const ADD = { "change-type": "add", "place-kind": "launch", "site-name": "New hill", position: "48.5, 12.25", ...KNOWN };

const KNOWN_ORIGIN = { reason: "I flew there", date: "2026-08-15", issue: 12 };
const CORRECT = { "change-type": "correct", "place-kind": "launch", ...KNOWN };
const GONE = { ...CORRECT, "change-type": "gone" };

const launch = (id, changes = {}) => ({ id, kind: "takeoff", name: "Test hill", lat: 47, lon: 11, ...changes });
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
    launch("pge:1", { elevation: 900, wind: { good: ["W"], bad: ["E", "SW"] }, landings: ["pge:landing-1"] }),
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
  assert.deepEqual(found, [...FIELDS.map(({ id, label }) => [id, label]), ["consent", CONSENT_LABEL]]);
  assert.ok(form.includes(`- label: "${CONSENT}"\n          required: true`));
  assert.ok(form.includes(`- label: "${CONTACT_CONSENT}"\n  - type`));
  const required = [...form.matchAll(/^ {4}id: (.+)\n(?: {4}attributes:\n(?: {6}.+\n)*) {4}validations:\n {6}required: true$/gmu)];
  assert.deepEqual(required.map(([, id]) => id), ["change-type", "place-kind", "observed"]);
  assert.ok((await readFile(new URL("../CONTRIBUTING.md", import.meta.url), "utf8")).replace(/\n> ?/gu, " ").includes(CONSENT));
});

test("a new launch becomes a record of own, and launches close to it are listed, also those of OpenStreetMap", () => {
  const values = { ...ADD, altitude: "1250", country: "AT", sports: "paragliding", "wind-good": "SW, S", "place-access": "By bus\nor on foot" };
  const { files, title, summary } = plan(values);
  const [[file, text]] = files;
  assert.equal(file, "sources/own/sites/12.json");
  assert.deepEqual(JSON.parse(text), [
    {
      id: "12",
      kind: "takeoff",
      name: "New hill",
      lat: 48.5,
      lon: 12.25,
      elevation: 1250,
      country: "AT",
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
  assert.deepEqual(correctionsOf(corrected)["corrections/pge.json"].map(({ field, was, value }) => [field, was, value]), [
    ["status", "open", "restricted"],
    ["texts.rules", text("Old"), [{ source: "own", lang: "und", text: "Ask" }]],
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

const CONTACT = "Anna Berger, +43 660 1234567, anna@example.org";
const WITH_CONTACT = { "place-contact": CONTACT, "contact-consent": CONTACT_CONSENT };
const contactEntry = (text) => [{ source: "own", lang: "und", text }];

test("a contact is published as it is written, only with its consent, and the pull request does not repeat it", () => {
  for (const kind of ["launch", "landing"]) {
    const { problems, files, summary, notes } = plan({ ...ADD, "place-kind": kind, ...WITH_CONTACT, "place-access": CONTACT });
    assert.deepEqual([problems, notes.length], [[], 1]);
    const [record] = JSON.parse(files.get("sources/own/sites/12.json"));
    assert.deepEqual(record.texts.contact, contactEntry(CONTACT));
    assert.doesNotMatch(record.texts.access[0].text, /1234567|@/u);
    assert.deepEqual(checkRecord(record), []);
    assert.match(summary, /\ncontact: given, and its publication here is agreed to/u);
    assert.doesNotMatch(summary, /1234567|example/u);
  }
  for (const consent of [undefined, "I agree"]) {
    const { problems, files } = plan({ ...ADD, ...WITH_CONTACT, "contact-consent": consent });
    assert.match(problems.join(), /Tick the box for the contact/u);
    assert.doesNotMatch(problems.join(), /1234567|Berger/u);
    assert.equal(files, undefined);
  }
  // The box alone says nothing, and “none” is no contact.
  assert.match(plan({ ...CORRECT, "place-id": "pge:1", "contact-consent": CONTACT_CONSENT }).problems.join(), /Nothing is changed/u);
  assert.equal(JSON.parse(plan({ ...ADD, "place-contact": "none" }).files.get("sources/own/sites/12.json"))[0].texts, undefined);
});

test("a contact is corrected and removed, and no old one stays in a file", () => {
  const correct = (id, values, input) => plan({ ...CORRECT, "place-id": id, ...values }, { input });
  const added = correctionsOf(correct("pge:2", WITH_CONTACT));
  const [entry] = added["corrections/pge.json"];
  assert.deepEqual([entry.field, entry.was, entry.value], ["texts.contact", null, contactEntry(CONTACT)]);
  const published = { ...PGE.launches[1], texts: { contact: contactEntry(CONTACT) } };
  const input = inputOf({ launches: [PGE.launches[0], published], corrections: [entry] });
  const removed = correct("pge:2", { "place-contact": "None" }, input);
  assert.deepEqual([...removed.files], [["corrections/pge.json", null]]);
  assert.match(removed.summary, /pge:2 contact: removed/u);
  assert.doesNotMatch(removed.summary, /1234567/u);
  assert.match(correct("pge:2", { "place-contact": "none" }).problems.join(), /these values already/u);

  // In a record of our own the file itself is changed.
  for (const kind of ["launch", "landing"]) {
    const [record] = JSON.parse(plan({ ...ADD, "place-kind": kind, ...WITH_CONTACT, "place-rules": "Ask" }).files.get("sources/own/sites/12.json"));
    const sites = { launches: [normalize(record)].filter(Boolean), landings: landingsOf(record) };
    const withOwn = inputOf();
    withOwn.sources.push(source("own", "CC-BY-SA-4.0", sites));
    const id = (sites.launches[0] ?? sites.landings[0]).id;
    const about = { "place-kind": kind };
    const { texts, ...rest } = record;
    const fileAfter = (values) => {
      const { problems, files } = correct(id, { ...about, ...values }, withOwn);
      assert.deepEqual([problems, [...files.keys()]], [[], ["sources/own/sites/12.json"]]);
      return JSON.parse(files.get("sources/own/sites/12.json"));
    };
    assert.deepEqual(fileAfter({ "place-contact": "none" }), [{ ...rest, texts: { rules: texts.rules } }]);
    assert.deepEqual(fileAfter({ ...WITH_CONTACT, "place-contact": "The club" })[0].texts.contact, contactEntry("The club"));
  }
});

test("a report that a place is gone takes its contact out of the files", () => {
  const entry = { id: "pge:2", field: "texts.contact", was: null, value: contactEntry(CONTACT), reason: "x", date: "2026-01-01", issue: 3 };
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
    const { texts, ...rest } = record;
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
    "launch-type", "place-warnings", "place-parking", "place-landings",
    "place-status", "place-rules", "place-contact", "contact-consent",
  ];
  const old = without(issueBody(ADD), ...later);
  assert.doesNotMatch(old, /May anyone|Rules and|Whom to ask|Consent for/u);
  assert.deepEqual(planBody(old).problems, []);
  assert.deepEqual([...planBody(old).files], [...plan(ADD).files]);
  for (const { id } of FIELDS.filter((field) => !later.includes(field.id))) assert.match(planBody(without(old, id)).problems.join(), /headings/u, id);
  assert.match(planBody(without(issueBody({ ...ADD, ...WITH_CONTACT }), "contact-consent")).problems.join(), /Tick the box for the contact/u);
  assert.match(planBody(`${old}\n\n### Rules and permission\n\nx`).problems.join(), /headings/u);
});

test("a contact comes only from a contribution", () => {
  const ofSource = launch("pge:1", { texts: { contact: [{ source: "pge", lang: "en", text: "x" }] } });
  assert.match(launchErrors(ofSource).join(), /invalid texts/u);
  const entry = { id: "pge:1", field: "texts.contact", was: null, value: contactEntry("x"), reason: "x", date: "2026-08-15", issue: 1 };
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

test("wrong issues are refused with our own words", () => {
  const problemsOf = (changes, options) => plan({ ...ADD, ...changes }, options).problems;
  const cases = [
    [{ position: "91, 0" }, /“Position” cannot be read/u],
    [{ position: "0, 0" }, /“Position” cannot be read/u],
    [{ position: "47,123" }, /“Position” cannot be read\. .+ decimal point, and a comma and a space/u],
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

test("a decimal comma is no position, a comma between two numbers is", () => {
  for (const text of ["47,123", "-47,12", "47,123 11,456"]) assert.equal(readPosition(text), undefined, text);
  for (const text of ["47, 12", "47 12", "47.0,12"]) assert.deepEqual(readPosition(text), { lat: 47, lon: 12 }, text);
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

test("a landing place is added, corrected and reported as gone like a launch, with ids of its own", () => {
  const added = plan({ ...ADD, "place-kind": "landing", "site-name": "", altitude: "480", "place-description": "Mown" });
  assert.deepEqual(added.problems, []);
  const [record] = JSON.parse(added.files.get("sources/own/sites/12.json"));
  assert.deepEqual([record.kind, record.name, record.elevation], ["landing", undefined, 480]);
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
  assert.equal(record.kind, "winch");
  assert.deepEqual(record.texts, { warnings: [{ source: "own", lang: "und", text: "Power line in the east, call [phone removed]" }] });
  assert.deepEqual(notes, ["Contact data or a name was removed from “Warnings”."]);
  assert.deepEqual(record.parking, [{ lat: 48.501, lon: 12.251 }, { lat: 48.502, lon: 12.252 }]);
  assert.deepEqual(record.landings, ["pge:landing-2"]);
  assert.match(summary, /- Parking: .+mlat=48\.501000.+\n- Parking: .+\n- Landing place: .+mlat=48\.600000/u);

  const place = { ...ADD, "place-kind": "landing", ...DETAILS, "launch-type": undefined };
  const [landingRecord] = JSON.parse(plan(place).files.get("sources/own/sites/12.json"));
  assert.deepEqual([landingRecord.kind, landingRecord.parking.length], ["landing", 2]);
  for (const [id, value] of [["launch-type", "winch"], ["place-landings", "pge:landing-1"]]) {
    assert.match(plan({ ...place, [id]: value }).problems.join(), /empty for a landing place/u);
  }
  const wrong = [
    [{ "launch-type": "takeoff" }, /Use hill or winch/u],
    [{ "place-parking": "48.5; 12.25" }, /“Parking” cannot be read/u],
    [{ "place-landings": "pge:1" }, /“Landing places of this launch” cannot be read/u],
    [{ "place-landings": "pge:landing-99" }, /not one of a published landing place/u],
    // OpenStreetMap is not in the combined set.
    [{ "place-landings": "osm:landing-n9" }, /not one of a published landing place/u],
    [{ "place-landings": "pge:landing-1" }, /at most 25 km/u],
  ];
  for (const [values, expected] of wrong) assert.match(plan({ ...ADD, ...values }, { input }).problems.join(), expected);
});

test("a correction of one field leaves the lists of several parking and landing places as they are", () => {
  const files = correctionsOf(plan({ ...CORRECT, "place-id": "pge:1", "place-warnings": "Rotor in the lee", "launch-type": "winch" }));
  const short = Object.values(files).flat().map(({ id, field, value }) => [id, field, value]);
  const text = [{ source: "own", lang: "und", text: "Rotor in the lee" }];
  assert.deepEqual(short, [["pge:1", "kind", "winch"], ["pge:1", "texts.warnings", text], ["ffvl:7", "kind", "winch"]]);
});

test("the landing places of a joined launch are changed one by one in its records, and the sets follow", () => {
  // Meadow is one place with a record in both sources; each source has a further one of its own.
  const sites = {
    pge: {
      launches: [launch("pge:1", { landings: ["pge:landing-1", "pge:landing-3"] })],
      landings: [landing("pge:1"), landing("pge:3", { lat: 47.05, name: "Lake" })],
    },
    ffvl: {
      launches: [launch("ffvl:7")],
      landings: [landing("ffvl:8", { name: "Meadow" }), landing("ffvl:9", { lat: 47.08, name: "River" })],
    },
  };
  const input = { ...inputOf(), sources: [source("pge", "CC-BY-SA-3.0", sites.pge), source("ffvl", "etalab-2.0", sites.ffvl)] };
  const after = (text) => {
    const files = correctionsOf(plan({ ...CORRECT, "place-id": "pge:1", "place-landings": text }, { input }));
    const corrections = Object.values(files).flat();
    const sources = input.sources.map((it) => ({ ...it, ...applyCorrections(it.originals, corrections.filter(({ id }) => id.startsWith(it.key)), it.key) }));
    const landingsIn = Object.fromEntries(makeSets({ ...input, sources }).map(({ id, launches }) => [id, launches[0]?.landings]));
    return { stored: corrections.map(({ id, value }) => [id, value]), landingsIn };
  };
  // One more, which only the second source has.
  const more = after("pge:landing-1, pge:landing-3, ffvl:landing-9");
  assert.deepEqual(more.stored, [["ffvl:7", ["ffvl:landing-9"]]]);
  assert.deepEqual(more.landingsIn["combined-by-sa"], ["pge:landing-1", "pge:landing-3", "ffvl:landing-9"]);
  // One less.
  assert.deepEqual(after("pge:landing-3").stored, [["pge:1", ["pge:landing-3"]]]);
  const none = after("none");
  assert.deepEqual(none.stored, [["pge:1", []]]);
  assert.equal(none.landingsIn["combined-by-sa"], undefined);
  assert.match(plan({ ...CORRECT, "place-id": "ffvl:7", "place-landings": "ffvl:landing-8, pge:landing-3" }, { input }).problems.join(), /these values already/u);

  // A launch whose source lacks the landing place names that of the other source; only the combined set has both.
  input.sources[1] = source("ffvl", "etalab-2.0", { launches: [], landings: sites.ffvl.landings });
  const foreign = after("pge:landing-1, pge:landing-3, ffvl:landing-9");
  assert.deepEqual(foreign.stored, [["pge:1", ["pge:landing-1", "pge:landing-3", "ffvl:landing-9"]]]);
  assert.equal(foreign.landingsIn["combined-by-sa"].length, 3);
  assert.deepEqual(foreign.landingsIn.pge, ["pge:landing-1", "pge:landing-3"]);
});

test("a changed list of parking places keeps what the source says about those that stay; none removes them", () => {
  const parking = [{ lat: 47.0000004, lon: 11 }, { lat: 47.01, lon: 11.01, for: "landing" }];
  const sites = { launches: [launch("pge:2", { lat: 47.5, parking })] };
  const input = inputOf({ ...sites, landings: [], originals: sites });
  const valueFor = (text) => correctionsOf(plan({ ...CORRECT, "place-id": "pge:2", "place-parking": text }, { input }))["corrections/pge.json"][0].value;
  assert.deepEqual(valueFor("47, 11; 47.01, 11.01; 47.02, 11"), [...parking, { lat: 47.02, lon: 11 }]);
  assert.deepEqual(valueFor("47.01, 11.01"), [parking[1]]);
  assert.deepEqual(valueFor("none"), []);
  const [corrected] = applyCorrections({ ...sites, landings: [] }, [{ id: "pge:2", field: "parking", was: parking, value: [], ...KNOWN_ORIGIN }], "pge").launches;
  assert.ok(!Object.hasOwn(corrected, "parking"));
  assert.match(plan({ ...CORRECT, "place-id": "pge:1", "place-parking": "none" }).problems.join(), /these values already/u);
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
  const removal = { gone: true, reason: "I flew there", date: "2026-08-15", issue: 12 };
  assert.deepEqual(files, {
    "corrections/pge.json": [{ id: "pge:1", ...removal }],
    "corrections/ffvl.json": [{ id: "ffvl:7", ...removal }],
  });
});

test("the address fills the form; a text that does not fit is left out for the person to paste", () => {
  const { url, omitted } = issueUrl({ ...ADD, "place-access": "a & b" }, "Title");
  const query = Object.fromEntries(new URL(url).searchParams);
  assert.deepEqual(omitted, []);
  assert.deepEqual(readValues(query, NOW).problems, []);
  assert.equal(query["place-access"], "a & b");
  const long = issueUrl({ ...ADD, "place-description": "ж".repeat(3000), "place-access": "short" }, "Title");
  assert.deepEqual(long.omitted, ["place-description"]);
  assert.ok(encodeURIComponent(long.url).length < 7500);
  assert.equal(new URL(long.url).searchParams.get("place-access"), "short");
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
async function propose({ pulls = [], current = {}, owners = {}, reviews = [], missing = {}, closers = {}, problemsOf, onWait, onClose, isManual } = {}) {
  const issue = { number: 12, state: "open", body: issueBody(ADD), user: USER };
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
    return "abc";
  };
  const written = [];
  const wait = async () => onWait?.({ pulls, current });
  const result = problemsOf ? await withdrawContribution({ api, owner: "owner", issue, problemsOf, wait }) : await proposeContribution({
    api,
    git,
    write: async (files) => written.push(...files.keys()),
    owner: "owner",
    issue,
    plan: plan(ADD),
    isManual,
  });
  const changes = calls.filter(([call]) => !call.startsWith("GET"));
  return { ...result, changes, commands, written };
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
