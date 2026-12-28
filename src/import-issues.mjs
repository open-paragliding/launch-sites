// Keeps one open issue for each source that needs a person: an import waits in a pull request, a merged one is not
// published, or the source has given no data for longer than `staleAfterDays`. The issue is closed when none of this is
// true any more. A paused source needs nobody.
//
// Usage: node src/import-issues.mjs

import process from "node:process";
import { pathToFileURL } from "node:url";

import { importJob, importPulls, listAll, repositoryApi } from "./github.mjs";
import { listSources } from "./source.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The account behind the token of a workflow. */
const AUTHOR = "github-actions[bot]";
const NOT_PUBLISHED =
  "The newest data on master is not published: start the workflow publish.yml by hand on master. " +
  "The source is not asked for that.";

/** Whether the last publication succeeded with the newest commit of master. */
async function isMasterPublished(api) {
  const { sha } = await api("GET", "commits/master");
  const { workflow_runs: runs } = await api("GET", "actions/workflows/publish.yml/runs?branch=master&per_page=1");
  return runs[0]?.conclusion === "success" && runs[0].head_sha === sha;
}

function problemsOf({ source, lastImport }, { pulls, isUnpublished, now }) {
  if (source.fetch.schedule === "paused") return [];
  const problems = importPulls(pulls, source.key).map(
    ({ number }) => `The import in #${number} waits: merge it or close it. Until then the source is not asked again.`,
  );
  if (isUnpublished) problems.push(NOT_PUBLISHED);
  const { staleAfterDays } = source.limits;
  if (now - Date.parse(lastImport.dataDate) > staleAfterDays * DAY_MS) {
    const date = lastImport.dataDate.slice(0, 10);
    problems.push(`The source has given no data since ${date}, which is more than ${staleAfterDays} days.`);
  }
  return problems;
}

/** `sources` is the result of `listSources`, `runId` the run of the import workflow. Returns what was done, as texts. */
export async function updateIssues({ api, sources, runId, now = new Date() }) {
  const pulls = await listAll(api, "pulls?state=open");
  const issues = await listAll(api, "issues?state=open");
  const jobs = await listAll(api, `actions/runs/${runId}/jobs?filter=all`, "jobs");
  const isPublished = await isMasterPublished(api);
  const done = [];
  for (const entry of sources) {
    const title = `The import of ${entry.source.name} needs attention`;
    const issue = issues.find((it) => it.title === title && it.user.login === AUTHOR && !it.pull_request);
    // Only the source whose import failed now or before: a failed publication of something else is not its problem.
    const ownJobs = jobs.filter(({ name }) => name === importJob(entry.source.key));
    const hasFailed = ownJobs.some(({ conclusion }) => conclusion !== "success" && conclusion !== "skipped");
    const isUnpublished = !isPublished && (hasFailed || Boolean(issue?.body?.includes(NOT_PUBLISHED)));
    const body = problemsOf(entry, { pulls, isUnpublished, now }).join("\n\n");
    if (body && !issue) {
      const { number } = await api("POST", "issues", { title, body });
      done.push(`Opened #${number} for ${entry.source.key}`);
    } else if (body && issue.body !== body) {
      await api("PATCH", `issues/${issue.number}`, { body });
      done.push(`Updated #${issue.number} for ${entry.source.key}`);
    } else if (!body && issue) {
      await api("PATCH", `issues/${issue.number}`, { state: "closed", state_reason: "completed" });
      done.push(`Closed #${issue.number} for ${entry.source.key}`);
    }
  }
  return done;
}

async function main() {
  const done = await updateIssues({ api: repositoryApi(), sources: await listSources(), runId: process.env.GITHUB_RUN_ID });
  console.log(done.join("\n") || "No issue has changed");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
