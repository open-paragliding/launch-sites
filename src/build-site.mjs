// Builds the published site: the files of every set under /<format>/<set>/, the translations beside them, the reports of the combined sets,
// index.json with the list of sets, the pages for people, and llms.txt with the documents of the format for agents, with the
// static files of site/ beside them.
//
// Usage: node src/build-site.mjs <output folder> [--whole-history]
// Which contributions are merged is read from the history of Git. Without the whole history the page does not show it; with
// --whole-history, as for the published site, the build fails instead.

import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { FORMAT } from "../site/contribute/form.js";
import { writeFiles } from "./build.mjs";
import { RULES } from "./clean.mjs";
import { buildCleaningReport, buildCorrectionReport, buildReports } from "./formats/reports.mjs";
import { buildTranslations, TRANSLATIONS } from "./formats/translations.mjs";
import { buildFiles, KINDS, namesOf } from "./formats/v2.mjs";
import { launchMap } from "./landing-map.mjs";
import { landingPage, MAP_FILE } from "./landing-page.mjs";
import { documentPages, LLMS_FILE, llmsText } from "./llms.mjs";
import { LOG, MERGED_FILE, mergedIn } from "./merged-contributions.mjs";
import { joinTexts, positionNotices } from "./merge.mjs";
import { offeredLanguages } from "./page-texts.mjs";
import { writeVersions } from "./page-versions.mjs";
import { makeSets, readSources } from "./pipeline.mjs";
import { contributePages, LANDING, placePage, TRANSLATED } from "./site-pages.mjs";
import { formatJson } from "./source.mjs";
import { scriptTexts } from "./text-keys.mjs";
import { readTranslations } from "./translations.mjs";
import { translationsPage } from "./translations-page.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function catalogEntry(set) {
  const [first] = set.sources;
  return {
    id: set.id,
    kind: set.kind,
    title: set.title,
    url: set.kind === "source" ? first.url : undefined,
    licence: namesOf(set.licences),
    licenceUrl: set.licences[0].url,
    licences: set.licences,
    attribution: set.sources.map((source) => source.attribution).join(" "),
    attributionShort: set.sources.map((source) => source.attributionShort).join("; "),
    sources: set.sources.map((source) => source.key),
    generatedAt: set.generatedAt,
    launchCount: set.launches.length,
    landingCount: set.landings.length,
    formats: { [FORMAT]: `${FORMAT}/${set.id}/manifest.json` },
    files: Object.fromEntries(
      KINDS.map((kind) => [kind, { geojson: `${FORMAT}/${set.id}/${kind}.geojson`, csv: `${FORMAT}/${set.id}/${kind}.csv` }]),
    ),
  };
}

/** `{ set, archive, languages }`: the archive with everything, and the file of each language with how much is translated. */
function offerOf(set, { fullArchive, translations: listed }, translations) {
  const at = ({ path: file, bytes }) => ({ file, address: `${FORMAT}/${set.id}/${file}`, bytes });
  return { set: set.id, archive: at(fullArchive), languages: listed.map(({ lang, file }) => ({ lang, ...at(file), percent: translations.percentOf(set, lang) })) };
}

/**
 * Builds all files of the site in memory.
 *
 * @param sets the sets of makeSets
 * @param stored the translations of readTranslations
 * @param sources the sources of readSources, for the reports about their cleaning and corrections
 * @param languages the languages of the page beside English, as offeredLanguages gives them
 */
export function buildSite({ sets: separate, stored, sources = [], sourceCommit, languages = {} }) {
  const sets = separate.map(joinTexts);
  const entries = sets.map(catalogEntry);
  const translations = buildTranslations(separate, stored);
  const folders = new Map([[`${FORMAT}/${TRANSLATIONS}`, translations.files]]);
  for (const set of sets) {
    folders.set(`${FORMAT}/${set.id}`, buildFiles(set, { sourceCommit, translations }));
    if (set.report) folders.set(`reports/${set.id}`, buildReports(set));
  }
  folders.set("reports/cleaning", buildCleaningReport(sources));
  folders.set("reports/corrections", buildCorrectionReport(sources));
  // What the pages and llms.txt offer with translations: the archive of the combined database, and each language with its percentage.
  const main = separate.find((set) => set.kind === "combined");
  const translated = main && offerOf(main, JSON.parse(folders.get(`${FORMAT}/${main.id}`).get("manifest.json")), translations);
  const pages = new Map([
    ["index.json", formatJson({ catalogVersion: 1, sets: entries })],
    [LLMS_FILE, llmsText({ entries, folders, translated })],
  ]);
  // The map shows the combined database only: no launch of a source outside it gets into the picture.
  const mapped = sets.find((set) => set.kind === "combined");
  if (mapped) pages.set(MAP_FILE, launchMap(mapped.launches));
  for (const [language, { texts } = {}] of [["en"], ...Object.entries(languages)]) {
    const add = (page, text) => pages.set(`${language === "en" ? "" : `${language}/`}${page}index.html`, placePage(text, { page, language, languages }));
    add(LANDING, landingPage({ entries, sets, folders, translated, hasMap: Boolean(mapped), language, texts }));
    if (translated) add(TRANSLATED, translationsPage({ translated, language, texts }));
  }
  return { folders, pages };
}

