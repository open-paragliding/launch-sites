import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { compareSites, groupSites } from "../src/match.mjs";
import { sourceOf } from "../src/sets.mjs";

const { pairs, groups } = JSON.parse(await readFile(new URL("../matching/cases.json", import.meta.url), "utf8"));

for (const { note, a, b, verdict } of pairs) {
  test(`matching: ${note}`, () => {
    assert.equal(compareSites(a, b).verdict, verdict);
    assert.equal(compareSites(b, a).verdict, verdict);
  });
}

const sorted = (lists) => lists.map((ids) => [...ids].sort()).sort((a, b) => (a.join() < b.join() ? -1 : 1));

for (const { note, sites, decisions, vetoed = [], ...expected } of groups) {
  test(`grouping: ${note}`, () => {
    for (const input of [sites, sites.toReversed()]) {
      const result = groupSites(input, sourceOf, decisions);
      assert.deepEqual(sorted(result.groups), sorted(expected.groups));
      assert.deepEqual(sorted(result.candidates.map(({ a, b }) => [a, b])), sorted(expected.candidates));
      assert.deepEqual(sorted(result.vetoed), sorted(vetoed));
    }
  });
}

test("decisions that contradict each other are an error", () => {
  const sites = groups[0].sites.slice(0, 2);
  const both = [{ same: ["a:1", "b:1"] }, { different: ["a:1", "b:1"] }];
  assert.throws(() => groupSites(sites, sourceOf, both), /both join and separate/u);
});
