import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildSite, writeSite } from "../src/build-site.mjs";
import { compareContracts, readContract, siteErrors } from "../src/contract.mjs";
import { smallSets } from "./small-sets.mjs";

const CONTRACT = await readContract();

/** The differences after a change of the contract: the allowed ones, and those that break apps. */
function differences(change, before = CONTRACT) {
  const after = structuredClone(before);
  change(after, after.files.launchTile.content.fields.launches.of.fields);
  const found = compareContracts(before, after);
  const textsOf = (isAllowed) => found.filter((entry) => entry.isAllowed === isAllowed).map(({ text }) => text);
  return { allowed: textsOf(true), broken: textsOf(false) };
}

test("the contract may get optional fields, files, values of open lists and columns at the end of a CSV file", () => {
  assert.deepEqual(differences(() => {}), { allowed: [], broken: [] });
  const { allowed, broken } = differences(({ files }, launch) => {
    launch.slope = { type: "integer" };
    launch.texts.fields.history = launch.texts.fields.rules;
    launch.surface.of.values.push("moss");
    files.launchCsv.columns.push({ name: "slope", type: "integer" });
    files.extra = { address: "v2/{set}/extra.json", kind: "json", content: { type: "object", fields: {} } };
  });
  assert.deepEqual(broken, []);
  assert.deepEqual(allowed, [
    "launchTile.launches[].surface[] has the new value moss",
    "launchTile.launches[].texts.history is new",
    "launchTile.launches[].slope is new",
    "launchCsv: the column slope is new",
    "extra is new",
  ]);
});

test("everything else in the contract breaks apps", () => {
  const cases = {
    "a removed field": [(_, launch) => delete launch.elevation, /elevation is gone/u],
    "a renamed field": [(_, launch) => { launch.height = launch.elevation; delete launch.elevation; }, /elevation is gone/u],
    "a removed file": [({ files }) => delete files.launchIds, /launchIds is gone/u],
    "another type": [(_, launch) => { launch.elevation.type = "number"; }, /elevation has another type/u],
    "another type in a list": [(_, launch) => { launch.links.of = { type: "string" }; }, /links\[\] has another type/u],
    "a field that can be missing now": [(_, launch) => delete launch.lat.always, /lat is no longer always there/u],
    "a new value of a closed list": [(_, launch) => launch.status.values.push("unknown"), /status has the new value unknown/u],
    "a lost value of a closed list": [(_, launch) => launch.status.values.pop(), /status has lost the value closed/u],
    "a lost value of an open list": [(_, launch) => launch.sports.of.values.pop(), /sports\[\] has lost the value rigid/u],
    "a closed list that is open now": [(_, launch) => { launch.status.open = true; }, /another kind of list/u],
    "a new list beside good, possible and bad": [(_, launch) => { launch.wind.fields.best = launch.wind.fields.good; }, /wind\.best is new/u],
    "columns in another order": [({ files }) => files.launchCsv.columns.reverse(), /the column id has moved/u],
    "a removed column": [({ files }) => files.landingCsv.columns.splice(3, 1), /the column lat is gone/u],
    "a column in between": [({ files }) => files.launchCsv.columns.splice(1, 0, { name: "slope", type: "integer" }), /the column name has moved/u],
    "a new column of a TSV file": [({ files }) => files.launchNames.columns.push({ name: "slope", type: "integer" }), /the column slope is new/u],
    "other first lines": [({ files }) => files.launchNames.head.pop(), /other first lines/u],
    "another address": [({ files }) => { files.launchTile.address = "v2/{set}/tiles/{lat}/{lon}.json"; }, /launchTile has another address/u],
    "another number": [(contract) => { contract.format = 3; }, /the number of the format/u],
  };
  for (const [name, [change, expected]] of Object.entries(cases)) assert.match(differences(change).broken.join("\n"), expected, name);
  const final = { ...CONTRACT, final: true };
  assert.deepEqual(differences((contract) => { contract.final = true; }, { ...CONTRACT, final: false }), { allowed: ["the format is final now"], broken: [] });
  assert.deepEqual(differences((contract) => { contract.final = false; }, final).broken, ["the format is no longer final"]);
});

test("a build that breaks the contract is refused, and what the contract does not name has to be added there", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-contract-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const errorsAfter = async (file, change) => {
    await writeSite(dir, buildSite({ sets: smallSets() }));
    if (file) await writeFile(path.join(dir, file), change(await readFile(path.join(dir, file), "utf8").catch(() => "")));
    return siteErrors(dir, CONTRACT);
  };
  assert.deepEqual(await errorsAfter(), []);

  const tile = "v2/all/launches/68/93.json";
  const inTile = (change) => errorsAfter(tile, (text) => {
    const content = JSON.parse(text);
    change(content.launches[0]);
    return JSON.stringify(content);
  });
  const only = async (errors, expected) => assert.match((await errors).join("\n"), expected);
  await only(inTile((launch) => delete launch.lat), /^v2\/all\/launches\/68\/93\.json: \.launches\[\]\.lat is missing$/u);
  await only(inTile((launch) => delete launch.members), /members is missing$/u);
  await only(inTile((launch) => { launch.elevation = "900"; }), /elevation is no integer$/u);
  await only(inTile((launch) => { launch.status = "maybe"; }), /status has a value that is not in its closed list$/u);
  await only(inTile((launch) => { launch.wind.best = ["N"]; }), /wind\.best is not in its closed list$/u);
  await only(inTile((launch) => { launch.slope = 30; }), /slope is new, [^\n]*add it to docs\/v2\/contract\.json$/u);
  await only(inTile((launch) => { launch.surface = ["moss"]; }), /surface\[\] has a new value, [^\n]*add it to/u);

  const csv = "v2/all/launches.csv";
  await only(errorsAfter(csv, (text) => text.replace("lat,lon", "lon,lat")), /the columns are missing, moved or renamed$/u);
  await only(errorsAfter(csv, (text) => text.replace(",link\n", ",page\n")), /the columns are missing/u);
  await only(errorsAfter(csv, (text) => text.replaceAll(/(?<=.)\n/gu, ",1\n").replace("link,1\n", "link,slope\n")), /the column slope is new/u);
  await only(errorsAfter("v2/all/launches/ids.tsv", (text) => text.replace("member\tid", "id\tmember")), /the columns are missing/u);
  await only(errorsAfter("v2/all/launches/names.tsv", (text) => text.replace(/^#source.*\n/mu, "")), /the first lines are others/u);
  await only(errorsAfter("v2/all/extra.txt", () => "x"), /the file is new/u);
  await only(errorsAfter("index.json", (text) => text.replace("v2/all/manifest.json", "all/manifest.json")), /leads to another address/u);
});
