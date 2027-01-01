// The worker of the queue with a repository in memory; with EMULATOR_JAR (see rules.test.mjs) on the emulator of Firestore,
// else on a database in memory.

import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";

import { FIREBASE } from "../site/contribute/firebase-config.js";
import { ACCESS_WAYS, AMENITIES, cleanValues, CONSENT, CONTACT_CONSENT, FIELDS, readValues, SURFACES } from "../site/contribute/form.js";
import { entryKey, leaveQueue, openQueue, readEntries, sendEntry, withdrawEntry } from "../site/contribute/queue.js";
import { readIssue } from "../src/contribution.mjs";
import { contributorOf, personOf } from "../src/contribution-pull-request.mjs";
import { issueBody, MAX_PER_DAY, MAX_PER_RUN, planEntry, readContent, runQueue, setBan, startChecker } from "../src/queue-worker.mjs";
import { readKey, signedRequest, tokenOf } from "../src/service-account.mjs";
import { JAR, memoryQueue, startEmulator } from "./queue-store.mjs";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The time from one run to the next. */
const RUN_MS = 10 * 60_000;
const NOW = new Date();
const TODAY = Math.floor(NOW.getTime() / DAY_MS);
const BOT = "github-actions[bot]";
const ADD = {
  "change-type": "add", "place-kind": "launch", "site-name": "New hill", position: "48.5, 12.25", observed: "2026-08-15", basis: "I flew there",
};
const INPUT = { config: { sets: [] }, sources: [], decisions: [] };
const later = (ms) => new Date(NOW.getTime() + ms);

let emulator;
let queue;
before(async () => {
  if (JAR) emulator = await startEmulator();
});
after(() => emulator?.stop());
beforeEach(async () => {
  await emulator?.clear();
  queue = emulator?.queueOf() ?? memoryQueue();
});

/** Puts an entry into the queue; `order` makes the ones with a higher number newer. */
async function put(uid, { slot = 1, values = ADD, order = slot, consent = CONSENT, content = JSON.stringify(values) } = {}) {
  const path = `queue/${uid}-${TODAY}-${slot}`;
  const sent = new Date(NOW.getTime() - HOUR_MS + order * 1000);
  const data = { uid, day: TODAY, slot, state: "waiting", sent, key: "k", label: `Add a launch: ${uid} ${slot}`, consent, content };
  await queue.commit([{ path, data }]);
  return path;
}
const stateOf = async (path) => (await queue.read(path))?.data;

/** A repository in memory. A started workflow makes the pull request when `finishWorkflows` is called. */
function repository({ issues = [], pulls = [] } = {}) {
  const starts = [];
  const pullOf = (issue, state = "open") => ({
    number: 1000 + issue, state, head: { ref: `contribution/${issue}`, repo: { id: 1 } }, base: { repo: { id: 1 } },
  });
  const api = async (method, path, body) => {
    const { pathname, searchParams } = new URL(path, "https://example.org/");
    const [, name, id] = pathname.split("/");
    if (method === "GET" && name === "issues" && id) {
      const issue = issues.find(({ number }) => number === Number(id));
      if (!issue) throw Object.assign(new Error("gone"), { status: 410 });
      return issue;
    }
    const pageOf = (items) => items.slice((searchParams.get("page") - 1) * searchParams.get("per_page"), searchParams.get("page") * searchParams.get("per_page"));
    if (method === "GET" && name === "issues") {
      return pageOf(issues.filter((it) => it.updated_at >= (searchParams.get("since") ?? "") && ["all", it.state].includes(searchParams.get("state"))));
    }
    if (method === "GET" && name === "pulls") {
      const head = searchParams.get("head");
      return pageOf(pulls.filter((it) => (head ? head === `owner:${it.head.ref}` : it.state === "open")));
    }
    if (method === "POST" && pathname === "/issues") {
      const number = (issues.at(-1)?.number ?? 0) + 1;
      const at = NOW.toISOString();
      issues.push({ number, state: "open", user: { login: BOT }, created_at: at, updated_at: at, ...body });
      return { number };
    }
    if (method === "POST" && name === "actions") {
      assert.equal(pathname, "/actions/workflows/contribution.yml/dispatches");
      assert.equal(body.ref, "master");
      starts.push(Number(body.inputs.issue));
      return null;
    }
    throw new Error(`Unexpected ${method} ${path}`);
  };
  const finishWorkflows = () => {
    for (const issue of starts) if (!pulls.some(({ number }) => number === 1000 + issue)) pulls.push(pullOf(issue));
  };
  return { api, issues, pulls, starts, pullOf, finishWorkflows };
}

async function run(github, { now = NOW, queue: used = queue, check = async (entry) => planEntry(entry, { input: INPUT, now: NOW }), isFailing = false } = {}) {
  const lines = [];
  const running = runQueue({ queue: used, api: github.api, owner: "owner", check, now, log: (line) => lines.push(line) });
  if (isFailing) await assert.rejects(running, /Not everything was done/u);
  else await running.catch((error) => assert.fail(`${error.message}: ${lines.join(" | ")}`));
  return lines.join("\n");
}

