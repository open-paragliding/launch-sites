// What has changed in a text, as the page marks it before it is sent.

import assert from "node:assert/strict";
import { test } from "node:test";

import { textDiff } from "../site/contribute/diff.js";

/** A version in one line, with what has changed in brackets. */
const marked = (parts) => parts.map(({ text, isChanged }) => (isChanged ? `[${text}]` : text)).join("");
const diff = (before, after) => Object.values(textDiff(before, after)).map(marked);

test("only the words that differ are marked", () => {
  assert.deepEqual(diff("close to the Montmin launch.\nhttps://a.example/", "close to the Montmin lau\nhttps://a.example/"), ["close to the Montmin [launch.]\nhttps://a.example/", "close to the Montmin [lau]\nhttps://a.example/"]);
  assert.deepEqual(diff("Crane at Doussard.", "There is a crane at Doussard."), ["[Crane] at Doussard.", "[There is a crane] at Doussard."]);
  assert.deepEqual(diff("900 m", "950 m"), ["[900] m", "[950] m"]);
});

test("what is only added or only removed is marked on one side", () => {
  assert.deepEqual(diff("Mind the cable.", "Mind the cable. Land in the north."), ["Mind the cable.", "Mind the cable.[ Land in the north.]"]);
  assert.deepEqual(diff("No landing here today", "No landing today"), ["No landing here today".replace("here ", "[here ]"), "No landing today"]);
  assert.deepEqual(diff("one\ntwo", "one\n\ntwo").map((text) => text.replaceAll(/[[\]]/gu, "")), ["one\ntwo", "one\n\ntwo"]);
});

test("the parts of each side are the whole text, also of languages without spaces and of long texts", () => {
  const long = Array.from({ length: 3000 }, (_, index) => `word${index}`);
  for (const [before, after] of [["在山顶起飞", "在山脚起飞"], ["", "new"], ["same", "same"], [long.join(" "), long.toReversed().join(" ")], ["a  b\tc", "a b c"]]) {
    const sides = textDiff(before, after);
    assert.deepEqual([sides.before, sides.after].map((parts) => parts.map(({ text }) => text).join("")), [before, after]);
  }
  assert.deepEqual(textDiff("same", "same").after, [{ text: "same", isChanged: false }]);
});
