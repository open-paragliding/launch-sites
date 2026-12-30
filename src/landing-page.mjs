// The page for people at the root of the published site. Every number, name, licence and address of a set comes from
// the built sets; the styles, the script and the pictures are the static files of site/.

import { FORMAT } from "../site/contribute/form.js";
import { mapPart, MAP_VIEW } from "./landing-map.mjs";

const REPOSITORY_URL = "https://github.com/CloudbasePredictor/launch-sites";
const DOCS_URL = `${REPOSITORY_URL}/blob/master/docs/${FORMAT}`;
/** Where the site is published: the address people give to an agent. */
const SITE_URL = "https://openlaunches.org/";

/** The app that the database began with. */
const APP_URL = "https://github.com/CloudbasePredictor/CloudbasePredictor";

/** The same files on another host. */
const SECOND_URL = "https://cloudbasepredictor.github.io/launch-sites/";

/** The group on Telegram, for questions and for the authors of apps. */
const GROUP_URL = "https://t.me/launch_sites_pg";

const TITLE = "Open Launches Database";
/** The picture of the map, written by the build beside the page. */
export const MAP_FILE = "launches.svg";
/** How close the page with the map opens at the place of a click on the map. */
const MAP_ZOOM = 9;
/** What a narrow screen shows of the map. */
const MAP_FOCUS = { west: -11, east: 31, south: 35, north: 60 };
const DESCRIPTION = "Paragliding launches from open sources, combined in one place. Free for everyone to use.";

/** What the first picture shows, also the one for previews of links. */
const HERO_TEXT = "A pilot runs down a mountain meadow towards the valley, the wing overhead.";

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
function html(strings, ...values) {
  return new Markup(strings.reduce((text, part, index) => text + render(values[index - 1]) + part));
}

const count = (number) => number.toLocaleString("en-US");
const plural = (number, one, many) => `${count(number)} ${number === 1 ? one : many}`;
const day = (time) => time.slice(0, 10);

function sizeOf(text) {
  const bytes = Buffer.byteLength(text);
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} kB`;
}

function countryName(code) {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The countries of some launches with their numbers of launches, the largest first. */
function countriesOf(sites) {
  const numbers = new Map();
  for (const { country } of sites) if (country) numbers.set(country, (numbers.get(country) ?? 0) + 1);
  return [...numbers].sort(([a, numberA], [b, numberB]) => numberB - numberA || (a < b ? -1 : 1));
}

/** Where the launches or landing places of a set are, in words; undefined when none names its country. */
export function areaOf(sites) {
  const countries = countriesOf(sites);
  if (countries.length === 0) return undefined;
  const [[first, number]] = countries;
  const others = countries.length - 1;
  if (others === 0) return countryName(first);
  const total = countries.reduce((sum, [, n]) => sum + n, 0);
  if (number >= 0.9 * total) return `${countryName(first)} and ${plural(others, "more country or territory", "more countries and territories")}`;
  return `${count(countries.length)} countries and territories`;
}

/** The two lists of a set, with their words on the page. */
const KINDS = [
  { kind: "launches", title: "Launches", one: "launch", many: "launches" },
  { kind: "landings", title: "Landing places", one: "landing place", many: "landing places" },
];

/** What the page shows of a set: its entry of index.json with the values that only the page needs. */
function describe(entry, set, files) {
  return {
    ...entry,
    // Without the kinds of which the set has none.
    kinds: KINDS.filter(({ kind }) => set[kind].length > 0).map(({ kind, ...words }) => ({
      ...words,
      number: set[kind].length,
      files: ["geojson", "csv"].map((format) => ({ address: entry.files[kind][format], size: sizeOf(files.get(`${kind}.${format}`)) })),
    })),
    area: areaOf(set.launches.length > 0 ? set.launches : set.landings),
    merged: set.launches.filter((site) => site.members?.length > 1).length,
    dataDate: set.sources[0].dataDate,
    folder: `${FORMAT}/${entry.id}`,
  };
}

/** An address as people read it. */
const addressOf = (url) => url.replace(/^https:\/\/|\/$/gu, "");

/** A list in words: "a", "a and b", "a, b and c". */
const listOf = (items, word = "and") =>
  items.map((item, index) => html`${index > 0 && (index === items.length - 1 ? ` ${word} ` : ", ")}${item}`);

/** The sources of a combined set. */
const membersOf = (entry, sources) => sources.filter((source) => entry.sources.includes(source.id));

/** Several licences of one set are a choice of the recipient. */
const licenceLinks = (entry) => listOf(entry.licences.map((licence) => html`<a href="${licence.url}">${licence.name}</a>`), "or");

/** One line for each kind, so it is plain which file has only the launches. */
const downloads = (entry) => entry.kinds.map(({ title, files: [geojson, csv] }) => html`<p class="downloads"><b>${title}</b>
      <a href="${geojson.address}" aria-label="${title}, GeoJSON">GeoJSON <span>${geojson.size}</span></a>
      <a href="${csv.address}" aria-label="${title}, CSV">CSV <span>${csv.size}</span></a>
    </p>`);

const numberOf = ({ number, one, many }) => html`<strong>${count(number)}</strong> ${number === 1 ? one : many}`;

function hero() {
  return html`<header class="hero">
  <picture class="hero-art">
    <source media="(prefers-color-scheme: dark)" srcset="images/hero-dusk.avif" type="image/avif">
    <img src="images/hero-day.avif" width="1296" height="864" fetchpriority="high"
      alt="${HERO_TEXT}">
  </picture>
  <div class="hero-text">
    <h1>${TITLE}</h1>
    <p class="lead">${DESCRIPTION}</p>
    <p class="actions">
      <a class="button primary" href="contribute/">See the map</a>
      <a class="button" href="#apps">Use it in an app</a>
      <a class="button" href="#files">Download the files</a>
      <a class="button" href="contribute/">Add a launch</a>
    </p>
  </div>
