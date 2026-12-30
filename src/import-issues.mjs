// Keeps one open issue for each source that needs a person: an import waits in a pull request, a merged one is not
// published, or the source has given no data for longer than `staleAfterDays`. The issue is closed when none of this is
// true any more. A paused source needs nobody.
//
// What a person should read after an import goes into one issue for all sources, or into a comment on it while it is open.
// It is taken from the pull requests of this run. Only people close it.
//
// Usage: node src/import-issues.mjs

import process from "node:process";
import { pathToFileURL } from "node:url";

import { AUTHOR, importJob, importPulls, listAll, repositoryApi } from "./github.mjs";
import { readingListIn } from "./reading-list.mjs";
import { listSources } from "./source.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const READING_TITLE = "Changed texts to check";
const READING_INTRO =
  "An import has brought texts that a person should read. Correct the marks or renew their hashes in a pull request that " +
  "closes this issue: [how](https://github.com/CloudbasePredictor/launch-sites/blob/master/docs/contributing-data.md#corrections). " +
  "It does not close by itself.";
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

/**
 * Opens the issue with what the imports of this run have brought to read, or comments on the open one. Each pull request
 * is named in a line of its own, so a repeated run finds it there. Returns what was done, as texts.
 */
export async function reportReading({ api, runId }) {
  const { created_at: since } = await api("GET", `actions/runs/${runId}`);
  const isOwn = ({ user }) => user.login === AUTHOR;
  // The list has pull requests too. What names one of this run has changed since then as well.
  const recent = (await listAll(api, `issues?state=all&since=${since}`)).filter(isOwn);
  const imports = recent
    .filter(({ pull_request: isPull, created_at: created }) => isPull && Date.parse(created) >= Date.parse(since))
    .map(({ number, body }) => ({ line: `From #${number}:`, list: readingListIn(body) }))
    .filter(({ list }) => list);
  if (imports.length === 0) return [];

  const isReading = ({ title, pull_request: isPull }) => title === READING_TITLE && !isPull;
  const known = [];
  for (const { number, body } of recent.filter(isReading)) {
    const comments = await listAll(api, `issues/${number}/comments?since=${since}`);
    known.push(body, ...comments.filter(isOwn).map((comment) => comment.body));
  }
  const lines = new Set(known.flatMap((text) => (text ?? "").split(/\r?\n/u)));
  let open = (await listAll(api, "issues?state=open")).find((issue) => isOwn(issue) && isReading(issue));
  const done = [];
  for (const { line, list } of imports.filter((it) => !lines.has(it.line)).reverse()) {
    if (open) {
      await api("POST", `issues/${open.number}/comments`, { body: `${line}\n\n${list}` });
      done.push(`Commented on #${open.number}`);
    } else {
      open = await api("POST", "issues", { title: READING_TITLE, body: `${READING_INTRO}\n\n${line}\n\n${list}` });
      done.push(`Opened #${open.number} with texts to read`);
    }
  }
  return done;
}

async function main() {
  const [api, runId] = [repositoryApi(), process.env.GITHUB_RUN_ID];
  // First what must not be missed.
  const done = [...(await reportReading({ api, runId })), ...(await updateIssues({ api, sources: await listSources(), runId }))];
  console.log(done.join("\n") || "No issue has changed");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
