// Makes the pull request of a contribution, one for each issue, and answers in the issue. It never merges.
//
// Usage: node src/contribution-pull-request.mjs <step>     the steps are the jobs of contribution.yml, each with its rights
//   read      checks the issue of the event, or the one of the input `issue`; the output `outcome` is valid or invalid
//   propose   writes the files, pushes the branch contribution/<issue> and creates or updates the pull request; the output
//             `sha` is its commit. For an issue that is invalid or closed it closes the pull request and deletes the branch
//   check     runs the checks on SHA and reports them on the commit
//   answer    creates or updates the one comment in the issue from ANSWER; without it a job has failed
// The first two give the output `answer`: JSON with the text of the comment, made of our own sentences only.

import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { ACTIONS } from "../site/contribute/form.js";
import { planContribution } from "./contribution.mjs";
import { AUTHOR, listAll, repositoryApi } from "./github.mjs";
import { contributionFile } from "./merged-contributions.mjs";
import { noteOutdated, tryReadSources } from "./outdated.mjs";
import { readSources } from "./pipeline.mjs";
import { BASE_BRANCH, check, pushBranch, ROOT, runGit } from "./pull-request.mjs";
import { readJson } from "./source.mjs";
import { TRANSLATIONS_FOLDER, withTranslations } from "./translations.mjs";

const BRANCH_PREFIX = "contribution/";
export const MAX_OPEN_PULLS = 5;
/** Of one issue, also closed ones; a maintainer can start the workflow for another one. */
const MAX_PULLS = 5;
/** A merge closes the issue as well. After this time GitHub shows it at the pull request. */
const MERGE_MS = 30_000;
/** GitHub takes 65,536 characters in a description. */
const MAX_BODY_LENGTH = 65_500;
const MARKER = "<!-- contribution -->";

export const contributionBranch = (issue) => `${BRANCH_PREFIX}${issue}`;
const sameText = (a, b) => String(a ?? "").replace(/\r\n?/gu, "\n") === String(b ?? "").replace(/\r\n?/gu, "\n");

/** The title of an issue that src/queue-worker.mjs makes for somebody without an account here. No two are the same. */
export const contributorTitle = ({ action, kind }, number, count) =>
  `${ACTIONS[action](kind)} (contributor ${number}, contribution ${count})`;
/** The number of the contributor in the title of such an issue; undefined for the issue of anybody else. */
export const contributorOf = ({ user, title }) =>
  user?.login === AUTHOR ? /\(contributor (\d+), contribution \d+\)$/u.exec(title ?? "")?.[1] : undefined;
/** Whose contribution an issue is. */
export function personOf(issue) {
  const number = contributorOf(issue);
  return number ? `contributor ${number}` : issue.user?.id;
}

/** The pull requests from a branch of this repository, not from a fork that uses the same name. */
const ownPulls = (pulls) => pulls.filter(({ head, base }) => head.repo?.id === base.repo.id);
const listOf = (texts) => texts.map((text) => `- ${text}`).join("\n");

/** `closed` is the number of the pull request that was closed because of the problems. */
export function problemsAnswer(problems, closed) {
  const state = closed ? `#${closed} is closed until then.` : "Until then nothing changes.";
  return `Please edit the issue:\n\n${listOf(problems)}\n\n${state} The checks run again after each edit.`;
}

const CLOSED_COMMENT =
  "The issue is closed or not valid any more, for example because a consent was taken back, so this change must not be merged. " +
  "The issue can bring it back when it is open and valid again.";

const FAILED_ANSWER =
  "The pull request could not be made or updated because of an error on our side. Edit the issue to try again.";

/** The text of the comment: the output of an earlier job, or without one the sentence for a job that failed. */
export const answerText = (output) => (output ? JSON.parse(output) : FAILED_ANSWER);

/** An issue; null when it is deleted or in another repository now. */
export async function readIssue(api, number) {
  try {
    return await api("GET", `issues/${number}`);
  } catch (error) {
    if (error.status === 404 || error.status === 410) return null;
    throw error;
  }
}

/**
 * Whether the issue is open and still has the text of the event. If not, the run of the newer edit does the work; an old
 * run that is repeated must not bring back an old text.
 */
async function isCurrent(api, { number, body }) {
  const current = await readIssue(api, number);
  return current?.state === "open" && sameText(current.body, body);
}

/** How many contributions of each person are open. The issue behind a pull request tells whose it is. */
export async function openPullsByPerson(api) {
  const numbers = ownPulls(await listAll(api, "pulls?state=open"))
    .map(({ head }) => new RegExp(`^${BRANCH_PREFIX}(\\d+)$`, "u").exec(head.ref)?.[1])
    .filter(Boolean);
  const counts = new Map();
  // Most of these issues are open: one list instead of a request for each.
  const issues = numbers.length > 1 ? new Map((await listAll(api, "issues?state=open")).map((issue) => [String(issue.number), issue])) : new Map();
  for (const number of numbers) {
    const issue = issues.get(number) ?? (await readIssue(api, number));
    if (issue) counts.set(personOf(issue), (counts.get(personOf(issue)) ?? 0) + 1);
  }
  return counts;
}

