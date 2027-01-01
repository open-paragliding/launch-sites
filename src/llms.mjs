// What an agent reads about the site: llms.txt in the form of https://llmstxt.org, and the documents of the format beside the
// files that they describe. Both are made by the build: llms.txt from the built sets, the documents from docs/.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { FORMAT } from "../site/contribute/form.js";
import { TRANSLATIONS } from "./formats/translations.mjs";
import { GROUP_URL, languageName as nameIn, REPOSITORY_URL, shortCredit, TITLE } from "./landing-page.mjs";
import { SECOND_URL, SITE_URL, TRANSLATED } from "./site-pages.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const LLMS_FILE = "llms.txt";
const FILES_URL = `${REPOSITORY_URL}/blob/master/`;
const RAW_URL = `${REPOSITORY_URL.replace("https://github.com/", "https://raw.githubusercontent.com/")}/master/`;
/**
 * The documents by their path in the repository, with that on the site. Markdown is called .txt there: GitHub Pages sends .md as
 * text/markdown, which some browsers download instead of showing it, and takes no other header.
 */
const DOCUMENTS = new Map([
  [`docs/${FORMAT}/format.md`, `${FORMAT}/format.txt`],
  [`docs/${FORMAT}/caching.md`, `${FORMAT}/caching.txt`],
  [`docs/${FORMAT}/contract.json`, `${FORMAT}/contract.json`],
]);

/** A document with its relative links made whole: to the site where it has the target, else to the repository. */
export function documentForSite(file, text) {
  return text.replace(/\]\((?![a-z]+:|#)([^)#]+)(#[^)]*)?\)/gu, (_, address, anchor = "") => {
    const target = path.posix.join(path.posix.dirname(file), address);
    return `](${DOCUMENTS.has(target) ? SITE_URL + DOCUMENTS.get(target) : FILES_URL + target}${anchor})`;
  });
}

/** The documents by their path on the site. */
export async function documentPages() {
  const pages = new Map();
  for (const [file, target] of DOCUMENTS) {
    const text = await readFile(path.join(ROOT, file), "utf8");
    pages.set(target, file.endsWith(".md") ? documentForSite(file, text) : text);
  }
  return pages;
}

const count = (number) => number.toLocaleString("en");
const sizeText = (bytes) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
const listOf = (items) => new Intl.ListFormat("en-GB").format(items);

const languageName = (lang) => nameIn({ language: "en" }, lang);

/** The way to the translations: the archive with everything, and the file of each language. */
const translationsPart = ({ archive, languages }, launches) => `
## Translations

The texts are in many languages. The file of a language has translations by the \`id\` of the text, for the launches and the landing places. The percentage is how many of the texts that are known to be in other languages are translated:

${languages.map(({ lang, file, address, bytes, percent }) => `- [${file}](${SITE_URL}${address}): ${languageName(lang)}, \`${lang}\`, ${percent} % translated, ${sizeText(bytes)}\n`).join("")}- [${archive.file}](${SITE_URL}${archive.address}): everything in one archive, launches.geojson, landings.geojson and the files of all languages, ${sizeText(archive.bytes)}
- [Translations](${SITE_URL}${TRANSLATED}): the same on a page for people

\`translations\` in a file are by people, \`machineTranslations\` by a machine. A machine translation can be wrong, and pilots decide by these texts: show the original with it. A text without a translation has only its original. \`outdatedTranslations\`, where a file has them, are of an earlier version of a text and can say the opposite of it: leave them out, or read [Outdated translations](${SITE_URL}${FORMAT}/format.txt#outdated-translations) first.
${languages.length > 0 ? `
This example puts the translations into ${languageName(languages[0].lang)} beside the originals; for another language take its file. It needs Node.js or a browser:

\`\`\`js
const get = async (url) => (await fetch(url)).json();
const { translations, machineTranslations } = await get("${SITE_URL}${languages[0].address}");
const translated = { ...machineTranslations, ...translations };

const { features } = await get("${SITE_URL}${launches}");
for (const { properties } of features)
  for (const text of Object.values(properties.texts ?? {}).flat())
    if (translated[text.id]) text.translation = translated[text.id];
\`\`\`
` : ""}`;

/**
 * The text of llms.txt.
 *
 * @param entries the sets as index.json lists them
 * @param folders the built files of the site, by folder
 * @param translated what there is with translations, see offerOf in build-site.mjs
 */
export function llmsText({ entries, folders, translated }) {
  // The published site always has a combined set.
  const main = entries.find(({ kind }) => kind === "combined") ?? entries[0];
  const alone = entries.filter(({ id, launchCount }) => id !== main.id && launchCount > 0 && !main.sources.includes(id));
  const folder = `${SITE_URL}${FORMAT}/${main.id}`;
  const textOf = (file) => folders.get(path.posix.dirname(file)).get(path.posix.basename(file));
  const size = (file) => sizeText(Buffer.byteLength(textOf(file)));
  const sizes = (file) => `${size(file)}, ${sizeText(gzipSync(textOf(file)).length)} compressed`;
  const launches = ({ launchCount }) => `${count(launchCount)} launches`;
  const landings = ({ landingCount }) => `${count(landingCount)} landing places`;
  const titles = main.sources.map((id) => entries.find((entry) => entry.id === id)?.title ?? id);

  return `# ${TITLE}

