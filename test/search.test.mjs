import assert from "node:assert/strict";
import { test } from "node:test";

import { fold, readIds, readNames, searchNames, tellApart } from "../site/contribute/search.js";

const launches = (...rows) => readNames(["#launch-names\t1", "#columns\tid\tlatitude\tlongitude\tcountry\tname", ...rows.map((row) => row.join("\t")), ""].join("\n"), "id\tname\npge:1\tDer Säntis\n");
const LAUNCHES = launches(
  ["pge:1", 47.2, 9.3, "ch", "Hoher Kasten"],
  ["pge:2", 47.6, 11.5, "de", "Brauneck"],
  ["pge:3", 45.8, 11.8, "it", "Monte Grappa"],
  ["pge:4", 45.9, 11.9, "it", "Grappa"],
  ["pge:5", 45.1, 11.1, "it", "Grappa Sud, Monte"],
  ["pge:6", 60, 8, "no", "Øvre Bølgen"],
  ["pge:7", 50, 20, "pl", "Żar Łysa"],
  ["pge:8", 40, 30, "tr", "Kapısuyu"],
  ["pge:9", 47, 10, "at", "Großer Berg"],
  ["pge:20", 47.61, 11.51, "de", "Brauneck"],
);
const found = (text, options) => searchNames(LAUNCHES, text, options).map(({ id }) => id);

test("case, accents and special letters do not matter", () => {
  assert.equal(fold("  L'Été -- ŒUVRE İstanbul "), "l ete oeuvre istanbul");
  for (const [text, id] of [["ovre bolgen", "pge:6"], ["ØVRE", "pge:6"], ["zar lysa", "pge:7"], ["KAPISUYU", "pge:8"], ["grosser", "pge:9"], ["GROẞER", "pge:9"]]) assert.deepEqual(found(text), [id], text);
});

test("the whole name comes first, then its beginning, a later word, all words in any order, and the middle of a word", () => {
  assert.deepEqual(found("grappa"), ["pge:4", "pge:5", "pge:3"]);
  assert.deepEqual(found("monte grap"), ["pge:3", "pge:5"]);
  assert.deepEqual(found("neck brau"), ["pge:2", "pge:20"]);
  assert.deepEqual(found("eck"), ["pge:2", "pge:20"]);
  assert.deepEqual([found("g"), found(" - "), found("nowhere")], [[], [], []]);
});

test("a launch is found by another name too, once, and says by which one", () => {
  const [launch, ...others] = searchNames(LAUNCHES, "santis");
  assert.deepEqual([launch.id, launch.name, launch.otherName, others.length], ["pge:1", "Hoher Kasten", "Der Säntis", 0]);
});

test("of equal names the nearest comes first, and what tells them apart is said", () => {
  assert.deepEqual(found("brauneck", { distanceTo: ({ lat }) => 100 - lat }), ["pge:20", "pge:2"]);
  const digits = (count) => ({ lat }) => lat.toFixed(count);
  const details = [() => "", digits(1), digits(3), ({ id }) => id];
  const said = (...rows) => [...tellApart([...launches(...rows).values()], details).values()];
  assert.deepEqual(said(["pge:1", 47.11, 9, "ch", "A"], ["pge:2", 47.11, 9, "ch", "B"], ["pge:3", 47.11, 9, "at", "A"]), ["", "", ""]);
  assert.deepEqual(said(["pge:1", 47.11, 9, "ch", "A"], ["pge:2", 47.31, 9, "ch", "a"]), ["47.1", "47.3"]);
  assert.deepEqual(said(["pge:1", 47.11, 9, "ch", "A"], ["pge:2", 47.12, 9, "ch", "A"], ["pge:3", 47.3, 9, "ch", "A"]), ["47.110", "47.120", "47.3"]);
  assert.deepEqual(said(["pge:1", 47.11, 9, "ch", "A"], ["pge:2", 47.11, 9, "ch", "A"]), ["pge:1", "pge:2"]);
  assert.equal(found("a", { limit: 1 }).length, 0);
  assert.equal(found("gr", { limit: 2 }).length, 2);
});

test("the record of a source leads to its launch", () => {
  assert.equal(readIds("member\tid\nffvl:1000\tpge:1\n").get("ffvl:1000"), "pge:1");
});