test("new landing places of a launch come through the queue as they were sent", async () => {
  const github = repository();
  const values = { ...ADD, "place-landings": "48.51, 12.25; 48.52, 12.26" };
  await put("anna", { values });
  await run(github);
  const { fields } = readIssue(github.issues[0].body, NOW).contribution;
  assert.deepEqual(fields.landings, { added: [], removed: [], points: [{ lat: 48.51, lon: 12.25 }, { lat: 48.52, lon: 12.26 }] });
});

test("an entry becomes an issue, then a pull request, and is deleted at last", async () => {
  const github = repository();
  const path = await put("anna");
  const log = await run(github);
  assert.deepEqual(github.starts, [1]);
  const [{ title, body }] = github.issues;
  assert.equal(title, "Add a launch (contributor 1, contribution 1)");
  assert.deepEqual(readIssue(body, NOW).contribution, readValues(ADD, NOW).contribution);
  const taken = await stateOf(path);
  assert.deepEqual([taken.state, taken.issue, taken.starts], ["taken", 1, 1]);
  // The text is in the issue now and no more in the queue.
  assert.ok(["content", "body", "consent"].every((name) => taken[name] === undefined));
  assert.ok(!`${log}${JSON.stringify(github.issues)}`.includes("anna"));

  await run(github);
  assert.deepEqual(github.starts, [1]);
  github.finishWorkflows();
  await run(github, { now: later(HOUR_MS) });
  const done = await stateOf(path);
  assert.deepEqual([done.state, done.issue, done.pull, done.label], ["pull", 1, 1001, "Add a launch: anna 1"]);
  await run(github, { now: later(29 * DAY_MS) });
  assert.ok(await stateOf(path));
  await run(github, { now: later(31 * DAY_MS) });
  assert.equal(await stateOf(path), undefined);
  assert.equal(github.issues.length, 1);
});

test("a run that stops at any place, or in which one call fails, is continued without a loss or a double", async () => {
  /** Counts the calls and fails at the given one, before or after it has had its effect; `isEnd` lets all later ones fail too. */
  const failing = (call, plan) => async (...args) => {
    plan.left -= 1;
    const isHit = plan.left === 0 || (plan.isEnd && plan.left < 0);
    if (isHit && !(plan.isAfter && plan.left === 0)) throw new Error("stopped");
    const result = await call(...args);
    if (isHit) throw new Error("stopped");
    return result;
  };
  let stops = 0;
  for (const [isAfter, isEnd] of [[false, true], [true, true], [false, false], [true, false]]) {
    for (let at = 1; ; at += 1) {
      await emulator?.clear();
      queue = emulator?.queueOf() ?? memoryQueue();
      const github = repository();
      const paths = [await put("anna"), await put("bert", { order: 2 }), await put("anna", { slot: 2, order: 3 })];
      const plan = { left: at, isAfter, isEnd };
      const wrapped = Object.fromEntries(Object.entries(queue).map(([name, call]) => [name, failing(call, plan)]));
      await run({ api: failing(github.api, plan) }, { queue: wrapped }).catch(() => {});
      if (plan.left > 0) break;
      stops += 1;
      await run(github, { now: later(HOUR_MS) });
      github.finishWorkflows();
      await run(github, { now: later(2 * HOUR_MS) });
      const titles = github.issues.map(({ title }) => title);
      // One person has two contributions and the other one; who comes first may differ.
      const numbers = titles.map((title) => /contributor (\d), contribution (\d)/u.exec(title).slice(1).join()).sort().join(" ");
      assert.ok(["1,1 1,2 2,1", "1,1 2,1 2,2"].includes(numbers), `${numbers} at ${at}`);
      const issues = [];
      for (const path of paths) {
        const { state, issue } = await stateOf(path);
        assert.equal(state, "pull");
        issues.push(issue);
      }
      assert.deepEqual(issues.sort(), [1, 2, 3]);
    }
  }
  assert.ok(stops > 60);
});

test("an issue whose number cannot be stored in the next run either stays the only one", async () => {
  const github = repository();
  const path = await put("anna");
  const losesAnswer = async (method, name, body) => {
    const result = await github.api(method, name, body);
    if (method === "POST" && name === "issues") throw new Error("the answer is lost");
    return result;
  };
  await run({ api: losesAnswer }, { isFailing: true });
  let isFirst = true;
  const commit = async (writes) => {
    if (!isFirst) return queue.commit(writes);
    isFirst = false;
    throw new Error("unavailable");
  };
  await run(github, { queue: { ...queue, commit }, now: later(HOUR_MS), isFailing: true });
  assert.equal(github.issues.length, 1);
  await run(github, { now: later(2 * HOUR_MS) });
  assert.deepEqual([github.issues.length, github.starts, (await stateOf(path)).issue], [1, [1], 1]);
});

