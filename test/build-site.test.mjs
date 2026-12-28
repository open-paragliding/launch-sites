import { test } from "node:test";
import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildFiles } from "../src/build.mjs";
import { buildSite, copyStatic, writeSite } from "../src/build-site.mjs";
import { checkBuild } from "../src/check-build.mjs";
import { DATASET, site } from "./sites.mjs";

const SET = {
  id: "test",
  licenceUrl: "https://example.org/licence",
  changes: "None.",
  dataset: { ...DATASET, name: "Test <source>" },
  sites: [site("1", 46.7, 7.75), site("2", 48, 8)],
};

test("a set is published in its own folder with its licence, its data files unchanged", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-site-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeSite(dir, buildSite({ sets: [], v1: [SET] }));

  assert.deepEqual((await checkBuild(path.join(dir, "v1/test"), 2)).errors, []);
  for (const [file, text] of buildFiles(SET)) {
    assert.equal(await readFile(path.join(dir, "v1/test", file), "utf8"), text);
  }
  assert.match(await readFile(path.join(dir, "v1/test/LICENSE.txt"), "utf8"), /CC BY-SA 3\.0, https:\/\/example\.org\/licence/u);
});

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
  sites: [{ id: "test:1", kind: "takeoff", lat: 46.7, lon: 7.75 }],
};

test("the list of sets leads to the files of both formats and names licence and attribution", () => {
  const { folders, pages } = buildSite({ sets: [LAUNCHES], v1: [SET] });
  const [entry] = JSON.parse(pages.get("index.json")).sets;
  assert.equal(entry.licence, DATASET.license);
  assert.equal(entry.attribution, DATASET.attribution);
  assert.equal(entry.siteCount, 1);
  for (const file of [...Object.values(entry.formats), ...Object.values(entry.files)]) {
    assert.ok(folders.get(path.posix.dirname(file)).has(path.posix.basename(file)));
  }
});

test("the page escapes the texts of a source", () => {
  const page = buildSite({ sets: [LAUNCHES] }).pages.get("index.html");
  assert.ok(page.includes("Test &lt;source&gt;"));
  assert.ok(!page.includes("<source>"));
});

test("the page takes numbers, licences and areas from the sets and shows a source outside the combined set on its own", () => {
  const source = (id, licence, sites) => ({
    ...LAUNCHES,
    id,
    title: `Source ${id}`,
    licences: [licence],
    sources: [{ ...LAUNCHES.sources[0], key: id, licences: [licence], attributionShort: `© ${id}` }],
    sites,
  });
  const launches = (id, number, country) =>
    Array.from({ length: number }, (_, index) => ({ id: `${id}:${index}`, kind: "takeoff", lat: 46 + index / 1000, lon: 7, country }));
  const open = source("open", { id: "CC-BY-4.0", name: "CC BY 4.0", url: "https://example.org/by" }, launches("open", 1234, "CH"));
  const osm = source("osm", { id: "ODbL-1.0", name: "ODbL 1.0", url: "https://example.org/odbl" }, [
    ...launches("osm", 3, "NO"),
    ...launches("osm-se", 2, "SE"),
  ]);
  const combined = { ...open, id: "both", kind: "combined", title: "Combined", sites: open.sites.map((site) => ({ ...site, members: [site.id] })) };
  const page = buildSite({ sets: [open, osm, combined] }).pages.get("index.html");

  const card = (id) => page.split('<li class="source').find((part) => part.includes(`>Source ${id}<`));
  assert.match(card("open"), /<strong>1,234<\/strong> launches[^]*Switzerland[^]*CC BY 4\.0[^]*In the combined database <code>both<\/code>/u);
  assert.match(card("osm"), /<strong>5<\/strong> launches[^]*2 countries and territories[^]*ODbL 1\.0[^]*A set of its own/u);
  assert.match(page, /href="v2\/osm\/sites\.geojson"/u);
  // The prompt for an agent names the list of sets, the format, the combined set and its licence.
  const prompt = page.slice(page.indexOf('<pre id="prompt-text"'), page.indexOf("</pre>"));
  for (const part of ["launch-sites/index.json", "#format-2", "&quot;both&quot;", "CC BY 4.0", "attribution"]) assert.ok(prompt.includes(part), part);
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
  assert.ok(local.includes("landing.css") && local.some((address) => address.startsWith("images/")));
  // contribute/ is another page of the site, with its own files.
  for (const address of local.filter((address) => !address.endsWith("/"))) await access(path.join(dir, "out", address));
});
