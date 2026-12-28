// The page for people at the root of the published site. Every number, name, licence and address of a set comes from
// the built sets; the styles, the script and the pictures are the static files of site/.

const REPOSITORY_URL = "https://github.com/CloudbasePredictor/launch-sites";
/** Where the site is published; the prompt for an agent needs whole addresses. */
const SITE_URL = "https://cloudbasepredictor.github.io/launch-sites/";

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

/** Where the launches of a set are, in words; undefined when no launch names its country. */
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

/** What the page shows of a set: its entry of index.json with the values that only the page needs. */
function describe(entry, set, files) {
  return {
    ...entry,
    area: areaOf(set.sites),
    countries: countriesOf(set.sites).length,
    merged: set.sites.filter((site) => site.members?.length > 1).length,
    dataDates: new Map(set.sources.map((source) => [source.key, source.dataDate])),
    folder: `v2/${entry.id}`,
    sizes: { geojson: sizeOf(files.get("sites.geojson")), csv: sizeOf(files.get("sites.csv")) },
  };
}

const licenceLinks = (entry) =>
  entry.licences.map((licence, index) => html`${index > 0 && ", "}<a href="${licence.url}">${licence.name}</a>`);

function hero(main, sources) {
  const facts = [
    [count(main.siteCount), main.siteCount === 1 ? "launch" : "launches"],
    [count(sources.length), sources.length === 1 ? "source" : "sources"],
    main.countries > 1 && [count(main.countries), "countries and territories"],
  ].filter(Boolean);
  return html`<header class="hero">
  <picture class="hero-art">
    <source media="(prefers-color-scheme: dark)" srcset="images/hero-dusk.avif" type="image/avif">
    <img src="images/hero-day.avif" width="1296" height="864" fetchpriority="high"
      alt="A pilot runs down a mountain meadow with the wing overhead, a wide valley below.">
  </picture>
  <div class="hero-text">
    <p class="eyebrow">Open paragliding launch sites</p>
    <h1>Build your own flying app. The launches are already here.</h1>
    <p class="lead">With an AI agent at hand, every pilot can build the paragliding app they have in mind. Here is the
      ground to start from: the launch-site databases that are free to use, in one place, joined into one as far as
      their licences allow. Take them, and add the launches that are still missing.</p>
    <p class="actions">
      <a class="button primary" href="#take">Take the data</a>
      <a class="button" href="contribute/">Add a launch</a>
    </p>
    <dl class="facts">
      ${facts.map(([number, label]) => html`<div><dt>${label}</dt><dd>${number}</dd></div>`)}
    </dl>
  </div>
</header>`;
}

function combinedCard(entry, sources) {
  const members = sources.filter((source) => entry.sources.includes(source.id));
  return html`<article class="combined">
    <div class="combined-text">
      <p class="label">Combined database · <code>${entry.id}</code></p>
      <h3>${entry.title}</h3>
      <p class="big-number"><strong>${count(entry.siteCount)}</strong> launches, each one once</p>
      <p>${members.map((source, index) => html`${index > 0 && (index === members.length - 1 ? " and " : ", ")}${source.title}`)}
        in one set under ${licenceLinks(entry)}.
        ${entry.merged > 0 && html`${plural(entry.merged, "launch that several sources know is", "launches that several sources know are")}
        merged into one record each, and every launch names the sources of its values.`}</p>
      <p class="meta">Changed on <time datetime="${entry.generatedAt}">${day(entry.generatedAt)}</time></p>
    </div>
    <img class="combined-art" src="images/relief-map.avif" width="640" height="640" loading="lazy" alt="">
  </article>`;
}

