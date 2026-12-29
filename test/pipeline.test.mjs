import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { planContribution } from "../src/contribution.mjs";
import { applyCorrections, correctionErrors } from "../src/corrections.mjs";
import { outdatedText } from "../src/import-pull-request.mjs";
import { mergeSites } from "../src/merge.mjs";
import { launchErrors } from "../src/model.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { checkRecord } from "../src/sources/own.mjs";
import { issueBody, LANDING, repository, site, SOURCE } from "./sites.mjs";

const PGE_FILE = "sources/paraglidingearth/sites/at.json";
const OWN = { place: "launch", lat: 48, lon: 12, observed: "2026-08-15" };

test("a contact that the removal misses stops the build; the message names the record and the field, not the contact", async (t) => {
  // Full-width digits: the patterns of the adapter do not know them.
  const root = await repository(t, { [PGE_FILE]: [site("1", 47, 11, { going_there: "Call ＋４３ ６６０ ０１００１００" })] });
  await assert.rejects(readSources(root), ({ message }) => {
    assert.match(message, /Contact data is left in pge:1 texts\.access\. See/u);
    assert.doesNotMatch(message, /[０-９]|660/u);
    return true;
  });
});

test("a contact stops the build also when only the cleaning report would show it", async (t) => {
  const comments = "initialy imported from International Leonardo\nCall ＋４３ ６６０ ０１００１００";
  const root = await repository(t, {
    [PGE_FILE]: [site("1", 47, 11, { comments })],
    "corrections/pge.json": [{ id: "pge:1", gone: true, reason: "built over", date: "2026-08-15", issue: 7 }],
  });
  await assert.rejects(readSources(root), /Contact data is left in pge:1 texts\.comments\. See/u);
});

test("a machine translation stays with its text in a joined record; a contact in it is found, and people cannot write one", async (t) => {
  const entry = { source: "ffvl", lang: "fr", text: "Interdit par vent d'ouest.", machineTranslations: { en: "Forbidden in west wind." } };
  const place = { lat: 47, lon: 11 };
  const [first, second] = [{ id: "pge:1", ...place }, { id: "ffvl:2", ...place, texts: { rules: [entry] } }];
  const merged = mergeSites([first, second]);
  assert.deepEqual(merged.texts, { rules: [entry] });
  assert.deepEqual(launchErrors(merged), []);
  for (const machineTranslations of [{}, { fr: "x" }, { und: "x" }, { english: "x" }, { en: " " }, "x"]) {
    assert.match(launchErrors({ ...second, texts: { rules: [{ ...entry, machineTranslations }] } }).join(), /invalid texts/u);
  }

  // A correction does not depend on it, and does not take it over.
  const [was, value] = [[{ source: "ffvl", lang: "fr", text: entry.text }], [{ source: "own", lang: "fr", text: "Autorisé" }]];
  const correction = { id: "ffvl:2", field: "texts.rules", was, value, reason: "x", date: "2026-08-15", issue: 7 };
  assert.equal(applyCorrections({ launches: [second], landings: [] }, [correction], "ffvl").applied, 1);
  assert.match(correctionErrors({ ...correction, value: [entry] }, "ffvl").join(), /machine translation/u);

  const hidden = { ...entry, machineTranslations: { en: "Call ＋４３ ６６０ ０１００１００" } };
  const record = { id: "12", ...OWN, texts: { rules: [hidden] }, issue: 12 };
  assert.match(checkRecord(record).join(), /machine translation/u);
  const root = await repository(t, { [PGE_FILE]: [site("1", 47, 11)], "sources/own/sites/12.json": [record] });
  await assert.rejects(readSources(root), /Contact data is left in own:12 texts\.rules\. See/u);
});

