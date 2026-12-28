// Builds the published site: the files of every set under /<format>/<set>/, the reports of the combined sets,
// index.json with the list of sets and a page for people.
//
// Usage: node src/build-site.mjs <output folder>

import { execFileSync } from "node:child_process";
import { cp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildFiles, writeFiles } from "./build.mjs";
import { buildCorrectionReport, buildReports } from "./formats/reports.mjs";
import * as v2 from "./formats/v2.mjs";
import { makeSets, readSources } from "./sets.mjs";
import { formatJson, readSource } from "./source.mjs";

const REPOSITORY_URL = "https://github.com/CloudbasePredictor/launch-sites";
const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The only set of format 1. The apps that read it show the attribution of ParaglidingEarth, so it gets no other data. */
const V1 = {
  id: "pge",
  folder: "sources/paraglidingearth",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0/",
  changes: "Broken letters in some texts are repaired. The sites are arranged in tiles, with an index of the names.",
};

function catalogEntry(set, hasV1) {
  const [first] = set.sources;
  return {
    id: set.id,
    kind: set.kind,
    title: set.title,
    url: set.kind === "source" ? first.url : undefined,
    licence: v2.namesOf(set.licences),
    licenceUrl: set.licences[0].url,
    licences: set.licences,
    attribution: set.sources.map((source) => source.attribution).join(" "),
    attributionShort: set.sources.map((source) => source.attributionShort).join("; "),
    sources: set.sources.map((source) => source.key),
    generatedAt: set.generatedAt,
    siteCount: set.sites.length,
    formats: { ...(hasV1 && { v1: `v1/${set.id}/manifest.json` }), v2: `v2/${set.id}/manifest.json` },
    files: { geojson: `v2/${set.id}/sites.geojson`, csv: `v2/${set.id}/sites.csv` },
  };
}

function licenceTextV1({ dataset, licenceUrl, changes }) {
  return `${dataset.attribution}\n\nSource: ${dataset.url}\nLicence: ${dataset.license}, ${licenceUrl}\nChanges: ${changes}\n`;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
}

function indexPage(entries) {
  const link = (address, text) => `<a href="${escapeHtml(address)}">${text}</a>`;
  const sections = entries.map((entry) => {
    const items = [
      `${link(entry.files.geojson, "GeoJSON")} and ${link(entry.files.csv, "CSV")}: all launches in one file`,
      `${link(entry.formats.v2, "Manifest")}: the list of the tiles with their hashes, for apps`,
      `${link(`v2/${entry.id}/LICENSE.txt`, "Licence")} and ${link(`v2/${entry.id}/NOTICE.txt`, "sources and changes")}`,
    ];
    if (entry.formats.v1) items.push(`${link(entry.formats.v1, "Manifest of format 1")}: the fields as the source has them`);
    if (entry.kind === "combined") items.push(`${link(`reports/${entry.id}/candidates.tsv`, "Launches that may be the same")}`);
    if (entry.url) items.push(link(entry.url, "Website of the source"));
    return `<h2>${escapeHtml(entry.title)}</h2>
<p>${entry.siteCount.toLocaleString("en-US")} launches, changed on ${escapeHtml(entry.generatedAt.slice(0, 10))}, ${escapeHtml(entry.licence)}.</p>
<p>${escapeHtml(entry.attribution)}</p>
<ul>
${items.map((item) => `<li>${item}</li>`).join("\n")}
</ul>`;
  });
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Paragliding launch sites</title>
<style>
:root { color-scheme: light dark; }
body { font: 1rem/1.5 system-ui, sans-serif; max-width: 42rem; margin: 2rem auto; padding: 0 1rem; }
</style>
</head>
<body>
<h1>Paragliding launch sites</h1>
<p>Open data for apps and maps. <a href="index.json">index.json</a> lists the sets below for programs;
the <a href="${REPOSITORY_URL}">repository</a> describes the fields and holds the readable data.</p>
${sections.join("\n")}
</body>
</html>
`;
}

/**
 * Builds all files of the site in memory.
 *
 * @param sets the sets of makeSets
 * @param sources the sources of readSources, for the report about their corrections
 * @param v1 the sets of format 1: the fields of V1, with `dataset` and `sites` of the source folder
 */
export function buildSite({ sets, sources = [], v1 = [], sourceCommit }) {
  const entries = sets.map((set) => catalogEntry(set, v1.some(({ id }) => id === set.id)));
  const folders = new Map();
  for (const set of v1) folders.set(`v1/${set.id}`, new Map([...buildFiles(set), ["LICENSE.txt", licenceTextV1(set)]]));
  for (const set of sets) {
    folders.set(`v2/${set.id}`, v2.buildFiles(set, { sourceCommit }));
    if (set.report) folders.set(`reports/${set.id}`, buildReports(set));
  }
  folders.set("reports/corrections", buildCorrectionReport(sources));
  const pages = new Map([
    ["index.json", formatJson({ catalogVersion: 1, sets: entries })],
    ["index.html", indexPage(entries)],
  ]);
  return { folders, pages };
}

export async function writeSite(outputDir, { folders, pages }) {
  for (const [folder, files] of folders) await writeFiles(path.join(outputDir, folder), files);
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
  const v1 = [{ ...V1, ...(await readSource(path.join(ROOT, V1.folder))) }];
  await writeSite(outputDir, buildSite({ sets, sources: input.sources, v1, sourceCommit: git(ROOT, "rev-parse", "HEAD") }));
  await cp(path.join(ROOT, "site"), outputDir, { recursive: true });
  for (const { id, sites, report } of sets) {
    const details = report
      ? `: ${sites.filter((site) => site.members.length > 1).length} merged, ${report.candidates.length} candidates, ` +
        `${report.conflicts.length} conflicts, ${report.vetoed.length} groups undone by a decision, ` +
        `${report.dropped.length} records are no launch`
      : "";
    console.log(`${id}: ${sites.length} launches${details}`);
  }
  const sum = (countOf) => input.sources.reduce((total, source) => total + countOf(source), 0);
  console.log(`corrections: ${sum(({ corrected }) => corrected)} applied, ${sum(({ outdated }) => outdated.length)} outdated`);
  console.log(`Built the site in ${outputDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
