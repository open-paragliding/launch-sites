import { test } from "node:test";
import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { FORMAT } from "../site/contribute/form.js";
import { buildSite, copyStatic, writeSite } from "../src/build-site.mjs";
import { checkSet } from "../src/check-build.mjs";
import { documentForSite, documentPages, llmsErrors } from "../src/llms.mjs";
import { DATASET } from "./sites.mjs";

const LAUNCHES = {
  id: "test",
  kind: "source",
  title: "Test <source>",
  licences: [{ id: "CC-BY-SA-3.0", name: "CC BY-SA 3.0", url: "https://example.org/licence" }],
  sources: [
    {
      key: "test",
      name: "Test <source>",
      url: DATASET.url,
      licences: [{ id: "CC-BY-SA-3.0", name: "CC BY-SA 3.0", url: "https://example.org/licence" }],
      attribution: DATASET.attribution,
      attributionShort: "© Test",
      changes: "None.",
      dataDate: DATASET.generatedAt,
    },
  ],
  generatedAt: DATASET.generatedAt,
  launches: [{ id: "test:1", lat: 46.7, lon: 7.75 }],
  landings: [],
};

test("the list of sets leads to its files and names licence and attribution", () => {
  const { folders, pages } = buildSite({ sets: [LAUNCHES] });
  const [entry] = JSON.parse(pages.get("index.json")).sets;
  assert.equal(entry.licence, DATASET.license);
  assert.equal(entry.attribution, DATASET.attribution);
  assert.deepEqual([entry.launchCount, entry.landingCount], [1, 0]);
  for (const file of [...Object.values(entry.formats), ...Object.values(entry.files).flatMap(Object.values)]) {
    assert.ok(folders.get(path.posix.dirname(file)).has(path.posix.basename(file)));
  }
});

test("the check finds changed, missing, unlisted and misplaced files and places of a set", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-check-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const set = { ...LAUNCHES, launches: [...LAUNCHES.launches, { id: "test:2", lat: 48, lon: 8 }] };
  const folder = path.join(dir, `${FORMAT}/test`);
  const write = (value) => writeSite(dir, buildSite({ sets: [value] }));
  const errors = async (minLaunches = 2) => (await checkSet(folder, { minLaunches, minLandings: 0 })).errors;
  const tile = "launches/68/93.json";
  await write(set);
  assert.deepEqual(await errors(), []);
  assert.deepEqual(await errors(3), ["launches: the count 2 is below the minimum of 3"]);
  await writeFile(path.join(folder, "launches/1.json"), "{}");
  assert.deepEqual(await errors(), ["launches/1.json is not in the manifest"]);

  await write(set);
  await writeFile(path.join(folder, tile), (await readFile(path.join(folder, tile), "utf8")).replace("46.7", "46.8"));
  assert.ok((await errors()).includes(`${tile} has another sha256 than the manifest says`));
  await rm(path.join(folder, tile));
  assert.match((await errors())[0], /^launches\/68\/93\.json is missing or unreadable/u);

  await write(set);
  await writeFile(path.join(folder, "launches/names.tsv"), "");
  assert.deepEqual(await errors(), ["launches/names.tsv differs from the index built from the tiles"]);

  await write({ ...set, launches: [...LAUNCHES.launches, { id: "test:1", lat: 48, lon: 8 }] });
  assert.deepEqual(await errors(), ["launches/69/94.json: site test:1 is also in launches/68/93.json"]);
  const manifest = JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8"));
  manifest.launches.tiles[1].north = 47;
  await writeFile(path.join(folder, "manifest.json"), JSON.stringify(manifest));
  assert.ok((await errors()).includes("launches/69/94.json: site test:1 lies outside the tile"));
});

test("the page escapes the texts of a source", () => {
  const page = buildSite({ sets: [LAUNCHES] }).pages.get("index.html");
  assert.ok(page.includes("Test &lt;source&gt;"));
  assert.ok(!page.includes("<source>"));
});

const source = (id, licence, launches, landings = []) => ({
  ...LAUNCHES,
  id,
  title: `Source ${id}`,
  licences: [licence],
  sources: [{ ...LAUNCHES.sources[0], key: id, licences: [licence], attributionShort: `© ${id}` }],
  launches,
  landings,
});
const launches = (id, number, country, lat = 46) =>
  Array.from({ length: number }, (_, index) => ({ id: `${id}:${index}`, lat: lat + index / 1000, lon: 7, country }));
