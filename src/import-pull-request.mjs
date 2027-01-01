// Turns the files that src/import.mjs has written into a pull request, has them checked, and merges and publishes them
// when they are within the limits.
//
// What a person should read goes into an issue before the merge. When that fails, the pull request is closed, so that
// nobody merges it unread: the next import brings the same changes and their list again.
//
// Usage: node src/import-pull-request.mjs <key> <outcome> <file with the summary> <file with the list to read>

import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { CORRECTIONS_FOLDER } from "./corrections.mjs";
import { importBranch, repositoryApi } from "./github.mjs";
import { reportReading } from "./import-issues.mjs";
import { LANGUAGE_FILES } from "./languages.mjs";
import { readSources } from "./pipeline.mjs";
import { BASE_BRANCH, check, POLL_MS, pushBranch, runGit, runWorkflow } from "./pull-request.mjs";
import { loadAdapter, readJson, SOURCE_FILE, SOURCES_DIR } from "./source.mjs";
import { TRANSLATIONS_FOLDER } from "./translations.mjs";

const PUBLISH_WORKFLOW = "publish.yml";
const MERGE_ATTEMPTS = 4;
/** For the case that even the closing fails. */
const READING_NOTE =
  "**It has texts that a person should read.** They are in the issue “Changed texts to check”, under the number of this " +
  "pull request. When they are not there, close it: the next import brings them again.";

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
export async function proposeImport({ api, git = runGit, wait = sleep, key, folder, name, outcome, summary, reading = "", now = new Date() }) {
  if (!["within-limits", "outside-limits"].includes(outcome)) throw new Error(`Nothing to propose after ${outcome}`);
  const branch = importBranch(key, now);
  const title = `Update the data of ${name}`;
  // The import removes the corrections that the source has taken over, perhaps with their file, and keeps their languages. It records outdated translations.
  const sha = await pushBranch(git, { branch, paths: [`sources/${folder}`, CORRECTIONS_FOLDER, LANGUAGE_FILES.folder, TRANSLATIONS_FOLDER], message: title });
  const pull = await api("POST", "pulls", { title, head: branch, base: BASE_BRANCH, body: reading ? `${summary}\n${READING_NOTE}\n` : summary });
  if (reading) {
    try {
      await reportReading({ api, number: pull.number, reading });
    } catch (error) {
      await api("PATCH", `pulls/${pull.number}`, { state: "closed" });
      throw new Error(`${pull.html_url} is closed, because the issue with its texts to read failed: ${error.message}`, { cause: error });
    }
  }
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

/**
 * The corrections that do not hold with the new data, for the description of the pull request; empty without one. Those
 * whose text has changed are in the issue of the import that changed it.
 */
export function outdatedText(sources) {
  const outdated = sources.flatMap(({ report }) => report.outdated).filter(({ isTextChange }) => !isTextChange);
  if (outdated.length === 0) return "";
  const lines = outdated.map(({ id, field, state, issue }) => `- ${id} ${field}: ${state}${issue ? `, issue ${issue}` : ""}`);
  return `\n**Contributions that do not hold any more.** They need a person.\n\n${lines.join("\n")}\n`;
}

async function main() {
  const [key, outcome, summaryFile, readingFile] = process.argv.slice(2);
  if (!readingFile) throw new Error("Usage: node src/import-pull-request.mjs <key> <outcome> <file with the summary> <file with the list to read>");
  const { folder } = await loadAdapter(key);
  const { name } = await readJson(path.join(SOURCES_DIR, folder, SOURCE_FILE));
  // Data that cannot be read is found by the checks of the pull request.
  const outdated = await readSources(".").then(({ sources }) => outdatedText(sources), () => "");
  const summary = (await readFile(summaryFile, "utf8")) + outdated;
  const reading = await readFile(readingFile, "utf8");
  console.log(await proposeImport({ api: repositoryApi(), key, folder, name, outcome, summary, reading }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
