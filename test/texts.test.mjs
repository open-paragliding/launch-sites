// The texts of the page and their translations.

import assert from "node:assert/strict";
import { test } from "node:test";

import { problemOf } from "../site/contribute/form.js";
import { translator } from "../site/contribute/i18n.js";
import { ENGLISH_ONLY, literalsOf, markedTexts, PAGE_FILES, readPageFile, scriptTexts, SHARED_FILES, unmarkedTexts } from "./page-texts.mjs";

test("a text without a translation is shown in English, with its values", () => {
  for (const { t, plural } of [translator("en"), translator("de", {})]) {
    assert.equal(t("No launch is known within {metres} m.", { metres: 300 }), "No launch is known within 300 m.");
    assert.deepEqual([1, 0, 21].map((count) => plural(count, "{count} result", "{count} results")), ["1 result", "0 results", "21 results"]);
    assert.equal(t("constructor"), "constructor");
  }
});

test("a translation takes the values in its own order, the forms of its language, and elements as they are", () => {
  const texts = { "{a} of {b}": "{b}: {a}", "{count} results": { one: "{count} результат", few: "{count} результата", many: "{count} результатов" } };
  const { parts, plural, t } = translator("ru", texts);
  assert.equal(t("{a} of {b}", { a: 1, b: "{a}" }), "{a}: 1");
  assert.deepEqual([1, 3, 5, 11, 21].map((count) => plural(count, "{count} result", "{count} results")), ["1 результат", "3 результата", "5 результатов", "11 результатов", "21 результат"]);
  const link = { href: "x" };
  assert.deepEqual(parts("{a} of {b}", { a: link, b: ["x", link] }), ["x", link, ": ", link]);
  // In French a million has a form of its own, which the translation need not have.
  assert.equal(translator("fr", { "{count} results": { one: "{count} résultat", other: "{count} résultats" } }).plural(1e6, "{count} result", "{count} results"), "1000000 résultats");
});

test("the search for texts reads scripts as they are written", () => {
  const source = String.raw`
    // "A comment"
    const a = /["'${"`"}/]+/u.test(x) ? t("Marked text") : "Unmarked \"text\"";
    const b = ${"`"}Hello ${"${"}t("Inner text")} and ${"${"}{ c: "one more" }.c}${"`"}; const c = plural(3 / d, "{count} dog", "{count} dogs");
    make("p", { className: "two classes" }, ...parts("Source: {link}", {}));`;
  assert.deepEqual(literalsOf(source).map(({ text }) => text), ["Marked text", 'Unmarked "text"', "Hello {} and {}", "Inner text", "one more", "{count} dog", "{count} dogs", "p", "two classes", "Source: {link}"]);
  assert.deepEqual(markedTexts(source).map(({ text, one }) => one ?? text), ["Marked text", "Inner text", "{count} dog", "Source: {link}"]);
  assert.deepEqual(unmarkedTexts(source).map(({ text }) => text), ['Unmarked "text"', "Hello {} and {}", "one more"]);
});

test("every text that the page shows is marked for translation", async () => {
  for (const name of PAGE_FILES) assert.deepEqual(unmarkedTexts(await readPageFile(name)).map(({ text }) => text), [], name);
});

test("the texts of the shared files can be translated, and the list of those that stay English is up to date", async () => {
  const texts = new Set((await scriptTexts()).map(({ text }) => text));
  assert.ok(texts.has("“{label}” is missing.") && texts.has("Closed"));
  const inFiles = new Set((await Promise.all(SHARED_FILES.map(readPageFile))).flatMap((source) => literalsOf(source).map(({ text }) => text)));
  assert.deepEqual([...ENGLISH_ONLY].filter((text) => !inFiles.has(text)), []);
});

test("a problem has its sentences for the page and the whole text in English", () => {
  assert.deepEqual(problemOf("altitude", "“{label}” cannot be read.", ["At most {max}.", { max: 9 }]), {
    field: "altitude",
    sentences: [{ text: "“{label}” cannot be read.", values: undefined }, { text: "At most {max}.", values: { max: 9 } }],
    text: "“Altitude in metres” cannot be read. At most 9.",
  });
});