test("a contact given for publication and a name that looks like a contact pass; a contact that the adapter removes too", async (t) => {
  const contacts = [{ source: "own", role: "club", phone: "+43 660 0100100" }, { source: "own", note: "The owner, a@example.org" }];
  const root = await repository(t, {
    [PGE_FILE]: [site("1", 47, 11, { name: "Hill@Valley", going_there: "Call +43 660 0100100" })],
    "sources/own/sites/12.json": [{ id: "12", ...OWN, contacts, issue: 12 }],
  });
  const [{ launches }] = makeSets(await readSources(root)).filter(({ kind }) => kind === "combined");
  assert.deepEqual(launches.map(({ name }) => name), [undefined, "Hill@Valley"]);
  assert.deepEqual(launches[0].contacts, contacts);
  assert.equal(launches[1].texts.access[0].text, "Call [private phone removed, see the source record]");
});

test("the merged launch takes the value of another member for one that the cleaning has removed", async (t) => {
  const comments = "initialy imported from International Leonardo";
  const record = site("1", 47, 11, { takeoff_altitude: "12400", takeoff_description: "null", comments });
  const root = await repository(t, {
    [PGE_FILE]: [record],
    "sources/own/sites/12.json": [{ id: "12", ...OWN, lat: 47, lon: 11, name: "Test hill", elevation: 1240, issue: 12 }],
  });
  const input = await readSources(root);
  const [merged] = makeSets(input).find(({ kind }) => kind === "combined").launches;
  assert.deepEqual(merged.members, ["pge:1", "own:12"]);
  assert.deepEqual([merged.elevation, merged.from.elevation, merged.texts], [1240, ["own"], undefined]);
  assert.deepEqual(
    input.sources[0].report.cleaned.map(({ rule, field }) => [rule, field]),
    [["importNotes", "texts.comments"], ["nullTexts", "texts.description"], ["impossibleElevation", "elevation"]],
  );
});

test("a contributed launch names the landing place of another source; the link ends when that one is far away or gone", async (t) => {
  const landing = { ...LANDING, landing_lat: "48.01", landing_lng: "12" };
  const pge = site("1", 48.02, 12, { landing_lat: "48.01", landing_lng: "12", landing });
  const own = (lat) => [{ id: "12", ...OWN, lat, landings: [{ id: "pge:landing-1" }], issue: 12 }];
  const landingsOf = async (files) => {
    const input = await readSources(await repository(t, { [PGE_FILE]: [pge], ...files }));
    const sets = Object.fromEntries(makeSets(input).map(({ id, launches }) => [id, launches.find((launch) => launch.id === "own:12")?.landings]));
    return { ...sets, unlinked: input.sources.find(({ key }) => key === "own").report.unlinked.length };
  };
  const file = "sources/own/sites/12.json";
  // Its own set does not have that landing place.
  assert.deepEqual(await landingsOf({ [file]: own(48.1) }), { pge: undefined, own: undefined, all: [{ id: "pge:landing-1" }], unlinked: 0 });
  assert.deepEqual(await landingsOf({ [file]: own(48.3) }), { pge: undefined, own: undefined, all: undefined, unlinked: 1 });
  const gone = [{ id: "pge:landing-1", gone: true, reason: "built over", date: "2026-08-15", issue: 7 }];
  assert.deepEqual(await landingsOf({ [file]: own(48.1), "corrections/pge.json": gone }), { pge: undefined, own: undefined, all: undefined, unlinked: 0 });
});

/** Runs a correction through the repository: the sources with its files, and the combined set they give. */
async function correct(t, files, values) {
  const about = { "change-type": "correct", observed: "2026-08-15", basis: "seen there" };
  const input = await readSources(await repository(t, files));
  const result = planContribution({ body: issueBody({ ...about, ...values }), issue: 21, input });
  assert.deepEqual(result.problems, []);
  const changed = Object.fromEntries([...result.files].filter(([, text]) => text).map(([name, text]) => [name, JSON.parse(text)]));
  const { sources } = await readSources(await repository(t, { ...files, ...changed }));
  const byId = new Map(sources.flatMap(({ launches, landings }) => [...launches, ...landings]).map((place) => [place.id, place]));
  return { sources, byId, combined: makeSets({ ...input, sources }).find(({ kind }) => kind === "combined"), corrections: Object.values(changed).flat() };
}
const listsOf = (byId, field, ids) => ids.map((id) => byId.get(id)[field]);
const withLanding = (id, lat, lon, landing, changes = {}) =>
  site(id, lat, lon, { landing_lat: landing[0], landing_lng: landing[1], landing: { ...LANDING, landing_lat: landing[0], landing_lng: landing[1], ...changes } });

