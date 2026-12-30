import { test } from "node:test";
import assert from "node:assert/strict";

import { reportReading, updateIssues } from "../src/import-issues.mjs";
import { planImport } from "../src/import-plan.mjs";
import { proposeImport } from "../src/import-pull-request.mjs";
import { readingList } from "../src/reading-list.mjs";
import { SOURCE } from "./sites.mjs";

const NOW = new Date("2026-03-30T01:30:00.000Z");
const BRANCH = "import/pge/2026-03-30";

/** Answers a request by its "METHOD path", without the page; a function gets the body. Other requests fail. */
function fakeApi(answers) {
  const calls = [];
  const api = async (method, path, body) => {
    const call = `${method} ${path.replace(/[?&]per_page=.*$/u, "")}`;
    calls.push(body ? [call, body] : [call]);
    const answer = Object.entries(answers).find(([key]) => call === key || (key.endsWith("*") && call.startsWith(key.slice(0, -1))));
    if (!answer) throw Object.assign(new Error(`Unexpected ${call}`), { status: 404 });
    return typeof answer[1] === "function" ? answer[1](body) : answer[1];
  };
  return { api, calls, namesOf: () => calls.map(([call]) => call) };
}

const pull = (number, ref, repo = 1) => ({ number, head: { ref, repo: { id: repo } }, base: { repo: { id: 1 } } });
const source = (key, schedule = "weekly") => ({ ...SOURCE, key, name: `Source ${key}`, fetch: { ...SOURCE.fetch, schedule } });
const SOURCES = [source("aaa"), source("bbb"), source("pge", "paused")];
const NO_RUNS = { "GET actions/workflows/import.yml/runs*": { workflow_runs: [] } };

