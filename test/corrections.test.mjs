import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildSite, writeSite } from "../src/build-site.mjs";
import { checkSite } from "../src/check-build.mjs";
import { checkCorrections, checkData } from "../src/check-data.mjs";
import { applyCorrections } from "../src/corrections.mjs";
import { importSource } from "../src/import.mjs";
import { makeSets, readSources } from "../src/sets.mjs";
import { formatJson } from "../src/source.mjs";
import * as own from "../src/sources/own.mjs";
import { LANDING, site, SOURCE } from "./sites.mjs";

const ORIGIN = { reason: "seen there", date: "2026-08-15", issue: 7 };
const RECORD = { id: "12", kind: "takeoff", name: "New hill", lat: 48, lon: 12, wind: { good: ["S"] }, observed: "2026-08-15", issue: 12 };
const COUNTS = { count: 1, added: 0, changed: 0, removed: 0 };
const FETCHED = { dataDate: "2026-01-02T03:04:05.678Z", recordCount: 1, launches: COUNTS, landings: COUNTS };
const OWN_SOURCE = {
  ...SOURCE,
  key: "own",
  since: "2026-12-28",
  grants: ["CC-BY-SA-4.0", "ODbL-1.0"].map((licence) => ({ licence, scope: "all" })),
  attributionShort: "© own",
  changes: "None.",
  fetch: { ...SOURCE.fetch, schedule: "paused" },
};

/** A repository with ParaglidingEarth and `own`; `files` are further files by their paths. */
async function repository(t, files = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "launch-sites-own-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const licences = { "CC-BY-SA-3.0": {}, "CC-BY-SA-4.0": {}, "ODbL-1.0": {} };
  for (const id of Object.keys(licences)) licences[id] = { name: id, url: "https://example.org/" };
  const accepts = ["CC-BY-SA-3.0", "CC-BY-SA-4.0"];
  const all = {
    "sets.json": {
      licences,
      sources: [{ key: "pge", minLaunches: 1, minLandings: 0 }, { key: "own", minLaunches: 0, minLandings: 0 }],
      sets: [{ id: "all", title: "All", licence: "CC-BY-SA-4.0", accepts, minLaunches: 0, minLandings: 0 }],
    },
    "matching/decisions.json": [],
    "sources/paraglidingearth/source.json": { ...SOURCE, attributionShort: "© pge", changes: "None." },
    "sources/paraglidingearth/import.json": FETCHED,
    "sources/paraglidingearth/sites/at.json": [site("1", 47, 11)],
    "sources/own/source.json": OWN_SOURCE,
    ...files,
  };
  for (const [name, content] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), formatJson(content));
  }
  return root;
}

/** Builds the site of a repository; its checks have to pass. Returns the launches or landing places of a set and the site. */
async function build(t, root) {
  const input = await readSources(root);
  const built = buildSite({ sets: makeSets(input), sources: input.sources });
  const dir = path.join(root, "build");
  await writeSite(dir, built);
  assert.deepEqual((await checkSite(dir, input.config)).errors, []);
  const sitesOf = (set, kind = "launches") => JSON.parse(built.folders.get(`v2/${set}`).get(`${kind}.geojson`)).features;
  return { sitesOf, text: (folder, file) => built.folders.get(folder).get(file) };
}

test("own: an empty folder passes all checks and the combined set does not name the source", async (t) => {
  const root = await repository(t);
  assert.deepEqual(await checkData(path.join(root, "sources/own"), own), { errors: [], siteCount: 0, fileCount: 0 });
  const { sitesOf, text } = await build(t, root);
  assert.deepEqual(sitesOf("own"), []);
  assert.deepEqual(JSON.parse(text("v2/all", "manifest.json")).sources.map(({ key }) => key), ["pge"]);
});

test("own: a launch gets into its set and the combined one, dated by its observation, with its issue as link", async (t) => {
  const root = await repository(t, { "sources/own/sites/12.json": [RECORD] });
  assert.deepEqual((await checkData(path.join(root, "sources/own"), own)).errors, []);
  const { sitesOf, text } = await build(t, root);
  const { id, properties } = sitesOf("all").find((it) => it.id.startsWith("own:"));
  assert.equal(id, "own:12");
  assert.equal(properties.updated, "2026-08-15");
  assert.match(properties.links[0].url, /\/issues\/12$/u);
  assert.ok(!("observed" in properties) && !("issue" in properties));
  assert.match(text("v2/own", "LICENSE.txt"), /CC-BY-SA-4\.0[^]*ODbL-1\.0/u);
});