function sourceCard(entry, combined) {
  const homes = combined.filter((set) => set.sources.includes(entry.id));
  const dataDate = entry.dataDates.get(entry.id);
  return html`<li class="source${homes.length === 0 && " alone"}">
    <h3>${entry.url ? html`<a href="${entry.url}">${entry.title}</a>` : entry.title}</h3>
    <p class="source-count"><strong>${count(entry.siteCount)}</strong> ${entry.siteCount === 1 ? "launch" : "launches"}</p>
    <dl>
      ${entry.area && html`<div><dt>Area</dt><dd>${entry.area}</dd></div>`}
      <div><dt>Licence</dt><dd>${licenceLinks(entry)}</dd></div>
      ${dataDate && html`<div><dt>Data of</dt><dd><time datetime="${dataDate}">${day(dataDate)}</time></dd></div>`}
    </dl>
    <p class="membership">${
      homes.length > 0
        ? html`In the combined database ${homes.map((set, index) => html`${index > 0 && ", "}<code>${set.id}</code>`)}`
        : html`A set of its own, <code>${entry.id}</code>`
    }</p>
  </li>`;
}

/** The text a person gives to an agent. It names whole addresses, so it works wherever it is pasted. */
function agentPrompt(main) {
  const licences = main.licences.map((licence) => licence.name).join(", ");
  return `Use the open paragliding launch-site data of ${SITE_URL} in my app.

1. Read ${SITE_URL}index.json. It lists the sets with their licences, attributions, numbers of launches and the addresses of their files.
2. Read the format description in the README, ${REPOSITORY_URL}#format-2: the files of a set and the fields of a launch.
3. Take the set "${main.id}" unless I name another one. For a map, load the tiles that ${SITE_URL}${main.formats.v2} lists; for everything at once, take ${SITE_URL}${main.files.geojson} or ${SITE_URL}${main.files.csv}.
4. Keep the licence of the set (${licences} for "${main.id}") and show the attribution of every source of the set in the app, as index.json and NOTICE.txt of the set give it. Tell me what the licence asks of my app before you build on the data.`;
}

function fileRow(entry) {
  const file = (address, text, note) => html`<li><a href="${address}">${text}</a>${note && html` <span>${note}</span>`}</li>`;
  return html`<li class="fileset">
    <p class="fileset-name"><code>${entry.id}</code> <span>${entry.title}</span></p>
    <ul>
      ${file(entry.files.geojson, "GeoJSON", entry.sizes.geojson)}
      ${file(entry.files.csv, "CSV", entry.sizes.csv)}
      ${file(entry.formats.v2, "Tiles", "manifest.json")}
      ${file(`${entry.folder}/names.tsv`, "Names", "for a search")}
      ${file(`${entry.folder}/LICENSE.txt`, "Licence")}
      ${file(`${entry.folder}/NOTICE.txt`, "Sources and changes")}
      ${entry.formats.v1 && file(entry.formats.v1, "Format 1", "manifest.json")}
      ${entry.kind === "combined" && file(`reports/${entry.id}/candidates.tsv`, "Launches that may be the same")}
    </ul>
  </li>`;
}

/**
 * The page.
 *
 * @param entries the sets as index.json lists them
 * @param sets the sets of makeSets, in the same order
 * @param folders the built files of the site, by folder
 */
