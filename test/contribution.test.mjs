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

import { CONSENT, CONSENT_LABEL, FIELDS, issueUrl, readPosition, readValues } from "../site/contribute/form.js";
import { planContribution } from "../src/contribution.mjs";
import { answerIssue, answerText, contributorTitle, openPullsByPerson, proposeContribution } from "../src/contribution-pull-request.mjs";
import { applyCorrections, correctionsFileErrors } from "../src/corrections.mjs";
import { makeSets } from "../src/sets.mjs";

const NOW = new Date("2026-12-28T12:00:00Z");
const KNOWN = { observed: "2026-08-15", basis: "I flew there" };
const ADD = { "change-type": "add", "place-kind": "launch", "site-name": "New hill", position: "48.5, 12.25", ...KNOWN };

const CORRECT = { "change-type": "correct", "place-kind": "launch", ...KNOWN };
const GONE = { ...CORRECT, "change-type": "gone" };

/** The body that GitHub makes from the form. */
function bodyOf(values, consent = `- [X] ${CONSENT}`) {
  const parts = FIELDS.map(({ id, label }) => `### ${label}\n\n${values[id] ?? "_No response_"}`);
  return [...parts, `### ${CONSENT_LABEL}\n\n${consent}`].join("\n\n");
}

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
  corrections: [],
  dropped: [],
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
  planContribution({ body: bodyOf(values, consent), issue: 12, input, now: NOW });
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
async function propose({ pulls = [], current = {}, owners = {}, reviews = [], missing = {} } = {}) {
  const issue = { number: 12, state: "open", body: bodyOf(ADD), user: USER };
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([`${method} ${path}`, body]);
    const [name, query = ""] = path.split("?");
    if (method === "GET" && missing[name]) throw Object.assign(new Error("missing"), { status: missing[name] });
    if (method === "GET" && name === "issues/12") return { ...issue, ...current };
    if (method === "GET" && name.startsWith("issues/")) return { user: { id: owners[name.slice(7)] ?? USER.id } };
    if (method === "GET" && name === "pulls") {
      const head = new URLSearchParams(query).get("head");
      return pulls.filter(({ state, head: { ref } }) => (head ? head === `owner:${ref}` : state === "open"));
    }
    if (method === "GET" && name.endsWith("/reviews")) return reviews;
    if (method === "POST" && name === "pulls") return { number: 50 };
    if (method === "PATCH" || method === "PUT") return {};
    throw new Error(`Unexpected ${method} ${path}`);
  };
  const commands = [];
  const git = async (...args) => {
    commands.push(args);
    return "abc";
  };
  const written = [];
  const result = await proposeContribution({
    api,
    git,
    write: async (files) => written.push(...files.keys()),
    owner: "owner",
    issue,
    plan: plan(ADD),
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
  const issues = { 12: { number: 12, state: "open", body: bodyOf(ADD) }, 13: { number: 13, state: "closed", body: bodyOf(ADD) } };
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
