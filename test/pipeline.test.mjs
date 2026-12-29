import { test } from "node:test";
import assert from "node:assert/strict";

import { makeSets, readSources } from "../src/pipeline.mjs";
import { repository, site } from "./sites.mjs";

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
