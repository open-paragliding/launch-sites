// Chooses the sources that a run of the import workflow asks: without a key all weekly ones, else the one with the key.
// Not asked are a paused source, one whose last import still waits in a pull request, and one that was asked within its
// `minIntervalDays`. A run by hand fails then.
//
// Usage: node src/import-plan.mjs [<key>]     prints the output `sources`, a JSON list of keys

import { appendFile } from "node:fs/promises";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { importPulls, lastRequest, listAll, repositoryApi } from "./github.mjs";
import { listSources } from "./source.mjs";

async function refusal(api, { key, fetch }, { pulls, currentRunId, now }) {
  const [pull] = importPulls(pulls, key);
  if (pull) return `pull request #${pull.number} with its last import is still open`;
  const date = await lastRequest(api, { key, minIntervalDays: fetch.minIntervalDays, currentRunId, now });
  return date && `it was asked on ${date}, and only one request in ${fetch.minIntervalDays} days is allowed`;
}

/** Returns `{ keys, skipped }`: the sources to ask, and why others are left out. */
export async function planImport({ api, sources, key, currentRunId, now = new Date() }) {
  let chosen = sources.filter(({ fetch }) => fetch.schedule === "weekly");
  if (key) {
    const source = sources.find((it) => it.key === key);
    if (!source) throw new Error(`Unknown source: ${JSON.stringify(key)}`);
    if (source.fetch.schedule === "paused") throw new Error(`${key} is paused`);
    chosen = [source];
  }
  const plan = { keys: [], skipped: [] };
  if (chosen.length === 0) return plan;
  const pulls = await listAll(api, "pulls?state=open");
  for (const source of chosen) {
    const reason = await refusal(api, source, { pulls, currentRunId, now });
    if (!reason) plan.keys.push(source.key);
    else if (key) throw new Error(`${key} is not imported: ${reason}`);
    else plan.skipped.push(`${source.key} is not imported: ${reason}`);
  }
  return plan;
}

async function main() {
  const { keys, skipped } = await planImport({
    api: repositoryApi(),
    sources: (await listSources()).map(({ source }) => source),
    key: process.argv[2],
    currentRunId: process.env.GITHUB_RUN_ID,
  });
  for (const line of skipped) console.log(`::notice::${line}`);
  console.log(`To import: ${keys.join(", ") || "nothing"}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `sources=${JSON.stringify(keys)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
