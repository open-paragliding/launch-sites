// Checks the folders of the sources: source.json, import.json, the fields of every site by the adapter of the source,
// unique ids, the right file, the order of the sites and the canonical formatting. Without a folder also corrections/,
// languages/, translations/, contributions/, the decisions about duplicates and the minimum numbers in sets.json; readSources stops at contact data in a text.
//
// Usage: node src/check-data.mjs [--published] [<source folder> ...]     without a folder all in sources/; with --published, for what
//          is merged already, a translation by a person that has lost its text is a warning: it must not stop the publication

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { checkContributed } from "./contributed.mjs";
import { CORRECTIONS_FOLDER, changedTextsOf, correctionsFileErrors } from "./corrections.mjs";
import { count, day, fieldErrors, filledText, isObject, matches, optional, text, timestamp, valueErrors } from "./fields.mjs";
import { LANGUAGE_FILES, needlessMarks } from "./languages.mjs";
import { checkContributions, CONTRIBUTIONS_FOLDER } from "./merged-contributions.mjs";
import { positionNotices } from "./merge.mjs";
import { sourceOf } from "./model.mjs";
import { checkOutdated } from "./outdated.mjs";
import { makeSets, readSources } from "./pipeline.mjs";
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
import { checkTextFiles } from "./text-files.mjs";
import { checkTranslations, chooseTranslations, languageFolders, TRANSLATIONS_FOLDER } from "./translations.mjs";

const MAX_PRINTED_ERRORS = 50;

const webAddress = matches(/^https:\/\/\S+$/u);
const positiveCount = (value) => count(value) && value > 0;

const SOURCE_FIELDS = {
  key: text,
  name: filledText,
  url: webAddress,
  grants: (value) => Array.isArray(value) && value.length > 0,
  attribution: filledText,
  fetch: isObject,
  limits: isObject,
};
const GRANT_FIELDS = { licence: filledText, scope: filledText };
const FETCH_FIELDS = {
  schedule: (value) => value === "weekly" || value === "paused",
  minIntervalDays: positiveCount,
  attempts: positiveCount,
  timeoutSeconds: positiveCount,
};
const LIMIT_FIELDS = { launches: isObject, landings: isObject, maxOtherChanged: count, staleAfterDays: positiveCount };
/** The limits of the launches and those of the landing places. */
const KIND_LIMIT_FIELDS = {
  min: count,
  maxRemoved: count,
  maxAdded: count,
  maxChanged: count,
  maxMovedOver1Km: count,
};
const hasNumbers = (value) => fieldErrors(value, { count, added: count, changed: count, removed: count }).length === 0;
const IMPORT_FIELDS = {
  dataDate: timestamp,
  recordCount: count,
  launches: hasNumbers,
  landings: hasNumbers,
  changedTexts: optional((value) => Array.isArray(value) && value.length > 0 && value.every(text)),
};
const DATASET_FIELDS = {
  name: filledText,
  url: webAddress,
  license: filledText,
  attribution: filledText,
  generatedAt: timestamp,
};

/** Checks the content of source.json. */
export function sourceErrors(source, adapter) {
  const errors = valueErrors(source, SOURCE_FIELDS);
  if (errors.length > 0) return errors;
  if (source.key !== adapter.key) errors.push(`has the key ${source.key}, but the adapter has ${adapter.key}`);
  for (const grant of source.grants) errors.push(...valueErrors(grant, GRANT_FIELDS).map((error) => `grant ${error}`));
  errors.push(...valueErrors(source.fetch, FETCH_FIELDS).map((error) => `fetch ${error}`));
  errors.push(...valueErrors(source.limits, LIMIT_FIELDS).map((error) => `limits ${error}`));
  for (const kind of ["launches", "landings"]) {
    errors.push(...valueErrors(source.limits[kind], KIND_LIMIT_FIELDS).map((error) => `limits of ${kind} ${error}`));
  }
  return errors;
}

/** An import below the minimum of the build would pass its limits and then stop the build, without a word to a person. */
export function minimumErrors(config, sources) {
  return config.sources.flatMap(({ key, minLaunches, minLandings }) => {
    const { limits } = sources.find((source) => source.key === key);
    return Object.entries({ launches: minLaunches, landings: minLandings })
      .filter(([kind, minimum]) => limits[kind].min < minimum)
      .map(([kind, minimum]) => `${key}: the import accepts ${limits[kind].min} ${kind}, the build only ${minimum}`);
  });
}

