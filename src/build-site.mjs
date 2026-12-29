// Builds the published site: the files of every set under /<format>/<set>/, the reports of the combined sets,
// index.json with the list of sets and a page for people, with the static files of site/ beside them.
//
// Usage: node src/build-site.mjs <output folder>

import { execFileSync } from "node:child_process";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { FORMAT } from "../site/contribute/form.js";
import { buildFiles as buildSnapshot, writeFiles } from "./build.mjs";
import { RULES } from "./clean.mjs";
import { buildCleaningReport, buildCorrectionReport, buildReports } from "./formats/reports.mjs";
import { buildFiles, KINDS, namesOf } from "./formats/v2.mjs";
import { launchMap } from "./landing-map.mjs";
import { landingPage, MAP_FILE } from "./landing-page.mjs";
import { positionNotices } from "./merge.mjs";
import { makeSets, readSources } from "./pipeline.mjs";
import { formatJson, readSource } from "./source.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The old snapshot for Cloudbase Predictor. Nothing leads to it, and it gets no data of other sources. */
const SNAPSHOT = {
  folder: "sources/paraglidingearth",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0/",
  changes: "Broken letters in some texts are repaired. The sites are arranged in tiles, with an index of the names.",
};
export const SNAPSHOT_FOLDER = "v1/pge";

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

function snapshotLicence({ dataset, licenceUrl, changes }) {
  return `${dataset.attribution}\n\nSource: ${dataset.url}\nLicence: ${dataset.license}, ${licenceUrl}\nChanges: ${changes}\n`;
}

/**
 * Builds all files of the site in memory.
 *
 * @param sets the sets of makeSets
 * @param sources the sources of readSources, for the reports about their cleaning and corrections
 * @param snapshot the fields of SNAPSHOT, with `dataset` and `sites` of the source folder
 */
export function buildSite({ sets, sources = [], snapshot, sourceCommit }) {
  const entries = sets.map(catalogEntry);
  const folders = new Map();
  if (snapshot) folders.set(SNAPSHOT_FOLDER, new Map([...buildSnapshot(snapshot), ["LICENSE.txt", snapshotLicence(snapshot)]]));
  for (const set of sets) {
    folders.set(`${FORMAT}/${set.id}`, buildFiles(set, { sourceCommit }));
    if (set.report) folders.set(`reports/${set.id}`, buildReports(set));
  }
  folders.set("reports/cleaning", buildCleaningReport(sources));
  folders.set("reports/corrections", buildCorrectionReport(sources));
  const pages = new Map([
    ["index.json", formatJson({ catalogVersion: 1, sets: entries })],
  ]);
  // The map shows the combined database only: no launch of a source outside it gets into the picture.
  const mapped = sets.find((set) => set.kind === "combined");
  if (mapped) pages.set(MAP_FILE, launchMap(mapped.launches));
  pages.set("index.html", landingPage({ entries, sets, folders, hasMap: Boolean(mapped) }));
  return { folders, pages };
}

/**
 * Copies the static files of the site, subfolders included, to the same paths in the output folder: styles, scripts,
 * pictures and whole pages such as site/contribute/. The built files are written after them and win.
 */
export async function copyStatic(staticDir, outputDir) {
  await cp(staticDir, outputDir, { recursive: true });
}

export async function writeSite(outputDir, { folders, pages }) {
  for (const [folder, files] of folders) {
    // Nothing of an earlier build stays.
    await rm(path.join(outputDir, folder), { recursive: true, force: true });
    await writeFiles(path.join(outputDir, folder), files);
  }
  await mkdir(outputDir, { recursive: true });
  for (const [file, text] of pages) await writeFile(path.join(outputDir, file), text, "utf8");
}

/** The answer of Git; undefined outside a repository. */
function git(root, ...args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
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

async function main() {
  const [outputDir] = process.argv.slice(2);
  if (!outputDir) throw new Error("Usage: node src/build-site.mjs <output folder>");
  const input = await readSources(ROOT);
  const sets = makeSets({ ...input, changedAt: (paths) => commitTime(ROOT, paths) });
  const snapshot = { ...SNAPSHOT, ...(await readSource(path.join(ROOT, SNAPSHOT.folder))) };
  await copyStatic(path.join(ROOT, "site"), outputDir);
  await writeSite(outputDir, buildSite({ sets, sources: input.sources, snapshot, sourceCommit: git(ROOT, "rev-parse", "HEAD") }));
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
  const sum = (countOf) => input.sources.reduce((total, source) => total + countOf(source), 0);
  for (const { name } of RULES) {
    console.log(`cleaning: ${name} changed ${sum(({ report }) => report.cleaned.filter(({ rule }) => rule === name).length)} values`);
  }
  console.log(`corrections: ${sum(({ report }) => report.applied)} applied, ${sum(({ report }) => report.outdated.length)} outdated`);
  console.log(`Built the site in ${outputDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