test("a parking place is added to and removed from a joined landing place, and those of its other records stay", async (t) => {
  // Three records of one meadow near Palmira, Colombia, as ParaglidingEarth has them.
  const parking = (lat, lon) => ({ landing_parking_lat: lat, landing_parking_lng: lon });
  const files = {
    [PGE_FILE]: [
      { ...withLanding("10211", 3.64662, -76.1697, ["3.62363", "-76.195"]), ...parking("3.6236", "-76.195") },
      { ...withLanding("10884", 3.62095, -76.1685, ["3.62375", "-76.1947"]), ...parking("3.62341", "-76.1946") },
      { ...withLanding("21341", 3.63587, -76.1773, ["3.6238", "-76.1951"], { landing_name: "Piedechinche" }), ...parking("3.62389", "-76.1945") },
    ],
  };
  const ids = ["pge:landing-10211", "pge:landing-10884", "pge:landing-21341"];
  const [first, second, third] = [{ lat: 3.6236, lon: -76.195 }, { lat: 3.62341, lon: -76.1946 }, { lat: 3.62389, lon: -76.1945 }];
  const about = { "place-kind": "landing", "place-id": ids[0] };

  const added = await correct(t, files, { ...about, "place-parking": "3.624, -76.196" });
  assert.deepEqual(added.combined.landings.map(({ members }) => members), [ids]);
  assert.deepEqual(listsOf(added.byId, "parking", ids), [[first, { lat: 3.624, lon: -76.196 }], [second], [third]]);
  assert.deepEqual(added.combined.landings[0].parking, [first, { lat: 3.624, lon: -76.196 }]);
  assert.deepEqual(added.corrections.map(({ was, value }) => [was, value]), [[[first], [first, { lat: 3.624, lon: -76.196 }]]]);

  // One that is not there any more is no error; the removed one leaves every record that has it.
  const removed = await correct(t, files, { ...about, "place-parking": "remove 3.6236, -76.195; remove 1, 1; 3.624, -76.196" });
  assert.deepEqual(listsOf(removed.byId, "parking", ids), [[{ lat: 3.624, lon: -76.196 }], [second], [third]]);
});

test("the main landing place of a launch stays the main one through joining, a correction and a contribution", async (t) => {
  // HPGT has two landing places at this site; the main one is the same meadow as that of ParaglidingEarth.
  const hill = {
    id: "hill", site_name: "Test hill", site_url: "https://example.org/hill/", latitude: 47, longitude: 11, source: "manual", categories: ["PG"],
    landings: [{ name: "", latitude: 47.02, longitude: 11, primary: true }, { name: "Lake", latitude: 47.05, longitude: 11 }],
  };
  const [main, lake] = ["hpgt:landing-hill-47.020-11.000", "hpgt:landing-hill-47.050-11.000"];
  const base = {
    "sources/hpgt/source.json": { ...SOURCE, key: "hpgt", grants: [{ licence: "CC-BY-SA-4.0", scope: "all" }], attributionShort: "© hpgt", changes: "None." },
    "sources/hpgt/import.json": { dataDate: "2026-01-02T03:04:05.678Z" },
    "sources/hpgt/sites/no.json": [hill],
    [PGE_FILE]: [withLanding("1", 47, 11, ["47.02", "11"])],
    "sources/own/sites/13.json": [{ id: "13", ...OWN, place: "landing", name: "River", lat: 47.08, lon: 11, issue: 13 }],
  };
  const root = await repository(t, base);
  const config = JSON.parse(await readFile(path.join(root, "sets.json"), "utf8"));
  config.sources.splice(1, 0, { key: "hpgt", minLaunches: 0, minLandings: 0 });
  const files = { ...base, "sets.json": config };

  const setsOf = async (all) => new Map(makeSets(await readSources(await repository(t, all))).map((set) => [set.id, set.launches[0]?.landings]));
  const sets = await setsOf(files);
  assert.deepEqual(sets.get("hpgt"), [{ id: main, main: true }, { id: lake }]);
  // The joined landing place has the id of the first source.
  assert.deepEqual(sets.get("all"), [{ id: "pge:landing-1", main: true }, { id: lake }]);

  const about = { "place-kind": "launch", "place-id": "pge:1" };
  const { byId, combined } = await correct(t, files, { ...about, "place-landings": `own:landing-13; remove ${lake}` });
  assert.deepEqual(listsOf(byId, "landings", ["pge:1", "hpgt:hill"]), [[{ id: "pge:landing-1" }, { id: "own:landing-13" }], [{ id: main, main: true }]]);
  assert.deepEqual(combined.launches[0].landings, [{ id: "pge:landing-1", main: true }, { id: "own:landing-13" }]);
});

