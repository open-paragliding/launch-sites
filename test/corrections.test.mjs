import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { FORMAT } from "../site/contribute/form.js";
import { buildSite, writeSite } from "../src/build-site.mjs";
import { checkSite } from "../src/check-build.mjs";
import { checkCorrections, checkData, decisionErrors, textHashErrors } from "../src/check-data.mjs";
import { applyCorrections, correctionsFileErrors, readCorrections, textHashOf } from "../src/corrections.mjs";
import { importSource } from "../src/import.mjs";
import { launchErrors } from "../src/model.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { renewTextHashes } from "../src/renew-text-hashes.mjs";
import { formatJson, readJson } from "../src/source.mjs";
import * as own from "../src/sources/own.mjs";
import * as pge from "../src/sources/pge.mjs";
import { geoJson, LANDING, repository, site } from "./sites.mjs";

const ORIGIN = { reason: "seen there", date: "2026-08-15", issue: 7 };
const RECORD = { id: "12", place: "launch", name: "New hill", lat: 48, lon: 12, wind: { good: ["S"] }, observed: "2026-08-15", issue: 12 };

/** Builds the site of a repository; its checks have to pass. Returns the launches or landing places of a set and the site. */
async function build(t, root) {
  const input = await readSources(root);
  const built = buildSite({ sets: makeSets(input), sources: input.sources });
  const dir = path.join(root, "build");
  await writeSite(dir, built);
  assert.deepEqual((await checkSite(dir, input.config)).errors, []);
  const sitesOf = (set, kind = "launches") => JSON.parse(built.folders.get(`${FORMAT}/${set}`).get(`${kind}.geojson`)).features;
  return { sitesOf, text: (folder, file) => built.folders.get(folder).get(file) };
}

test("own: an empty folder passes all checks and the combined set does not name the source", async (t) => {
  const root = await repository(t);
  assert.deepEqual(await checkData(path.join(root, "sources/own"), own), { errors: [], siteCount: 0, fileCount: 0 });
  const { sitesOf, text } = await build(t, root);
  assert.deepEqual(sitesOf("own"), []);
  assert.deepEqual(JSON.parse(text(`${FORMAT}/all`, "manifest.json")).sources.map(({ key }) => key), ["pge"]);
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
  assert.match(text(`${FORMAT}/own`, "LICENSE.txt"), /CC-BY-SA-4\.0[^]*ODbL-1\.0/u);
});