export function landingPage({ entries, sets, folders }) {
  const all = entries.map((entry, index) => describe(entry, sets[index], folders.get(`v2/${entry.id}`)));
  const combined = all.filter((entry) => entry.kind === "combined");
  const sources = all.filter((entry) => entry.kind === "source");
  // What the first screen and the prompt offer: the combined database, or the largest set without one.
  const main = combined[0] ?? [...all].sort((a, b) => b.siteCount - a.siteCount)[0];
  const ordered = [...combined, ...sources];
  const page = html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Paragliding launch sites: open data for the app you build</title>
<meta name="description" content="The launch-site databases for paragliding that are free to use, joined into one as far as their licences allow. Take the data for your own app, and add the launches that are missing.">
<meta name="color-scheme" content="light dark">
<link rel="stylesheet" href="landing.css">
<link rel="icon" href="images/icon.svg" type="image/svg+xml">
<script src="landing.js" defer></script>
</head>
<body>
<a class="skip" href="#data">Skip to the data</a>
${main && hero(main, sources)}
<main>

<section id="data" class="band" aria-labelledby="data-title">
  <p class="waypoint"><span>01</span> What is here</p>
  <h2 id="data-title">One database, and every source behind it</h2>
  <p class="intro">Each source keeps its own licence. Those whose licences fit together are joined into one database
    without duplicates; every source is also published on its own.</p>
  ${combined.map((entry) => combinedCard(entry, sources))}
  <ul class="sources">
    ${sources.map((entry) => sourceCard(entry, combined))}
  </ul>
</section>

<section id="take" class="band panel" aria-labelledby="take-title">
  <div class="take-grid">
    <div>
      <p class="waypoint"><span>02</span> How to take it</p>
      <h2 id="take-title">Hand this to your agent</h2>
      <p class="intro">The prompt points your agent to the list of sets, the description of the format, the licence and
        the attribution. Paste it, say what you want to build, and the agent has what it needs.</p>
      <p class="intro">For programs, <a href="index.json">index.json</a> lists every set with its licence, attribution
        and files. The addresses stay as they are.</p>
    </div>
    <figure class="prompt">
      <figcaption>
        <span id="prompt-title">Prompt for an agent</span>
        <button type="button" class="copy" data-copy="prompt-text" hidden>Copy</button>
      </figcaption>
      <pre id="prompt-text" tabindex="0" aria-labelledby="prompt-title">${main && agentPrompt(main)}</pre>
      <p class="copy-status" role="status" aria-live="polite"></p>
    </figure>
  </div>
  <h3 class="files-title">Or take the files directly</h3>
  <ul class="files">
    ${ordered.map(fileRow)}
  </ul>
</section>

<section id="share" class="band" aria-labelledby="share-title">
  <div class="share-grid">
    <img class="share-art" src="images/windsock.avif" width="720" height="720" loading="lazy" alt="">
    <div>
      <p class="waypoint"><span>03</span> How to share</p>
      <h2 id="share-title">You know a launch the map does not</h2>
      <p class="intro">Pilots know their hills best. What you share here goes into the open data, for every app that
        builds on it.</p>
      <ul class="ways">
        <li><strong>Add a launch</strong> that is in none of the databases yet.</li>
        <li><strong>Correct a launch</strong>: its position, its name, the wind it takes.</li>
        <li><strong>Report a launch that is gone</strong>, so nobody hikes up to it.</li>
      </ul>
      <p class="actions"><a class="button primary" href="contribute/">Share a launch</a></p>
    </div>
  </div>
</section>

<section id="licences" class="band" aria-labelledby="licences-title">
  <p class="waypoint"><span>04</span> Licences and attribution</p>
  <h2 id="licences-title">Free to use, with the names of those who collected it</h2>
  <div class="licence-grid">
    <div>
      <p>Every set has one licence and keeps it; <code>LICENSE.txt</code> and <code>NOTICE.txt</code> in its folder
        say which, and what was changed.
        ${combined.map((entry) => html`The combined database <code>${entry.id}</code> is under ${licenceLinks(entry)}. `)}
        When you use a set, name all its sources. These are the short forms; <a href="index.json">index.json</a> has
        the full texts.</p>
      <p>The scripts that build the files are under the MIT licence, the pictures of this page under CC0. The
        <a href="${REPOSITORY_URL}">repository</a> holds the readable data, the description of the fields and the
        rules that match launches of different sources.</p>
      <p class="actions"><a class="button" href="${REPOSITORY_URL}">Open the repository</a></p>
    </div>
    <ul class="attributions">
      ${sources.map((entry) => html`<li><span>${entry.attributionShort}</span></li>`)}
    </ul>
  </div>
</section>

</main>
<footer class="foot">
  <img class="foot-art" src="images/thermal.avif" width="1536" height="640" loading="lazy" alt="">
  <p><a href="${REPOSITORY_URL}">launch-sites</a> · <a href="index.json">index.json</a> ·
    <a href="contribute/">Add a launch</a> · made for
    <a href="https://github.com/CloudbasePredictor/CloudbasePredictor">Cloudbase Predictor</a> and for the app you build</p>
</footer>
</body>
</html>
`;
  return page.text;
}
