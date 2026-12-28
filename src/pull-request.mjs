// What the scripts that make pull requests in a workflow share: the push of a branch and its checks.
//
// What the token of a workflow does starts no other workflow, except by workflow_dispatch. GitHub does not count the
// checks of a run started like that for a required check, so its results are reported again as commit statuses with the
// names of the jobs: https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { AUTHOR, listAll } from "./github.mjs";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const BASE_BRANCH = "master";
export const POLL_MS = 15_000;
const CHECK_WORKFLOW = "check.yml";
const MAX_POLLS = 60;
const AUTHOR_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";

export async function runGit(...args) {
  const { stdout } = await promisify(execFile)("git", args, { cwd: ROOT });
  return stdout.trim();
}

/** Commits the paths on a new branch and pushes it. Returns the commit. A branch of an earlier try is replaced. */
export async function pushBranch(git, { branch, paths, message }) {
  await git("switch", "--create", branch);
  await git("add", "--all", "--", ...paths);
  await git("-c", `user.name=${AUTHOR}`, "-c", `user.email=${AUTHOR_EMAIL}`, "commit", "--quiet", "--message", message);
  // gh gives git the token from the environment, so it is in no file.
  const credentials = ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"];
  await git(...credentials, "push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`);
  return git("rev-parse", "HEAD");
}

/** Starts a workflow on a branch and waits for its end. Returns the finished run. */
export async function runWorkflow(api, { workflow, branch, wait }) {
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
export async function check(api, { branch, sha, wait }) {
  const run = await runWorkflow(api, { workflow: CHECK_WORKFLOW, branch, wait });
  if (run.head_sha !== sha) throw new Error(`The checks ran on ${run.head_sha}, not on ${sha}`);
  for (const job of await listAll(api, `actions/runs/${run.id}/jobs`, "jobs")) {
    const state = job.conclusion === "success" ? "success" : "failure";
    await api("POST", `statuses/${sha}`, { state, context: job.name, target_url: job.html_url });
  }
  return run.conclusion === "success";
}