test("own: a landing place gets into its set and the combined one", async (t) => {
  const record = { id: "13", place: "landing", lat: 48, lon: 12.01, observed: "2026-08-15", issue: 13 };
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
  assert.deepEqual(sitesOf("pge").map(({ properties }) => properties.landings), [undefined, undefined, [{ id: "pge:landing-3" }]]);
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

const launch = (changes = {}) => ({ id: "pge:1", name: "Hill", lat: 47, lon: 11, elevation: 900, ...changes });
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

test("a correction of a text holds when the source names its language, not when it changes the text", () => {
  const entry = (lang, text = "Rotor") => [{ source: "pge", lang, text }];
  const added = [...entry("und"), { source: "own", lang: "de", text: "Leitung" }];
  const correction = { id: "pge:1", field: "texts.warnings", was: entry("und"), value: added, ...ORIGIN };
  const apply = (warnings) => applyCorrections({ launches: [launch({ texts: { warnings } })], landings: [] }, [correction], "pge");
  assert.deepEqual(apply(entry("en")).launches[0].texts.warnings, added);
  assert.equal(apply(entry("en", "Rotor!")).outdated.length, 1);
  assert.match(launchErrors(launch({ texts: { warnings: entry("english") } })).join(), /invalid texts/u);
});

test("a corrected sport leaves the list of what the place is not for", () => {
  const correction = { id: "pge:1", field: "sports", was: null, value: ["hanggliding"], ...ORIGIN };
  const [result] = applyCorrections({ launches: [launch({ notFor: ["hanggliding"] })], landings: [] }, [correction], "pge").launches;
  assert.deepEqual([result.sports, result.notFor], [["hanggliding"], undefined]);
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

test("corrections count in every set, are named in its notice, and an outdated one does not stop the build", async (t) => {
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
    assert.match(text(`${FORMAT}/${set}`, "NOTICE.txt"), /Some values are corrected[^]+released under the licence of the set/u);
  }
  assert.doesNotMatch(text(`${FORMAT}/own`, "NOTICE.txt"), /Some values are corrected/u);
  assert.equal(
    text("reports/corrections", "outdated.tsv"),
    "record\tfield\tstate\tissue\treason\npge:1\televation\tthe source has changed the value\t7\tseen there\n",
  );
});

test("no message of the check repeats a contact or a text", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-"));
  t.after(() => rm(dir, { recursive: true }));
  const secret = "Anna 0660 1234567";
  const contacts = [{ source: "own", role: "friend", phone: secret }];
  const errorsOf = async (content) => {
    await writeFile(path.join(dir, "pge.json"), content);
    return (await checkCorrections(dir, ["pge"])).join("\n");
  };
  for (const value of [{ field: "contacts", value: contacts }, { field: "texts.rules", value: secret }, { field: "level", value: [{ system: "ippi", value: secret }] }]) {
    const errors = await errorsOf(JSON.stringify([{ id: "pge:1", field: value.field, was: null, value: value.value, ...ORIGIN }]));
    assert.match(errors, new RegExp(`\"pge:1\".*invalid ${value.field.split(".")[0]}`, "u"));
    assert.doesNotMatch(errors, /1234567|Anna/u);
  }
  const broken = await errorsOf(`[{ "phone": ${secret} }]`);
  assert.match(broken, /not valid JSON/u);
  assert.doesNotMatch(broken, /066|Anna/u);
  assert.doesNotMatch(own.checkRecord({ ...RECORD, contacts, texts: secret, observed: secret }).join(), /1234567/u);
});

test("the check finds wrong decisions; a position has to be that of a record of the decision", () => {
  const decision = { same: ["pge:1", "own:2"], position: "own:2", date: "2026-08-15", note: "one hill" };
  const errorsOf = (changes) => decisionErrors([{ ...decision, ...changes }], ["pge", "own"]).join("\n");
  assert.equal(errorsOf({}), "");
  assert.match(errorsOf({ position: "own:3" }), /decision 1 has an invalid position/u);
  assert.match(errorsOf({ same: ["pge:1", "x:2"] }), /invalid same/u);
  const { same, position, ...rest } = decision;
  assert.deepEqual(decisionErrors([{ different: same, ...rest }], ["pge", "own"]), []);
  assert.match(decisionErrors([{ different: same, position, ...rest }], ["pge", "own"]).join(), /unknown fields: position/u);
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
  const launchBy = { ...entry, id: "pge:landing-2", field: "launchBy", value: ["winch"] };
  assert.match(await errorsOf([launchBy]), /landing places do not have: launchBy/u);
  assert.match(await errorsOf([{ ...entry, value: "Ask fly@example.org" }]), /contact data/u);
  assert.match(await errorsOf([entry], "other.json"), /not of a source/u);
  const { issue, ...withoutIssue } = entry;
  assert.equal(await errorsOf([withoutIssue]), "");
  assert.match(await errorsOf([{ id: "pge:2", gone: true, reason: "seen", date: "2026-08-15" }]), /misses issue/u);
});

test("a mark holds while the name and the texts are those it was read in, whatever their language and translation", () => {
  const rules = (text, more = {}) => ({ texts: { rules: [{ source: "pge", lang: "und", text, ...more }] } });
  const { issue, ...origin } = ORIGIN;
  const mark = { id: "pge:1", field: "status", was: null, value: "closed", ...origin, textHash: textHashOf(launch(rules("Closed"))) };
  const person = { id: "pge:1", field: "elevation", was: 900, value: 950, ...ORIGIN };
  const apply = (site) => applyCorrections({ launches: [site], landings: [] }, [person, mark], "pge");
  for (const site of [launch(rules("Closed")), launch(rules("Closed", { lang: "en", machineTranslations: { fr: "Fermé" } }))]) {
    const { launches, outdated } = apply(site);
    assert.deepEqual([launches[0].status, launches[0].elevation, outdated], ["closed", 950, []]);
  }
  for (const site of [launch(rules("Open again")), launch({ ...rules("Closed"), name: "Other hill" }), launch()]) {
    const { launches, outdated } = apply(site);
    assert.deepEqual([launches[0].status, launches[0].elevation], [undefined, 950]);
    assert.deepEqual(outdated.map(({ field, state }) => [field, state]), [["status", "no longer counts: the text has changed, read it again"]]);
  }
});

test("a mark that replaces a value of the source stays when the text changes, and is reported", () => {
  const rules = (text, status = "open") => launch({ status, texts: { rules: [{ source: "ffvl", lang: "fr", text }] } });
  const { issue, ...origin } = ORIGIN;
  const mark = { id: "pge:1", field: "status", was: "open", value: "restricted", ...origin, textHash: textHashOf(rules("Interdit en mai")) };
  const apply = (site) => applyCorrections({ launches: [site], landings: [] }, [mark], "pge");
  const resultOf = ({ launches, applied, outdated }) => [launches[0].status, applied, outdated.map(({ state }) => state)];
  assert.deepEqual(resultOf(apply(rules("Interdit en mai"))), ["restricted", 1, []]);
  assert.deepEqual(resultOf(apply(rules("Interdit en juin"))), ["restricted", 1, ["still counts, but the text has changed: read it again"]]);
  // The source itself has changed the value: it wins, as without a hash.
  assert.deepEqual(resultOf(apply(rules("Interdit", "closed"))), ["closed", 0, ["the source has changed the value"]]);
});

test("the check tells a text that an import has changed from one that our own rules have changed; both can be renewed", async (t) => {
  const mark = (textHash) => ({ id: "pge:1", field: "status", was: null, value: "closed", reason: "its rules say so", date: "2026-08-15", textHash });
  const closed = site("1", 47, 11, { flight_rules: "Closed" });
  const root = await repository(t, { [`sources/paraglidingearth/sites/at.json`]: [closed], "corrections/pge.json": [mark("0".repeat(12))] });
  const errors = async () => textHashErrors((await readSources(root)).sources);
  const importRules = async (text, days) =>
    importSource({
      dir: path.join(root, "sources/paraglidingearth"),
      adapter: pge,
      answer: { raw: geoJson([{ ...closed, flight_rules: text }]), date: new Date(Date.parse("2026-01-02T03:04:05.678Z") + days * 86_400_000) },
      corrections: await readCorrections(root, "pge"),
    });
  // As after a change of the rules.
  assert.match((await errors()).join(), /^pge:1 has other texts/u);
  assert.equal(await renewTextHashes(root), 1);
  assert.deepEqual(await errors(), []);

  const { summary } = await importRules("Open again", 7);
  assert.match(summary, /Marks that no longer count[^]*\[pge:1\]\(http:\/\/example\.org\/\?site=1\) status: closed/u);
  assert.deepEqual(await errors(), []);
  const { sitesOf, text } = await build(t, root);
  assert.equal(sitesOf("pge")[0].properties.status, undefined);
  assert.match(text("reports/corrections", "outdated.tsv"), /pge:1\tstatus\tno longer counts: the text has changed, read it again/u);
  // The next import lists it only when the text has changed once more; without an id nothing is renewed that nobody has read.
  assert.match((await importRules("Open again, really", 14)).summary, /Marks that/u);
  assert.doesNotMatch((await importRules("Open again, really", 28)).summary, /Marks that/u);
  assert.equal(await renewTextHashes(root), 0);

  assert.equal(await renewTextHashes(root, ["pge:1"]), 1);
  const file = path.join(root, "sources/paraglidingearth/import.json");
  assert.ok(!Object.hasOwn(await readJson(file), "changedTexts"));
  assert.equal((await build(t, root)).sitesOf("pge")[0].properties.status, "closed");
});

test("all hashes of a record are equal, and are renewed together", async (t) => {
  const { issue, ...origin } = ORIGIN;
  const status = { id: "pge:1", field: "status", was: null, value: "closed" };
  const notFor = { id: "pge:1", field: "notFor", was: null, value: ["hanggliding"] };
  const hash = textHashOf((await readSources(await repository(t))).sources[0].originals.launches[0]);
  // One of the two is right already, and one is of a person.
  const entries = [{ ...notFor, ...origin, textHash: hash }, { ...status, ...ORIGIN, textHash: "0".repeat(12) }];
  assert.deepEqual(correctionsFileErrors(formatJson(entries), "pge"), ["the corrections of pge:1 have different values of textHash"]);
  const root = await repository(t, { "corrections/pge.json": entries });
  assert.equal(await renewTextHashes(root), 1);
  const renewed = await readCorrections(root, "pge");
  assert.deepEqual(renewed.map(({ textHash }) => textHash), [hash, hash]);
  assert.deepEqual(correctionsFileErrors(formatJson(renewed), "pge"), []);
});
