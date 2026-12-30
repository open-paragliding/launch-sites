// Keeps one open issue for each source that needs a person: an import waits in a pull request, a merged one is not
// published, or the source has given no data for longer than `staleAfterDays`. The issue is closed when none of this is
// true any more. A paused source needs nobody.
//
// What a person should read after an import goes into another issue, one for all sources, see `reportReading`.
//
// Usage: node src/import-issues.mjs

import process from "node:process";
import { pathToFileURL } from "node:url";

import { AUTHOR, importJob, importPulls, listAll, repositoryApi } from "./github.mjs";
import { listSources } from "./source.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The first line of the issue with the texts to read. An issue can hold it elsewhere, in the words of a contributor. */
const READING_MARKER = "<!-- texts to read -->";
const READING_TITLE = "Changed texts to check";
const READING_INTRO =
  "An import has brought texts that a person should read. Correct the marks or renew their hashes in a pull request that " +
  "closes this issue: [how](https://github.com/CloudbasePredictor/launch-sites/blob/master/docs/contributing-data.md#corrections). " +
  "It does not close by itself.";
/** GitHub takes 65,536 signs. */
const MAX_BODY = 60_000;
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
  // Not the one with the texts to read, whatever its title is by now: only people close it.
  const issues = (await listAll(api, "issues?state=open")).filter(({ body }) => !body?.startsWith(READING_MARKER));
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

/** The lines of the list in as many parts as GitHub needs. */
function partsOf(list) {
  const parts = [""];
  for (const line of list.split("\n")) {
    if (parts.at(-1).length + line.length > MAX_BODY) parts.push("");
    parts[parts.length - 1] += `${line}\n`;
  }
  return parts;
}

/**
 * Puts the list of src/reading-list.mjs into the open issue as a comment, or into a new one. `number` is that of the pull
 * request of the import.
 */
export async function reportReading({ api, number, reading }) {
  const issues = await listAll(api, "issues?state=open");
  let issue = issues.find((it) => it.user.login === AUTHOR && !it.pull_request && it.body?.startsWith(READING_MARKER));
  for (const part of partsOf(reading)) {
    const body = `From #${number}:\n\n${part}`;
    if (issue) await api("POST", `issues/${issue.number}/comments`, { body });
    else issue = await api("POST", "issues", { title: READING_TITLE, body: `${READING_MARKER}\n${READING_INTRO}\n\n${body}` });
  }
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