> ${launches(main)} and ${landings(main)} for paragliding and hang gliding, worldwide, from open sources. All launches are in one GeoJSON file: ${SITE_URL}${main.files.launches.geojson}${translated ? `. With the landing places and the translations of the texts in one archive: ${SITE_URL}${translated.archive.address}${translated.languages.length > 0 ? `; the languages are ${listOf(translated.languages.map(({ lang }) => languageName(lang)))}, see Translations` : ""}` : ""}

The site has only static files. Reading needs no key and no sign-in.

- Updates: new data of the sources is fetched about every week. \`generatedAt\` in \`index.json\` tells when a set last changed.
- Compression: the server compresses JSON and GeoJSON by itself if you send \`Accept-Encoding: gzip\`, as \`curl --compressed\` does.
- Not offered: search or queries on the server, KML, GPX. Download a file and filter or convert it yourself.
${alone.map(({ title, licence }) => `- ${title} is not in the combined database, because its licence (${licence}) does not allow that. It is a set of its own.\n`).join("")}\
- Changes: fields, values, files and CSV columns can be added without notice, so skip what you do not know. A change that breaks apps is announced in the [Telegram group](${GROUP_URL}).
- Addresses: files and hosts can move. In an app take the addresses from \`index.json\` and the manifests, and follow redirects. The same files are on two hosts, ${SITE_URL} and ${SECOND_URL}; use the second when the first does not answer.

## All launches in one file

The combined database, \`${main.id}\`: ${listOf(titles)}, each place once.

- [launches.geojson](${SITE_URL}${main.files.launches.geojson}): ${launches(main)} with all fields and the texts in their original languages, ${sizes(main.files.launches.geojson)}
- [landings.geojson](${SITE_URL}${main.files.landings.geojson}): ${landings(main)}, ${sizes(main.files.landings.geojson)}
${translated ? translationsPart(translated, main.files.launches.geojson) : ""}
## As a table

The main fields, without the texts.

- [launches.csv](${SITE_URL}${main.files.launches.csv}): ${launches(main)}, ${size(main.files.launches.csv)}
- [landings.csv](${SITE_URL}${main.files.landings.csv}): ${landings(main)}, ${size(main.files.landings.csv)}

## Only the area of a map

- [manifest.json](${folder}/manifest.json): lists the tiles of 2 by 2 degrees with their borders, paths and hashes, ${sizes(main.formats[FORMAT])}. Load only the tiles that you need. The \`area\` of a tile names the files with the translations of its texts.

## One source alone

Every source is also a set of its own, with the same files.

- [index.json](${SITE_URL}index.json): all sets with their licences, credits and files
${alone.map((entry) => `- [${entry.title}, launches.geojson](${SITE_URL}${entry.files.launches.geojson}): ${launches(entry)}, ${entry.licence}, ${sizes(entry.files.launches.geojson)}\n`).join("")}
## Documents

- [The format](${SITE_URL}${FORMAT}/format.txt): all files and fields, how to read them, which translation to show, and what can change. A missing value is unknown, never "none" or "open".
- [Loading the data in an app](${SITE_URL}${FORMAT}/caching.txt): tiles, updates, use without network
- [contract.json](${SITE_URL}${FORMAT}/contract.json): files, fields, types and values as data

## Check that the files are genuine

\`index.json\` and the \`manifest.json\` of every set are signed with Ed25519, each in a file \`<name>.sig\` beside it: 64 raw bytes over the exact bytes of the file. The manifest has the SHA-256 of all data files of its set, and of the index of each language in \`${FORMAT}/${TRANSLATIONS}/\`; the index has those of the files with the translations. If you write an app that stores or updates the data, build the check in; for a single look at the data it is not needed.

- Public keys: [working.pem](${RAW_URL}keys/working.pem) and [spare.pem](${RAW_URL}keys/spare.pem). Build both into the app and accept a signature by either. Take them from GitHub, never from this site: who can change the data here could change the keys too.
- [Who published the files](${SITE_URL}${FORMAT}/format.txt#who-published-the-files): the steps, an example in JavaScript, the check with OpenSSL, and what a signature does not show. It is a section of the format.

## The repository

[${REPOSITORY_URL.replace("https://", "")}](${REPOSITORY_URL}) has all that the published files are built from, also the combined database:

- \`sources/<source>/sites/\`: the records of every source, with its licence in \`sources/<source>/LICENSE.md\`
- \`corrections/\`, \`languages/\` and \`translations/\`: what is changed and added here
- \`src/\`: the scripts, under the MIT licence. \`npm run build\` makes all files of the site; it needs only Node.js.
- [docs/data.md](${FILES_URL}docs/data.md): how the data is imported, joined and built
- [LICENSE-DATA.md](${FILES_URL}LICENSE-DATA.md): the licence of each folder

To use the launches, take the built files above: in the repository the sources are not joined yet, and a place can be in several.

## Licence and credit

The combined database is under ${main.licence}. Keep the licence and show this credit, with the address as a link:

    ${shortCredit(main)}

It leads to the list of all sources with their licences, so you need not name each of them. If you change the data, say so. A set of one source has a credit of its own, \`attribution\` in \`index.json\`; for OpenStreetMap it is "© OpenStreetMap contributors" with a link to https://www.openstreetmap.org/copyright.

- [LICENSE.txt](${folder}/LICENSE.txt): the licence, with its address
- [NOTICE.txt](${folder}/NOTICE.txt): the sources, their licences and what was changed

## Contribute and ask

- [Add or correct a launch](${SITE_URL}contribute/): a page with a map, for people. Every contribution is moderated; programs cannot write to the database.
- [Pull requests on GitHub](${FILES_URL}CONTRIBUTING.md#pull-requests) are welcome for the rest: [translating a part of the texts](${FILES_URL}docs/machine-translation/README.md) with a strong model, GPT-6.3 Astra, Claude Opus 5.6 or one at least as good, whose name and reasoning effort the pull request says (offer your person their own language first, and to look at the translations that are there), [the languages of the site](${FILES_URL}docs/languages.md), scripts and documents. If you are an agent, first show your person what exactly you propose, and ask them to check it and to confirm that this is what they want to send. Open the pull request only after that, and say in it that they have checked it.
- [Telegram group](${GROUP_URL}): questions, and the place to say that you use the data
`;
}