/** Checks a stored site by itself. */
export function recordErrors(record, adapter) {
  if (!isObject(record)) return ["is not an object"];
  const errors = adapter.checkRecord(record);
  if (errors.length > 0) return errors;
  // The ids go into pull requests, the file names into paths.
  if (!matches(/^[\w.-]+$/u)(record.id)) errors.push("has an id with other signs than letters, digits, _ . -");
  if (!matches(/^[\w-]+\.json$/u)(adapter.fileOf(record))) errors.push("has no valid file name");
  const { latitude, longitude } = adapter.position(record);
  if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) errors.push("has no valid position");
  return errors;
}

/** Checks the folder of a source. Returns `{ errors, siteCount, fileCount }`. */
export async function checkData(dir, adapter) {
  const errors = [];

  /** Checks the formatting of a file and returns its content; undefined when it is not JSON. */
  function parse(file, bytes) {
    try {
      const value = JSON.parse(bytes.toString("utf8"));
      // The bytes, not the texts: decoding hides invalid UTF-8.
      if (!Buffer.from(formatJson(value)).equals(bytes)) errors.push(`${file} is not in the canonical formatting`);
      return value;
    } catch {
      // The message of the parser shows a part of the file, which can be a contact.
      errors.push(`${file} is not valid JSON`);
      return undefined;
    }
  }

  /** Reads a file beside sites/ and checks it with `errorsOf`. */
  async function readMetadata(file, errorsOf, { isOptional = false } = {}) {
    try {
      const value = parse(file, await readFile(path.join(dir, file)));
      if (value !== undefined) errors.push(...errorsOf(value).map((error) => `${file} ${error}`));
      return value;
    } catch (error) {
      if (!isMissing(error)) throw error;
      if (!isOptional) errors.push(`${file} is missing`);
      return undefined;
    }
  }

  await readMetadata(SOURCE_FILE, (value) => sourceErrors(value, adapter));
  const lastImport = isImported(adapter)
    ? await readMetadata(IMPORT_FILE, (value) => fieldErrors(value, IMPORT_FIELDS))
    : undefined;
  const dataset = await readMetadata(DATASET_FILE, (value) => fieldErrors(value, DATASET_FIELDS), { isOptional: true });
  if (path.basename(dir) !== adapter.folder) errors.push(`the folder of ${adapter.key} is ${adapter.folder}`);

  const fileById = new Map();
  const files = await readSiteFiles(dir, null);
  for (const [name, bytes] of files) {
    const file = `${SITES_FOLDER}/${name}`;
    const sites = parse(file, bytes);
    if (sites === undefined) continue;
    if (!Array.isArray(sites) || sites.length === 0) {
      errors.push(`${file} is not a list of sites`);
      continue;
    }
    let previous = null;
    sites.forEach((site, index) => {
      const label = `${file}: site ${site?.id ?? `at position ${index + 1}`}`;
      errors.push(...recordErrors(site, adapter).map((error) => `${label} ${error}`));
      if (!isObject(site)) return;
      if (adapter.fileOf(site) !== name) errors.push(`${label} belongs in ${adapter.fileOf(site)}`);
      if (fileById.has(site.id)) errors.push(`${label} is also in ${fileById.get(site.id)}`);
      else fileById.set(site.id, file);
      if (previous !== null && compareIds(previous, site.id) > 0) errors.push(`${label} is not in the order of the ids`);
      previous = site.id;
    });
  }
  if (files.size === 0 && isImported(adapter)) errors.push(`${SITES_FOLDER}/ has no files`);
  if (lastImport && lastImport.recordCount !== fileById.size) {
    errors.push(`${IMPORT_FILE} says ${lastImport.recordCount} records, but there are ${fileById.size}`);
  }
  if (lastImport && dataset && lastImport.dataDate !== dataset.generatedAt) {
    errors.push(`${IMPORT_FILE} and ${DATASET_FILE} have different dates`);
  }
  return { errors, siteCount: fileById.size, fileCount: files.size };
}

/** Checks the files in corrections/. `keys` are the keys of the sources. */
export async function checkCorrections(dir, keys) {
  const errors = [];
  for (const name of (await readdir(dir)).sort()) {
    if (name === "LICENSE.md") continue;
    const key = keys.find((it) => name === `${it}.json`);
    const found = key ? correctionsFileErrors(await readFile(path.join(dir, name), "utf8"), key) : ["is not of a source"];
    errors.push(...found.map((error) => `${name} ${error}`));
  }
  return errors;
}

/**
 * An import may change the text of a correction, and then names the place in import.json. Any other difference comes from
 * a change of our own, such as a cleaning rule: nobody would know that the text is to be read again, or a mark would end.
 */
