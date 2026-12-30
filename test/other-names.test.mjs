import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { FORMAT } from "../site/contribute/form.js";
import { writeSite } from "../src/build-site.mjs";
import { checkSet } from "../src/check-build.mjs";
import { applyCorrections } from "../src/corrections.mjs";
import { buildCsv, buildFiles } from "../src/formats/v2.mjs";
import { mergeSites } from "../src/merge.mjs";

const launch = (id, name) => ({ id, ...(name && { name }), lat: 45, lon: 7 });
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

test("the other names of a member stay, with their language, once each", () => {
  const names = [{ source: "pge", name: "富士山", lang: "ja" }, { source: "pge", name: "Berniquaut", lang: "fr" }];
  const member = { ...launch("pge:1", "Soreze"), otherNames: names };
  assert.deepEqual(merge(member).otherNames, names);
  assert.deepEqual(merge(member, launch("ffvl:2", "BERNIQUAUT"), launch("own:3", "Other")).otherNames, [...names, { source: "own", name: "Other" }]);
});

test("a name in a language stays whatever its spelling, once for each language, and stands for the same one without", () => {
  const own = (name, lang) => ({ source: "own", name, lang });
  const names = [own("Soréze", "fr"), own("SOREZE", "en"), own("Soréze", "de")];
  const member = { ...launch("own:3", "Soreze"), otherNames: [...names, own("Soréze", "fr")] };
  assert.deepEqual(merge(launch("pge:1", "Soreze"), launch("ffvl:2", "Sorèze"), member).otherNames, names);
  assert.deepEqual(merge(launch("pge:1", "Hill"), launch("ffvl:2", "SORÈZE"), { ...launch("own:3"), otherNames: names.slice(0, 1) }).otherNames, names.slice(0, 1));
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

test("a combined set has the other names in a file of their own and in a column of the table; names.tsv keeps one line for an id", async (t) => {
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
  const rowOf = (file) => files.get(file).split("\n").slice(0, 2).map((line) => line.split(","));
  for (const file of ["launches.csv", "landings.csv"]) {
    const [columns, values] = rowOf(file);
    assert.equal(values[columns.indexOf("other_names")], file === "launches.csv" ? "SORÈZE - BERNIQUAUT" : "Abbaye");
  }
  assert.doesNotMatch(buildCsv(set.launches, { kind: "launches" }), /other_names/u);

  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-names-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeSite(dir, { folders: new Map([[`${FORMAT}/all`, files]]), pages: new Map() });
  const folder = path.join(dir, `${FORMAT}/all`);
  const errorsOf = async () => (await checkSet(folder, { minLaunches: 1, minLandings: 1 })).errors.join("\n");
  assert.equal(await errorsOf(), "");
  const file = path.join(folder, "launches/other-names.tsv");
  await writeFile(file, (await readFile(file, "utf8")).replace("BERNIQUAUT", "BERNICAUT"));
  assert.match(await errorsOf(), /other-names\.tsv differs from the names in the tiles/u);
});

test("the table has the facts of launches and landing places without the texts", () => {
  const facts = {
    official: false, surface: ["grass", "ramp"],
    status: "closed", wind: { good: ["S"], bad: ["N", "NE"] }, sports: ["paragliding"], amenities: ["toilet", "windsock"], notFor: ["hanggliding"], accessBy: ["car", "4wd"], walkMinutes: 5,
    radio: [{ source: "own", channel: "143.9875 MHz", use: "club" }, { source: "own", channel: "CB 20" }],
    contacts: [{ source: "own", role: "club", phone: "+43 660 0100100" }],
    level: [{ system: "ippi", value: "4" }, { system: "bhpa", value: "CP", sport: "paragliding" }],
  };
  const landingIds = [{ id: "ffvl:landing-2", main: true }, { id: "ffvl:landing-3" }];
  const launches = [mergeSites([{ ...launch("pge:1", "Hill"), ...facts, launchBy: ["hill", "winch"], landings: landingIds }])];
  const landings = [{ ...landing("ffvl:landing-2", "Field"), ...facts, kind: "top" }];
  const common = "sports,not_for,level,wind_good,wind_possible,wind_bad,status,official,surface";
  const values = "paragliding,hanggliding,ippi 4 | bhpa CP paragliding,S,,N NE,closed,false,grass ramp";
  assert.equal(
    buildCsv(launches, { kind: "launches", withOtherNames: true }),
    `id,name,other_names,lat,lon,elevation,height_difference,country,launch_by,${common},landings,access_by,walk_minutes,amenities,radio,sources,link\n` +
      `pge:1,Hill,,45,7,,,,hill winch,${values},ffvl:landing-2 ffvl:landing-3,car 4wd,5,toilet windsock,143.9875 MHz (club) | CB 20,pge,\n`,
  );
  assert.equal(
    buildCsv(landings, { kind: "landings" }),
    `id,name,lat,lon,elevation,country,kind,${common},access_by,walk_minutes,amenities,radio,sources,link\nffvl:landing-2,Field,45.02,7,,,top,${values},car 4wd,5,toilet windsock,143.9875 MHz (club) | CB 20,ffvl,\n`,
  );
});
