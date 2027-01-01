// Imports a source: downloads its answer, checks it, compares it with the stored sites and writes sites/ and
// import.json, for ParaglidingEarth also the date in dataset.json. It removes the corrections that the source has taken
// over from corrections/<key>.json. When it does not tell the language of such a text, the one that a person has told goes
// into languages/<key>.json. The translations whose text has changed are recorded, see src/outdated.mjs.
//
// Usage: node src/import.mjs <key> [--from <file with a raw answer>] [--summary <file for a Markdown summary>]
//          [--reading <file for the list of what a person should read>]
//
// The outcome is printed, and in a workflow it is the output `outcome`:
//   no-change       nothing is written
//   within-limits   the files are written
//   outside-limits  the files are written, but a person has to look at them
//   unreachable     the source gave no answer, nothing is written; exit code 3
// Any other failure has the exit code 1. The files are written after all checks, so an answer that fails one changes
// nothing; only a failure during the writing itself can leave a part of the files changed.
//
// `dataDate` is a day on which the source had exactly the stored data. When it answers with the same data again, the
// stored date stays, so there is no commit every week. Only once that date is older than half of `staleAfterDays`, the
// new one alone is written. So while the source answers, the date stays younger than `staleAfterDays`.

import { appendFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

import { recordErrors, sourceErrors } from "./check-data.mjs";
import { cleanSites } from "./clean.mjs";
import { changedTextsOf, readCorrections, splitTaken, writeCorrections } from "./corrections.mjs";
import { LANGUAGE_FILES } from "./languages.mjs";
import { compareObjects, KINDS, limitReasons, objectsOf, otherChanges, otherReasons } from "./limits.mjs";
import { noteOutdated } from "./outdated.mjs";
import { readSources } from "./pipeline.mjs";
import { readingList } from "./reading-list.mjs";
import {
  compareIds,
  DATASET_FILE,
  formatJson,
  IMPORT_FILE,
  isImported,
  isMissing,
  loadAdapter,
  readJson,
  readSiteFiles,
  SITES_FOLDER,
  SOURCE_FILE,
  SOURCES_DIR,
} from "./source.mjs";
import { putEntries } from "./text-files.mjs";
import { missingLanguagesIn } from "./update-languages.mjs";
import { missingTranslationsIn } from "./update-translations.mjs";

const USER_AGENT = "open-paragliding/launch-sites (+https://github.com/open-paragliding/launch-sites)";
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 60_000;
const UNREACHABLE_EXIT_CODE = 3;
const MAX_LISTED_ERRORS = 50;
const MAX_LISTED_IDS = 30;

async function readJsonIfExists(file) {
  try {
    return await readJson(file);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** The answer of the source, or `{ error }` when it gives none. */
async function downloadAnswer(adapter, { attempts, timeoutSeconds }, fetch) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return { raw: await adapter.download({ fetch, userAgent: USER_AGENT, timeoutMs: timeoutSeconds * 1000 }) };
    } catch (error) {
      if (attempt >= attempts) return { error };
      await sleep(RETRY_DELAY_MS);
    }
  }
}

/** The files of sites/ as texts by their names. Throws when a site fails a check. */
function siteFiles(records, adapter) {
  if (records.length === 0) throw new Error("The answer has no sites");
  const errors = [];
  const ids = new Set();
  for (const record of records) {
    const label = `site ${JSON.stringify(record?.id)}`;
    errors.push(...recordErrors(record, adapter).map((error) => `${label} ${error}`));
    if (ids.has(record?.id)) errors.push(`${label} is there twice`);
    ids.add(record?.id);
  }
  if (errors.length > 0) {
    const listed = errors.slice(0, MAX_LISTED_ERRORS).map((error) => `\n  - ${error}`);
    throw new Error(`The answer has ${errors.length} errors:${listed.join("")}`);
  }
  const sitesByFile = new Map();
  for (const record of records) {
    const file = adapter.fileOf(record);
    if (!sitesByFile.has(file)) sitesByFile.set(file, []);
    sitesByFile.get(file).push(record);
  }
  const sorted = [...sitesByFile].map(([file, sites]) => [file, formatJson(sites.sort((a, b) => compareIds(a.id, b.id)))]);
  return new Map(sorted);
}

/** What readSources gives; undefined when it fails: the checks of the pull request find that, and it stops no import. */
const readInput = (root) => readSources(root).catch(() => undefined);

