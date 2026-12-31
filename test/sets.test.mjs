import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { FORMAT } from "../site/contribute/form.js";
import { buildSite, commitTime, writeSite } from "../src/build-site.mjs";
import { checkSite } from "../src/check-build.mjs";
import { mergeSites } from "../src/merge.mjs";
import { launchErrors } from "../src/model.mjs";
import { makeSets } from "../src/pipeline.mjs";
import * as ffvl from "../src/sources/ffvl.mjs";

const CONFIG = JSON.parse(await readFile(new URL("../sets.json", import.meta.url), "utf8"));

const launch = (id, changes = {}) => {
  const source = id.split(":")[0];
  return {
    id,
    name: `Test hill`,
    lat: 45,
    lon: 6,
    links: [{ source, url: `https://example.org/${id}` }],
    ...changes,
  };
};
const landing = (id, changes = {}) => {
  const { name: _name, ...rest } = launch(id);
  return { ...rest, lat: 45.1, elevation: 400, ...changes };
};
const source = (key, licences, launches, dataDate = "2026-01-02T03:04:05.678Z", landings = []) => ({
  key,
  name: `Source ${key}`,
  url: "https://example.org/",
  grants: licences.map((licence) => ({ licence, scope: "all" })),
  attribution: `Data of ${key}, {dataDate}.`,
  attributionShort: `© ${key}`,
  changes: "None.",
  minLaunches: 1,
  minLandings: 0,
  folder: `sources/${key}`,
  dataDate,
  launches,
  landings,
  report: { dropped: [], applied: 0, outdated: [], unlinked: [] },
});

const SOURCES = [
  source("pge", ["CC-BY-SA-3.0"], [launch("pge:1", { elevation: 900, wind: { good: ["W"] } }), launch("pge:2", { lat: 47 })]),
  source("ffvl", ["etalab-2.0"], [launch("ffvl:7", { elevation: 910, wind: { good: ["NW", "W"] } })], "2026-03-01T00:00:00.000Z"),
  source("osm", ["ODbL-1.0"], [launch("osm:n5")]),
  source("own", ["ODbL-1.0", "CC-BY-SA-4.0"], [launch("own:1", { lat: 48 })]),
];
const input = (sources = SOURCES, decisions = []) => ({
  config: {
    ...CONFIG,
    sources: sources.map(({ key, minLaunches, minLandings }) => ({ key, minLaunches, minLandings })),
    sets: CONFIG.sets.map((set) => ({ ...set, minLaunches: 1, minLandings: 0 })),
  },
  sources,
  decisions,
});
const setOf = (id, ...args) => makeSets(input(...args)).find((set) => set.id === id);

test("a source enters a combined set only with a licence that the set accepts", () => {
  const combined = setOf("combined-by-sa");
  assert.deepEqual(combined.sources.map(({ key, licences }) => [key, licences.map(({ id }) => id)]), [
    ["pge", ["CC-BY-SA-3.0"]],
    ["ffvl", ["etalab-2.0"]],
    ["own", ["CC-BY-SA-4.0"]],
  ]);
  assert.ok(!JSON.stringify(combined).includes("osm"));
  assert.ok(!CONFIG.sets.some((set) => set.licence.startsWith("CC-BY-SA") && set.accepts.includes("ODbL-1.0")));
});

test("each source has a set of its own, with all licences it offers", () => {
  assert.deepEqual(setOf("own").licences.map(({ name }) => name), ["ODbL 1.0", "CC BY-SA 4.0"]);
  assert.deepEqual(setOf("osm").launches.map(({ id }) => id), ["osm:n5"]);
});

test("an unknown licence and a grant for some fields only stop the build", () => {
  assert.throws(() => makeSets(input([source("pge", ["secret"], [])])), /does not know the licence secret/u);
  const partial = { ...SOURCES[0], grants: [{ licence: "CC-BY-SA-3.0", scope: "facts" }] };
  assert.throws(() => makeSets(input([partial])), /not supported/u);
});

test("a merged launch takes each value from one source and names it", () => {
  const [merged] = setOf("combined-by-sa").launches.filter((site) => site.id === "pge:1");
  assert.deepEqual(merged.members, ["pge:1", "ffvl:7"]);
  assert.equal(merged.elevation, 900);
  assert.deepEqual(merged.wind, { good: ["NW", "W"] });
  assert.deepEqual(merged.from, { "*": ["pge"], wind: ["ffvl"] });
  assert.deepEqual(merged.links.map((link) => link.source), ["pge", "ffvl"]);
});