/**
 * Copies the static files of the site, subfolders included, to the same paths in the output folder: styles, scripts,
 * pictures and whole pages such as site/contribute/. The built files are written after them and win.
 */
export async function copyStatic(staticDir, outputDir) {
  await cp(staticDir, outputDir, { recursive: true });
}

/** Writes the contribution page in all languages over its copy, and the list of the pages. */
export async function writePages(staticDir, outputDir, languages) {
  const html = await readFile(path.join(staticDir, "contribute/index.html"), "utf8");
  const scriptKeys = (await scriptTexts()).map(({ text }) => text);
  await writeAll(outputDir, contributePages(html, { languages, scriptKeys }));
}

async function writeAll(outputDir, pages) {
  for (const [file, text] of pages) {
    await mkdir(path.dirname(path.join(outputDir, file)), { recursive: true });
    await writeFile(path.join(outputDir, file), text, "utf8");
  }
}

export async function writeSite(outputDir, { folders, pages }) {
  for (const [folder, files] of folders) {
    // Nothing of an earlier build stays.
    await rm(path.join(outputDir, folder), { recursive: true, force: true });
    await writeFiles(path.join(outputDir, folder), files);
  }
  await writeAll(outputDir, pages);
}

const MAX_GIT_BYTES = 200_000_000;

/** The answer of Git; undefined outside a repository. */
function git(root, ...args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: MAX_GIT_BYTES, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}

/**
 * The time of the last commit that changed one of the paths. Undefined when Git cannot tell it: without a repository,
 * without the whole history, or with changes that are not committed.
 */
export function commitTime(root, paths) {
  if (git(root, "rev-parse", "--is-shallow-repository") !== "false") return undefined;
  if (git(root, "status", "--porcelain", "--", ...paths) !== "") return undefined;
  const time = git(root, "log", "-1", "--format=%cI", "--", ...paths);
  return time ? new Date(time).toISOString() : undefined;
}

/** The merged contributions by the number of the contributor, see mergedIn; undefined without the whole history. */
export function mergedContributions(root) {
  if (git(root, "rev-parse", "--is-shallow-repository") !== "false") return undefined;
  const messages = git(root, ...LOG);
  return messages === undefined ? undefined : mergedIn(messages);
}

async function main() {
  const [outputDir, option] = process.argv.slice(2);
  if (!outputDir || ![undefined, "--whole-history"].includes(option)) throw new Error("Usage: node src/build-site.mjs <output folder> [--whole-history]");
  const merged = mergedContributions(ROOT);
  if (!merged) {
    const text = "The whole history of Git is not here, so nobody can tell which contributions are merged.";
    if (option) throw new Error(`${text} Fetch it: git fetch --unshallow`);
    console.warn(`${text} The page is built without them.`);
  }
  const input = await readSources(ROOT);
  const sets = makeSets({ ...input, changedAt: (paths) => commitTime(ROOT, paths) });
  const stored = await readTranslations(ROOT, input.sources);
  await copyStatic(path.join(ROOT, "site"), outputDir);
  const languages = await offeredLanguages();
  await writePages(path.join(ROOT, "site"), outputDir, languages);
  await writeAll(outputDir, await documentPages());
  const site = buildSite({ sets, stored, sources: input.sources, sourceCommit: git(ROOT, "rev-parse", "HEAD"), languages });
  await writeSite(outputDir, site);
  // That of an earlier build does not stay.
  await rm(path.join(outputDir, MERGED_FILE), { force: true });
  if (merged) await writeAll(outputDir, [[MERGED_FILE, formatJson(merged)]]);
  await writeVersions(outputDir);
  for (const { id, report, ...set } of sets) {
    for (const kind of KINDS) {
      const { candidates, conflicts, vetoed } = report?.[kind] ?? {};
      const details = report
        ? `: ${set[kind].filter(({ members }) => members.length > 1).length} merged, ${candidates.length} candidates, ` +
          `${conflicts.length} conflicts, ${vetoed.length} groups undone by a decision`
        : "";
      console.log(`${id}: ${set[kind].length} ${kind}${details}`);
    }
    if (report) console.log(`${id}: ${report.dropped.length} records are neither`);
    for (const notice of positionNotices({ id, report })) console.warn(notice);
  }
  for (const [file, text] of site.folders.get(`${FORMAT}/${TRANSLATIONS}`)) {
    if (!file.endsWith("/index.json")) continue;
    const { lang, files } = JSON.parse(text);
    console.log(`translations into ${lang}: ${files.reduce((total, { count }) => total + count, 0)} in ${files.length} files`);
  }
  const sum = (countOf) => input.sources.reduce((total, source) => total + countOf(source), 0);
  for (const { name } of RULES) {
    console.log(`cleaning: ${name} changed ${sum(({ report }) => report.cleaned.filter(({ rule }) => rule === name).length)} values`);
  }
  console.log(`corrections: ${sum(({ report }) => report.applied)} applied, ${sum(({ report }) => report.outdated.length)} outdated`);
  console.log(`Built the site in ${outputDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
