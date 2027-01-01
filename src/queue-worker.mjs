// Takes the contributions of people without a GitHub account from the queue in Firestore. Each becomes an issue in the
// form of .github/ISSUE_TEMPLATE/launch.yml, and the workflow “Contribution” makes the pull request from it, the same way
// as from an issue that a person has opened.
//
// Usage: node src/queue-worker.mjs take
//        node src/queue-worker.mjs ban|unban <number of the contributor>
// The key of the service account is in FIRESTORE_KEY. Without it nothing is done.
//
// An entry goes through these states: waiting → taken → (issue made → its number stored → workflow started) → pull or
// refused → deleted. A run writes down what it is about to do before it does it, and only if nobody has changed the entry
// since it was read. So a run that stops anywhere is continued by the next one, two runs at the same time do not do the
// same twice, and each try counts, also one that ends the run. If a run stops between making an issue and storing its
// number, the next one finds the issue by its title, which no other issue has.
// The log and the issues are public. They hold the number of the contributor, never a name, an address or the id of an
// account.

import { once } from "node:events";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { isMainThread, Worker } from "node:worker_threads";

import { ANSWERS } from "../site/contribute/answers.js";
import { FIREBASE } from "../site/contribute/firebase-config.js";
import { cleanValues, CONSENT, CONSENT_LABEL, fieldsOf, readValues } from "../site/contribute/form.js";
import { openQueue } from "../site/contribute/queue.js";
import { contributorOf, contributorTitle, MAX_OPEN_PULLS, openPullsByPerson, personOf, pullsOf, readIssue } from "./contribution-pull-request.mjs";
import { planContribution, publishedTexts, shownInIssue } from "./contribution.mjs";
import { AUTHOR, listAll, repositoryApi } from "./github.mjs";
import { removedNote, withoutContacts } from "../site/contribute/personal-data.js";
import { makeSets } from "./pipeline.mjs";
import { BASE_BRANCH } from "./pull-request.mjs";
import { readKey, tokenOf } from "./service-account.mjs";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Contributions taken in 24 hours from all people together. */
export const MAX_PER_DAY = 100;
/**
 * What a run reads and does. It starts up to 144 times a day, and the project may read 50,000 documents and write 20,000 a
 * day for free; when they are used up the page fails for everybody. A day with a full queue stays below half of that, see
 * the test. A run with the longest checks stays within its 10 minutes too.
 */
const MAX_WAITING_READ = 40;
/** Entries that are on GitHub and have no pull request yet. No more are taken, so each run sees all of them. */
const MAX_TAKEN = 40;
const MAX_LEAVING_READ = 3;
const MAX_OLD_READ = 10;
/** New entries that are taken, refused or put behind the others. */
export const MAX_PER_RUN = 10;
/** Entries that may wait for a person whose open pull requests are too many already. */
const MAX_HELD = 5;
/** Tries to check an entry or to make its issue, and starts of the workflow for an issue that gets no pull request. */
const MAX_TRIES = 3;
const MAX_STARTS = 5;
/** What another run or a started workflow does may take so long. A run ends after 10 minutes, see queue.yml. */
const BUSY_MS = 30 * MINUTE_MS;
/** For the check of one entry; it takes about a second. */
const CHECK_MS = 30_000;
/** For reading the data of the repository before the first check. */
const LOAD_MS = 2 * MINUTE_MS;
/** How long a person can see what became of an entry. */
const KEEP_MS = 30 * DAY_MS;
const WORKFLOW = "contribution.yml";