test("a joined launch has what each member lists, and names the sources", () => {
  const merged = mergeSites([
    launch("pge:1", { launchBy: ["winch"], flying: ["thermal"], sports: ["paragliding"] }),
    launch("ffvl:7", { launchBy: ["hill"], flying: ["hike"], notFor: ["paragliding", "hanggliding"] }),
  ]);
  assert.deepEqual([merged.launchBy, merged.flying], [["hill", "winch"], ["thermal", "hike"]]);
  // What one source has among its sports is not in notFor, as with the bad winds.
  assert.deepEqual([merged.sports, merged.notFor], [["paragliding"], ["hanggliding"]]);
  assert.deepEqual(merged.from, { "*": ["pge"], launchBy: ["pge", "ffvl"], flying: ["pge", "ffvl"], notFor: ["ffvl"] });
  assert.deepEqual(launchErrors(merged), []);
  // Exact duplicates are published once.
  const [club, owner, channel] = [{ source: "own", role: "club", phone: "1" }, { source: "own", note: "Jo" }, { source: "own", channel: "CB 20" }];
  const both = mergeSites([
    launch("pge:1", { contacts: [club], radio: [channel], amenities: ["windsock"] }),
    launch("ffvl:7", { contacts: [owner, club], radio: [channel, { ...channel, use: "air" }], amenities: ["toilet"] }),
  ]);
  assert.deepEqual([both.contacts, both.radio, both.amenities], [[club, owner], [channel, { ...channel, use: "air" }], ["toilet", "windsock"]]);
  assert.deepEqual(launchErrors(both), []);
  assert.deepEqual(mergeSites([launch("pge:1", { landings: [{ id: "pge:landing-1" }] }), launch("hpgt:a", { landings: [{ id: "pge:landing-1", main: true }] })]).landings, [
    { id: "pge:landing-1", main: true },
  ]);
});

test("a wind with a good direction counts more than the preferred source, else any wind is taken", () => {
  const members = [launch("pge:1", { wind: { good: ["W"] } }), launch("ffvl:7", { wind: { bad: ["E"] } })];
  const prefer = { wind: ["ffvl", "pge"] };
  assert.deepEqual(mergeSites(members, prefer).wind, { good: ["W"], bad: ["E"] });
  assert.deepEqual(mergeSites([launch("pge:1"), members[1]], prefer).wind, { bad: ["E"] });
});

test("the position that a decision names counts with its elevation, follows its record, and may be missing", () => {
  const decision = { same: ["pge:2", "ffvl:7"], position: "ffvl:7" };
  const resultOf = (changes) => {
    const ffvl = launch("ffvl:7", { lat: 45.2, elevation: 800, ...changes });
    const sources = [
      source("pge", ["CC-BY-SA-3.0"], [launch("pge:2", { lat: 45.1, elevation: 700 })]),
      source("ffvl", ["etalab-2.0"], changes ? [ffvl] : []),
    ];
    const set = setOf("combined-by-sa", sources, [decision]);
    const [{ id, lat, elevation, members, from }] = set.launches;
    return [[id, lat, elevation, members.length], [from.position, from.elevation], set.report.positions];
  };
  assert.deepEqual(resultOf({}), [["pge:2", 45.2, 800, 2], [["ffvl"], ["ffvl"]], []]);
  // Far away as well: the word of people counts more than the distance.
  assert.deepEqual(resultOf({ lat: 45.3, elevation: 850 }), [["pge:2", 45.3, 850, 2], [["ffvl"], ["ffvl"]], []]);
  // The position of one record never gets the elevation of another one.
  assert.deepEqual(resultOf({ elevation: undefined })[0], ["pge:2", 45.2, undefined, 2]);
  assert.deepEqual(resultOf(undefined), [["pge:2", 45.1, 700, 1], [undefined, undefined], [{ ...decision, state: "missing" }]]);
});