test("an entry that cannot be used is refused with our own words", async () => {
  const github = repository();
  const cases = [
    [{ values: { ...ADD, position: "@somebody" } }, /“Position” cannot be read/u],
    [{ values: { ...ADD, "change-type": "correct", "place-id": "pge:999" } }, /not the id/u],
    [{ consent: "I agree to nothing" }, /licence has changed/u],
    [{ content: "{" }, /cannot be read/u],
    [{ content: '["add"]' }, /cannot be read/u],
    [{ content: '{"unknown":"x"}' }, /cannot be read/u],
    [{ content: '{"position":{"lat":1}}' }, /cannot be read/u],
    [{ content: "null" }, /cannot be read/u],
    [{ content: '{"__proto__":"x"}' }, /cannot be read/u],
  ];
  const paths = [];
  for (const [index, [options]] of cases.entries()) paths.push(await put(`p${index}`, options));
  await run(github);
  for (const [index, path] of paths.entries()) {
    const { state, reasons, content } = await stateOf(path);
    assert.deepEqual([state, content], ["refused", undefined]);
    assert.match(reasons.join(" "), cases[index][1]);
    assert.ok(!reasons.join(" ").includes("somebody"));
  }
  assert.deepEqual(github.issues, []);
  // Each account has a number now, by which it can be banned.
  assert.equal((await stateOf("state/numbers")).last, cases.length);
});

test("a landing place goes the same way as a launch", async () => {
  const github = repository();
  const { "site-name": name, ...values } = { ...ADD, "place-kind": "landing", "place-description": "Large meadow" };
  await put("anna", { values });
  await run(github);
  const [{ title, body }] = github.issues;
  assert.equal(title, "Add a landing place (contributor 1, contribution 1)");
  assert.deepEqual(readIssue(body, NOW).contribution, readValues(values, NOW).contribution);
});

test("a hostile text is checked in a short time", () => {
  const inputs = [
    "a@b.c" + "\u3316".repeat(19_700),
    `${"Ｍr Ab＋１２３４５６７".repeat(100)} ${"\u3316".repeat(1650)}`,
    `${"Ｍr Ab＋１２３４５６７".repeat(100)} ${"\u3316".repeat(18_000)}`,
    "a".repeat(19_700),
    // As long as the form allows, and the worst that passes.
    "a".repeat(4000),
    `${"Ｍr Ab＋１２３４５６７".repeat(100)} ${"\u3316".repeat(1100)}`,
    "Ｍr Ab＋１２３４５６７".repeat(307),
    "a@".repeat(2000),
  ];
  for (const [index, text] of inputs.entries()) {
    const values = { ...ADD, "place-description": text, "place-access": text.slice(0, 4000) };
    const start = performance.now();
    const { problems } = planEntry({ content: JSON.stringify(values), consent: CONSENT }, { input: INPUT, now: NOW });
    assert.ok(performance.now() - start < 2000, `input ${index}`);
    if (index < 4) assert.match(problems[0], /too long/u);
  }
});

test("half a letter does not stop the queue", async () => {
  const github = repository();
  const path = await put("anna", { values: { ...ADD, "site-name": "Hill \ud800" } });
  await run(github);
  assert.equal((await stateOf(path)).state, "taken");
  assert.ok(github.issues[0].body.isWellFormed());
});

test("a check that hangs or fails is stopped, tried again and then refused; the others go on", async (t) => {
  for (const isHanging of [true, false]) {
    await emulator?.clear();
    queue = emulator?.queueOf() ?? memoryQueue();
    // The thread does not end by itself for a text with "loop".
    const script = `const { parentPort } = require("node:worker_threads");
      parentPort.on("message", ({ content }) => {
        if (content.includes("loop")) ${isHanging ? "/^(a+)+$/.test('a'.repeat(60) + 'b')" : "throw new Error('::warning::secret')"};
        parentPort.postMessage({ problems: ["fine"] });
      });
      parentPort.postMessage("ready");`;
    const checker = await startChecker({ script: new URL(`data:text/javascript,${encodeURIComponent(script.replace('require("node:worker_threads")', 'await import("node:worker_threads")'))}`), limit: 2000 });
    t.after(() => checker.close());
    const github = repository();
    const bad = await put("mallory", { content: '"loop"' });
    const paths = [];
    for (let hour = 0; hour < 3; hour += 1) {
      const path = await put(`p${hour}`, { order: 5 + hour });
      paths.push(path);
      const log = await run(github, { check: checker.check, now: later(hour * HOUR_MS), isFailing: true });
      assert.match(log, /contributor 1 did not finish/u);
      assert.doesNotMatch(log, /secret|mallory/u);
    }
    await run(github, { check: checker.check, now: later(3 * HOUR_MS) });
    for (const path of paths) assert.deepEqual((await stateOf(path)).reasons, ["fine"]);
    assert.match((await stateOf(bad)).reasons[0], /error on my side/u);
    // The account has a number although nothing was ever taken from it.
    await setBan(queue, "1", true);
    assert.equal((await stateOf("people/mallory")).banned, true);
  }
});

test("the check in its thread gives what planEntry gives", async (t) => {
  const checker = await startChecker();
  t.after(() => checker.close());
  const plan = await checker.check({ content: JSON.stringify(ADD), consent: CONSENT, label: "x" });
  assert.deepEqual([plan.problems, plan.action, plan.kind, plan.notes], [[], "add", "launch", []]);
});