const BY = { id: "CC-BY-4.0", name: "CC BY 4.0", url: "https://example.org/by" };
const ODBL = { id: "ODbL-1.0", name: "ODbL 1.0", url: "https://example.org/odbl" };
const landings = (id, number) => Array.from({ length: number }, (_, index) => ({ id: `${id}:landing-${index}`, lat: 46, lon: 7 }));
const OPEN = source("open", BY, launches("open", 1234, "CH"), landings("open", 1));
const OSM = source("osm", ODBL, [...launches("osm", 3, "NO", 60), ...launches("osm-se", 2, "SE", 62)]);
const withMembers = (sites) => sites.map((site) => ({ ...site, members: [site.id] }));
const COMBINED = { ...OPEN, id: "both", kind: "combined", title: "Combined", launches: withMembers(OPEN.launches), landings: withMembers(OPEN.landings) };
const text = (markup) => markup.replace(/<[^>]+>/gu, "").replace(/\s+/gu, " ").trim();
const noteOf = (page) => page.match(/<p class="licence-note">([^]*?)<\/p>/u)?.[1];
const cardOf = (page, id) => page.split('<li class="source').find((part) => part.includes(`>Source ${id}<`)).split("</li>")[0];

test("the page takes numbers, licences, areas and files from the sets and shows a source outside the combined set on its own", () => {
  const page = buildSite({ sets: [OPEN, OSM, COMBINED] }).pages.get("index.html");

  const card = (id) => cardOf(page, id);
  assert.match(card("open"), /<strong>1,234<\/strong> launches[^]*Switzerland[^]*CC BY 4\.0[^]*In the combined database <code>both<\/code>/u);
  assert.match(card("osm"), /<strong>5<\/strong> launches[^]*2 countries and territories[^]*ODbL 1\.0[^]*A set of its own/u);
  const filesOf = (part) => [...part.matchAll(/href="(v\d+\/[^"]+\.(?:geojson|csv))"/gu)].map(([, address]) => address);
  const listed = (id, ...kinds) => kinds.flatMap((kind) => [`${FORMAT}/${id}/${kind}.geojson`, `${FORMAT}/${id}/${kind}.csv`]);
  assert.match(card("open"), /<strong>1<\/strong> landing place<[^]*<b>Launches<\/b>[^]*<b>Landing places<\/b>/u);
  assert.deepEqual(filesOf(card("open")), listed("open", "launches", "landings"));
  // A kind that a set does not have is not shown.
  assert.deepEqual(filesOf(card("osm")), listed("osm", "launches"));
  assert.doesNotMatch(card("osm"), /anding place/u);
  // The combined database names its own source only, and the first screen carries no numbers.
  const combinedCard = page.slice(page.indexOf('<article class="combined">'), page.indexOf("</article>"));
  assert.ok(combinedCard.includes("Source open") && !combinedCard.includes("Source osm"));
  assert.deepEqual(filesOf(combinedCard), listed("both", "launches", "landings"));
  assert.doesNotMatch(text(page.slice(page.indexOf('<div class="hero-text">'), page.indexOf("</header>"))), /\d/u);
  // A program that opens the address finds the list of sets and the description of the format.
  assert.match(page, /<link rel="alternate" type="application\/json" href="index\.json"/u);
  assert.match(page, /href="[^"]+\/docs\/v\d+\/format\.md">format description</u);
});

