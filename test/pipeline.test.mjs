import { test } from "node:test";
import assert from "node:assert/strict";

import { planContribution } from "../src/contribution.mjs";
import { makeSets, readSources } from "../src/pipeline.mjs";
import { issueBody, LANDING, repository, site } from "./sites.mjs";

const PGE_FILE = "sources/paraglidingearth/sites/at.json";
const OWN = { kind: "takeoff", lat: 48, lon: 12, observed: "2026-08-15" };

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

test("a contact given for publication and a name that looks like a contact pass; a contact that the adapter removes too", async (t) => {
  const contact = [{ source: "own", lang: "und", text: "Club office, +43 660 0100100" }];
  const root = await repository(t, {
    [PGE_FILE]: [site("1", 47, 11, { name: "Hill@Valley", going_there: "Call +43 660 0100100" })],
    "sources/own/sites/12.json": [{ id: "12", ...OWN, texts: { contact }, issue: 12 }],
  });
  const [{ launches }] = makeSets(await readSources(root)).filter(({ kind }) => kind === "combined");
  assert.deepEqual(launches.map(({ name }) => name), [undefined, "Hill@Valley"]);
  assert.deepEqual(launches[0].texts, { contact });
  assert.equal(launches[1].texts.access[0].text, "Call [phone removed]");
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
  assert.deepEqual([merged.elevation, merged.from.elevation, merged.texts], [1240, "own", undefined]);
  assert.deepEqual(
    input.sources[0].report.cleaned.map(({ rule, field }) => [rule, field]),
    [["importNotes", "texts.comments"], ["nullTexts", "texts.description"], ["impossibleElevation", "elevation"]],
  );
});

test("a contributed launch names the landing place of another source; the link ends when that one is far away or gone", async (t) => {
  const landing = { ...LANDING, landing_lat: "48.01", landing_lng: "12" };
  const pge = site("1", 48.02, 12, { landing_lat: "48.01", landing_lng: "12", landing });
  const own = (lat) => [{ id: "12", ...OWN, lat, landings: ["pge:landing-1"], issue: 12 }];
  const landingsOf = async (files) => {
    const input = await readSources(await repository(t, { [PGE_FILE]: [pge], ...files }));
    const sets = Object.fromEntries(makeSets(input).map(({ id, launches }) => [id, launches.find((launch) => launch.id === "own:12")?.landings]));
    return { ...sets, unlinked: input.sources.find(({ key }) => key === "own").report.unlinked.length };
  };
  const file = "sources/own/sites/12.json";
  // Its own set does not have that landing place.
  assert.deepEqual(await landingsOf({ [file]: own(48.1) }), { pge: undefined, own: undefined, all: ["pge:landing-1"], unlinked: 0 });
  assert.deepEqual(await landingsOf({ [file]: own(48.3) }), { pge: undefined, own: undefined, all: undefined, unlinked: 1 });
  const gone = [{ id: "pge:landing-1", gone: true, reason: "built over", date: "2026-08-15", issue: 7 }];
  assert.deepEqual(await landingsOf({ [file]: own(48.1), "corrections/pge.json": gone }), { pge: undefined, own: undefined, all: undefined, unlinked: 0 });
});

test("a new contact in a record of our own leaves the stored values that the cleaning removes", async (t) => {
  const entry = (text) => [{ source: "own", lang: "und", text }];
  const record = { id: "12", ...OWN, texts: { description: entry("null"), contact: entry("The old club") }, issue: 12 };
  const input = await readSources(await repository(t, { "sources/own/sites/12.json": [record] }));
  const about = { "place-kind": "launch", "place-id": "own:12", observed: "2026-08-15", basis: "asked there" };
  for (const values of [{ "change-type": "correct", "place-contact": "none" }, { "change-type": "gone" }]) {
    const { problems, files } = planContribution({ body: issueBody({ ...about, ...values }), issue: 13, input });
    assert.deepEqual(problems, []);
    const { contact, ...texts } = record.texts;
    assert.deepEqual(JSON.parse(files.get("sources/own/sites/12.json")), [{ ...record, texts }]);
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