/** All pull requests of an issue, also closed ones. */
export async function pullsOf(api, { owner, issue }) {
  return ownPulls(await listAll(api, `pulls?state=all&head=${encodeURIComponent(`${owner}:${contributionBranch(issue)}`)}`));
}

/** Takes back the approvals of earlier commits: nobody has seen the new one. */
async function dismissApprovals(api, { number, sha }) {
  for (const review of await listAll(api, `pulls/${number}/reviews`)) {
    if (review.state !== "APPROVED" || review.commit_id === sha) continue;
    const message = "The issue was edited after this approval.";
    await api("PUT", `pulls/${number}/reviews/${review.id}/dismissals`, { message, event: "DISMISS" });
  }
}

/** Whether withdrawContribution has closed a pull request, not a person. */
async function isWithdrawn(api, { number, state, merged_at: merged }) {
  return state === "closed" && !merged && (await readIssue(api, number))?.closed_by?.login === AUTHOR;
}

/**
 * Closes the pull request of an issue that is closed or not valid any more, and deletes its branch with everything on it, like
 * an edit replaces it. What is merged stays as it is. `problemsOf` gives the problems of a text. Returns `{ answer }`.
 */
export async function withdrawContribution({ api, owner, issue, problemsOf, wait = sleep }) {
  // The issue as it is now counts: null when it is open and valid, no problems when it is closed.
  const problemsNow = async () => {
    const current = await readIssue(api, issue.number);
    if (current?.state !== "open") return [];
    const problems = problemsOf(current.body);
    return problems.length > 0 ? problems : null;
  };
  const answerFor = (problems, closed) => (problems.length > 0 ? { answer: problemsAnswer(problems, closed) } : {});

  let problems = await problemsNow();
  if (!problems) return {};
  const pulls = await pullsOf(api, { owner, issue: issue.number });
  const pull = pulls.find(({ state }) => state === "open") ?? pulls[0];
  if (pull?.state === "open") {
    if (problems.length === 0) {
      await wait(MERGE_MS);
      problems = await problemsNow();
      if (!problems || (await api("GET", `pulls/${pull.number}`)).state !== "open") return {};
    }
    const { merged_at: merged } = await api("PATCH", `pulls/${pull.number}`, { state: "closed" });
    if (merged) return {};
    await api("POST", `issues/${pull.number}/comments`, { body: CLOSED_COMMENT });
  } else if (!pull || !(await isWithdrawn(api, pull))) {
    return answerFor(problems);
  }
  // One that was closed here before can still have its branch, when the run stopped in between.
  try {
    await api("DELETE", `git/refs/heads/${contributionBranch(issue.number)}`);
  } catch (error) {
    // GitHub answers 422 when the branch is not there.
    if (error.status !== 404 && error.status !== 422) throw error;
  }
  return answerFor(problems, pull.number);
}

/**
 * Creates or updates the pull request of an issue. `issue` is that of the event, `plan` the result of planContribution,
 * `write` writes its files, `recordTranslations` then records the translations that they make outdated and gives the text about them,
 * in a given length. `isManual` says that a maintainer has started it. Returns `{ sha, answer }`; without `sha` nothing
 * has changed.
 */