</header>`;
}

/** The map of all launches. It is one link to the page with the map to look at and to contribute; the script opens that page at the place of a click. */
function mapSection() {
  const focus = mapPart(MAP_FOCUS);
  const share = (value) => `${(value * 100).toFixed(2)}%`;
  const style =
    `--map-zoom:${(1 / focus.width).toFixed(3)};--map-left:${share(focus.left)};--map-top:${share(focus.top)};` +
    `--map-ratio:${((focus.width * MAP_VIEW.width) / (focus.height * MAP_VIEW.height)).toFixed(3)}`;
  return html`<section class="map" aria-label="Map of the launches">
  <a class="map-link" href="contribute/" style="${style}"
    data-top="${MAP_VIEW.top}" data-bottom="${MAP_VIEW.bottom}" data-zoom="${MAP_ZOOM}">
    <span class="map-frame"><img src="${MAP_FILE}" width="${MAP_VIEW.width}" height="${MAP_VIEW.height}" loading="lazy"
      alt="World map with a dot at every launch of the combined database."></span>
    <span class="map-text"><strong>Find a launch</strong> on the map, or add one that is missing.</span>
  </a>
</section>`;
}

/**
 * The short note on the licences. It names the licence of every combined set and of every source outside them, and
 * says nothing else about which licence covers what.
 */
function licenceNote(combined, alone) {
  const parts = [
    ...combined.map((entry) => ({
      subject: (first) => html`${first ? "The" : "the"} combined database${combined.length > 1 && html` <code>${entry.id}</code>`}`,
      verb: "is",
      entry,
    })),
    ...alone.map((entry) => ({ subject: () => html`${entry.title} launches`, verb: "are", entry })),
  ];
  if (parts.length === 0) return undefined;
  return html`<p class="licence-note">${parts.map(({ subject, verb, entry }, index) =>
    index === 0
      ? html`${subject(true)} ${verb} available under ${licenceLinks(entry)}`
      : html`, ${subject(false)} under ${licenceLinks(entry)}`,
  )}.
    Each source keeps <a href="#sources">its own licence</a>: compatible ones are
    combined${alone.length > 0 && ", the others are published separately"}.
    Every set comes with its licence and credits.</p>`;
}

/** What to show when a set is used, and the files that say so. */
const creditDetails = (entry, attributions) => html`<details class="credit">
      <summary>Credit to show<span class="unseen">: ${entry.title}</span></summary>
      <div class="credit-text">${attributions.map((attribution) => html`<p>${attribution}</p>`)}</div>
      <p>Keep with the file: <a href="${entry.folder}/LICENSE.txt">LICENSE.txt</a> · <a href="${entry.folder}/NOTICE.txt">NOTICE.txt</a></p>
    </details>`;

function combinedCard(entry, sources) {
  const members = membersOf(entry, sources);
  return html`<article class="combined">
    <div class="combined-text">
      <p class="label">Combined database · <code>${entry.id}</code></p>
      <h3>${entry.title}</h3>
      ${entry.kinds.map((kind, index) =>
        index === 0 ? html`<p class="big-number">${numberOf(kind)}, each one once</p>` : html`<p class="second-number">${numberOf(kind)}</p>`,
      )}
      <p>${listOf(members.map((source) => source.title))} in one database under ${licenceLinks(entry)}.
        ${entry.merged > 0 && html`${plural(entry.merged, "launch that several sources know is", "launches that several sources know are")}
        merged, and every launch names its sources.`}</p>
      ${appsPart(entry)}
      <div id="files" class="files">
        <h4>Download the files</h4>
        ${downloads(entry)}
      </div>
      ${creditDetails(entry, members.map((source) => source.attribution))}
      <p class="meta">Changed on <time datetime="${entry.generatedAt}">${day(entry.generatedAt)}</time></p>
    </div>
    <img class="combined-art" src="images/relief-map.avif" width="640" height="640" loading="lazy" alt="">
  </article>`;
}

function sourceCard(entry, combined) {
  const homes = combined.filter((set) => set.sources.includes(entry.id));
  return html`<li class="source${homes.length === 0 && " alone"}">
    <h3>${entry.url ? html`<a href="${entry.url}">${entry.title}</a>` : entry.title}</h3>
    ${entry.kinds.map((kind) => html`<p class="source-count">${numberOf(kind)}</p>`)}
    <dl>
      ${entry.area && html`<div><dt>Area</dt><dd>${entry.area}</dd></div>`}
      <div><dt>Licence</dt><dd>${licenceLinks(entry)}</dd></div>
      <div><dt>Data of</dt><dd><time datetime="${entry.dataDate}">${day(entry.dataDate)}</time></dd></div>
    </dl>
    ${creditDetails(entry, [entry.attribution])}
    <p class="membership">${
      homes.length > 0
        ? html`In the combined database ${listOf(homes.map((set) => html`<code>${set.id}</code>`))}`
        : html`A set of its own, <code>${entry.id}</code>`
    }</p>
    ${downloads(entry)}
  </li>`;
}

/** How an app takes the data from the site: the short way here, all of it in the documents. */
function appsPart({ id, folder }) {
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
    <h4>Connect your app</h4>
    <p>It reads the launches straight from this site, free and without a key: only the area on its map, and later only what
      has changed.</p>
    <details>
      <summary>How it works</summary>
      <p>The world is cut into small files of 2 by 2 degrees. An app loads the few on its map, keeps them for use without
        network, and loads one again only when its content has changed.
        <a href="${APP_URL}">Cloudbase Predictor</a> works this way.</p>
      <p>The same files are on two servers, <a href="${SITE_URL}">openlaunches.org</a> and
        <a href="${SECOND_URL}">GitHub Pages</a>. Both addresses can change one day. Does your app rely on them, and you do
        not follow this project? Write to me in the <a href="${GROUP_URL}">Telegram group</a>, so that I can tell you.</p>
      <ul>
        <li><a href="index.json"><code>index.json</code></a>: all sets with their licences, credits and the time of the last change.</li>
        <li><a href="${folder}/manifest.json"><code>${folder}/manifest.json</code></a>: the small files of
          <code>${id}</code> with their borders and hashes.</li>
        <li><a href="${DOCS_URL}/caching.md">Loading the data in an app</a> and the
          <a href="${DOCS_URL}/format.md">format description</a>.</li>
        <li>Working with an agent? Tell it to use the data of <a href="${SITE_URL}">${SITE_URL}</a></li>
      </ul>
      <pre tabindex="0"><code>${code}</code></pre>
    </details>
  </div>`;
}