/** The ids of the texts of all sources that wait for a language and for an English translation. A failure stops no import. */
async function waitingTexts(root, input) {
  try {
    const lists = { languages: missingLanguagesIn(input), translations: await missingTranslationsIn(root, "en", input) };
    return Object.fromEntries(Object.entries(lists).map(([name, texts]) => [name, texts.map(({ id }) => id)]));
  } catch {
    return undefined;
  }
}

/** Says how many texts wait after the import, and how many of them did not before. */
function waitingText(before, after) {
  if (!before || !after) return "The texts without a language or a translation could not be counted.";
  const countOf = (name) => `${after[name].length}, ${after[name].filter((id) => !before[name].includes(id)).length} of them new`;
  return `Texts of all sources without a known language: ${countOf("languages")}\n\nTexts of all sources without their English translation: ${countOf("translations")}`;
}

function summaryOf({ source, dataDate, recordCount, comparisons, others, reasons, taken, outdated, waiting }) {
  // Without the key of the source: all ids are of this one.
  const listOf = (ids) => {
    const listed = ids.slice(0, MAX_LISTED_IDS).map((id) => id.slice(id.indexOf(":") + 1));
    return `${listed.join(", ")}${ids.length > MAX_LISTED_IDS ? ` and ${ids.length - MAX_LISTED_IDS} more` : ""}`;
  };
  const row = (label, ids) => `| ${label} | ${ids.length} | ${listOf(ids)} |`;
  const more = [
    ...(taken.length > 0
      ? [`Corrections removed, because the source has their value now: ${taken.length} (${listOf(taken.map(({ id, field }) => `${id} ${field}`))})`]
      : []),
    ...(outdated ? [outdated] : []),
    ...(waiting ? [waiting] : []),
  ];
  const verdict =
    reasons.length === 0
      ? "The changes are within the limits of `source.json`."
      : `**The changes need a look by a person:**\n\n${reasons.map((reason) => `- ${reason}`).join("\n")}`;
  const counts = Object.entries(comparisons).map(([kind, { count }]) => `${count} ${KINDS[kind]}`);
  const tables = Object.entries(comparisons).map(
    ([kind, comparison]) => `| ${KINDS[kind][0].toUpperCase()}${KINDS[kind].slice(1)} | Count | Ids |
|---|---|---|
${row("Added", comparison.added)}
${row("Removed", comparison.removed)}
${row("Changed", comparison.changed)}
${row("Moved more than 1 km", comparison.movedOver1Km)}
${row("Moved more than 5 km", comparison.movedOver5Km)}
`,
  );
  return `Data of ${source.name}, fetched on ${dataDate.slice(0, 10)}: ${counts.join(" and ")} in ${recordCount} records.

${verdict}

${tables.join("\n")}
Records with other changes, which touch none of them: ${others.length}
${more.map((text) => `\n${text}\n`).join("")}`;
}

async function writeImport(dir, { files, stored, lastImport, dataset }) {
  await mkdir(path.join(dir, SITES_FOLDER), { recursive: true });
  for (const [name, text] of files) {
    if (stored.get(name) !== text) await writeFile(path.join(dir, SITES_FOLDER, name), text, "utf8");
  }
  for (const name of stored.keys()) if (!files.has(name)) await rm(path.join(dir, SITES_FOLDER, name));
  await writeFile(path.join(dir, IMPORT_FILE), formatJson(lastImport), "utf8");
  if (dataset) await writeFile(path.join(dir, DATASET_FILE), formatJson({ ...dataset, generatedAt: lastImport.dataDate }));
}

/**
 * Imports the source in the folder `dir`. `answer` is a raw answer that was saved before, as `{ raw, date }`; without
 * it the source is asked, unless it is paused. `root` is the repository, for its corrections, its translations and the numbers of the
 * texts that wait; without it there are none. import.json names the places whose texts are no longer those that a correction was
 * read in, for src/check-data.mjs. Returns `{ outcome, reasons, summary, reading }`, for an unreachable source
 * `{ outcome, error }`.
 */