export async function proposeContribution({ api, git = runGit, write = writePlan, recordTranslations = async () => "", owner, issue, plan, isManual = false }) {
  if (!(await isCurrent(api, issue))) return {};

  const branch = contributionBranch(issue.number);
  const pulls = await pullsOf(api, { owner, issue: issue.number });
  let pull = pulls.find(({ state }) => state === "open");
  if (!pull && pulls.length > 0 && !(await isWithdrawn(api, pulls[0]))) {
    const { number } = pulls[0];
    return { answer: `The pull request of this issue, #${number}, is closed. For another change open a new issue.` };
  }
  if (!pull && pulls.length >= MAX_PULLS && !isManual) {
    const text = `This issue has had ${pulls.length} pull requests, and no more are made from it by edits. A maintainer can start the workflow for it.`;
    return { answer: text };
  }
  if (pull?.auto_merge) {
    // Its next commit would be merged without a look at it.
    return { answer: `#${pull.number} is about to be merged as it is. For another change open a new issue.` };
  }
  if (!pull && ((await openPullsByPerson(api)).get(personOf(issue)) ?? 0) >= MAX_OPEN_PULLS) {
    const text = `You have ${MAX_OPEN_PULLS} open contributions, and more are not possible. Edit this issue when one of them is done.`;
    return { answer: text };
  }

  await write(plan.files);
  const paths = [...plan.files.keys()];
  const contributor = contributorOf(issue);
  // With a translation the pull request alone is enough to read.
  const summary = contributor && plan.action === "translate" ? `${plan.summary}\nSent by contributor ${contributor}.\n` : plan.summary;
  if (contributor) {
    // The file alone would make a pull request of a contribution that changes nothing.
    if ((await git("status", "--porcelain", "--", ...paths)) === "") throw new Error("The contribution changes nothing");
    const file = contributionFile({ issue: issue.number, contributor: Number(contributor), action: plan.action, kind: plan.kind });
    await write(file);
    paths.push(...file.keys());
  }
  const outdated = await recordTranslations(MAX_BODY_LENGTH - summary.length);
  if (outdated) paths.push(TRANSLATIONS_FOLDER);
  const sha = await pushBranch(git, { branch, paths, message: plan.title });
  const content = { title: plan.title, body: outdated ? `${summary}\n${outdated}\n` : summary };
  if (pull) await api("PATCH", `pulls/${pull.number}`, content);
  else pull = await api("POST", "pulls", { ...content, head: branch, base: BASE_BRANCH });
  await dismissApprovals(api, { number: pull.number, sha });
  const notes = plan.notes.length > 0 ? `\n\n${listOf(plan.notes)}` : "";
  return { sha, answer: `Thank you. #${pull.number} has your data and waits for moderation.${notes}` };
}

/** Writes the text into the one comment of the workflow in an issue. */
export async function answerIssue({ api, issue, text }) {
  if (!(await isCurrent(api, issue))) return;
  const { number } = issue;
  const body = `${MARKER}\n${text}`;
  const comments = await listAll(api, `issues/${number}/comments`);
  const comment = comments.find((it) => it.user?.login === AUTHOR && it.body?.startsWith(MARKER));
  if (!comment) await api("POST", `issues/${number}/comments`, { body });
  else if (comment.body !== body) await api("PATCH", `issues/comments/${comment.id}`, { body });
}

async function writePlan(files) {
  for (const [name, text] of files) {
    const file = path.join(ROOT, name);
    if (text === null) {
      await rm(file, { force: true });
      continue;
    }
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
  }
}

async function writeOutputs(outputs) {
  const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`);
  console.log(lines.join(""));
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, lines.join(""));
}

/** The issue of the event, or the one whose number the workflow was started with. */
async function issueOf({ issue, inputs }) {
  if (issue) return issue;
  if (!/^[1-9]\d{0,9}$/u.test(inputs?.issue ?? "")) throw new Error("The input is not the number of an issue");
  const found = await repositoryApi()("GET", `issues/${inputs.issue}`);
  if (found.state !== "open" || found.pull_request) throw new Error("This is not an open issue");
  return found;
}

async function main() {
  const [step] = process.argv.slice(2);
  const event = await readJson(process.env.GITHUB_EVENT_PATH);
  const issue = await issueOf(event);
  const input = ["read", "propose"].includes(step) ? await withTranslations(ROOT, await readSources(ROOT)) : null;
  const planOf = (body) => planContribution({ body, issue: issue.number, input });
  const owner = process.env.GITHUB_REPOSITORY_OWNER;
  const steps = {
    async read() {
      if (issue.state !== "open") {
        await writeOutputs({ outcome: "closed" });
        return;
      }
      const { problems } = planOf(issue.body);
      if (problems.length === 0) await writeOutputs({ outcome: "valid" });
      else await writeOutputs({ outcome: "invalid", answer: JSON.stringify(problemsAnswer(problems)) });
    },
    async propose() {
      const plan = planOf(issue.body);
      const recordTranslations = async (room) => noteOutdated(ROOT, String(issue.number), input, await tryReadSources(ROOT), room);
      const { sha = "", answer } =
        issue.state !== "open" || plan.problems.length > 0
          ? await withdrawContribution({ api: repositoryApi(), owner, issue, problemsOf: (body) => planOf(body).problems })
          : await proposeContribution({ api: repositoryApi(), recordTranslations, owner, issue, plan, isManual: !event.issue });
      await writeOutputs({ sha, answer: answer === undefined ? "" : JSON.stringify(answer) });
    },
    async check() {
      const { SHA: sha } = process.env;
      const branch = contributionBranch(issue.number);
      if (!(await check(repositoryApi(), { branch, sha, wait: sleep }))) throw new Error("The checks failed");
    },
    async answer() {
      await answerIssue({ api: repositoryApi(), issue, text: answerText(process.env.ANSWER) });
    },
  };
  if (!Object.hasOwn(steps, step)) throw new Error("Usage: node src/contribution-pull-request.mjs read|propose|check|answer");
  await steps[step]();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
