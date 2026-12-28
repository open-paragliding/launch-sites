// Builds the published site: the files of every set under /<format>/<set>/, index.json with the list of sets and a page
// for people.
//
// Usage: node src/build-site.mjs <output folder>

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildFiles, writeFiles } from "./build.mjs";
import { formatJson, readSource } from "./source.mjs";

const REPOSITORY_URL = "https://github.com/CloudbasePredictor/launch-sites";
const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The published sets. An id is part of the addresses, so it never changes. */
const SETS = [
  {
    id: "pge",
    folder: "sources/paraglidingearth",
    licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0/",
    changes: "Broken letters in some texts are repaired. The sites are arranged in tiles, with an index of the names.",
  },
];

function catalogEntry({ id, licenceUrl, dataset, sites }) {
  return {
    id,
    title: dataset.name,
    url: dataset.url,
    licence: dataset.license,
    licenceUrl,
    attribution: dataset.attribution,
    generatedAt: dataset.generatedAt,
    siteCount: sites.length,
    formats: { v1: `v1/${id}/manifest.json` },
  };
}

function licenceText({ dataset, licenceUrl, changes }) {
  return `${dataset.attribution}\n\nSource: ${dataset.url}\nLicence: ${dataset.license}, ${licenceUrl}\nChanges: ${changes}\n`;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
}

function indexPage(entries) {
  const sections = entries.map(
    (entry) => `<h2>${escapeHtml(entry.title)}</h2>
<p>${entry.siteCount.toLocaleString("en-US")} launch sites, data of ${escapeHtml(entry.generatedAt.slice(0, 10))}.</p>
<p>${escapeHtml(entry.attribution)}</p>
<ul>
<li><a href="${escapeHtml(entry.formats.v1)}">Manifest</a>: the list of the tiles with their hashes</li>
<li><a href="v1/${escapeHtml(entry.id)}/names.tsv">Names</a>: every site with its position and name</li>
<li><a href="v1/${escapeHtml(entry.id)}/LICENSE.txt">Licence and changes</a></li>
<li><a href="${escapeHtml(entry.url)}">Website of the source</a></li>
</ul>`,
  );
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

/** Builds all files of the site in memory. `sets` holds the entries of SETS, each with its `dataset` and `sites`. */
export function buildSite(sets) {
  const entries = sets.map(catalogEntry);
  const folders = new Map(
    sets.map((set) => [`v1/${set.id}`, new Map([...buildFiles(set), ["LICENSE.txt", licenceText(set)]])]),
  );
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

async function main() {
  const [outputDir] = process.argv.slice(2);
  if (!outputDir) throw new Error("Usage: node src/build-site.mjs <output folder>");
  const sets = await Promise.all(SETS.map(async (set) => ({ ...set, ...(await readSource(path.join(ROOT, set.folder))) })));
  await writeSite(outputDir, buildSite(sets));
  console.log(`Built ${sets.map((set) => `${set.id} with ${set.sites.length} sites`).join(", ")} in ${outputDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