export function textHashErrors(sources) {
  return sources.flatMap(({ originals, corrections, changedTexts }) =>
    changedTextsOf(originals, corrections)
      .filter((name) => !changedTexts.includes(name))
      .map((name) => `${name} has other texts than the \`textHash\` of its correction`),
  );
}

const DECISION = { date: day, note: filledText };

/** Checks matching/decisions.json. `keys` are the keys of the sources. A record that is missing is no error. */
export function decisionErrors(decisions, keys) {
  const isIds = (value) => Array.isArray(value) && value.length > 1 && value.every((id) => typeof id === "string" && keys.includes(sourceOf({ id })));
  return decisions.flatMap((decision, index) => {
    const fields = isObject(decision) && Object.hasOwn(decision, "same")
      ? { same: isIds, position: optional((id) => isIds(decision.same) && decision.same.includes(id)), ...DECISION }
      : { different: isIds, ...DECISION };
    return fieldErrors(decision, fields).map((error) => `decision ${index + 1} ${error}`);
  });
}

/** Prints the errors of a folder, or that it is fine. */
function printResult(name, errors, details = "") {
  if (errors.length === 0) {
    console.log(`${name} is fine${details}`);
    return;
  }
  console.error(`${name} has ${errors.length} errors:`);
  for (const error of errors.slice(0, MAX_PRINTED_ERRORS)) console.error(`  - ${error}`);
  process.exitCode = 1;
}

async function main() {
  const isPublished = process.argv.includes("--published");
  const args = process.argv.slice(2).filter((arg) => arg !== "--published");
  const dirs = args.length > 0 ? args : (await readdir(SOURCES_DIR)).sort().map((name) => path.join(SOURCES_DIR, name));
  const sources = [];
  for (const dir of dirs) {
    const name = path.relative("", dir);
    const source = await readJson(path.join(dir, SOURCE_FILE));
    const adapter = await loadAdapter(source.key);
    const { errors, siteCount, fileCount } = await checkData(path.resolve(dir), adapter);
    sources.push(source);
    printResult(name, errors, `: ${siteCount} sites in ${fileCount} files`);
  }
  if (args.length > 0) return;
  const root = path.join(SOURCES_DIR, "..");
  const keys = sources.map(({ key }) => key);
  printResult(CORRECTIONS_FOLDER, await checkCorrections(path.join(root, CORRECTIONS_FOLDER), keys));
  printResult(LANGUAGE_FILES.folder, await checkTextFiles(root, LANGUAGE_FILES, keys));
  printResult(TRANSLATIONS_FOLDER, await checkTranslations(root, keys));
  printResult(CONTRIBUTIONS_FOLDER, await checkContributions(root));
  printResult("sets.json", minimumErrors(await readJson(path.join(root, "sets.json")), sources));
  if (process.exitCode) return;
  const input = await readSources(root);
  const hashErrors = textHashErrors(input.sources);
  printResult("textHash in corrections", hashErrors);
  if (hashErrors.length > 0) {
    console.error("When our own rules have changed the texts: node src/renew-text-hashes.mjs. Else read them again, see docs/contributing-data.md");
  }
  const errors = decisionErrors(input.decisions, keys);
  printResult("matching/decisions.json", errors);
  // Only notices: an import or a contribution can cause them.
  for (const notice of needlessMarks(input.sources, input.languages)) console.warn(`  - ${LANGUAGE_FILES.folder}/${notice}`);
  if (errors.length > 0) return;
  const sets = makeSets(input);
  for (const notice of sets.flatMap(positionNotices)) console.warn(`  - ${notice}`);
  const contributedErrors = [];
  const outdatedErrors = [];
  for (const lang of await languageFolders(root)) {
    const { wanted } = chooseTranslations(sets, lang, { machine: new Map(), people: new Map() });
    const { errors: found, notices } = await checkContributed(root, lang, wanted);
    contributedErrors.push(...found);
    for (const notice of notices) console.warn(`  - ${notice}`);
    if (found.length > 0) continue;
    const { errors: unrecorded, machineCount } = await checkOutdated(root, lang, input);
    outdatedErrors.push(...unrecorded);
    if (machineCount > 0) console.warn(`  - ${lang}: ${machineCount} machine translations are outdated, and their new texts wait for a language or a translation`);
  }
  printResult("contributed translations", contributedErrors);
  // GitHub shows these lines at the run.
  if (isPublished && outdatedErrors.length > 0) for (const error of outdatedErrors) console.log(`::warning::${error}`);
  else printResult("outdated translations", outdatedErrors);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