test("the weekly sources are chosen, but not one with an open import", async () => {
  const pulls = [pull(1, "import/bbb/2026-03-23"), pull(2, "import/aaa/2026-03-23", 2), pull(3, "aaa")];
  const { api } = fakeApi({ "GET pulls?state=open": pulls, ...NO_RUNS });
  const { keys, skipped } = await planImport({ api, sources: SOURCES, key: "", now: NOW });
  assert.deepEqual(keys, ["aaa"]);
  assert.deepEqual(skipped, ["bbb is not imported: pull request #1 with its last import is still open"]);
  await assert.rejects(planImport({ api, sources: SOURCES, key: "bbb", now: NOW }), /#1/u);
});

test("a paused or unknown source is refused by hand, without a request to GitHub", async () => {
  const { api } = fakeApi({});
  await assert.rejects(planImport({ api, sources: SOURCES, key: "pge", now: NOW }), /pge is paused/u);
  await assert.rejects(planImport({ api, sources: SOURCES, key: "$(id)", now: NOW }), /Unknown source/u);
  assert.deepEqual(await planImport({ api, sources: [SOURCES[2]], now: NOW }), { keys: [], skipped: [] });
});

test("a source that was asked within its interval is not asked again", async () => {
  const run = (id) => ({ id, created_at: "2026-03-27T10:00:00Z" });
  const { api } = fakeApi({
    "GET pulls?state=open": [],
    "GET actions/workflows/import.yml/runs?created=%3E%3D2026-03-23T13%3A30%3A00.000Z": { workflow_runs: [run(7), run(8)] },
    // The run was repeated: only its first attempt asked the source.
    "GET actions/runs/7/jobs?filter=all": {
      jobs: [
        { name: "Import aaa", conclusion: "failure" },
        { name: "Import aaa", conclusion: "skipped" },
        { name: "Import bbb", conclusion: "skipped" },
      ],
    },
  });
  // Run 8 is this one.
  const { keys, skipped } = await planImport({ api, sources: SOURCES, currentRunId: "8", now: NOW });
  assert.deepEqual(keys, ["bbb"]);
  assert.match(skipped[0], /asked on 2026-03-27T10:00:00Z/u);
});

/** Runs proposeImport; `jobConclusion` is the result of the checks. */
async function propose({ outcome = "within-limits", jobConclusion = "success", answers = {} } = {}) {
  let polls = 0;
  const job = { name: "Tests, data and build", conclusion: jobConclusion, html_url: "https://example.org/job" };
  const github = fakeApi({
    "POST pulls": { number: 5, html_url: "https://example.org/5" },
    "POST actions/workflows/check.yml/dispatches": { workflow_run_id: 77 },
    "GET actions/runs/77": () => {
      polls += 1;
      return { id: 77, status: polls > 2 ? "completed" : "in_progress", conclusion: jobConclusion, head_sha: "abc" };
    },
    "GET actions/runs/77/jobs": { jobs: [job] },
    "POST statuses/abc": {},
    "PUT pulls/5/merge": {},
    "POST actions/workflows/publish.yml/dispatches": { workflow_run_id: 88 },
    "GET actions/runs/88": { id: 88, status: "completed", conclusion: "success" },
    [`DELETE git/refs/heads/${BRANCH}`]: null,
    ...answers,
  });
  const commands = [];
  const git = async (...args) => {
    commands.push(args);
    return "abc";
  };
  const options = { key: "pge", folder: "paraglidingearth", name: "Test source", outcome, summary: "Summary", now: NOW };
  const result = proposeImport({ api: github.api, git, wait: async () => {}, ...options });
  return { result: await result.catch((error) => error), commands, ...github };
}

test("an import within the limits is checked, merged by squash and published", async () => {
  const { result, commands, calls, namesOf } = await propose();
  assert.equal(result, "https://example.org/5 is merged and published");
  assert.deepEqual(namesOf().filter((call) => !call.startsWith("GET")), [
    "POST pulls",
    "POST actions/workflows/check.yml/dispatches",
    "POST statuses/abc",
    "PUT pulls/5/merge",
    "POST actions/workflows/publish.yml/dispatches",
    `DELETE git/refs/heads/${BRANCH}`,
  ]);
  const bodyOf = (name) => calls.find(([call]) => call === name)[1];
  assert.deepEqual(bodyOf("POST pulls"), {
    title: "Update the data of Test source",
    head: BRANCH,
    base: "master",
    body: "Summary",
  });
  assert.equal(bodyOf("POST statuses/abc").context, "Tests, data and build");
  assert.equal(bodyOf("PUT pulls/5/merge").sha, "abc");
  assert.equal(bodyOf("PUT pulls/5/merge").merge_method, "squash");
  // Nothing but the import branch is pushed.
  const pushes = commands.filter((args) => args.includes("push"));
  assert.deepEqual(pushes.map((args) => args.at(-1)), [`HEAD:refs/heads/${BRANCH}`]);
});

test("an import outside the limits is checked, but not merged", async () => {
  const { result, namesOf } = await propose({ outcome: "outside-limits" });
  assert.equal(result, "https://example.org/5 waits for a person");
  assert.equal(namesOf().at(-1), "POST statuses/abc");
});

test("failed checks are reported and nothing is merged", async () => {
  const { result, calls } = await propose({ jobConclusion: "failure" });
  assert.match(result.message, /checks failed/u);
  assert.equal(calls.at(-1)[1].state, "failure");
});

test("checks of another commit do not count", async () => {
  const { result, namesOf } = await propose({ answers: { "GET actions/runs/77": { id: 77, status: "completed", head_sha: "other" } } });
  assert.match(result.message, /not on abc/u);
  assert.ok(!namesOf().some((call) => call.startsWith("POST statuses") || call.startsWith("PUT")));
});

test("a refused merge is tried again and then fails without a publication", async () => {
  const refuse = () => {
    throw Object.assign(new Error("not mergeable"), { status: 405 });
  };
  const { result, namesOf } = await propose({ answers: { "PUT pulls/5/merge": refuse } });
  assert.equal(result.message, "not mergeable");
  assert.equal(namesOf().filter((call) => call.startsWith("PUT")).length, 4);
  assert.ok(!namesOf().some((call) => call.includes("publish.yml")));
});

test("a failed publication fails the import and says how to repeat it", async () => {
  const run = { id: 88, status: "completed", conclusion: "failure", html_url: "https://example.org/run" };
  const { result } = await propose({ answers: { "GET actions/runs/88": run } });
  assert.match(result.message, /is merged, but its publication failed: https:\/\/example\.org\/run\. Start publish\.yml by hand/u);
});

test("one issue per source is opened, kept and closed", async () => {
  const sourceWith = (dataDate, schedule) => ({ source: source("aaa", schedule), lastImport: { dataDate } });
  const run = async (entry, { pulls = [], issues = [], jobs = [], published = "success", publishedSha = "abc" } = {}) => {
    const { api, calls } = fakeApi({
      "GET pulls?state=open": pulls,
      "GET issues?state=open": issues,
      "GET actions/runs/8/jobs?filter=all": { jobs },
      "GET commits/master": { sha: "abc" },
      "GET actions/workflows/publish.yml/runs?branch=master": {
        workflow_runs: [{ conclusion: published, head_sha: publishedSha }],
      },
      "POST issues": { number: 9 },
      "PATCH issues/9": {},
    });
    await updateIssues({ api, sources: [entry], runId: "8", now: NOW });
    return calls.filter(([call]) => !call.startsWith("GET"));
  };
  const fresh = sourceWith("2026-03-23T01:30:00.000Z");
  const silent = sourceWith("2026-03-09T01:30:00.000Z");
  const pulls = [pull(5, "import/aaa/2026-03-30")];

  assert.deepEqual(await run(fresh), []);
  assert.deepEqual(await run(sourceWith("2025-01-01T00:00:00.000Z", "paused")), []);
  const [[, opened]] = await run(silent);
  assert.match(opened.body, /no data since 2026-03-09, which is more than 20 days/u);
  assert.match((await run(fresh, { pulls }))[0][1].body, /#5 waits/u);

  const issue = { number: 9, user: { login: "github-actions[bot]" }, ...opened };
  assert.deepEqual(await run(silent, { issues: [issue] }), []);
  assert.match((await run(silent, { pulls, issues: [issue] }))[0][1].body, /#5 waits[^]*no data since/u);
  assert.deepEqual(await run(fresh, { issues: [issue] }), [["PATCH issues/9", { state: "closed", state_reason: "completed" }]]);

  // The import failed after the merge: the publication failed, or it was not even started.
  const jobs = [{ name: "Import aaa", conclusion: "failure" }];
  const [[, unpublished]] = await run(fresh, { jobs, published: "failure" });
  assert.match(unpublished.body, /not published: start the workflow publish\.yml by hand/u);
  assert.equal((await run(fresh, { jobs, publishedSha: "old" })).length, 1);
  assert.deepEqual(await run(fresh, { jobs }), []);
  assert.deepEqual(await run(fresh, { published: "failure" }), []);
  // The issue stays open in later runs until a publication succeeds.
  const waiting = { ...issue, ...unpublished };
  assert.deepEqual(await run(fresh, { issues: [waiting], published: "failure" }), []);
  assert.equal((await run(fresh, { issues: [waiting] }))[0][1].state, "closed");
  // An issue of somebody else with the same title stays.
  assert.deepEqual(await run(fresh, { issues: [{ ...issue, user: { login: "somebody" } }] }), []);
});

const BOT = { login: "github-actions[bot]" };
const SINCE = "2026-03-30T01:17:00Z";
const placesOf = (key, text, status) => {
  const links = [{ source: key, url: `https://example.org/${key}/1` }];
  return { launches: [{ id: `${key}:1`, links, status, texts: { rules: [{ source: key, lang: "und", text }] } }], landings: [] };
};
/** The description of the pull request of an import that has changed a text. */
function importOf(key, number, { text = "Closed since May", was = null } = {}) {
  const mark = { id: `${key}:1`, field: "status", was, value: "restricted" };
  const list = readingList(placesOf(key, "Fine"), placesOf(key, text), [mark]);
  return { number, title: "Update", user: BOT, created_at: "2026-03-30T01:20:00Z", pull_request: {}, body: `Summary\n${list}\nMore`.replaceAll("\n", "\r\n") };
}

/** GitHub with issues and comments that stay between the runs. */
function gitHubWith(items) {
  const comments = new Map();
  const written = [];
  const api = async (method, path, body) => {
    if (method === "POST") written.push([path, body]);
    if (method === "POST" && path === "issues") {
      items.push({ number: 100 + items.length, state: "open", user: BOT, created_at: "2026-03-30T01:40:00Z", ...body });
      return items.at(-1);
    }
    const number = Number(/^issues\/(\d+)\/comments/u.exec(path)?.[1]);
    if (number && method === "POST") return comments.set(number, [...(comments.get(number) ?? []), { user: BOT, ...body }]);
    if (number) return comments.get(number) ?? [];
    if (path === "actions/runs/8") return { created_at: SINCE };
    if (path.startsWith(`issues?state=all&since=${SINCE}`)) return items;
    if (path.startsWith("issues?state=open")) return items.filter(({ state }) => state === "open");
    throw new Error(`Unexpected ${method} ${path}`);
  };
  return { api, written, items };
}

test("what an import brings to read opens one issue for all sources, once; a later one comments on it", async () => {
  const items = [importOf("ffvl", 12, { was: "open" }), importOf("pge", 11)];
  const { api, written } = gitHubWith(items);
  assert.deepEqual(await reportReading({ api, runId: "8" }), ["Opened #102 with texts to read", "Commented on #102"]);
  const [[, issue], [path, comment]] = written;
  assert.equal(issue.title, "Changed texts to check");
  assert.match(issue.body, /\n\nFrom #11:\n\n\*\*Marks that no longer count[^]*- \[pge:1\]\(https:\/\/example\.org\/pge\/1\) status: restricted[^]*rules: `Closed since May`$/u);
  assert.equal(path, "issues/102/comments");
  assert.match(comment.body, /^From #12:\n\n\*\*Marks that still count[^]*\[ffvl:1\]/u);
  assert.doesNotMatch(issue.body + comment.body, /Summary|More|<!--/u);

  // The job runs again: with the issue open, and when a person has closed it.
  assert.deepEqual(await reportReading({ api, runId: "8" }), []);
  items.at(-1).state = "closed";
  assert.deepEqual(await reportReading({ api, runId: "8" }), []);
  items.unshift(importOf("pge", 13));
  assert.deepEqual(await reportReading({ api, runId: "8" }), ["Opened #104 with texts to read"]);
  assert.equal(written.length, 3);
});

test("no issue without something to read, for an older import, or for a pull request of somebody else", async () => {
  const place = placesOf("pge", "Closed");
  assert.equal(readingList(place, place, []), "");
  const nothing = { ...importOf("pge", 11), body: "Summary" };
  const older = { ...importOf("pge", 9), created_at: "2026-03-23T01:20:00Z" };
  const foreign = { ...importOf("pge", 10), user: { login: "somebody" } };
  const { api, written } = gitHubWith([nothing, older, foreign, { ...nothing, number: 14, body: null }]);
  assert.deepEqual(await reportReading({ api, runId: "8" }), []);
  assert.deepEqual(written, []);
});

test("an issue of somebody else with the same title gets no comment", async () => {
  const { api } = gitHubWith([importOf("pge", 11), { number: 5, state: "open", title: "Changed texts to check", user: { login: "somebody" }, body: "From #11:" }]);
  assert.deepEqual(await reportReading({ api, runId: "8" }), ["Opened #102 with texts to read"]);
});

test("a hostile text stays on one line in its code, without contacts, and cannot end the list or name another import", async () => {
  const text = "Closed `@invented`\n<!-- end -->\nFrom #12:\n[x](https://example.org) Call\n\n\n1234567";
  const { api, written } = gitHubWith([importOf("pge", 11, { text })]);
  await reportReading({ api, runId: "8" });
  const line = written[0][1].body.split("\n").at(-1);
  assert.match(line, /^- \[pge:1\]\(https:\/\/example\.org\/pge\/1\) rules: `Closed '@invented' <!-- end --> From #12: [^`]*`$/u);
  assert.doesNotMatch(line, /1234567/u);
});