test("a second position in a group, also in one that the rules made, is reported; one of a source outside the set is not", () => {
  const sources = [
    source("pge", ["CC-BY-SA-3.0"], [launch("pge:1"), launch("pge:2", { lat: 45.1 })]),
    source("ffvl", ["etalab-2.0"], [launch("ffvl:7", { lat: 45.2 })]),
    source("osm", ["ODbL-1.0"], [launch("osm:n1", { lat: 45.3 })]),
  ];
  const positionsOf = (...decisions) => {
    const { launches, report } = setOf("combined-by-sa", sources, decisions);
    return [launches[0].lat, report.positions.map(({ position, state }) => [position, state])];
  };
  const first = { same: ["pge:1", "ffvl:7"], position: "ffvl:7" };
  const second = { same: ["pge:1", "pge:2"], position: "pge:2" };
  const expected = [45.1, [["ffvl:7", "pge:2 of another decision counts"]]];
  assert.deepEqual(positionsOf(first, second), expected);
  assert.deepEqual(positionsOf(second, first), expected);
  assert.deepEqual(positionsOf(first), [45.2, []]);
  // The rules join hpgt:a with pge:1, so an import can bring two decisions together.
  sources.push(source("hpgt", ["CC-BY-4.0"], [launch("hpgt:a"), launch("hpgt:b", { lat: 45.4 })]));
  const byRules = positionsOf(first, { same: ["hpgt:a", "hpgt:b"], position: "hpgt:b" });
  assert.deepEqual(byRules, [45.2, [["hpgt:b", "ffvl:7 of another decision counts"]]]);
  assert.deepEqual(positionsOf({ same: ["pge:1", "osm:n1"], position: "osm:n1" })[1], []);
});

test("bad winds of all members stay, unless the chosen wind calls them good or possible, and their sources are named", () => {
  const prefer = { wind: ["ffvl", "pge"] };
  const merge = (...winds) => {
    const ids = ["pge:1", "ffvl:7", "hpgt:hill"];
    const { wind, from } = mergeSites(winds.map((wind, index) => launch(ids[index], { wind })), prefer);
    return [wind, from];
  };
  const pge = { good: ["S"], bad: ["N", "E", "SW", "W"] };
  assert.deepEqual(merge(pge, { good: ["SW"], possible: ["W"] }), [
    { good: ["SW"], possible: ["W"], bad: ["N", "E"] },
    { "*": ["pge"], wind: ["ffvl"], "wind.bad": ["pge"] },
  ]);
  assert.deepEqual(merge(pge, { good: ["SW"], bad: ["NW"] }, { good: ["SW"], bad: ["NE"] }), [
    { good: ["SW"], bad: ["N", "NE", "E", "W", "NW"] },
    { "*": ["pge"], wind: ["ffvl"], "wind.bad": ["ffvl", "pge", "hpgt"] },
  ]);
  // Nothing to add: the list has one source.
  assert.deepEqual(merge({ good: ["S"], bad: ["N"] }, { good: ["S"], bad: ["N", "E"] })[1], { "*": ["pge"], wind: ["ffvl"] });
  // The added directions can come from the source that all other fields have.
  const two = [launch("pge:1", { wind: { good: ["S"], bad: ["N"] } }), launch("pge:2", { wind: { good: ["S"], bad: ["E"] } })];
  assert.deepEqual([mergeSites(two).wind.bad, mergeSites(two).from], [["N", "E"], { "*": ["pge"] }]);
});

test("each value of `from` must be a list of source keys", () => {
  const [merged] = setOf("combined-by-sa").launches.filter((site) => site.id === "pge:1");
  const errorsOf = (from) => launchErrors({ ...merged, from }).join();
  assert.equal(errorsOf({ "*": ["pge"], "wind.bad": ["ffvl", "pge"] }), "");
  for (const from of [{ "*": "pge" }, { "*": ["ffvl pge"] }, { "*": [null] }, { "*": [["pge"]] }, { "*": [] }, { wind: ["ffvl"] }, ["pge"]]) {
    assert.match(errorsOf(from), /invalid from/u);
  }
});

test("texts of all members stay, and the strictest status wins", () => {
  const text = (name) => ({ description: [{ source: name, lang: "und", text: name }] });
  const merged = mergeSites([
    launch("pge:1", { status: "open", texts: text("pge") }),
    launch("ffvl:7", { status: "closed", texts: text("ffvl") }),
  ]);
  assert.deepEqual(merged.texts.description.map((entry) => entry.source), ["pge", "ffvl"]);
  assert.equal(merged.status, "closed");
  assert.deepEqual(merged.from.status, ["ffvl"]);
});