export async function importSource({ root, dir, adapter, answer, fetch = globalThis.fetch, now = new Date() }) {
  if (!isImported(adapter)) throw new Error(`${adapter.key} is written by people: it cannot be imported`);
  const source = await readJson(path.join(dir, SOURCE_FILE));
  const errors = sourceErrors(source, adapter);
  if (errors.length > 0) throw new Error(`${SOURCE_FILE} ${errors.join("; ")}`);
  if (!answer && source.fetch.schedule === "paused") throw new Error(`${source.name} is paused: it must not be asked`);

  const { raw, error } = answer ?? (await downloadAnswer(adapter, source.fetch, fetch));
  if (error) return { outcome: "unreachable", error };

  const records = adapter.parse(raw);
  const files = siteFiles(records, adapter);
  const stored = await readSiteFiles(dir);
  const previousImport = await readJsonIfExists(path.join(dir, IMPORT_FILE));
  const date = answer?.date ?? now;
  const storedAge = previousImport ? date - Date.parse(previousImport.dataDate) : Infinity;
  if (storedAge < 0) throw new Error("The answer is older than the stored data");

  // A correction that the source has taken over can wait for the next change: it does nothing until then.
  const isSame = files.size === stored.size && [...files].every(([name, text]) => stored.get(name) === text);
  if (isSame && storedAge <= (source.limits.staleAfterDays / 2) * DAY_MS) {
    return { outcome: "no-change", reasons: [], summary: `${source.name} has no changes.\n` };
  }

  const storedRecords = [...stored.values()].flatMap((text) => JSON.parse(text));
  const [before, after] = [storedRecords, records].map((list) => objectsOf(list, adapter));
  const comparisons = Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, compareObjects(before[kind], after[kind])]));
  const reasons = Object.entries(comparisons).flatMap(([kind, comparison]) =>
    limitReasons(kind, comparison, source.limits[kind]),
  );
  const others = otherChanges(storedRecords, records, adapter);
  reasons.push(...otherReasons(others, source.limits));
  if (!previousImport || stored.size === 0) reasons.unshift("the first import of this source");

  const dataDate = date.toISOString();
  const numbersOf = ({ count, added, changed, removed }) => ({
    count,
    added: added.length,
    changed: changed.length,
    removed: removed.length,
  });
  const [cleanBefore, cleanAfter] = [before, after].map(cleanSites);
  const corrections = root ? await readCorrections(root, adapter.key) : [];
  const { kept, taken, languages } = splitTaken(cleanAfter, corrections, adapter.key);
  const changedTexts = changedTextsOf(cleanAfter, kept);
  const lastImport = {
    dataDate,
    recordCount: records.length,
    ...Object.fromEntries(Object.entries(comparisons).map(([kind, comparison]) => [kind, numbersOf(comparison)])),
    ...(changedTexts.length > 0 && { changedTexts }),
  };
  const inputBefore = root && (await readInput(root));
  const waitingBefore = root && (await waitingTexts(root, inputBefore));
  if (Object.keys(languages).length > 0) await putEntries(root, LANGUAGE_FILES, adapter.key, languages);
  await writeImport(dir, { files, stored, lastImport, dataset: await readJsonIfExists(path.join(dir, DATASET_FILE)) });
  if (taken.length > 0) await writeCorrections(root, adapter.key, kept);
  const inputAfter = root && (await readInput(root));
  return {
    outcome: reasons.length === 0 ? "within-limits" : "outside-limits",
    reasons,
    summary: summaryOf({
      source,
      dataDate,
      recordCount: records.length,
      comparisons,
      others,
      reasons,
      taken,
      outdated: root && (await noteOutdated(root, inputBefore, inputAfter)),
      waiting: root && waitingText(waitingBefore, await waitingTexts(root, inputAfter)),
    }),
    reading: readingList(cleanBefore, cleanAfter, corrections, adapter.key, previousImport?.changedTexts),
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { from: { type: "string" }, summary: { type: "string" }, reading: { type: "string" } },
  });
  if (positionals.length !== 1) throw new Error("Usage: node src/import.mjs <key> [--from <file>] [--summary <file>] [--reading <file>]");
  const adapter = await loadAdapter(positionals[0]);
  // The answer is as old as its file.
  const answer = values.from && { raw: await readFile(values.from, "utf8"), date: (await stat(values.from)).mtime };

  const root = path.join(SOURCES_DIR, "..");
  const { outcome, summary, reading = "", error } = await importSource({ root, dir: path.join(SOURCES_DIR, adapter.folder), adapter, answer });
  console.log(`${adapter.key}: ${outcome}`);
  if (error) {
    console.error(`The source gave no answer: ${[error.message, error.cause?.message].filter(Boolean).join(", ")}`);
    process.exitCode = UNREACHABLE_EXIT_CODE;
  } else {
    console.log(summary);
    if (values.summary) await writeFile(values.summary, summary, "utf8");
    if (values.reading) await writeFile(values.reading, reading, "utf8");
  }
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `outcome=${outcome}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    // The message of the JSON parser shows a part of the answer, which can be a contact.
    console.error(error instanceof SyntaxError ? "The answer is not valid JSON" : error.message);
    process.exitCode = 1;
  });
}
