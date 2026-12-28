// The REST API of GitHub with the token of a workflow, and what the scripts of the workflows share about it.

import process from "node:process";

/** With this version the start of a workflow returns the number of its run. */
const API_VERSION = "2026-03-10";
/** The account behind the token of a workflow. */
export const AUTHOR = "github-actions[bot]";
const PAGE_SIZE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Returns `api(method, path, body)` for paths below the repository; it gives the parsed answer or throws. */
export function repositoryApi({ GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN } = process.env, fetch = globalThis.fetch) {
  return async (method, path, body) => {
    const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${GH_TOKEN}`,
        "X-GitHub-Api-Version": API_VERSION,
      },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      throw Object.assign(new Error(`${method} ${path}: HTTP ${response.status} ${text}`), { status: response.status });
    }
    return text === "" ? null : JSON.parse(text);
  };
}

/** All items of a list; `field` holds them when the answer is an object. */
export async function listAll(api, path, field) {
  const items = [];
  for (let page = 1; ; page += 1) {
    const answer = await api("GET", `${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE_SIZE}&page=${page}`);
    const found = field ? answer[field] : answer;
    items.push(...found);
    if (found.length < PAGE_SIZE) return items;
  }
}

/** The name of the job in import.yml that asks a source. */
export const importJob = (key) => `Import ${key}`;

export const importBranch = (key, date) => `import/${key}/${date.toISOString().slice(0, 10)}`;

/** The open pull requests that the import has made for a source. A fork can use the same name for a branch. */
export function importPulls(pulls, key) {
  return pulls.filter(({ head, base }) => head.repo?.id === base.repo.id && head.ref.startsWith(`import/${key}/`));
}

/** When the import workflow last asked a source within its `minIntervalDays`, or null. Reads the runs of the workflow. */
export async function lastRequest(api, { key, minIntervalDays, currentRunId, now }) {
  // Half a day less: GitHub starts a scheduled run at any time within some hours.
  const since = new Date(now - (minIntervalDays - 0.5) * DAY_MS).toISOString();
  const runs = await listAll(api, `actions/workflows/import.yml/runs?created=${encodeURIComponent(`>=${since}`)}`, "workflow_runs");
  for (const run of runs) {
    if (String(run.id) === String(currentRunId)) continue;
    // Of all attempts: a job that is skipped in a later one hides the request of the first.
    const jobs = await listAll(api, `actions/runs/${run.id}/jobs?filter=all`, "jobs");
    if (jobs.some(({ name, conclusion }) => name === importJob(key) && conclusion !== "skipped")) return run.created_at;
  }
  return null;
}
