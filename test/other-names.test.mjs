import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { writeSite } from "../src/build-site.mjs";
import { checkFormat2 } from "../src/check-build.mjs";
import { applyCorrections } from "../src/corrections.mjs";
import { buildCsv, buildFiles } from "../src/formats/v2.mjs";
import { mergeSites } from "../src/merge.mjs";

const launch = (id, name) => ({ id, kind: "takeoff", ...(name && { name }), lat: 45, lon: 7 });
const landing = (id, name) => ({ id, name, lat: 45.02, lon: 7 });
const merge = (...sites) => mergeSites(sites);
const SOREZE = [launch("pge:1", "Soreze"), launch("ffvl:2", "SORÈZE - BERNIQUAUT")];

test("the other names are those of the members in their order, without another spelling of the name or of one another", () => {
  const { name, otherNames } = merge(
    launch("pge:1", "Col d'Œil"),
    launch("pge:2"),
    launch("pge:3", "COL-D'OEIL"),
    launch("ffvl:4", "Côte (nord)"),
    launch("ffvl:5", "cote nord"),
    launch("hpgt:a", "Berg"),
  );
  assert.equal(name, "Col d'Œil");
  assert.deepEqual(otherNames, [{ source: "ffvl", name: "Côte (nord)" }, { source: "hpgt", name: "Berg" }]);
  assert.ok(!Object.hasOwn(merge(launch("pge:1", "Hill"), launch("ffvl:2", "HILL")), "otherNames"));
  // The name of a later member is the name when the first has none, so it is no other one.
  assert.ok(!Object.hasOwn(merge(launch("pge:1"), launch("ffvl:2", "Hill")), "otherNames"));
});

test("a corrected name is the published one, and no other name is left when all members have it", () => {
  const origin = { reason: "sign", date: "2026-08-15", issue: 7 };
  const correct = ({ id, name }) => {
    const entry = { id, field: "name", was: name, value: "Berniquaut", ...origin };
    return applyCorrections({ launches: SOREZE.filter((site) => site.id === id), landings: [] }, [entry], id.split(":")[0]).launches[0];
  };
  const both = merge(...SOREZE.map(correct));
  assert.deepEqual([both.name, both.otherNames], ["Berniquaut", undefined]);
  const first = merge(correct(SOREZE[0]), SOREZE[1]);
  assert.deepEqual([first.name, first.otherNames], ["Berniquaut", [{ source: "ffvl", name: "SORÈZE - BERNIQUAUT" }]]);
});

test("a combined set has the other names in a file of their own and at the end of the table; names.tsv keeps one line for an id", async (t) => {
  const licence = { id: "CC-BY-SA-4.0", name: "CC BY-SA 4.0", url: "https://example.org/" };
  const source = (key) => ({ key, name: key, url: "https://example.org/", licences: [licence], attribution: key, dataDate: "2026-01-01T00:00:00.000Z", changes: "None." });
  const set = {
    id: "all",
    kind: "combined",
    title: "All",
    licences: [licence],
    generatedAt: "2026-01-01T00:00:00.000Z",
    sources: [source("pge"), source("ffvl")],
    launches: [merge(...SOREZE)],
    landings: [merge(landing("pge:landing-1", "Field"), landing("ffvl:landing-2", "Abbaye"))],
  };
  const files = buildFiles(set);
  assert.equal(files.get("launches/other-names.tsv"), "id\tname\npge:1\tSORÈZE - BERNIQUAUT\n");
  assert.equal(files.get("landings/other-names.tsv"), "id\tname\npge:landing-1\tAbbaye\n");
  assert.equal(files.get("launches/names.tsv").split("\n").filter((line) => line.startsWith("pge:1\t")).length, 1);
  assert.match(files.get("launches.csv"), /,landings,other_names\n.*,SORÈZE - BERNIQUAUT\n$/u);
  assert.match(files.get("landings.csv"), /,link,other_names\n/u);
  assert.doesNotMatch(buildCsv(set.launches, { withLandings: true }), /other_names/u);

  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-names-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeSite(dir, { folders: new Map([["v2/all", files]]), pages: new Map() });
  const folder = path.join(dir, "v2/all");
  const errorsOf = async () => (await checkFormat2(folder, { minLaunches: 1, minLandings: 1 })).errors.join("\n");
  assert.equal(await errorsOf(), "");
  const file = path.join(folder, "launches/other-names.tsv");
  await writeFile(file, (await readFile(file, "utf8")).replace("BERNIQUAUT", "BERNICAUT"));
  assert.match(await errorsOf(), /other-names\.tsv differs from the names in the tiles/u);
});