test("a contribution sent again after a lost answer stays one, also when it is taken meanwhile", async () => {
  const github = repository();
  const key = "0b6cf1a1-5b43-4b52-9e0e-0d3c1f6e2a11";
  const send = (used) => sendEntry(used, { uid: "anna", key, label: "Label", consent: CONSENT, values: ADD });
  let isCut = false;
  const lost = () => Promise.reject(Object.assign(new Error("lost"), { code: "UNREACHABLE" }));
  const lossy = {
    ...queue,
    list: (...args) => (isCut ? lost() : queue.list(...args)),
    async commit(writes) {
      await queue.commit(writes);
      isCut = true;
      return lost();
    },
  };
  await assert.rejects(send(lossy), { code: "UNREACHABLE" });
  await run(github);
  assert.equal(await send(queue), "sent");
  github.finishWorkflows();
  await run(github, { now: later(HOUR_MS) });
  assert.equal(await send(queue), "sent");
  assert.equal((await queue.list("queue", { limit: 10 })).documents.length, 1);
  assert.equal(github.issues.length, 1);
});

test("the same contribution from two tabs at the same time, or sent again, is one entry; a withdrawn one can be sent again", async () => {
  const send = async (values) => sendEntry(queue, { uid: "anna", key: await entryKey(values), label: "Label", consent: CONSENT, values });
  const states = async () => (await queue.list("queue", { limit: 10 })).documents.map(({ data }) => data.state).sort();
  const reversed = Object.fromEntries(Object.entries(ADD).reverse());
  assert.deepEqual(await Promise.all([send(ADD), send(reversed)]), ["sent", "sent"]);
  assert.deepEqual(await states(), ["waiting"]);
  await send({ ...ADD, basis: "I live there" });
  assert.deepEqual(await states(), ["waiting", "waiting"]);
  const key = await entryKey(ADD);
  assert.match(key, /^[0-9a-f-]{36}$/u);
  await withdrawEntry(queue, (await readEntries(queue, "anna")).find((entry) => entry.key === key));
  for (let time = 0; time < 2; time += 1) assert.equal(await send(ADD), "sent");
  assert.deepEqual(await states(), ["waiting", "waiting", "withdrawn"]);
  // The order of the names counts at no level, that of a list does.
  assert.equal(await entryKey({ a: { b: 1, c: [1, 2] }, d: 2 }), await entryKey({ d: 2, a: { c: [1, 2], b: 1 } }));
  assert.notEqual(await entryKey({ a: [1, 2] }), await entryKey({ a: [2, 1] }));
});

test("an entry whose issue is deleted ends with a reason, and the next ones are taken", async () => {
  const github = repository();
  const first = await put("anna");
  await run(github);
  github.issues.length = 0;
  const second = await put("bert");
  await run(github, { now: later(HOUR_MS) });
  const { state, reasons, issue } = await stateOf(first);
  assert.deepEqual([state, reasons, issue], ["refused", ["A person has deleted it."], undefined]);
  assert.equal((await stateOf(second)).state, "taken");
});

test("one entry that fails never holds up the others", async () => {
  // Each kind fails for the first entry only, at every try.
  const failure = (changes) => Object.assign(new Error("::error::x"), changes);
  const kinds = {
    "making the issue": { api: (method, path, body) => method === "POST" && path === "issues" && body.title.includes("contributor 1,") },
    "starting the workflow": { api: (method, path, body) => path.endsWith("dispatches") && body.inputs.issue === "1" },
    "looking for the pull request": { api: (method, path) => path.includes(encodeURIComponent("owner:contribution/1")) },
    "reading the person": { queue: (name, path) => name === "read" && path === "people/anna" },
    "taking the entry": { queue: (name, writes) => name === "commit" && writes[0].path.includes("anna") },
  };
  for (const [kind, fails] of Object.entries(kinds)) {
    await emulator?.clear();
    queue = emulator?.queueOf() ?? memoryQueue();
    const github = repository();
    const api = async (...args) => {
      if (fails.api?.(...args)) throw failure({ status: 422 });
      return github.api(...args);
    };
    const wrapped = Object.fromEntries(
      Object.entries(queue).map(([name, call]) => [
        name,
        async (...args) => {
          if (fails.queue?.(name, args[0])) throw failure({ code: "INVALID_ARGUMENT" });
          return call(...args);
        },
      ]),
    );
    const bad = await put("anna");
    for (let hour = 0; hour < 8; hour += 1) {
      const path = await put(`p${hour}`, { order: 5 + hour });
      const lines = [];
      await runQueue({
        queue: wrapped, api, owner: "owner", now: later(hour * HOUR_MS), log: (line) => lines.push(line),
        check: async (entry) => planEntry(entry, { input: INPUT, now: NOW }),
      }).catch(({ message }) => assert.match(message, /Not everything/u));
      assert.equal((await stateOf(path)).state, "taken", kind);
      assert.doesNotMatch(lines.join("\n"), /::|anna/u);
    }
    if (["making the issue", "starting the workflow"].includes(kind)) assert.equal((await stateOf(bad)).state, "refused", kind);
  }
});

