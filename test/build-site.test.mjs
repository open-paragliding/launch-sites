import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildFiles } from "../src/build.mjs";
import { buildSite, writeSite } from "../src/build-site.mjs";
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
  assert.ok(buildSite({ sets: [LAUNCHES] }).pages.get("index.html").includes("Test &lt;source&gt;"));
});
