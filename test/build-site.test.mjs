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
  await writeSite(dir, buildSite([SET]));

  assert.deepEqual((await checkBuild(path.join(dir, "v1/test"), 2)).errors, []);
  for (const [file, text] of buildFiles(SET)) {
    assert.equal(await readFile(path.join(dir, "v1/test", file), "utf8"), text);
  }
  assert.match(await readFile(path.join(dir, "v1/test/LICENSE.txt"), "utf8"), /CC BY-SA 3\.0, https:\/\/example\.org\/licence/u);
});

test("the list of sets leads to the files and names licence and attribution", () => {
  const { folders, pages } = buildSite([SET]);
  const [entry] = JSON.parse(pages.get("index.json")).sets;
  assert.equal(entry.licence, DATASET.license);
  assert.equal(entry.attribution, DATASET.attribution);
  assert.equal(entry.siteCount, 2);
  assert.ok(folders.get(path.posix.dirname(entry.formats.v1)).has("manifest.json"));
});

test("the page escapes the texts of a source", () => {
  assert.ok(buildSite([SET]).pages.get("index.html").includes("Test &lt;source&gt;"));
});
