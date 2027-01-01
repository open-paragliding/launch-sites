// The page for people at the root of the published site, and what translations-page.mjs shares with it. Every number, name,
// licence and address of a set comes from the built sets; the styles, the script and the pictures are the static files of
// site/. The page is written in one language: `say` has the functions of i18n.js for it, with numbers and lists in its form.

import { FORMAT } from "../site/contribute/form.js";
import { translator } from "../site/contribute/i18n.js";
import { LANGUAGE_NAMES } from "../site/contribute/languages.js";
import { mapPart, MAP_VIEW } from "./landing-map.mjs";
import { LANDING, SECOND_URL, SITE_URL, TRANSLATED } from "./site-pages.mjs";

export const REPOSITORY_URL = "https://github.com/open-paragliding/launch-sites";
export const DOCS_URL = `${REPOSITORY_URL}/blob/master/docs/${FORMAT}`;

/** The app that the database began with. */
const APP_URL = "https://github.com/CloudbasePredictor/CloudbasePredictor";

/** The group on Telegram, for questions and for the authors of apps. */
export const GROUP_URL = "https://t.me/launch_sites_pg";

export const TITLE = "Open Launches Database";
/** The picture of the map, written by the build beside the page. */
export const MAP_FILE = "launches.svg";
/** How close the page with the map opens at the place of a click on the map. */
const MAP_ZOOM = 9;
/** What a narrow screen shows of the map. */
const MAP_FOCUS = { west: -11, east: 31, south: 35, north: 60 };
const descriptionOf = ({ t }) => t("Paragliding launches from open sources, combined in one place. Free for everyone to use.");

/** What the first picture shows, also the one for previews of links. */
const heroText = ({ t }) => t("A pilot runs down a mountain meadow towards the valley, the wing overhead.");