test("each card has the credit to show and the files to keep, and the combined one a line that leads to all its sources", () => {
  const other = source("other", ODBL, launches("other", 1, "FR"));
  const credited = (set, attribution) => ({ ...set, sources: [{ ...set.sources[0], attribution }] });
  const [open, osm, two] = [credited(OPEN, "Credit of <open>"), credited(OSM, "Credit of osm"), credited(other, "Credit of other")];
  // Two licences are a choice, and an empty set is not on the page.
  const choice = { ...credited(source("choice", BY, launches("choice", 1, "FR")), "Credit of choice"), licences: [BY, ODBL] };
  const both = { ...COMBINED, sources: [...open.sources, ...two.sources] };
  const page = buildSite({ sets: [open, osm, two, choice, both] }).pages.get("index.html");
  const creditOf = (part) => part.match(/<details class="credit">[^]*?<\/details>/u)[0];
  const lines = (credit) => [...credit.matchAll(/<p>([^]*?)<\/p>/gu)].map(([, line]) => text(line));
  const files = "Keep with the file: LICENSE.txt · NOTICE.txt";

  assert.deepEqual(lines(creditOf(cardOf(page, "open"))), ["Credit of &lt;open&gt;", files]);
  assert.deepEqual(lines(creditOf(cardOf(page, "osm"))), ["Credit of osm", files]);
  assert.match(text(cardOf(page, "choice")), /Licence ?CC BY 4\.0 or ODbL 1\.0 .*Credit of choice/u);
  const combined = creditOf(page.slice(page.indexOf('<article class="combined">')));
  const note = "This line is enough, on a page or in an app with the address as a link. It leads to all sources with their licences.";
  assert.deepEqual(lines(combined), ["Open Launches Database, https://openlaunches.org/#sources, CC BY 4.0", note, files]);
  assert.ok(combined.includes('href="#sources"') && page.includes('id="sources"'));
  for (const file of ["LICENSE.txt", "NOTICE.txt"]) {
    assert.ok(combined.includes(`href="${FORMAT}/both/${file}"`) && cardOf(page, "osm").includes(`href="${FORMAT}/osm/${file}"`), file);
  }
  assert.doesNotMatch(buildSite({ sets: [OPEN, { ...choice, launches: [] }, COMBINED] }).pages.get("index.html"), /Source choice/u);
});

test("the short note on the licences is exact for no, one and two sources outside the combined database", () => {
  const note = (...sets) => noteOf(buildSite({ sets }).pages.get("index.html"));
  const share = source("share", { id: "CC-BY-SA-4.0", name: "CC BY-SA 4.0", url: "https://example.org/by-sa" }, launches("share", 2, "FR"));

  assert.equal(
    text(note(OPEN, OSM, COMBINED)),
    "The combined database is available under CC BY 4.0. The launches of Source osm are available under ODbL 1.0. Each source keeps its own licence: " +
      "compatible ones are combined, the others are published separately. Every set comes with its licence and credits.",
  );
  assert.match(note(OPEN, OSM, COMBINED), /<a href="https:\/\/example\.org\/by">CC BY 4\.0<\/a>[^]*<a href="https:\/\/example\.org\/odbl">ODbL 1\.0<\/a>[^]*<a href="#sources">its own licence<\/a>/u);
  assert.equal(
    text(note(OPEN, COMBINED)),
    "The combined database is available under CC BY 4.0. Each source keeps its own licence: compatible ones are combined. " +
      "Every set comes with its licence and credits.",
  );
  assert.match(
    text(note(OPEN, OSM, share, COMBINED)),
    /^The combined database is available under CC BY 4\.0\. The launches of Source osm are available under ODbL 1\.0\. The launches of Source share are available under CC BY-SA 4\.0\. /u,
  );
  // Two licences are a choice.
  const choice = { ...source("choice", BY, launches("choice", 1, "FR")), licences: [BY, ODBL] };
  assert.match(text(note(OPEN, choice, COMBINED)), /The launches of Source choice are available under CC BY 4\.0 or ODbL 1\.0\./u);
  // The licence of a source outside the combined database is never given for the combined one.
  assert.doesNotMatch(text(note(OPEN, OSM, COMBINED)).split(" The launches of")[0], /ODbL/u);
});