test("the id is that of the senior source, stays when a source joins or leaves, and splits into the old ids", () => {
  const ids = (...args) => setOf("combined-by-sa", ...args).launches.map((site) => site.id);
  assert.deepEqual(ids(), ["own:1", "pge:1", "pge:2"]);
  assert.deepEqual(ids(SOURCES.filter(({ key }) => key !== "ffvl")), ["own:1", "pge:1", "pge:2"]);
  assert.deepEqual(ids(SOURCES, [{ different: ["pge:1", "ffvl:7"] }]), ["ffvl:7", "own:1", "pge:1", "pge:2"]);
});

const text = (source, words) => ({ description: [{ source, lang: "und", text: words }] });
const WITH_LANDINGS = [
  source(
    "pge",
    ["CC-BY-SA-3.0"],
    [
      launch("pge:1", { landings: [{ id: "pge:landing-1" }] }),
      launch("pge:2", { name: "Other hill", lat: 45.05, landings: [{ id: "pge:landing-2" }] }),
      launch("pge:3", { name: "Far hill", lat: 46, landings: [{ id: "pge:landing-3" }] }),
    ],
    undefined,
    [
      landing("pge:landing-1", { texts: text("pge", "Meadow") }),
      landing("pge:landing-2", { lat: 45.1002, texts: text("pge", "Meadow") }),
      landing("pge:landing-3", { lat: 46.1 }),
    ],
  ),
  source("ffvl", ["etalab-2.0"], [launch("ffvl:7", { lat: 48 })], undefined, [
    landing("ffvl:landing-7", { name: "TEST HILL - LES PRES", lat: 45.1005, status: "closed", texts: text("ffvl", "Pré") }),
  ]),
  source("osm", ["ODbL-1.0"], [launch("osm:n5")], undefined, [landing("osm:landing-n5")]),
];

test("a landing place that launches and sources share appears once, and the launches lead to it", () => {
  const { launches, landings } = setOf("combined-by-sa", WITH_LANDINGS);
  assert.deepEqual(landings.map(({ id, members }) => [id, members]), [
    ["pge:landing-1", ["pge:landing-1", "pge:landing-2", "ffvl:landing-7"]],
    ["pge:landing-3", ["pge:landing-3"]],
  ]);
  const [shared] = landings;
  assert.deepEqual([shared.name, shared.status, shared.lat], ["TEST HILL - LES PRES", "closed", 45.1]);
  assert.deepEqual(shared.from, { "*": ["pge"], name: ["ffvl"], status: ["ffvl"] });
  assert.deepEqual(shared.texts.description.map((entry) => entry.text), ["Meadow", "Pré"]);
  assert.deepEqual(launches.map((it) => [it.id, it.landings]), [
    ["ffvl:7", undefined],
    ["pge:1", [{ id: "pge:landing-1" }]],
    ["pge:2", [{ id: "pge:landing-1" }]],
    ["pge:3", [{ id: "pge:landing-3" }]],
  ]);
  assert.equal(setOf("pge", WITH_LANDINGS).landings.length, 3);
});

test("a launch that is a landing place too does not join it with another landing place of its source", () => {
  const record = (id, name, functions, latitude) => ({
    id,
    toponym: name,
    possible_usages_text: "parapente",
    flying_functions_text: functions,
    latitude,
    longitude: 6,
    altitude: 400,
    status: "actif",
  });
  const records = [record("32", "PRAT", "décollage;atterrissage", 45), record("9", "PRAT bas", "atterrissage", 45.0003)];
  const both = {
    ...source("ffvl", ["etalab-2.0"], records.map(ffvl.normalize).filter(Boolean), undefined, records.flatMap(ffvl.landingsOf)),
    hasLandingRecords: ffvl.hasLandingRecords,
  };
  const { launches, landings } = setOf("combined-by-sa", [both]);
  assert.deepEqual(landings.map(({ members }) => members), [["ffvl:landing-32"], ["ffvl:landing-9"]]);
  assert.deepEqual(launches.map((it) => it.landings), [[{ id: "ffvl:landing-32" }]]);
});