export function escapeHtml(text) {
  return String(text).replace(/[&<>"]/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
}

/** Markup that is already safe. */
class Markup {
  constructor(text) {
    this.text = text;
  }
}

function render(value) {
  if (value instanceof Markup) return value.text;
  if (Array.isArray(value)) return value.map(render).join("");
  if (value === undefined || value === null || value === false) return "";
  return escapeHtml(value);
}

/** A template of HTML: every value is escaped, except markup of this function and lists of it. */
export function html(strings, ...values) {
  return new Markup(strings.reduce((text, part, index) => text + render(values[index - 1]) + part));
}

/** The functions of i18n.js for a language, and those for its numbers and lists. */
export function sayIn(language, texts) {
  // In British English a list has no comma before "and".
  const lists = Object.fromEntries(["conjunction", "disjunction"].map((type) => [type, new Intl.ListFormat(language === "en" ? "en-GB" : language, { type })]));
  /** A list of markup in words: "a, b and c". */
  const listOf = (items, type = "conjunction") =>
    lists[type].formatToParts(items.map((_, index) => String(index))).map(({ type: part, value }) => (part === "element" ? items[Number(value)] : value));
  return { ...translator(language, texts), language, listOf, count: (number) => number.toLocaleString(language) };
}

const day = (time) => time.slice(0, 10);

export function sizeText({ t, language, count }, bytes) {
  if (bytes < 1_000_000) return t("{size} kB", { size: count(Math.max(1, Math.round(bytes / 1000))) });
  return t("{size} MB", { size: (bytes / 1_000_000).toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
}

/** The name of a country or a language in the language of the page. */
function nameOf(type, code, language) {
  try {
    return new Intl.DisplayNames([language], { type }).of(code) ?? code;
  } catch {
    return code;
  }
}
/** Node does not know the name of every language: then the English one of our own list. */
export function languageName({ language }, code) {
  const name = nameOf("language", code, language);
  return name === code ? (LANGUAGE_NAMES[code] ?? code) : name;
}

/** The countries of some launches with their numbers of launches, the largest first. */
function countriesOf(sites) {
  const numbers = new Map();
  for (const { country } of sites) if (country) numbers.set(country, (numbers.get(country) ?? 0) + 1);
  return [...numbers].sort(([a, numberA], [b, numberB]) => numberB - numberA || (a < b ? -1 : 1));
}

/** Where the launches or landing places of a set are, in words; undefined when none names its country. */
function areaOf({ plural, language, count }, sites) {
  const countries = countriesOf(sites);
  if (countries.length === 0) return undefined;
  const [[first, number]] = countries;
  const others = countries.length - 1;
  const country = nameOf("region", first, language);
  if (others === 0) return country;
  const total = countries.reduce((sum, [, n]) => sum + n, 0);
  if (number >= 0.9 * total) {
    return plural(others, "{country} and {count} more country or territory", "{country} and {count} more countries and territories", { country, count: count(others) });
  }
  return plural(countries.length, "{count} country or territory", "{count} countries and territories", { count: count(countries.length) });
}

/** The two lists of a set. */
const KINDS = ["launches", "landings"];
const titleOf = ({ t }, kind) => ({ launches: t("Launches"), landings: t("Landing places") })[kind];

/** What the page shows of a set: its entry of index.json with the values that only the page needs. */
function describe(say, entry, set, files) {
  return {
    ...entry,
    // Without the kinds of which the set has none.
    kinds: KINDS.filter((kind) => set[kind].length > 0).map((kind) => ({
      kind,
      title: titleOf(say, kind),
      number: set[kind].length,
      files: ["geojson", "csv"].map((format) => ({ address: entry.files[kind][format], size: sizeText(say, Buffer.byteLength(files.get(`${kind}.${format}`))) })),
    })),
    area: areaOf(say, set.launches.length > 0 ? set.launches : set.landings),
    merged: set.launches.filter((site) => site.members?.length > 1).length,
    dataDate: set.sources[0].dataDate,
    folder: `${FORMAT}/${entry.id}`,
  };
}

/** An address as people read it. */
const addressOf = (url) => url.replace(/^https:\/\/|\/$/gu, "");

/** The sources of a combined set. */
const membersOf = (entry, sources) => sources.filter((source) => entry.sources.includes(source.id));

/** Several licences of one set are a choice of the recipient. */
const licenceLinks = ({ listOf }, entry) => listOf(entry.licences.map((licence) => html`<a href="${licence.url}">${licence.name}</a>`), "disjunction");

/** The words of a sentence that are a link, see i18n.js. */
export const linkTo = (address) => (words) => html`<a href="${address}">${words}</a>`;
export const strong = (words) => html`<strong>${words}</strong>`;

/** One line for each kind, so it is plain which file has only the launches. */
const downloads = (entry) => entry.kinds.map(({ title, files: [geojson, csv] }) => html`<p class="downloads"><b>${title}</b>
      <a href="${geojson.address}" aria-label="${title}, GeoJSON">GeoJSON <span>${geojson.size}</span></a>
      <a href="${csv.address}" aria-label="${title}, CSV">CSV <span>${csv.size}</span></a>
    </p>`);

/** The link to the archive with everything; `root` is the way to the root of the site. */
export function archiveLink(say, { address, bytes }, root = "") {
  const { t } = say;
  const title = t("Launches, landing places and all translations");
  return html`<p class="downloads"><b>${title}</b>
      <a href="${root}${address}" aria-label="${title}, ZIP">ZIP <span>${sizeText(say, bytes)}</span></a>
    </p>`;
}

const numberOf = ({ pluralParts, count }, { kind, number }) => {
  const values = { count: strong(count(number)) };
  return kind === "launches" ? pluralParts(number, "{count} launch", "{count} launches", values) : pluralParts(number, "{count} landing place", "{count} landing places", values);
};

/** The way from a page to the root of the site. */
const rootOf = (page) => "../".repeat(page.split("/").length - 1);

/** The beginning of a page, up to its body. */
export function head(say, { page, title, description, more }) {
  const root = rootOf(page);
  return html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${SITE_URL}${page}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${TITLE}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${SITE_URL}${page}">
<meta property="og:image" content="${SITE_URL}images/preview.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${heroText(say)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="color-scheme" content="light dark">
<link rel="describedby" type="text/plain" href="${root}llms.txt">
<link rel="stylesheet" href="${root}landing.css">
<script src="${root}theme.js"></script>
<link rel="icon" href="${root}images/icon.svg" type="image/svg+xml">
${more}</head>`;
}

export const themeButton = ({ t }) => html`<button class="theme" type="button"><svg class="sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg><span class="sun">${t("Switch to the dark theme")}</span><svg class="moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/></svg><span class="moon">${t("Switch to the light theme")}</span></button>`;

/** The end of a page. */
export function foot({ t, parts }, page) {
  const root = rootOf(page);
  return html`<footer class="foot">
  <img class="foot-art" src="${root}images/thermal.avif" width="1536" height="640" loading="lazy" alt="">
  <p><a href="${REPOSITORY_URL}">launch-sites</a> · <a href="${root}index.json">index.json</a> ·
    <a href="${root}contribute/">${t("Map of the launches")}</a> · <a href="${GROUP_URL}">${t("Telegram group")}</a> ·
    ${parts("made for {app} and for the app you build", { app: html`<a href="${APP_URL}">Cloudbase Predictor</a>` })}<br>
    ${parts("This site is at two addresses: {first} and {second}", {
      first: html`<a href="${SITE_URL}${page}">${addressOf(SITE_URL)}</a>`, second: html`<a href="${SECOND_URL}${page}">${addressOf(SECOND_URL)}</a>`,
    })}<br>
    <small>${parts("For AI agents: {file}", { file: html`<a href="${root}llms.txt">llms.txt</a>` })}</small></p>
</footer>`;
}

function hero(say) {
  const { t } = say;
  return html`<header class="hero">
  ${themeButton(say)}
  <picture class="hero-art">
    <source media="(prefers-color-scheme: dark)" srcset="images/hero-dusk.avif" type="image/avif">
    <img src="images/hero-day.avif" width="1296" height="864" fetchpriority="high"
      alt="${heroText(say)}">
  </picture>
  <div class="hero-text">
    <h1 translate="no">${TITLE}</h1>
    <p class="lead">${descriptionOf(say)}</p>
    <p class="actions">
      <a class="button primary" href="contribute/">${t("Find or add a launch")}</a>
      <a class="button" href="#data">${t("Use the data")}</a>
    </p>
  </div>
</header>`;
}

/** The map of all launches. It is one link to the page with the map to look at and to contribute; the script opens that page at the place of a click. */
function mapSection({ t, parts }) {
  const focus = mapPart(MAP_FOCUS);
  const share = (value) => `${(value * 100).toFixed(2)}%`;
  const style =
    `--map-zoom:${(1 / focus.width).toFixed(3)};--map-left:${share(focus.left)};--map-top:${share(focus.top)};` +
    `--map-ratio:${((focus.width * MAP_VIEW.width) / (focus.height * MAP_VIEW.height)).toFixed(3)}`;
  return html`<section class="map" aria-label="${t("Map of the launches")}">
  <a class="map-link" href="contribute/" style="${style}"
    data-top="${MAP_VIEW.top}" data-bottom="${MAP_VIEW.bottom}" data-zoom="${MAP_ZOOM}">
    <span class="map-frame"><picture><source media="(prefers-color-scheme: dark)" srcset="${MAP_FILE}#dark"><img src="${MAP_FILE}" width="${MAP_VIEW.width}" height="${MAP_VIEW.height}" loading="lazy"
      alt="${t("World map with a dot at every launch of the combined database.")}"></picture></span>
    <span class="map-text">${parts("{link:Find a launch} on the map, or add one that is missing.", { link: strong })}</span>
  </a>
</section>`;
}

/**
 * The short note on the licences. It names the licence of every combined set and of every source outside them, and
 * says nothing else about which licence covers what.
 */
function licenceNote(say, combined, alone) {
  const { parts, t } = say;
  if (combined.length + alone.length === 0) return undefined;
  const licence = linkTo("#sources");
  const sentences = [
    ...combined.map((entry) => {
      const licences = licenceLinks(say, entry);
      return combined.length === 1
        ? parts("The combined database is available under {licences}.", { licences })
        : parts("The combined database {id} is available under {licences}.", { id: html`<code>${entry.id}</code>`, licences });
    }),
    ...alone.map((entry) => parts("The launches of {title} are available under {licences}.", { title: entry.title, licences: licenceLinks(say, entry) })),
    alone.length > 0
      ? parts("Each source keeps {licence:its own licence}: compatible ones are combined, the others are published separately.", { licence })
      : parts("Each source keeps {licence:its own licence}: compatible ones are combined.", { licence }),
    t("Every set comes with its licence and credits."),
  ];
  return html`<p class="licence-note">${sentences.map((sentence) => html`${sentence}
    `)}</p>`;
}

/** The credit of a combined set: the address leads to the list of its sources. */
export const shortCredit = ({ licences }) => `${TITLE}, ${SITE_URL}#sources, ${licences.map(({ name }) => name).join(" or ")}`;

/** What to show when a set is used, and the files that say so. For a combined set a link to the list of its sources is enough. */
const creditDetails = ({ t, parts }, entry, attribution, note) => html`<details class="credit">
      <summary>${t("Credit to show")}<span class="unseen">: ${entry.title}</span></summary>
      <div class="credit-text" lang="en"><p>${attribution}</p></div>
      ${note && html`<p>${note}</p>`}
      <p>${parts("Keep with the file: {files}", { files: html`<a href="${entry.folder}/LICENSE.txt">LICENSE.txt</a> · <a href="${entry.folder}/NOTICE.txt">NOTICE.txt</a>` })}</p>
    </details>`;

function combinedCard(say, given, sources, translated) {
  const { t, parts, pluralParts, count, listOf } = say;
  // The titles of the combined sets are ours, those of the sources are names.
  const entry = { ...given, title: t(given.title) };
  const members = membersOf(entry, sources);
  return html`<article class="combined">
    <div class="combined-text">
      <p class="label">${t("Combined database")} · <code>${entry.id}</code></p>
      <h3>${entry.title}</h3>
      ${entry.kinds.map((kind, index) =>
        index === 0 && kind.kind === "launches"
          ? html`<p class="big-number">${pluralParts(kind.number, "{count} launch, each one once", "{count} launches, each one once", { count: strong(count(kind.number)) })}</p>`
          : html`<p class="second-number">${numberOf(say, kind)}</p>`,
      )}
      <p>${parts("{sources} in one database under {licences}.", { sources: listOf(members.map((source) => source.title)), licences: licenceLinks(say, entry) })}
        ${entry.merged > 0 && pluralParts(
          entry.merged, "{count} launch that several sources know is merged, and every launch names its sources.",
          "{count} launches that several sources know are merged, and every launch names its sources.", { count: count(entry.merged) },
        )}</p>
      ${appsPart(say, entry)}
      <div id="files" class="files">
        <h4>${t("Download the files")}</h4>
        ${downloads(entry)}
        ${translated?.set === entry.id && html`${archiveLink(say, translated.archive)}
        <p class="more"><a href="${TRANSLATED}">${t("Translations by language")}</a></p>`}
      </div>
      ${creditDetails(say, entry, shortCredit(entry), parts("This line is enough, on a page or in an app with the address as a link. It leads to {sources:all sources with their licences}.", { sources: (label) => html`<a href="#sources">${label}</a>` }))}
      <p class="meta">${parts("Changed on {day}", { day: html`<time datetime="${entry.generatedAt}">${day(entry.generatedAt)}</time>` })}</p>
    </div>
    <img class="combined-art" src="images/relief-map.avif" width="640" height="640" loading="lazy" alt="">
  </article>`;
}

function sourceCard(say, entry, combined) {
  const { t, parts, listOf } = say;
  const homes = combined.filter((set) => set.sources.includes(entry.id));
  return html`<li class="source${homes.length === 0 && " alone"}">
    <h3>${entry.url ? html`<a href="${entry.url}">${entry.title}</a>` : entry.title}</h3>
    ${entry.kinds.map((kind) => html`<p class="source-count">${numberOf(say, kind)}</p>`)}
    <dl>
      ${entry.area && html`<div><dt>${t("Area")}</dt><dd>${entry.area}</dd></div>`}
      <div><dt>${t("Licence")}</dt><dd>${licenceLinks(say, entry)}</dd></div>
      <div><dt>${t("Data of")}</dt><dd><time datetime="${entry.dataDate}">${day(entry.dataDate)}</time></dd></div>
    </dl>
    ${creditDetails(say, entry, entry.attribution)}
    <p class="membership">${
      homes.length > 0
        ? parts("In the combined database {id}", { id: listOf(homes.map((set) => html`<code>${set.id}</code>`)) })
        : parts("A set of its own, {id}", { id: html`<code>${entry.id}</code>` })
    }</p>
    ${downloads(entry)}
  </li>`;
}

/** How an app takes the data from the site: the short way here, all of it in the documents. */
function appsPart({ t, parts }, { id, folder }) {
  const code = `const base = "${SITE_URL}${folder}/";
const get = async (path) => (await fetch(base + path)).json();

// The map in view, in degrees
const view = { south: 46, west: 7, north: 48, east: 11 };

const manifest = await get("manifest.json");
const tiles = manifest.launches.tiles.filter((tile) =>
  tile.south <= view.north && tile.north >= view.south &&
  tile.west <= view.east && tile.east >= view.west);

const parts = await Promise.all(tiles.map((tile) => get(tile.path)));
const launches = parts.flatMap((part) => part.launches);`;
  return html`<div id="apps" class="apps">
    <h4>${t("Connect your app")}</h4>
    <p>${t("It reads the launches straight from this site, free and without a key: only the area on its map, and later only what has changed.")}</p>
    <details>
      <summary>${t("How it works")}</summary>
      <p>${t("The world is cut into small files of 2 by 2 degrees. An app loads the few on its map, keeps them for use without network, and loads one again only when its content has changed.")}
        ${parts("{app} works this way.", { app: html`<a href="${APP_URL}">Cloudbase Predictor</a>` })}</p>
      <p>${parts("The same files are on two servers, {first} and {second}. Files and servers can move: let your app take the addresses from the manifest and follow redirects.", {
          first: html`<a href="${SITE_URL}">openlaunches.org</a>`, second: html`<a href="${SECOND_URL}">GitHub Pages</a>`,
        })}
        ${parts("Does your app rely on them, and you do not follow this project? Write to me in the {group:Telegram group}, so that I can tell you.", { group: linkTo(GROUP_URL) })}</p>
      <ul>
        <li>${parts("{file}: all sets with their licences, credits and the time of the last change.", { file: html`<a href="index.json"><code>index.json</code></a>` })}</li>
        <li>${parts("{file}: the small files of {id} with their borders and hashes.", {
          file: html`<a href="${folder}/manifest.json"><code>${folder}/manifest.json</code></a>`, id: html`<code>${id}</code>`,
        })}</li>
        <li>${parts("{caching:Loading the data in an app} and the {format:format description}.", { caching: linkTo(`${DOCS_URL}/caching.md`), format: linkTo(`${DOCS_URL}/format.md`) })}</li>
        <li>${parts("Working with an agent? Tell it to read {address}", { address: html`<a href="${SITE_URL}llms.txt">${SITE_URL}llms.txt</a>` })}</li>
      </ul>
      <pre tabindex="0" lang="en"><code>${code}</code></pre>
    </details>
  </div>`;
}

/**
 * The page.
 *
 * @param entries the sets as index.json lists them
 * @param sets the sets of makeSets, in the same order
 * @param folders the built files of the site, by folder
 * @param translated what there is with translations, see offerOf in build-site.mjs
 * @param hasMap whether the build writes the picture of the map
 * @param language the language of the page
 * @param texts its translations by the English texts
 */
export function landingPage({ entries, sets, folders, translated, hasMap = false, language = "en", texts }) {
  const say = sayIn(language, texts);
  const { t, parts } = say;
  // A set that is still empty, such as the contributed launches at first, has nothing to take.
  const all = entries
    .map((entry, index) => describe(say, entry, sets[index], folders.get(`${FORMAT}/${entry.id}`)))
    .filter((entry) => entry.kinds.length > 0);
  const combined = all.filter((entry) => entry.kind === "combined");
  const sources = all.filter((entry) => entry.kind === "source");
  const alone = sources.filter((source) => !combined.some((set) => set.sources.includes(source.id)));
  const page = html`${head(say, {
    page: LANDING, title: TITLE, description: descriptionOf(say),
    more: html`<link rel="alternate" type="application/json" href="index.json" title="${t("The sets with their licences, attributions and files")}">
<script src="landing.js" defer></script>
`,
  })}
<body>
<a class="skip" href="llms.txt">${t("For AI agents: {file}", { file: "llms.txt" })}</a>
<a class="skip" href="#data">${t("Skip to the data")}</a>
${hero(say)}
<main>

${hasMap && mapSection(say)}
${licenceNote(say, combined, alone)}

<section id="data" class="band" aria-labelledby="data-title">
  <h2 id="data-title">${t("One combined database")}</h2>
  <p class="intro">${t("Sources whose licences fit together are combined into one database without duplicates.")}</p>
  ${combined.map((entry) => combinedCard(say, entry, sources, translated))}
</section>

<section id="sources" class="band" aria-labelledby="sources-title">
  <h2 id="sources-title">${t("The sources")}</h2>
  <p class="intro">${t("Every database used here is also available on its own, under its own licence.")}
    ${parts("{link:See the source data on GitHub}.", { link: linkTo(`${REPOSITORY_URL}/tree/master/sources`) })}</p>
  <ul class="sources">
    ${sources.map((entry) => sourceCard(say, entry, combined))}
  </ul>
</section>

<section id="share" class="band" aria-labelledby="share-title">
  <div class="share-grid">
    <img class="share-art" src="images/windsock.avif" width="720" height="720" loading="lazy" alt="">
    <div>
      <h2 id="share-title">${t("You know a launch that is missing?")}</h2>
      <p class="intro">${t("Pilots know their hills best. Add a launch, correct one, or report one that is gone.")}</p>
      <p class="actions"><a class="button primary" href="contribute/">${t("Add or correct a launch")}</a></p>
      <p class="talk">${parts("Questions and discussion: {group:Telegram group}.", { group: linkTo(GROUP_URL) })}
        ${t("Do you use the data in your project? Let me know there, so that I do not break it.")}</p>
    </div>
  </div>
</section>

<section id="licences" class="band" aria-labelledby="licences-title">
  <h2 id="licences-title">${t("Licences and credits")}</h2>
  <p class="intro">${t("When you use a set, keep its licence and show the credit of its sources.")}
    ${parts("Each card above has both, and so has {file}.", { file: html`<a href="index.json">index.json</a>` })}</p>
  <p class="small-print">${t("The scripts that build the files are under the MIT licence, the pictures of this page under CC0, the outlines of the map and the borders of the countries are from Natural Earth.")}
    ${parts("All of it is in the {link:repository}.", { link: linkTo(REPOSITORY_URL) })}</p>
</section>

</main>
${foot(say, LANDING)}
</body>
</html>
`;
  return page.text;
}