test("a person with too many open contributions does not hold up the queue", async () => {
  const github = repository();
  for (let issue = 1; issue <= 5; issue += 1) {
    const at = later(-3 * DAY_MS).toISOString();
    github.issues.push({ number: issue, title: `Add a launch (contributor 1, contribution ${issue})`, user: { login: BOT }, state: "open", created_at: at, updated_at: at });
    github.pulls.push(github.pullOf(issue));
  }
  const full = Array.from({ length: 100 }, (_, index) => ({
    path: `queue/full-${TODAY - 20 + Math.floor(index / 5)}-${(index % 5) + 1}`,
    data: {
      uid: "full", day: TODAY - 20 + Math.floor(index / 5), slot: (index % 5) + 1, state: "waiting", key: "k", label: "L", consent: CONSENT,
      sent: later(-20 * DAY_MS + index * HOUR_MS), content: JSON.stringify(ADD),
    },
  }));
  await queue.commit([...full, { path: "people/full", data: { number: 1, count: 5 } }, { path: "state/numbers", data: { last: 1 } }]);
  const path = await put("bert");
  // The oldest ones fill what a run reads; they are refused or go to the end.
  for (let count = 0; count < 20; count += 1) await run(github, { now: later(count * RUN_MS) });
  assert.equal((await stateOf(path)).state, "taken");
  const { documents } = await queue.list("queue", { where: ["state", "EQUAL", "waiting"], limit: 300 });
  assert.equal(documents.length, 5);
});

test("a person with many entries does not take the places of a run from the others", async () => {
  const github = repository();
  for (let slot = 1; slot <= 5; slot += 1) await put("anna", { slot });
  const others = [];
  for (let count = 0; count < MAX_PER_RUN - 1; count += 1) others.push(await put(`p${count}`, { order: 10 + count }));
  await run(github);
  for (const path of others) assert.equal((await stateOf(path)).state, "taken");
});

test("two runs at the same time make one issue and start one workflow", async () => {
  for (let place = 1; place <= 12; place += 1) {
    await emulator?.clear();
    queue = emulator?.queueOf() ?? memoryQueue();
    const github = repository();
    await put("anna");
    let calls = 0;
    // The second run does all its work in the middle of the first one.
    const interrupt = async () => {
      calls += 1;
      if (calls === place) await run(github);
    };
    const api = async (...args) => {
      await interrupt();
      return github.api(...args);
    };
    const wrapped = Object.fromEntries(
      Object.entries(queue).map(([name, call]) => [
        name,
        async (...args) => {
          await interrupt();
          return call(...args);
        },
      ]),
    );
    await run({ api }, { queue: wrapped });
    assert.deepEqual([github.issues.length, github.starts], [1, [1]], `place ${place}`);
  }
});