/** What GitHub would read as markup, a mention, a reference or a link. */
const MARKUP = /[@#<[!`~&$]|:(?=\/\/)|www(?=\.)|GH(?=-)/giu;
const ZERO_WIDTH_SPACE = "\u200b";

/** The values of an entry; null when it was not made by the page. */
export function readContent(content) {
  let values;
  try {
    values = JSON.parse(content);
  } catch {
    return null;
  }
  const isKnown = ([id, value]) => fieldsOf(values["change-type"]).some((field) => field.id === id && !field.isShown) && typeof value === "string";
  return typeof values === "object" && values !== null && !Array.isArray(values) && Object.entries(values).every(isKnown) ? values : null;
}

/**
 * The issue for the values, as the form makes it. It is written in the name of the workflow, so nothing in it may work as
 * markup: an invisible character breaks it up, and the parser drops invisible characters. `shown` are values of our own for who reads it;
 * only the link to the place works.
 */
export function issueBody(values, consent, shown = {}) {
  const sections = fieldsOf(values["change-type"]).map(({ id, label, isBox, isShown }) => {
    const text = (isShown ? (shown[id] ?? "") : (values[id] ?? "")).trim();
    if (id === "place-link" && text !== "") return `### ${label}\n\n${text}`;
    if (isBox && text !== "") return `### ${label}\n\n- [x] ${text}`;
    return `### ${label}\n\n${text === "" ? "_No response_" : text.replace(MARKUP, `$&${ZERO_WIDTH_SPACE}`)}`;
  });
  return `${[...sections, `### ${CONSENT_LABEL}\n\n- [x] ${consent}`].join("\n\n")}\n`;
}

/** Checks an entry like an issue. Returns `{ problems }` or `{ problems: [], action, kind, body, notes }`. */
export function planEntry({ content, consent }, { input, now }) {
  const sent = readContent(content);
  if (!sent) return { problems: [ANSWERS.unreadable] };
  if (consent !== CONSENT) return { problems: [ANSWERS.licence] };
  // First the lengths and the form, then what takes more time.
  const { contribution, problems: wrong } = readValues(sent, now);
  if (wrong.length > 0) return { problems: wrong.map(({ text }) => text) };
  const sets = makeSets(input);
  const { values, changed } = withoutContacts(cleanValues(sent), publishedTexts(input, sets, contribution));
  const body = issueBody(values, consent, shownInIssue(input, sets, contribution));
  // The number of the issue is not known yet; it changes nothing in the checks.
  const { problems } = planContribution({ body, issue: 1, input, sets, now });
  const { action, kind } = contribution;
  return problems.length > 0 ? { problems } : { problems, action, kind, body, notes: changed.map(removedNote) };
}

/**
 * planEntry in a thread of its own, which is stopped when an entry takes too long: nothing else can interrupt a script.
 * Gives `{ check, close }` once the thread has read the data of the repository.
 */
export async function startChecker({ script = new URL("./queue-checker.mjs", import.meta.url), limit = CHECK_MS } = {}) {
  let thread;
  // An error in the thread rejects it too.
  const answer = async (milliseconds) => (await once(thread, "message", { signal: AbortSignal.timeout(milliseconds) }))[0];
  const start = async () => {
    // Without the environment, which has the key.
    thread = new Worker(script, { env: {} });
    await answer(LOAD_MS);
  };
  await start();
  return {
    async check({ content, consent }) {
      try {
        thread.postMessage({ content, consent });
        return await answer(limit);
      } catch (error) {
        await thread.terminate();
        await start();
        throw error;
      }
    },
    close: () => thread.terminate(),
  };
}

const personOfTitle = (title) => personOf({ user: { login: AUTHOR }, title });
const numberTitle = (number) => contributorTitle({ action: "add", kind: "launch" }, number, 1);
const unchanged = ({ updateTime }) => ({ updateTime });
/** What an entry keeps to its end. With `key` the page recognises what it sends again. */
const common = ({ uid, day, slot, label, key }) => ({ uid, day, slot, label, key });
const isGone = ({ code }) => ["FAILED_PRECONDITION", "ABORTED", "ALREADY_EXISTS", "NOT_FOUND"].includes(code);

/**
 * Takes the queue one step further. All arguments are the outside world, replaced in the tests; `check` is planEntry for
 * the data of the repository. What fails for one entry does not stop the others; at the end the run fails for it.
 */
export async function runQueue({ queue, api, owner, check, now = new Date(), log = console.log }) {
  const time = now.getTime();
  const count = { taken: 0, refused: 0, pulls: 0, waiting: 0, failed: 0 };
  const isBusy = (at) => at !== undefined && time - Date.parse(at) < BUSY_MS;

  /** Runs a step for one entry. Another run or the person may have changed the entry meanwhile: then it is theirs. */
  async function attempt(step) {
    try {
      await step();
    } catch (error) {
      if (isGone(error)) return;
      count.failed += 1;
      // Only the kind: a message can repeat what somebody has sent.
      log(`One entry failed: ${error.code ?? (error.status ? `GitHub answered ${error.status}` : error.name)}`);
    }
  }
  /** Replaces the data of an entry that nobody has changed since it was read. More writes are done with it or not at all. */
  async function store(entry, data, writes = []) {
    const full = Object.fromEntries(Object.entries({ ...common(entry.data), ...data }).filter(([, value]) => value !== undefined));
    const [updateTime] = await queue.commit([{ path: entry.path, data: full, condition: unchanged(entry) }, ...writes]);
    entry.updateTime = updateTime;
    entry.data = Object.fromEntries(Object.entries(full).map(([name, value]) => [name, value instanceof Date ? value.toISOString() : value]));
  }
  /** Reads a list of the queue, the oldest first. */
  const listOldest = async (field, limit) => (await queue.list("queue", { orderBy: field, limit })).documents;

  // What an earlier run has taken. Its issue can exist although the run stopped before storing the number.
  let taken = await listOldest("taken", MAX_TAKEN);
  const lost = () => taken.filter(({ data }) => !data.issue && !isBusy(data.tried));
  const since = new Date(Math.min(time - DAY_MS, ...lost().map(({ data }) => Date.parse(data.taken) - MINUTE_MS)));
  const issues = (await listAll(api, `issues?state=all&since=${since.toISOString()}`)).filter((issue) => contributorOf(issue) && !issue.pull_request);
  const found = new Set();
  for (const entry of lost()) {
    const issue = issues.find(({ title }) => title === entry.data.title);
    if (!issue) continue;
    found.add(entry.path);
    await attempt(() => storeIssue(entry, issue.number));
  }

  // People who have deleted their account. Their documents stay until the day is over, else they would free the slots of the
  // day; a ban stays too. The rules let nobody send who is on this list, and what is in an issue already is finished first.
  const today = new Date(Math.floor(time / DAY_MS) * DAY_MS);
  for (const leaving of (await queue.list("leaving", { where: ["at", "LESS_THAN", today], limit: MAX_LEAVING_READ })).documents) {
    await attempt(async () => {
      const uid = leaving.path.split("/")[1];
      const { documents } = await queue.list("queue", { where: ["uid", "EQUAL", uid], limit: 300 });
      const gone = documents.filter(({ data }) => !(data.state === "taken" && (data.issue || isBusy(data.tried))));
      const isBanned = (await queue.read(`people/${uid}`))?.data.banned;
      const rest = gone.length < documents.length ? [] : [...(isBanned ? [] : [{ path: `people/${uid}` }]), { path: leaving.path }];
      await queue.commit([...gone.map((entry) => ({ path: entry.path, condition: unchanged(entry) })), ...rest]);
      taken = taken.filter(({ path }) => !gone.some((it) => it.path === path));
    });
  }

  let left = MAX_PER_DAY - issues.filter(({ created_at: created }) => Date.parse(created) > time - DAY_MS).length;
  for (const entry of taken) {
    // The number could not be stored: the next run finds the issue again. Going on here would make a second one.
    if (!entry.data.issue && found.has(entry.path)) continue;
    if (!entry.data.issue) left -= 1;
    await attempt(() => advance(entry));
  }

  const open = await openPullsByPerson(api);
  const openOf = (number) => open.get(personOfTitle(numberTitle(number))) ?? 0;
  const addOpen = (title) => open.set(personOfTitle(title), (open.get(personOfTitle(title)) ?? 0) + 1);
  for (const { data } of taken) if (data.state === "taken") addOpen(data.title);

  // New entries: first the oldest one of each person, then the second one of each, so nobody holds up the others.
  const people = new Map();
  const held = new Map();
  left = Math.min(left, MAX_TAKEN - taken.filter(({ data }) => data.state === "taken").length);
  let steps = MAX_PER_RUN;
  const waiting = await listOldest("sent", MAX_WAITING_READ);
  for (const entry of fairOrder(waiting)) {
    await attempt(async () => {
      if (steps <= 0) {
        count.waiting += 1;
        return undefined;
      }
      const { uid } = entry.data;
      if (!people.has(uid)) people.set(uid, (await queue.read(`people/${uid}`)) ?? { path: `people/${uid}`, data: {} });
      const person = people.get(uid);
      if (person.data.banned) {
        steps -= 1;
        return refuse(entry, [ANSWERS.banned]);
      }
      if (person.data.number && openOf(person.data.number) >= MAX_OPEN_PULLS) {
        held.set(uid, (held.get(uid) ?? 0) + 1);
        if (held.get(uid) > MAX_HELD) {
          steps -= 1;
          return refuse(entry, [`You have ${MAX_OPEN_PULLS} open contributions and ${MAX_HELD} more are waiting. Send it again when some are done.`]);
        }
        count.waiting += 1;
        // More may wait than were read: this one goes to the end, so that it does not hide them.
        if (waiting.length === MAX_WAITING_READ) {
          steps -= 1;
          await store(entry, { ...entry.data, sent: now });
        }
        return undefined;
      }
      if (left <= 0 || isBusy(entry.data.tried)) {
        count.waiting += 1;
        return undefined;
      }
      steps -= 1;
      return take(entry, person);
    });
  }

  for (const entry of (await queue.list("queue", { where: ["finished", "LESS_THAN", new Date(time - KEEP_MS)], limit: MAX_OLD_READ })).documents) {
    await attempt(() => queue.commit([{ path: entry.path, condition: unchanged(entry) }]));
  }
  log(`Taken ${count.taken}, refused ${count.refused}, with a pull request ${count.pulls}, still waiting ${count.waiting}, failed ${count.failed}.`);
  if (count.failed > 0) throw new Error("Not everything was done; the next run tries it again");

  async function refuse(entry, reasons) {
    await store(entry, { state: "refused", finished: now, reasons });
    count.refused += 1;
  }

  /** Counts a try to check an entry, and gives its person a number, by which the maintainers can name the account. */
  async function startTry(entry, person) {
    const { sent, tries = 0, ...rest } = entry.data;
    const writes = [];
    if (!person.data.number) {
      const last = await queue.read("state/numbers");
      person.data = { ...person.data, number: (last?.data.last ?? 0) + 1, count: 0 };
      writes.push({ path: person.path, data: person.data, condition: person.updateTime ? unchanged(person) : { exists: false } });
      writes.push({ path: "state/numbers", data: { last: person.data.number }, condition: last ? unchanged(last) : { exists: false } });
    }
    try {
      await store(entry, { ...rest, sent: new Date(sent), tried: now, tries: tries + 1 }, writes);
    } catch (error) {
      people.delete(entry.data.uid);
      throw error;
    }
    if (writes.length > 0) people.set(entry.data.uid, await queue.read(person.path));
  }

  async function take(entry, { data: { number } }) {
    const { uid, tries = 0 } = entry.data;
    if (tries >= MAX_TRIES) {
      log(`An entry of contributor ${number} could not be checked and is refused.`);
      await refuse(entry, [ANSWERS.error]);
      return;
    }
    await startTry(entry, people.get(uid));
    let plan;
    try {
      plan = await check(entry.data);
    } catch (error) {
      log(`The check of an entry of contributor ${people.get(uid).data.number} did not finish.`);
      throw error;
    }
    if (plan.problems.length > 0) {
      await refuse(entry, plan.problems);
      return;
    }
    const person = people.get(uid);
    const order = person.data.count + 1;
    const title = contributorTitle(plan, person.data.number, order);
    const data = { state: "taken", taken: now, tried: now, tries: 1, title, body: plan.body, notes: plan.notes, starts: 0 };
    people.delete(uid);
    await store(entry, data, [{ path: person.path, data: { ...person.data, count: order }, condition: unchanged(person) }]);
    left -= 1;
    count.taken += 1;
    addOpen(title);
    await makeIssue(entry);
    await followIssue(entry);
  }

  /** Goes on with an entry that an earlier run has taken. */
  async function advance(entry) {
    const { issue, tries, tried, taken: at, ...rest } = entry.data;
    if (!issue) {
      if (isBusy(tried)) return;
      if (tries >= MAX_TRIES) {
        await refuse(entry, [ANSWERS.error]);
        return;
      }
      await store(entry, { ...rest, taken: new Date(at), tried: now, tries: tries + 1 });
      await makeIssue(entry);
    }
    await followIssue(entry);
  }

  async function makeIssue(entry) {
    const { title, body } = entry.data;
    await storeIssue(entry, (await api("POST", "issues", { title, body })).number);
  }

  /** From here on the text is on GitHub, and the queue needs it no more. */
  async function storeIssue(entry, issue) {
    const { taken: at, title, notes, starts } = entry.data;
    await store(entry, { state: "taken", taken: new Date(at), title, notes, starts, issue });
  }

  /** Starts the workflow for an issue until there is a pull request. */
  async function followIssue(entry) {
    const { taken: at, title, notes, starts, started, issue } = entry.data;
    const finish = (data) => store(entry, { finished: now, issue, notes, ...data });
    const [pull] = await pullsOf(api, { owner, issue });
    if (pull) {
      await finish({ state: "pull", pull: pull.number });
      count.pulls += 1;
      return;
    }
    if (isBusy(started)) return;
    // Before the first start nobody has had a reason to close or delete it.
    const current = started ? await readIssue(api, issue) : { state: "open" };
    if (current?.state !== "open") {
      await finish({ state: "refused", reasons: [current ? ANSWERS.closed : ANSWERS.deleted], issue: current ? issue : undefined });
      return;
    }
    if (starts >= MAX_STARTS) {
      await finish({ state: "refused", reasons: [ANSWERS.error] });
      return;
    }
    await store(entry, { state: "taken", taken: new Date(at), title, notes, issue, starts: starts + 1, started: now });
    await api("POST", `actions/workflows/${WORKFLOW}/dispatches`, { ref: BASE_BRANCH, inputs: { issue: String(issue) } });
  }
}

/** The entries with the first one of each person before the second one of anybody. They come with the oldest first. */
function fairOrder(entries) {
  const counts = new Map();
  const ranked = entries.map((entry) => {
    const rank = counts.get(entry.data.uid) ?? 0;
    counts.set(entry.data.uid, rank + 1);
    return { entry, rank };
  });
  return ranked.sort((a, b) => a.rank - b.rank).map(({ entry }) => entry);
}

/** Bans a contributor or takes the ban back. */
export async function setBan(queue, number, banned) {
  if (!/^[1-9]\d{0,8}$/u.test(number ?? "")) throw new Error("Give the number of the contributor, for example 7");
  const { documents: [person] } = await queue.list("people", { where: ["number", "EQUAL", Number(number)], limit: 1 });
  if (!person) throw new Error("There is no contributor with this number");
  await queue.commit([{ path: person.path, data: { ...person.data, banned }, condition: unchanged(person) }]);
}

async function main() {
  const [step, number] = process.argv.slice(2);
  if (!["take", "ban", "unban"].includes(step)) throw new Error("Usage: node src/queue-worker.mjs take|ban <number>|unban <number>");
  const { FIRESTORE_KEY: text, GITHUB_REPOSITORY_OWNER: owner } = process.env;
  if (!text) {
    console.log("There is no secret FIRESTORE_KEY yet, so nothing is done.");
    return;
  }
  const key = readKey(text);
  if (key.project_id !== FIREBASE.projectId) throw new Error("The key is of another project");
  const queue = openQueue({ projectId: FIREBASE.projectId, token: tokenOf(key) });
  if (step !== "take") {
    await setBan(queue, number, step === "ban");
    return;
  }
  const checker = await startChecker();
  try {
    await runQueue({ queue, api: repositoryApi(), owner, check: checker.check });
  } finally {
    await checker.close();
  }
}

if (isMainThread && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