test("a landing place is added and removed; one that came after the form was opened stays", async (t) => {
  const own = (id, lat, values) => ({ [`sources/own/sites/${id}.json`]: [{ id, ...OWN, lat, lon: 11, ...values, issue: Number(id) }] });
  // The launch is joined of two records. The person has seen only the landing place of the first one.
  const files = {
    [PGE_FILE]: [withLanding("1", 47, 11, ["47.02", "11"])],
    ...own("12", 47, { name: "Test hill", landings: [{ id: "own:landing-14" }] }),
    ...own("13", 47.05, { place: "landing", name: "Lake" }),
    ...own("14", 47.08, { place: "landing", name: "River" }),
  };
  const about = { "place-kind": "launch", "place-id": "pge:1" };
  const ids = ["pge:1", "own:12"];
  const launchOf = ({ combined }) => combined.launches.find(({ id }) => id === "pge:1");

  const added = await correct(t, files, { ...about, "place-landings": "own:landing-13" });
  assert.deepEqual(launchOf(added).members, ids);
  assert.deepEqual(listsOf(added.byId, "landings", ids), [[{ id: "pge:landing-1" }], [{ id: "own:landing-14" }, { id: "own:landing-13" }]]);
  assert.deepEqual(launchOf(added).landings, [{ id: "pge:landing-1" }, { id: "own:landing-14" }, { id: "own:landing-13" }]);

  const removed = await correct(t, files, { ...about, "place-landings": "remove pge:landing-1; remove pge:landing-99" });
  assert.deepEqual(listsOf(removed.byId, "landings", ids), [undefined, [{ id: "own:landing-14" }]]);
  assert.deepEqual(removed.corrections.map(({ id, value }) => [id, value]), [["pge:1", []]]);

  // Without a record of the source of the landing place the launch names it all the same.
  const alone = await correct(t, { [PGE_FILE]: files[PGE_FILE], ...own("13", 47.05, { place: "landing" }) }, { ...about, "place-landings": "own:landing-13" });
  assert.deepEqual(launchOf(alone).landings, [{ id: "pge:landing-1" }, { id: "own:landing-13" }]);
});