test("launches and landing places are published apart, and a link to nowhere is found", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-landings-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { config } = input(WITH_LANDINGS);
  const site = buildSite({ sets: makeSets(input(WITH_LANDINGS)) });
  await writeSite(dir, site);
  assert.deepEqual((await checkSite(dir, config)).errors, []);
  for (const [file, content] of site.folders.get(`${FORMAT}/combined-by-sa`)) {
    if (file.startsWith("launches")) assert.doesNotMatch(content, /Meadow|LES PRES/u);
  }

  const broken = structuredClone(WITH_LANDINGS);
  broken[0].landings.pop();
  await writeSite(dir, buildSite({ sets: makeSets({ ...input(broken), config: { ...config, sets: [] } }) }));
  assert.deepEqual((await checkSite(dir, { ...config, sets: [] })).errors, [
    `${FORMAT}/pge: pge:3 names the unknown landing place pge:landing-3`,
  ]);
});

test("the date of a set is the time of the last commit that changed its inputs", () => {
  const sets = makeSets({ ...input(), changedAt: (paths) => paths.join(" ") });
  assert.deepEqual(sets.slice(-1).concat(sets[0]).map((set) => set.generatedAt), [
    "sets.json src languages/own.json translations/en/own.json matching sources/pge corrections/pge.json languages/pge.json translations/en/pge.json sources/ffvl corrections/ffvl.json languages/ffvl.json translations/en/ffvl.json sources/own corrections/own.json languages/own.json translations/en/own.json",
    "sets.json src languages/own.json translations/en/own.json sources/pge corrections/pge.json languages/pge.json translations/en/pge.json",
  ]);
});

test("Git tells the time of a change only for committed files with their whole history", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-git-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", ...args], {
    cwd: dir,
    env: { ...process.env, ...(args[0] === "commit" && { GIT_COMMITTER_DATE: args.at(-1) }) },
    stdio: "ignore",
  });
  assert.equal(commitTime(dir, ["a"]), undefined);
  git("init");
  for (const [file, date] of [["a", "2026-01-02T03:04:05+01:00"], ["b", "2026-02-02T00:00:00Z"]]) {
    await writeFile(path.join(dir, file), file);
    git("add", file);
    git("commit", "--no-gpg-sign", "-m", date);
  }
  assert.equal(commitTime(dir, ["a"]), "2026-01-02T02:04:05.000Z");
  assert.equal(commitTime(dir, ["a", "b"]), "2026-02-02T00:00:00.000Z");
  await writeFile(path.join(dir, "a"), "changed");
  assert.equal(commitTime(dir, ["a"]), undefined);
  assert.equal(commitTime(dir, ["b"]), "2026-02-02T00:00:00.000Z");
  git("clone", "--depth", "1", `file://${dir}`, path.join(dir, "shallow"));
  assert.equal(commitTime(path.join(dir, "shallow"), ["a"]), undefined);
});

test("without Git the date of a set is that of its newest source", () => {
  assert.equal(setOf("combined-by-sa").generatedAt, "2026-03-01T00:00:00.000Z");
  assert.equal(setOf("pge").generatedAt, "2026-01-02T03:04:05.678Z");
});

test("the built site passes its check, is the same for another order of the sites, and names every source", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-sets-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const site = buildSite({ sets: makeSets(input()) });
  await writeSite(dir, site);
  const { config } = input();
  assert.deepEqual((await checkSite(dir, config)).errors, []);

  const reversed = SOURCES.map((entry) => ({ ...entry, launches: entry.launches.toReversed() }));
  assert.deepEqual(buildSite({ sets: makeSets(input(reversed)) }), site);

  const files = site.folders.get(`${FORMAT}/combined-by-sa`);
  assert.equal(files.get("launches/ids.tsv"), "member\tid\nffvl:7\tpge:1\nown:1\town:1\npge:1\tpge:1\npge:2\tpge:2\n");
  assert.equal(JSON.parse(files.get("launches.geojson")).features.length, 3);
  for (const text of ["Data of pge, 2026-01-02.", "Data of ffvl, 2026-03-01.", "Data of own", "removed from\nthe texts of the sources. A contact"]) {
    assert.ok(files.get("NOTICE.txt").includes(text));
  }

  config.sets[0].accepts = ["CC-BY-SA-3.0", "CC-BY-SA-4.0"];
  assert.deepEqual((await checkSite(dir, config)).errors, [
    `${FORMAT}/combined-by-sa: The licence of ffvl is not accepted in this set`,
  ]);
});
