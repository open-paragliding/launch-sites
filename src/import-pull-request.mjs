// Turns the files that src/import.mjs has written into a pull request, has them checked, and merges and publishes them
// when they are within the limits.
//
// Usage: node src/import-pull-request.mjs <key> <outcome> <file with the summary>
//
// What the token of a workflow does starts no other workflow, except by workflow_dispatch. GitHub does not count the
// checks of a run started like that for a required check, so its results are reported again as commit statuses with the
// names of the jobs: https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { importBranch, listAll, repositoryApi } from "./github.mjs";
import { loadAdapter, readJson, SOURCE_FILE, SOURCES_DIR } from "./source.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASE_BRANCH = "master";
const CHECK_WORKFLOW = "check.yml";
const PUBLISH_WORKFLOW = "publish.yml";
const POLL_MS = 15_000;
const MAX_POLLS = 60;
const MERGE_ATTEMPTS = 4;
/** The account behind the token of a workflow. */
const AUTHOR = "github-actions[bot]";
const AUTHOR_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";

async function runGit(...args) {
  const { stdout } = await promisify(execFile)("git", args, { cwd: ROOT });
  return stdout.trim();
}

/** Commits the source folder on a new branch and pushes it. Returns the commit. A branch of an earlier try is replaced. */
async function pushBranch(git, { branch, folder, title }) {
  await git("switch", "--create", branch);
  await git("add", "--all", "--", `sources/${folder}`);
  await git("-c", `user.name=${AUTHOR}`, "-c", `user.email=${AUTHOR_EMAIL}`, "commit", "--quiet", "--message", title);
  // gh gives git the token from the environment, so it is in no file.
  const credentials = ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"];
  await git(...credentials, "push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`);
  return git("rev-parse", "HEAD");
}

/** Starts a workflow on a branch and waits for its end. Returns the finished run. */
async function runWorkflow(api, { workflow, branch, wait }) {
  const { workflow_run_id: id } = await api("POST", `actions/workflows/${workflow}/dispatches`, { ref: branch });
  let run = await api("GET", `actions/runs/${id}`);
  for (let poll = 0; run.status !== "completed"; poll += 1) {
    if (poll === MAX_POLLS) throw new Error(`${workflow} did not finish in time: ${run.html_url}`);
    await wait(POLL_MS);
    run = await api("GET", `actions/runs/${id}`);
  }
  return run;
}

/** Runs the checks on the branch and reports the result of each job on the commit. Returns whether all succeeded. */
async function check(api, { branch, sha, wait }) {
  const run = await runWorkflow(api, { workflow: CHECK_WORKFLOW, branch, wait });
  if (run.head_sha !== sha) throw new Error(`The checks ran on ${run.head_sha}, not on ${sha}`);
  for (const job of await listAll(api, `actions/runs/${run.id}/jobs`, "jobs")) {
    const state = job.conclusion === "success" ? "success" : "failure";
    await api("POST", `statuses/${sha}`, { state, context: job.name, target_url: job.html_url });
  }
  return run.conclusion === "success";
}

async function merge(api, { number, sha, title, wait }) {
  const body = { merge_method: "squash", sha, commit_title: `${title} (#${number})`, commit_message: "" };
  for (let attempt = 1; ; attempt += 1) {
    try {
      await api("PUT", `pulls/${number}/merge`, body);
      return;
    } catch (error) {
      // GitHub may need a moment to see the new statuses.
      if (error.status !== 405 || attempt === MERGE_ATTEMPTS) throw error;
      await wait(POLL_MS);
    }
  }
}

/**
 * Returns what became of the pull request, as a text. Throws when the checks or the publication fail, or when GitHub
 * refuses something.
 */
export async function proposeImport({ api, git = runGit, wait = sleep, key, folder, name, outcome, summary, now = new Date() }) {
  if (!["within-limits", "outside-limits"].includes(outcome)) throw new Error(`Nothing to propose after ${outcome}`);
  const branch = importBranch(key, now);
  const title = `Update the data of ${name}`;
  const sha = await pushBranch(git, { branch, folder, title });
  const pull = await api("POST", "pulls", { title, head: branch, base: BASE_BRANCH, body: summary });
  if (!(await check(api, { branch, sha, wait }))) throw new Error(`The checks failed, ${pull.html_url} stays open`);
  if (outcome === "outside-limits") return `${pull.html_url} waits for a person`;

  await merge(api, { number: pull.number, sha, title, wait });
  const publication = await runWorkflow(api, { workflow: PUBLISH_WORKFLOW, branch: BASE_BRANCH, wait });
  try {
    await api("DELETE", `git/refs/heads/${branch}`);
  } catch (error) {
    // The repository may delete merged branches by itself.
    if (error.status !== 404 && error.status !== 422) throw error;
  }
  if (publication.conclusion !== "success") {
    throw new Error(
      `${pull.html_url} is merged, but its publication failed: ${publication.html_url}. ` +
        `Start ${PUBLISH_WORKFLOW} by hand on ${BASE_BRANCH}; the source is not asked for that.`,
    );
  }
  return `${pull.html_url} is merged and published`;
}

async function main() {
  const [key, outcome, summaryFile] = process.argv.slice(2);
  if (!summaryFile) throw new Error("Usage: node src/import-pull-request.mjs <key> <outcome> <file with the summary>");
  const { folder } = await loadAdapter(key);
  const { name } = await readJson(path.join(SOURCES_DIR, folder, SOURCE_FILE));
  const summary = await readFile(summaryFile, "utf8");
  console.log(await proposeImport({ api: repositoryApi(), key, folder, name, outcome, summary }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