test("a joined landing place is named by its record nearest to the launch, so the build keeps the link", async (t) => {
  const own = { id: "13", ...OWN, place: "landing", lat: 47.16, lon: 11, issue: 13 };
  // People have joined two records that are 7 km apart; the first one is published.
  const same = (position) => [{ same: ["pge:landing-1", "own:landing-13"], position, date: "2026-08-15", note: "x" }];
  for (const position of ["pge:landing-1", "own:landing-13"]) {
    const files = {
      [PGE_FILE]: [withLanding("1", 47.12, 11, ["47.1", "11"])],
      "sources/own/sites/13.json": [own],
      "matching/decisions.json": same(position),
    };
    const input = await readSources(await repository(t, files));
    const planAt = (lat) => planContribution({
      body: issueBody({ "change-type": "add", "place-kind": "launch", "site-name": "Far hill", position: `${lat}, 11`, "place-landings": "pge:landing-1", observed: "2026-08-15" }),
      issue: 21,
      input,
    });
    const [[name, text]] = planAt(46.9202).files;
    assert.deepEqual(JSON.parse(text)[0].landings, [{ id: "pge:landing-1" }]);
    const { launches } = makeSets(await readSources(await repository(t, { ...files, [name]: JSON.parse(text) }))).find(({ kind }) => kind === "combined");
    assert.deepEqual(launches.find(({ id }) => id === "own:21").landings, [{ id: "pge:landing-1" }]);
    assert.match(planAt(46.9).problems.join(), /at most 20 km/u);

    // The same for a correction, measured from the launch that gets the landing place.
    const corrected = await correct(t, { ...files, [PGE_FILE]: [files[PGE_FILE][0], site("2", 46.95, 11)] }, { "place-kind": "launch", "place-id": "pge:2", "place-landings": "own:landing-13" });
    assert.deepEqual(corrected.combined.launches.find(({ id }) => id === "pge:2").landings, [{ id: "pge:landing-1" }]);
  }
});

test("the same place to add and to remove is refused, twice to add counts once, and one that is there stays as it is", async (t) => {
  const files = {
    [PGE_FILE]: [withLanding("1", 47.02, 11.05, ["47.1", "11"]), site("2", 47, 11, { takeoff_parking_lat: "47.02", takeoff_parking_lng: "11" })],
    "sources/own/sites/13.json": [{ id: "13", ...OWN, place: "landing", lat: 47.1, lon: 11, issue: 13 }],
  };
  const input = await readSources(await repository(t, files));
  const about = { "change-type": "correct", "place-kind": "launch", "place-id": "pge:2", observed: "2026-08-15", basis: "seen there" };
  const problemsOf = (values) => planContribution({ body: issueBody({ ...about, ...values }), issue: 21, input }).problems.join();
  // Both ids are those of one joined landing place.
  assert.match(problemsOf({ "place-landings": "pge:landing-1; remove own:landing-13" }), /“Landing places of this launch” names the same entry to add and to remove/u);
  assert.match(problemsOf({ "place-parking": "47.02, 11; remove 47.020, 11.0" }), /“Parking” names the same entry to add and to remove/u);
  assert.match(problemsOf({ "place-parking": "47.02, 11" }), /these values already/u);

  const { byId } = await correct(t, files, { ...about, "place-landings": "pge:landing-1; own:landing-13", "place-parking": "47.02, 11; 47.03, 11; 47.03, 11" });
  assert.deepEqual(byId.get("pge:2").landings, [{ id: "pge:landing-1" }]);
  assert.deepEqual(byId.get("pge:2").parking, [{ lat: 47.02, lon: 11 }, { lat: 47.03, lon: 11 }]);
});

test("a landing place that people have added and that no longer exists is reported, one that the source has dropped is not", async (t) => {
  const correction = { id: "pge:1", field: "landings", was: [{ id: "pge:landing-1" }], value: [{ id: "pge:landing-1" }, { id: "own:landing-13" }], reason: "seen", date: "2026-08-15", issue: 7 };
  const { sources } = await readSources(await repository(t, {
    [PGE_FILE]: [withLanding("1", 47, 11, ["47.02", "11"])],
    "corrections/pge.json": [correction, { id: "pge:landing-1", gone: true, reason: "built over", date: "2026-08-15", issue: 8 }],
    "sources/own/sites/12.json": [{ id: "12", ...OWN, landings: [{ id: "pge:landing-99" }], issue: 12 }],
  }));
  assert.deepEqual(sources.flatMap(({ report }) => report.outdated.map(({ id, field, state, issue }) => [id, field, state, issue])), [
    ["pge:1", "landings", "the landing place own:landing-13 no longer exists", 7],
    ["own:12", "landings", "the landing place pge:landing-99 no longer exists", 12],
  ]);
  assert.match(outdatedText(sources), /- pge:1 landings: the landing place own:landing-13 no longer exists, issue 7\n- own:12/u);
  assert.equal(outdatedText([]), "");
});

