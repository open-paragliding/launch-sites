import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { fieldsWithContact } from "../site/contribute/personal-data.js";
import { cleanSites, RULES } from "../src/clean.mjs";

/** `texts` are lists of plain texts here. Without `expected` nothing may change. */
const CASES = JSON.parse(await readFile(new URL("fixtures/cleaning-cases.json", import.meta.url), "utf8"));

function siteOf({ texts, ...fields }) {
  const entriesOf = ([name, list]) => [name, list.map((text) => ({ source: "pge", lang: "und", text }))];
  const site = { id: "pge:1", name: "Hill", lat: 47, lon: 11, ...fields };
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

test("contact data that a tag or an entity has hidden, or glued to a word, is found after the cleaning", () => {
  const hidden = [
    "pilot<b>@example</b>.org",
    "pilot<b>@</b>example.org",
    "pilot&#64;example.org",
    "Info<b>+43 660 0100100</b>please",
    "Info<b>+43 660</b><i> 0100100</i>please",
    "Info<b>+43</b>660<i>0100100</i>please",
    "Info<b>&#43;43 660 0100100</b>",
    "Info<b>００４３ ６６０</b>０１００１００please",
    "Info<ul><li>+43 660<br>0100100</li></ul>",
    "Info<a href='https://example.org/'>+43 660 0100100</a>",
  ];
  const { launches } = cleanSites({ launches: [siteOf({ texts: { comments: hidden } })], landings: [] });
  launches[0].texts.comments.forEach(({ text }, index) => assert.deepEqual(fieldsWithContact([{ field: "comments", text }]), ["comments"], hidden[index]));
});

test("long runs of white space, tags and open links take no long time", () => {
  const long = " ".repeat(200_000);
  const many = ["<b>", "<br>", "<li> ", "<a>x", "<a x=1 ", "<a href=https://example.org ", "<a href='https://example.org'>x"];
  const comments = [`a${long}b`, `a${long}<br>${long}b`, `a${long}<p>${long}b`, `<a${long}`, `<b${long}x`, ...many.map((part) => part.repeat(30_000))];
  const started = performance.now();
  cleanSites({ launches: [siteOf({ texts: { comments } })], landings: [] });
  assert.ok(performance.now() - started < 2000);
});