/**
 * The page.
 *
 * @param entries the sets as index.json lists them
 * @param sets the sets of makeSets, in the same order
 * @param folders the built files of the site, by folder
 * @param hasMap whether the build writes the picture of the map
 */
export function landingPage({ entries, sets, folders, hasMap = false }) {
  // A set that is still empty, such as the contributed launches at first, has nothing to take.
  const all = entries
    .map((entry, index) => describe(entry, sets[index], folders.get(`${FORMAT}/${entry.id}`)))
    .filter((entry) => entry.kinds.length > 0);
  const combined = all.filter((entry) => entry.kind === "combined");
  const sources = all.filter((entry) => entry.kind === "source");
  const alone = sources.filter((source) => !combined.some((set) => set.sources.includes(source.id)));
  const page = html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLE}</title>
<meta name="description" content="${DESCRIPTION}">
<link rel="canonical" href="${SITE_URL}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${TITLE}">
<meta property="og:title" content="${TITLE}">
<meta property="og:description" content="${DESCRIPTION}">
<meta property="og:url" content="${SITE_URL}">
<meta property="og:image" content="${SITE_URL}images/preview.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${HERO_TEXT}">
<meta name="twitter:card" content="summary_large_image">
<meta name="color-scheme" content="light dark">
<link rel="alternate" type="application/json" href="index.json" title="The sets with their licences, attributions and files">
<link rel="stylesheet" href="landing.css">
<link rel="icon" href="images/icon.svg" type="image/svg+xml">
<script src="landing.js" defer></script>
</head>
<body>
<a class="skip" href="#data">Skip to the data</a>
${hero()}
<main>