test("a new contact in a record of our own leaves the stored values that the cleaning removes", async (t) => {
  const entry = (text) => [{ source: "own", lang: "und", text }];
  const record = { id: "12", ...OWN, contacts: [{ source: "own", note: "The old club" }], texts: { description: entry("null") }, issue: 12 };
  const input = await readSources(await repository(t, { "sources/own/sites/12.json": [record] }));
  const about = { "place-kind": "launch", "place-id": "own:12", observed: "2026-08-15", basis: "asked there" };
  for (const values of [{ "change-type": "correct", "place-contact": "none" }, { "change-type": "gone" }]) {
    const { problems, files } = planContribution({ body: issueBody({ ...about, ...values }), issue: 13, input });
    assert.deepEqual(problems, []);
    const { contacts, ...rest } = record;
    assert.deepEqual(JSON.parse(files.get("sources/own/sites/12.json")), [rest]);
  }
});

test("a value that the cleaning has removed is corrected from the page, and the correction holds", async (t) => {
  const record = site("1", 47, 11, { takeoff_altitude: "12400", takeoff_description: "null" });
  const root = await repository(t, { [PGE_FILE]: [record] });
  const values = {
    "change-type": "correct", "place-kind": "launch", "place-id": "pge:1", altitude: "3780", "place-description": "A steep meadow",
    observed: "2026-08-15", basis: "read on the sign",
  };
  const { problems, files } = planContribution({ body: issueBody(values), issue: 12, input: await readSources(root) });
  assert.deepEqual(problems, []);
  const corrections = JSON.parse(files.get("corrections/pge.json"));
  assert.deepEqual(corrections.map(({ field, was }) => [field, was]), [["elevation", null], ["texts.description", null]]);

  const [source] = (await readSources(await repository(t, { [PGE_FILE]: [record], "corrections/pge.json": corrections }))).sources;
  assert.deepEqual([source.report.applied, source.report.outdated], [2, []]);
  assert.equal(source.launches[0].elevation, 3780);
  assert.equal(source.launches[0].texts.description[0].text, "A steep meadow");
});

test("a place that OpenStreetMap has in two countries has both, whatever its source, a correction or a joined record says", async (t) => {
  const root = await repository(t, {
    [PGE_FILE]: [site("1", 44.43, 33.71, { countryCode: "ru" }), site("2", 45.0, 35.27, { countryCode: "ua" }), site("3", 46.1, 32.9, { countryCode: "ua" }), site("4", 45.2, 36.8, { countryCode: "ru" })],
    "corrections/pge.json": [{ id: "pge:2", field: "country", was: "UA", value: "RU", reason: "seen there", date: "2026-08-15", issue: 7 }],
  });
  const { sources } = await readSources(root);
  const launches = sources.flatMap((source) => source.launches).map(({ id, country, countries }) => [id, country ?? countries]);
  assert.deepEqual(launches, [["pge:1", ["RU", "UA"]], ["pge:2", ["RU", "UA"]], ["pge:3", "UA"], ["pge:4", "RU"]]);
  const joined = mergeSites([{ id: "pge:5", lat: 46, lon: 34, country: "UA" }, { id: "ffvl:6", lat: 46, lon: 34, countries: ["RU", "UA"] }]);
  assert.deepEqual([joined.country, joined.countries], [undefined, ["RU", "UA"]]);
  assert.deepEqual(launchErrors({ id: "pge:5", lat: 46, lon: 34, country: "UA", countries: ["RU", "UA"] }), ["has country and countries"]);
});