test("own: a landing place gets into its set and the combined one", async (t) => {
  const record = { id: "13", kind: "landing", lat: 48, lon: 12.01, observed: "2026-08-15", issue: 13 };
  const root = await repository(t, { "sources/own/sites/13.json": [record] });
  assert.deepEqual((await checkData(path.join(root, "sources/own"), own)).errors, []);
  const { sitesOf } = await build(t, root);
  assert.deepEqual(sitesOf("own"), []);
  for (const set of ["own", "all"]) assert.deepEqual(sitesOf(set, "landings").map(({ id }) => id), ["own:landing-13"]);
  assert.match(own.checkRecord({ ...record, flying: ["soaring"] }).join(), /order|invalid flying/u);
});

test("a landing place that is gone, or far from its launch, is not named by the launch; a correction can bring it back", async (t) => {
  const record = (id, landing) => site(id, 47, 11, { landing: { ...LANDING, ...landing } });
  const far = { landing_lat: "48.1" };
  const root = await repository(t, {
    "sources/paraglidingearth/sites/at.json": [record("1", {}), record("2", far), record("3", far)],
    "corrections/pge.json": [
      { id: "pge:landing-1", gone: true, ...ORIGIN },
      { id: "pge:landing-3", field: "position", was: { lat: 48.1, lon: 11.1 }, value: { lat: 47.1, lon: 11.1 }, ...ORIGIN },
    ],
  });
  assert.deepEqual(await checkCorrections(path.join(root, "corrections"), ["pge", "own"]), []);
  const { sitesOf, text } = await build(t, root);
  assert.deepEqual(sitesOf("pge", "landings").map(({ id }) => id), ["pge:landing-2", "pge:landing-3"]);
  assert.deepEqual(sitesOf("pge").map(({ properties }) => properties.landings), [undefined, undefined, ["pge:landing-3"]]);
  assert.match(text("reports/all", "landings/unlinked.tsv"), /\npge:2\tpge:landing-2\t122\d{3}\n$/u);
});

test("own: wrong records are named, and the import refuses the source", async (t) => {
  const errorsOf = (changes) => own.checkRecord(own.recordOf({ ...RECORD, ...changes }));
  assert.deepEqual(errorsOf({}), []);
  assert.match(errorsOf({ id: "13" }).join(), /number of its issue/u);
  assert.match(errorsOf({ observed: "2026-02-30" }).join(), /invalid observed/u);
  assert.match(errorsOf({ name: "Call +43 660 0100100" }).join(), /contact data/u);
  assert.match(own.checkRecord({ ...RECORD, author: "somebody" }).join(), /unknown fields: author/u);
  const root = await repository(t);
  const run = importSource({ dir: path.join(root, "sources/own"), adapter: own, answer: { raw: "[]", date: new Date() } });
  await assert.rejects(run, /written by people/u);
});

const launch = (changes = {}) => ({ id: "pge:1", kind: "takeoff", name: "Hill", lat: 47, lon: 11, elevation: 900, ...changes });
const statesOf = (sites, ...corrections) =>
  applyCorrections({ launches: sites, landings: [] }, corrections.map((it) => ({ ...it, ...ORIGIN })), "pge").outdated.map(({ state }) => state);

test("a correction holds while the source has the old value; else the source wins and the report tells why", () => {
  const correction = { id: "pge:1", field: "elevation", was: 900, value: 950 };
  const apply = (sites) => applyCorrections({ launches: sites, landings: [] }, [{ ...correction, ...ORIGIN }], "pge");
  assert.equal(apply([launch()]).launches[0].elevation, 950);
  assert.equal(apply([launch({ elevation: 910 })]).launches[0].elevation, 910);
  assert.deepEqual(statesOf([launch({ elevation: 910 })], correction), ["the source has changed the value"]);
  assert.deepEqual(statesOf([launch({ elevation: 950 })], correction), ["the source has the corrected value now"]);
  assert.deepEqual(statesOf([], correction), ["the source no longer has this launch"]);
  assert.deepEqual(statesOf([launch()], { ...correction, value: "high" }), ["the correction is not valid"]);
});

