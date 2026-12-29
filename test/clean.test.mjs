import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { cleanSites, RULES } from "../src/clean.mjs";

/** `texts` are lists of plain texts here. Without `expected` nothing may change. */
const CASES = JSON.parse(await readFile(new URL("fixtures/cleaning-cases.json", import.meta.url), "utf8"));

function siteOf({ texts, ...fields }) {
  const entriesOf = ([name, list]) => [name, list.map((text) => ({ source: "pge", lang: "und", text }))];
  const site = { id: "pge:1", kind: "takeoff", name: "Hill", lat: 47, lon: 11, ...fields };
  return texts ? { ...site, texts: Object.fromEntries(Object.entries(texts).map(entriesOf)) } : site;
}

// All rules run, so a case also shows that the others leave the site alone.
for (const { rule, note, site, expected } of CASES) {
  test(`cleaning, ${rule}: ${note}`, () => {
    const { launches, changes } = cleanSites({ launches: [siteOf(site)], landings: [] });
    assert.deepEqual(launches, [siteOf(expected ?? site)]);
    assert.deepEqual([...new Set(changes.map((change) => change.rule))], expected ? [rule] : []);
  });
}

test("a null below the note about an old import goes as well", () => {
  const site = siteOf({ texts: { comments: ["initialy imported from International Leonardo\nnull"] } });
  assert.deepEqual(cleanSites({ launches: [site], landings: [] }).launches, [siteOf({})]);
});

test("every rule has a case that it changes and one that it leaves alone", () => {
  for (const { name } of RULES) {
    const kinds = CASES.filter(({ rule }) => rule === name).map(({ expected }) => Boolean(expected));
    assert.deepEqual([...new Set(kinds)].sort(), [false, true], name);
  }
});
