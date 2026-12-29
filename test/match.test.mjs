import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { groupSites, LANDING_RULES, LAUNCH_RULES } from "../src/match.mjs";
import { sourceOf } from "../src/model.mjs";

const readCases = async (file) => JSON.parse(await readFile(new URL(`../matching/${file}`, import.meta.url), "utf8"));
const LAUNCH_CASES = await readCases("cases.json");
const LANDING_CASES = await readCases("landing-cases.json");

const sorted = (lists) => lists.map((ids) => [...ids].sort()).sort((a, b) => (a.join() < b.join() ? -1 : 1));

for (const [kind, { pairs, groups }, rules] of [
  ["launches", LAUNCH_CASES, LAUNCH_RULES],
  ["landing places", LANDING_CASES, LANDING_RULES],
]) {
  for (const { note, a, b, verdict } of pairs) {
    test(`matching ${kind}: ${note}`, () => {
      assert.equal(rules.compare(a, b).verdict, verdict);
      assert.equal(rules.compare(b, a).verdict, verdict);
    });
  }
  for (const { note, sites, decisions, vetoed = [], ...expected } of groups) {
    test(`grouping ${kind}: ${note}`, () => {
      for (const input of [sites, sites.toReversed()]) {
        const result = groupSites(input, sourceOf, decisions, rules);
        assert.deepEqual(sorted(result.groups), sorted(expected.groups));
        assert.deepEqual(sorted(result.candidates.map(({ a, b }) => [a, b])), sorted(expected.candidates));
        assert.deepEqual(sorted(result.vetoed), sorted(vetoed));
      }
    });
  }
}

test("decisions that contradict each other are an error", () => {
  const sites = LAUNCH_CASES.groups[0].sites.slice(0, 2);
  const both = [{ same: ["a:1", "b:1"] }, { different: ["a:1", "b:1"] }];
  assert.throws(() => groupSites(sites, sourceOf, both), /both join and separate/u);
});
