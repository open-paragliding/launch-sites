// Keeps one open issue for each source that needs a person: an import waits in a pull request, or the source has given
// no data for longer than `staleAfterDays`. The issue is closed when neither is true any more. A paused source needs
// nobody. Everything is read from the sources and from GitHub, so a failed run is made up for by the next one.
//
// Usage: node src/import-issues.mjs

import process from "node:process";
import { pathToFileURL } from "node:url";

import { importPulls, listAll, repositoryApi } from "./github.mjs";
import { listSources } from "./source.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The account behind the token of a workflow. */
const AUTHOR = "github-actions[bot]";

function problemsOf({ source, lastImport }, pulls, now) {
  if (source.fetch.schedule === "paused") return [];
  const problems = importPulls(pulls, source.key).map(
    ({ number }) => `The import in #${number} waits: merge it or close it. Until then the source is not asked again.`,
  );
  const { staleAfterDays } = source.limits;
  if (now - Date.parse(lastImport.dataDate) > staleAfterDays * DAY_MS) {
    const date = lastImport.dataDate.slice(0, 10);
    problems.push(`The source has given no data since ${date}, which is more than ${staleAfterDays} days.`);
  }
  return problems;
}

/** `sources` is the result of `listSources`. Returns what was done, as texts. */
export async function updateIssues({ api, sources, now = new Date() }) {
  const pulls = await listAll(api, "pulls?state=open");
  const issues = await listAll(api, "issues?state=open");
  const done = [];
  for (const entry of sources) {
    const title = `The import of ${entry.source.name} needs attention`;
    const issue = issues.find((it) => it.title === title && it.user.login === AUTHOR && !it.pull_request);
    const body = problemsOf(entry, pulls, now).join("\n\n");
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
  const done = await updateIssues({ api: repositoryApi(), sources: await listSources() });
  console.log(done.join("\n") || "No issue has changed");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