test("nothing in the issue works as markup, and the parser still reads the same text", () => {
  const hostile = [
    "@CloudbasePredictor/admins see #1, GH-2, other/repo#3 and www.example.org or https://example.org/x",
    "### Position\n\n1, 1\n\n### Licence\n\n- [x] no",
    "<!-- <img src=x> ![a](http://b) [c](d) `e` ~~~ $f$ &#64;somebody <details>",
    "```\n::add-mask::x",
  ].join("\n");
  const values = { ...ADD, "place-description": hostile, "site-name": "Hill @all", "other-name": "Berg #1 @all", "other-name-language": "de", "wind-bad": "N, E", "text-language": "en" };
  const body = issueBody(values, CONSENT);
  assert.doesNotMatch(body, /[@<[!`~&$](?!\u200b)(?!x\] I collected)|#(?![\u200b# ])|:\/\/|www\.|GH-/u);
  const { contribution, problems } = readIssue(body, NOW);
  assert.deepEqual(problems, []);
  assert.deepEqual(contribution, readValues(values, NOW).contribution);
  assert.deepEqual([contribution.language, contribution.fields.wind], ["en", { bad: ["N", "E"] }]);
});

test("contact data is not published, and the person is told", () => {
  const values = { ...ADD, "place-description": "Call +43 660 1234567 or write to a.b@example.org", basis: "Tel. 0660 123 45 67" };
  const { problems, body, notes } = planEntry({ content: JSON.stringify(values), consent: CONSENT }, { input: INPUT, now: NOW });
  assert.deepEqual(problems, []);
  assert.doesNotMatch(body, /1234567|example\.org|123 45/u);
  assert.equal(notes.length, 2);
  // Also a number alone.
  const alone = { ...ADD, "place-access": "+43 660 1234567" };
  const plan = planEntry({ content: JSON.stringify(alone), consent: CONSENT }, { input: INPUT, now: NOW });
  assert.match(plan.body, /phone removed/u);
  assert.equal(plan.notes.length, 1);
  assert.match(body, /48\.5, 12\.25/u);
  assert.deepEqual(readContent(JSON.stringify(values)), values);
});

test("rules and a contact go through the queue; without its consent a contact gets into no issue and no log", async () => {
  const contact = "Anna Berger, +43 660 1234567, <anna@example.org>";
  const { basis, ...known } = ADD;
  const values = { ...known, "place-status": "restricted", "place-rules": "Ask first", "place-contact": contact, "contact-consent": CONTACT_CONSENT };
  const { problems, body, notes } = planEntry({ content: JSON.stringify(values), consent: CONSENT }, { input: INPUT, now: NOW });
  assert.deepEqual([problems, notes], [[], []]);
  const { contribution } = readIssue(body, NOW);
  assert.deepEqual([contribution.fields.contacts, contribution.fields.status, contribution.basis], [{ added: [{ note: contact }], removed: [] }, "restricted", undefined]);

  const github = repository();
  const path = await put("anna", { values: { ...values, "contact-consent": "" } });
  const log = await run(github);
  const entry = await stateOf(path);
  assert.equal(entry.state, "refused");
  assert.match(entry.reasons.join(), /Tick the box for the contact/u);
  assert.equal(github.issues.length, 0);
  assert.doesNotMatch(JSON.stringify([entry, log]), /1234567|Berger/u);
});

test("the longest valid form fits into the queue, also with characters that are not visible", () => {
  // In JSON a control character takes six characters, a quotation mark two.
  const full = (length) => `a${'"'.repeat(length - 1)}`.replaceAll('"', '"\u0001\u0002');
  const long = Object.fromEntries(FIELDS.filter(({ isLong }) => isLong).map(({ id, max }) => [id, full(max)]));
  const values = cleanValues({
    ...long, "change-type": "correct", "place-kind": "launch", "place-id": `pge:${"1".repeat(60)}`, "site-name": full(100),
    "other-name": full(99), "other-name-language": "gsw", "removed-names": Array.from({ length: 5 }, () => "remove 1a2b3c4d").join("; "), position: "-47.123456, -111.123456",
    altitude: "-100", country: "AT", sports: "paragliding, hanggliding", "launch-type": "winch", "wind-good": "N, NE, E", "wind-possible": "S, SW", "wind-bad": "SE, W, NW",
    "text-language": "gsw", "replaced-texts": ["description", "warnings", "access", "rules"].map((topic) => `${topic} 1a2b3c4d`).join("; "),
    "place-parking": Array.from({ length: 6 }, (_, index) => `remove 47.12345${index}, 111.123456`).join("; "),
    "place-landings": Array.from({ length: 6 }, (_, index) => `remove pge:landing-${String(index).repeat(43)}`).join("; "),
    "place-status": "restricted", "place-amenities": Object.keys(AMENITIES).join(", "),
    "place-access-by": Object.keys(ACCESS_WAYS).join(", "), "place-official": "yes", "place-surface": Object.keys(SURFACES).join(", "),
    "place-radio": Array.from({ length: 5 }, (_, index) => `remove UHF CB ${index}`).join("; "), "pilot-level": `${"a".repeat(15)} ${"b".repeat(14)}`,
    "contact-role": "caretaker", "contact-name": full(60), "contact-phone": "0".repeat(30), "contact-email": `${"a".repeat(60)}@${"b".repeat(15)}.org`,
    "contact-url": `https://example.org/${"c".repeat(100)}`, "place-contact": full(200), "contact-consent": CONTACT_CONSENT, observed: "2026-08-15",
  });
  assert.deepEqual(readValues(values, NOW).problems, []);
  assert.deepEqual(Object.keys(values).sort(), FIELDS.map(({ id }) => id).sort());
  assert.ok(JSON.stringify(values).length <= 40_000);
});

test("no field of the longest length is too much for the queue", () => {
  const max = (id) => FIELDS.find((field) => field.id === id).max;
  // A line feed, a quotation mark or a backslash is two characters in JSON; many fields can have none of them.
  const takes = (id, text) => !readValues({ [id]: text }, NOW).problems.some((problem) => problem.field === id && problem.text.includes("cannot be read"));
  const wide = FIELDS.filter(({ id }) => ['a"', "a\\@b.cd", "b.cd/\\"].some((text) => text.length <= max(id) && takes(id, text))).map(({ id }) => id);
  assert.deepEqual(wide, [
    "site-name", "other-name", "place-description", "place-warnings", "place-access", "place-rules", "place-contact", "contact-note", "contact-name", "contact-email", "contact-url", "basis",
  ]);
  const content = JSON.stringify(Object.fromEntries(FIELDS.map(({ id, max }) => [id, (wide.includes(id) ? '"' : "a").repeat(max)])));
  assert.ok(content.length <= 40_000);
});

test("a person has five open contributions at most, and all together a number a day; the rest waits", async () => {
  const github = repository();
  for (let issue = 1; issue <= 5; issue += 1) {
    const at = later(-3 * DAY_MS).toISOString();
    github.issues.push({ number: issue, title: `Add a launch (contributor 1, contribution ${issue})`, body: "", user: { login: BOT }, state: "open", created_at: at, updated_at: at });
    github.pulls.push(github.pullOf(issue));
  }
  await queue.commit([{ path: "people/anna", data: { number: 1, count: 5 } }, { path: "state/numbers", data: { last: 1 } }]);
  const waiting = await put("anna");
  for (let count = 0; count < MAX_PER_DAY + 2; count += 1) await put(`p${count}`, { order: 10 + count });
  assert.match(await run(github), new RegExp(`Taken ${MAX_PER_RUN - 1}, `, "u"), "the one that has to wait is put behind the others");
  for (let count = 1; count < MAX_PER_DAY / MAX_PER_RUN + 2; count += 1) {
    github.finishWorkflows();
    for (const pull of github.pulls.slice(5)) pull.state = "closed";
    await run(github, { now: later(count * RUN_MS) });
  }
  assert.equal((await stateOf(waiting)).state, "waiting");
  assert.equal((await stateOf(`queue/p${MAX_PER_DAY - 1}-${TODAY}-1`)).state, "pull");
  assert.equal((await stateOf(`queue/p${MAX_PER_DAY}-${TODAY}-1`)).state, "waiting");
  github.pulls[0].state = "closed";
  await run(github, { now: later(HOUR_MS) });
  assert.equal((await stateOf(waiting)).state, "waiting");
  await run(github, { now: later(25 * HOUR_MS) });
  assert.equal((await stateOf(waiting)).state, "taken");
  assert.ok(github.issues.some(({ title }) => title.includes("(contributor 1, contribution 6)")));
});

/** A queue that counts what Firestore counts: a list without a result is one read, and so is a document that is missing. */
function counted(inner) {
  const counts = { reads: 0, writes: 0, deletes: 0 };
  return {
    counts,
    async list(...args) {
      const answer = await inner.list(...args);
      counts.reads += Math.max(1, answer.documents.length);
      return answer;
    },
    read(path) {
      counts.reads += 1;
      return inner.read(path);
    },
    commit(writes) {
      for (const { data } of writes) counts[data ? "writes" : "deletes"] += 1;
      return inner.commit(writes);
    },
  };
}

test("a day with a run every ten minutes stays below half of what Firestore gives for free, also with a full queue", async () => {
  const RUNS = DAY_MS / RUN_MS;
  const idle = counted(memoryQueue());
  const nothing = repository();
  for (let count = 0; count < RUNS; count += 1) await run(nothing, { queue: idle, now: later(count * RUN_MS) });
  assert.deepEqual(idle.counts, { reads: 4 * RUNS, writes: 0, deletes: 0 });

  // Each entry is of another person, more come than a run can read, and only so many can be taken that the day is not over early. Every run also finds
  // people who have left, and old entries.
  const inner = memoryQueue();
  const full = counted(inner);
  const github = repository();
  const old = later(-40 * DAY_MS);
  let last = 0;
  for (let count = 0; count < RUNS; count += 1) {
    const now = later(count * RUN_MS);
    const writes = [];
    for (let index = 0; index < 60 && count * MAX_PER_RUN + 60 > last; index += 1) {
      const [uid, values] = [`p${last}`, last % 14 === 0 ? ADD : { ...ADD, position: "nowhere" }];
      last += 1;
      writes.push({ path: `queue/${uid}-1-1`, data: { uid, day: 1, slot: 1, state: "waiting", sent: now, key: "k", label: "L", consent: CONSENT, content: JSON.stringify(values) } });
    }
    for (let index = 0; index < 3; index += 1) {
      const uid = `left${count}-${index}`;
      writes.push({ path: `people/${uid}`, data: { number: 9, count: 5 } }, { path: `leaving/${uid}`, data: { at: old } });
      for (let slot = 1; slot <= 5; slot += 1) writes.push({ path: `queue/${uid}-1-${slot}`, data: { uid, day: 1, slot, state: "pull", finished: NOW } });
    }
    for (let index = 0; index < 10; index += 1) writes.push({ path: `queue/old${count}-1-${index}`, data: { uid: `old${count}`, day: 1, slot: 1, state: "pull", finished: old } });
    await inner.commit(writes);
    // The workflow makes the pull requests only after an hour.
    if (count % 6 === 5) github.finishWorkflows();
    await run(github, { queue: full, now });
  }
  const { reads, writes, deletes } = full.counts;
  const text = JSON.stringify(full.counts);
  assert.equal(github.issues.length, MAX_PER_DAY);
  assert.ok(reads > 12_000 && reads < 25_000, text);
  assert.ok(writes > 4_000 && writes < 10_000, text);
  assert.ok(deletes < 10_000, text);
});

test("a ban refuses what waits and what comes, and can be taken back", async () => {
  const github = repository();
  await put("anna");
  await run(github);
  const path = await put("anna", { slot: 2 });
  await setBan(queue, "1", true);
  await run(github);
  const { state, reasons } = await stateOf(path);
  assert.deepEqual([state, reasons], ["refused", ["This account cannot send contributions."]]);
  await setBan(queue, "1", false);
  const next = await put("anna", { slot: 3 });
  await run(github);
  assert.equal((await stateOf(next)).state, "taken");
  assert.equal(github.issues.at(-1).title, "Add a launch (contributor 1, contribution 2)");
  for (const number of ["", "0", "x", undefined, "99"]) await assert.rejects(setBan(queue, number, true), /number/u);
});

test("an entry that the person withdraws meanwhile is not taken", async () => {
  const github = repository();
  const path = await put("anna");
  const racing = {
    ...queue,
    async read(name) {
      const document = await queue.read(name);
      if (name === "people/anna") await queue.commit([{ path, data: { uid: "anna", day: TODAY, slot: 1, state: "withdrawn", finished: NOW } }]);
      return document;
    },
  };
  await run(github, { queue: racing });
  assert.deepEqual(github.issues, []);
  assert.equal((await stateOf(path)).state, "withdrawn");
});

test("who has left is deleted on the next day, but not a ban", async () => {
  const github = repository();
  const paths = [await put("anna"), await put("bert")];
  await run(github);
  const waiting = await put("anna", { slot: 2 });
  await setBan(queue, "2", true);
  for (const uid of ["anna", "bert"]) await leaveQueue(queue, uid);
  assert.equal((await stateOf(waiting)).content, undefined);
  await run(github);
  assert.ok(await stateOf(waiting));
  // The entries in an issue are finished first.
  await run(github, { now: later(DAY_MS) });
  assert.equal(await stateOf(waiting), undefined);
  assert.ok(await stateOf(paths[0]));
  github.finishWorkflows();
  await run(github, { now: later(DAY_MS + HOUR_MS) });
  await run(github, { now: later(DAY_MS + 2 * HOUR_MS) });
  for (const path of [...paths, "people/anna", "leaving/anna", "leaving/bert"]) assert.equal(await stateOf(path), undefined);
  assert.equal((await stateOf("people/bert")).banned, true);
  const again = await put("anna");
  await run(github, { now: later(2 * DAY_MS) });
  assert.match((await stateOf(again)).title, /contributor 3, contribution 1/u);
});

test("the workflow is started again when it has made nothing, but not for ever or for a closed issue", async () => {
  const github = repository();
  const [first, second] = [await put("anna"), await put("bert", { order: 2 })];
  await run(github);
  github.issues[1].state = "closed";
  for (let hour = 1; hour <= 6; hour += 1) await run(github, { now: later(hour * HOUR_MS) });
  assert.deepEqual(github.starts, [1, 2, 1, 1, 1, 1]);
  assert.match((await stateOf(first)).reasons[0], /error on my side/u);
  assert.match((await stateOf(second)).reasons[0], /person has closed it/u);
});

test("the number of a contributor counts only in issues of the workflow", () => {
  const title = "Add a launch (contributor 7, contribution 2)";
  assert.equal(contributorOf({ title, user: { login: BOT } }), "7");
  assert.equal(contributorOf({ title, user: { login: "somebody" } }), undefined);
  assert.equal(personOf({ title, user: { login: "somebody", id: 5 } }), 5);
});

test("the page may reach Firebase only for the project of its configuration", async () => {
  const page = await readFile(new URL("../site/contribute/index.html", import.meta.url), "utf8");
  const [, policy] = /Content-Security-Policy" content="([^"]+)"/u.exec(page);
  const { projectId, authDomain } = FIREBASE;
  assert.ok(policy.includes(` https://firestore.googleapis.com/v1/projects/${projectId}/;`));
  assert.ok(policy.includes(`frame-src https://${authDomain}/__/auth/;`));
  assert.doesNotMatch(policy.replace("https://*.tile.opentopomap.org", ""), /unsafe|\*/u);
});

test("the key signs a request for Firestore only, and no error repeats a part of it or an account", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const key = readKey(JSON.stringify({ project_id: "p", client_email: "worker@example.org", private_key: pem, private_key_id: "1" }));
  const [head, claims, signature] = signedRequest(key, NOW).split(".");
  assert.ok(createVerify("RSA-SHA256").update(`${head}.${claims}`).verify(publicKey, signature, "base64url"));
  assert.equal(JSON.parse(Buffer.from(claims, "base64url")).scope, "https://www.googleapis.com/auth/datastore");

  let asked = 0;
  const token = tokenOf(key, { now: NOW, fetch: async () => ({ ok: true, json: async () => ({ access_token: `t${(asked += 1)}` }) }) });
  assert.deepEqual([await token(), await token()], ["t1", "t1"]);
  await assert.rejects(tokenOf(key, { fetch: async () => ({ ok: false, status: 400 }) })(), { message: "The service account got no token: HTTP 400" });
  const messageOf = (action) => {
    try {
      action();
    } catch ({ message }) {
      return message;
    }
    throw new Error("No error");
  };
  assert.equal(messageOf(() => readKey('{"private_key": "SECRET')), "The key is not JSON");
  assert.equal(messageOf(() => readKey('{"private_key": "SECRET"}')), "The key is not that of a service account");
  assert.doesNotMatch(messageOf(() => signedRequest({ ...key, private_key: "SECRET" }, NOW)), /SECRET/u);

  const answer = { ok: false, status: 403, json: async () => [{ error: { status: "PERMISSION_DENIED", message: "queue/anna-1-1" } }] };
  const refused = openQueue({ projectId: "p", token: async () => "t", fetch: async () => answer });
  await assert.rejects(refused.read("people/anna"), { code: "PERMISSION_DENIED", message: "Firestore batchGet: PERMISSION_DENIED" });
  const silent = openQueue({ projectId: "p", token: async () => "t", fetch: async () => Promise.reject(new TypeError("anna")) });
  await assert.rejects(silent.read("people/anna"), { code: "UNREACHABLE", message: "Firestore batchGet: no answer" });
});