${hasMap && mapSection()}
${licenceNote(combined, alone)}

<section id="data" class="band" aria-labelledby="data-title">
  <h2 id="data-title">One combined database</h2>
  <p class="intro">Sources whose licences fit together are combined into one database without duplicates.</p>
  ${combined.map((entry) => combinedCard(entry, sources))}
</section>

<section id="sources" class="band" aria-labelledby="sources-title">
  <h2 id="sources-title">The sources</h2>
  <p class="intro">Every database used here is also available on its own, under its own licence.
    <a href="${REPOSITORY_URL}/tree/master/sources">See the source data on GitHub</a>.</p>
  <ul class="sources">
    ${sources.map((entry) => sourceCard(entry, combined))}
  </ul>
</section>

<section id="share" class="band" aria-labelledby="share-title">
  <div class="share-grid">
    <img class="share-art" src="images/windsock.avif" width="720" height="720" loading="lazy" alt="">
    <div>
      <h2 id="share-title">You know a launch that is missing?</h2>
      <p class="intro">Pilots know their hills best. Add a launch, correct one, or report one that is gone.</p>
      <p class="actions"><a class="button primary" href="contribute/">Share a launch</a></p>
      <p class="talk">Questions and discussion: <a href="${GROUP_URL}">Telegram group</a>. Do you use the data in your
        project? Let me know there, so that I do not break it.</p>
    </div>
  </div>
</section>

<section id="licences" class="band" aria-labelledby="licences-title">
  <h2 id="licences-title">Licences and credits</h2>
  <p class="intro">When you use a set, keep its licence and show the credit of its sources. Each card above has both,
    and so has <a href="index.json">index.json</a>.</p>
  <p class="small-print">The scripts that build the files are under the MIT licence, the pictures of this page under
    CC0, the outlines of the map are from Natural Earth. All of it is in the
    <a href="${REPOSITORY_URL}">repository</a>.</p>
</section>

</main>
<footer class="foot">
  <img class="foot-art" src="images/thermal.avif" width="1536" height="640" loading="lazy" alt="">
  <p><a href="${REPOSITORY_URL}">launch-sites</a> · <a href="index.json">index.json</a> ·
    <a href="contribute/">Map of the launches</a> · <a href="${GROUP_URL}">Telegram group</a> · made for
    <a href="${APP_URL}">Cloudbase Predictor</a> and for the app you build<br>
    This site is at two addresses: <a href="${SITE_URL}">${addressOf(SITE_URL)}</a> and <a href="${SECOND_URL}">${addressOf(SECOND_URL)}</a></p>
</footer>
</body>
</html>
`;
  return page.text;
}