test("a missing value is added, a position moves as a whole, a removal counts more than other corrections", () => {
  const position = { id: "pge:1", field: "position", was: { lat: 47, lon: 11 }, value: { lat: 47.5, lon: 11.5 } };
  const text = [{ source: "own", lang: "und", text: "By bus" }];
  const access = { id: "pge:1", field: "texts.access", was: null, value: text };
  const apply = (...entries) => applyCorrections({ launches: [launch()], landings: [] }, entries.map((it) => ({ ...it, ...ORIGIN })), "pge").launches;
  const [result] = apply(position, access);
  assert.deepEqual([result.lat, result.lon, result.texts], [47.5, 11.5, { access: text }]);
  assert.deepEqual(apply({ id: "pge:1", gone: true }, access), []);
});

test("corrections count in every set of format 2, are named in its notice, and an outdated one does not stop the build", async (t) => {
  const root = await repository(t, {
    "corrections/pge.json": [
      { id: "pge:1", field: "name", was: "Test hill", value: "Right hill", ...ORIGIN },
      { id: "pge:1", field: "elevation", was: 1, value: 2, ...ORIGIN },
    ],
  });
  assert.deepEqual(await checkCorrections(path.join(root, "corrections"), ["pge", "own"]), []);
  const { sitesOf, text } = await build(t, root);
  for (const set of ["pge", "all"]) {
    assert.equal(sitesOf(set)[0].properties.name, "Right hill");
    assert.equal(sitesOf(set)[0].properties.elevation, 1220);
    assert.match(text(`v2/${set}`, "NOTICE.txt"), /Some values are corrected[^]+released under the licence of the set/u);
  }
  assert.doesNotMatch(text("v2/own", "NOTICE.txt"), /Some values are corrected/u);
  assert.equal(
    text("reports/corrections", "outdated.tsv"),
    "record\tfield\tstate\tissue\npge:1\televation\tthe source has changed the value\t7\n",
  );
});

test("a value from another source counts only in the sets with that source, which name it; an own one counts everywhere", async (t) => {
  const { issue, ...origin } = ORIGIN;
  const root = await repository(t, {
    "corrections/pge.json": [
      { id: "pge:1", field: "name", was: "Test hill", value: "Right hill", from: "pge", ...origin },
      { id: "pge:1", field: "elevation", was: 1220, value: 1300, from: "own", ...origin },
    ],
    "sources/own/sites/12.json": RECORD,
  });
  assert.deepEqual(await checkCorrections(path.join(root, "corrections"), ["pge", "own"]), []);
  const { sitesOf } = await build(t, root);
  const valuesOf = (set) => {
    const { name, elevation, from } = sitesOf(set).find(({ id }) => id === "pge:1").properties;
    return [name, elevation, from];
  };
  assert.deepEqual(valuesOf("pge").slice(0, 2), ["Right hill", 1220]);
  assert.deepEqual(valuesOf("all"), ["Right hill", 1300, { "*": "pge", elevation: "own" }]);
});

test("the check finds wrong corrections", async (t) => {
  const entry = { id: "pge:2", field: "name", was: "A", value: "B", ...ORIGIN };
  const errorsOf = async (entries, name = "pge.json") => {
    const root = await repository(t, { [`corrections/${name}`]: entries });
    return (await checkCorrections(path.join(root, "corrections"), ["pge"])).join("\n");
  };
  assert.match(await errorsOf([entry, { ...entry, id: "pge:1" }]), /order/u);
  assert.match(await errorsOf([entry, entry]), /same field/u);
  assert.match(await errorsOf([{ ...entry, id: "ffvl:2" }]), /not of the source pge/u);
  assert.match(await errorsOf([{ ...entry, field: "links" }]), /invalid field/u);
  const kind = { ...entry, id: "pge:landing-2", field: "kind", value: "winch" };
  assert.match(await errorsOf([kind]), /landing places do not have: kind/u);
  assert.match(await errorsOf([{ ...entry, value: "Ask fly@example.org" }]), /contact data/u);
  assert.match(await errorsOf([entry], "other.json"), /not of a source/u);
  const { issue, ...withoutIssue } = entry;
  assert.match(await errorsOf([withoutIssue]), /needs either an issue or the source/u);
  assert.match(await errorsOf([{ id: "pge:2", field: "name", was: "A", value: "B", from: "x", reason: "seen", date: "2026-08-15" }]), /unknown source: x/u);
  assert.match(await errorsOf([{ id: "pge:2", gone: true, reason: "seen", date: "2026-08-15" }]), /issue/u);
});