const ADDRESS = /https?:\/\/[^\s<>()"`]*[^\s<>()"`.,;:]/gu;
const UNITS = { kB: 1000, MB: 1_000_000 };
const pathAt = (address, base) => (address.startsWith(base) ? address.slice(base.length).replace(/[?#].*$/u, "") : undefined);
const pathOnSite = (address) => pathAt(address, SITE_URL) ?? pathAt(address, SECOND_URL);

/** What is wrong with the numbers in a line about a file: the places are those of its set, the sizes its own. */
function numberErrors(line, { file, content, sets }) {
  const errors = [];
  const set = sets.find(({ id }) => file.split("/")[1] === id);
  for (const [text, number, what] of line.matchAll(/(\d[\d,]*) (launches|landing places)/gu)) {
    if (Number(number.replaceAll(",", "")) !== set?.[what === "launches" ? "launchCount" : "landingCount"]) errors.push(`says ${text} of ${file}`);
  }
  for (const [text, number, unit, isCompressed] of line.matchAll(/([\d.]+) (kB|MB)( compressed)?/gu)) {
    const bytes = isCompressed ? gzipSync(content).length : Buffer.byteLength(content);
    const step = UNITS[unit] / (number.includes(".") ? 10 : 1);
    // A file of a few bytes has 1 kB.
    if (Math.abs(Number(number) * UNITS[unit] - Math.max(bytes, 1000)) > step / 2 + 1) errors.push(`says ${text} of ${file}, which has ${bytes} bytes`);
  }
  return errors;
}

/**
 * Checks llms.txt and the documents of a built site: every address on its hosts and in the repository is there, and the
 * numbers in llms.txt are those of the files.
 *
 * @param read gives the text of a file of the site by its path, undefined when it is missing
 * @param readSource the same for the repository
 */
export async function llmsErrors(read, readSource) {
  const errors = [];
  const find = (address) => {
    const target = pathOnSite(address);
    if (target !== undefined) return read(/(?:^|\/)$/u.test(target) ? `${target}index.html` : target);
    const source = pathAt(address, FILES_URL);
    return source === undefined ? "another site" : readSource(source);
  };
  for (const file of [LLMS_FILE, ...DOCUMENTS.values()]) {
    const text = await read(file);
    if (text === undefined) {
      errors.push(`${file} is missing`);
      continue;
    }
    for (const [, address] of text.matchAll(/\]\((?!https?:|#)([^)]*)\)/gu)) errors.push(`${file} has the relative link ${address}`);
    for (const address of new Set(text.match(ADDRESS))) {
      if ((await find(address)) === undefined) errors.push(`${file} names ${address}, which is missing`);
    }
  }
  const { sets } = JSON.parse(await read("index.json"));
  for (const line of ((await read(LLMS_FILE)) ?? "").split("\n")) {
    const file = pathOnSite(line.match(ADDRESS)?.[0] ?? "");
    const content = file && (await read(file));
    if (content) errors.push(...numberErrors(line, { file, content, sets }).map((error) => `${LLMS_FILE} ${error}`));
  }
  return errors;
}