test("llms.txt and the documents name only what is there, and the check finds a missing address and a wrong number", async () => {
  const { pages, folders } = buildSite({ sets: [OPEN, OSM, COMBINED] });
  const files = new Map([...pages, ...(await documentPages()), ["contribute/index.html", "page"]]);
  for (const [folder, built] of folders) for (const [file, content] of built) files.set(`${folder}/${file}`, content);
  const readSource = (file) => readFile(new URL(`../${file}`, import.meta.url), "utf8").catch(() => undefined);
  const errorsWith = (changes = {}) => llmsErrors(async (file) => (Object.hasOwn(changes, file) ? changes[file] : files.get(file)), readSource);
  assert.deepEqual(await errorsWith(), []);

  const llms = files.get("llms.txt");
  const data = `${FORMAT}/both/launches.geojson`;
  assert.ok(llms.includes("1,234 launches") && llms.includes(`https://openlaunches.org/${data}`));
  assert.deepEqual(await errorsWith({ "llms.txt": llms.replace("): 1,234 launches", "): 1,235 launches") }), [`llms.txt says 1,235 launches of ${data}`]);
  assert.match((await errorsWith({ [data]: "x".repeat(5_000_000) })).join("\n"), /says \d+ kB of [^]*has 5000000 bytes/u);
  assert.deepEqual(await errorsWith({ [data]: undefined }), [`llms.txt names https://openlaunches.org/${data}, which is missing`]);
  const lost = "https://github.com/open-paragliding/launch-sites/blob/master/docs/lost.md";
  assert.deepEqual(await errorsWith({ [`${FORMAT}/caching.txt`]: `[a](${lost}) [b](b.md)` }), [`${FORMAT}/caching.txt has the relative link b.md`, `${FORMAT}/caching.txt names ${lost}, which is missing`]);
});

test("the links of a document lead to the site where it has the target, else to the repository", () => {
  assert.equal(
    documentForSite(`docs/${FORMAT}/format.md`, "[a](caching.md#b) [c](../contacts.md) [d](#e) [f](https://example.org/)"),
    `[a](https://openlaunches.org/${FORMAT}/caching.txt#b) [c](https://github.com/open-paragliding/launch-sites/blob/master/docs/contacts.md) [d](#e) [f](https://example.org/)`,
  );
});

test("the example for apps loads the places in view from the built files", async () => {
  const { pages, folders } = buildSite({ sets: [OPEN, COMBINED] });
  const page = pages.get("index.html");
  assert.ok(page.indexOf('id="apps"') < page.indexOf('<ul class="sources">'));
  const code = page.match(/<pre[^>]*><code>([^]*?)<\/code>/u)[1].replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&quot;/gu, '"').replace(/&amp;/gu, "&");
  const asked = [];
  const fetch = async (address) => {
    const [, folder, file] = /^https:\/\/openlaunches\.org\/(v\d+\/[^/]+)\/(.+)$/u.exec(address);
    asked.push(file);
    return { json: async () => JSON.parse(folders.get(folder).get(file)) };
  };
  const run = (view) => new Function("fetch", `return (async () => {${code.replace(/const view = .*;/u, `const view = ${JSON.stringify(view)};`)} return launches; })()`)(fetch);
  const { lat, lon } = COMBINED.launches[0];
  assert.equal((await run({ south: lat, west: lon, north: lat, east: lon })).length, COMBINED.launches.length);
  assert.equal(asked.length, 2);
  assert.deepEqual(await run({ south: -80, west: 0, north: -79, east: 1 }), []);
});

test("the static files are copied with their subfolders, the page finds all of them, and built files win", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-static-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fixture = path.join(dir, "static");
  await mkdir(path.join(fixture, "contribute/parts"), { recursive: true });
  await writeFile(path.join(fixture, "contribute/parts/form.js"), "// form");
  await writeFile(path.join(fixture, "index.json"), "static");
  const site = buildSite({ sets: [LAUNCHES] });
  for (const from of [fixture, new URL("../site", import.meta.url).pathname]) await copyStatic(from, path.join(dir, "out"));
  await writeSite(path.join(dir, "out"), site);

  assert.equal(await readFile(path.join(dir, "out/contribute/parts/form.js"), "utf8"), "// form");
  assert.equal(await readFile(path.join(dir, "out/index.json"), "utf8"), site.pages.get("index.json"));
  const local = [...site.pages.get("index.html").matchAll(/(?:src|href|srcset)="([^"#:]+)"/gu)].map(([, address]) => address);
  assert.ok(local.includes("landing.css") && local.includes("landing.js") && local.some((address) => address.startsWith("images/")));
  // contribute/ is another page of the site, with its own files.
  for (const address of local.filter((address) => !address.endsWith("/"))) await access(path.join(dir, "out", address));
});
