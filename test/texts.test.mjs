// The texts of the page and their translations.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

import { problemOf } from "../site/contribute/form.js";
import { translator } from "../site/contribute/i18n.js";
import { PAGE_LANGUAGES } from "../src/page-languages.mjs";
import { keysOfPage, pageErrors, sitePages, translatePage } from "../src/site-pages.mjs";
import GERMAN from "./fixtures/texts/de.js";
import { ENGLISH_ONLY, literalsOf, markedTexts, PAGE_FILES, readPageFile, scriptTexts, SHARED_FILES, translationErrors, unmarkedTexts } from "./page-texts.mjs";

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

const readHtml = () => readFile(new URL("../site/contribute/index.html", import.meta.url), "utf8");

test("every language of the page has all its texts and no other", async () => {
  const [ofScripts, ofPage] = [await scriptTexts(), keysOfPage(await readHtml()).map((text) => ({ text, isPlural: false }))];
  for (const language of Object.keys(PAGE_LANGUAGES)) {
    const { default: scripts } = await import(`../site/contribute/texts/${language}.js`);
    const { default: page } = await import(`../src/page-texts/${language}.mjs`);
    // A text in both files has one translation, and a text of one file can name a button of the other.
    assert.deepEqual(Object.keys(scripts).filter((text) => Object.hasOwn(page, text) && page[text] !== scripts[text]), [], language);
    assert.deepEqual(translationErrors(language, scripts, ofScripts), [], language);
    assert.deepEqual(translationErrors(language, page, ofPage), [], language);
    assert.deepEqual(translationErrors(language, { ...scripts, ...page }, [...ofScripts, ...ofPage]), [], language);
  }
});

test("the check of a language finds missing, unknown and wrong texts", () => {
  const keys = [
    { text: "Show all" }, { text: "{count} result", isPlural: true }, { text: "“{label}” cannot be read." }, { text: "Your form is still open. “Cancel” closes it." }, { text: "Cancel" },
  ].map((key) => ({ isPlural: false, ...key, text: key.isPlural ? `${key.text}s` : key.text }));
  assert.deepEqual(translationErrors("de", GERMAN, keys), []);
  assert.deepEqual(translationErrors("de", { ...GERMAN, Cancel: "Schließen", "Show all": "", Old: "Alt" }, keys), [
    "not on the page: Old", "missing: Show all", "does not name “Schließen”: Your form is still open. “Cancel” closes it.",
  ]);
  assert.deepEqual(translationErrors("de", { ...GERMAN, "“{label}” cannot be read.": "„{name}“ ist nicht lesbar." }, keys), ["other names in braces: “{label}” cannot be read."]);
  assert.deepEqual(translationErrors("ru", GERMAN, keys), ["needs the forms few, many, one: {count} results"]);
  assert.deepEqual(translationErrors("de", { ...GERMAN, "{count} results": "{count} Treffer" }, keys), ["needs its plural forms: {count} results"]);
});

test("a page is translated between its tags and in the texts of its tags", () => {
  const html = '<meta name="viewport" content="width"><meta name="description" content="A &amp; b"><p>One <b translate="no">Brand <i>x</i></b> two.</p><input placeholder="Word" id="a"><br>&copy; 5';
  assert.equal(
    translatePage(html.replace("&copy; ", ""), (text) => `<${text}>`),
    '<meta name="viewport" content="width"><meta name="description" content="&lt;A &amp; b>"><p>&lt;One> <b translate="no">Brand <i>x</i></b> &lt;two.></p><input placeholder="&lt;Word>" id="a"><br>5',
  );
});

test("each language has a page of its own that names the others and leads to files that are there", async () => {
  const html = await readHtml();
  const languages = { de: "Deutsch", fr: "Français" };
  const marked = Object.fromEntries(keysOfPage(html).map((text) => [text, `⟦${text}⟧`]));
  const pages = sitePages(html, { languages, texts: { de: marked, fr: marked } });
  const folder = new URL("../site/", import.meta.url);
  const read = async (file) => pages.get(file) ?? (/^(?:index\.html|contribute\/texts\/\w+\.js)$/u.test(file) ? "" : readFile(new URL(file, folder), "utf8").catch(() => undefined));
  assert.deepEqual(await pageErrors(read, languages), []);
  const page = pages.get("de/contribute/index.html");
  assert.match(page, /<html lang="de">[^]*<title>⟦Map of launches[^]*<span id="language-name" translate="no">Deutsch<\/span>/u);
  assert.match(page, /<a href="\.\.\/\.\.\/" translate="no">Open Launches Database<\/a>/u);
  assert.match(page, /href="\.\.\/\.\.\/contribute\/\?language=en" hreflang="en"/u);
  assert.match(pages.get("sitemap.xml"), /<loc>https:\/\/openlaunches\.org\/fr\/contribute\/<\/loc>/u);
  assert.throws(() => sitePages(html, { languages, texts: { de: marked, fr: {} } }), /no text in fr for: Map of launches/u);
  pages.delete("fr/contribute/index.html");
  assert.ok((await pageErrors(read, languages)).includes("fr/contribute/index.html is missing"));
  // Without another language nobody sees anything of it.
  assert.deepEqual([...sitePages(html, { languages: {}, texts: {} }).keys()], ["sitemap.xml"]);
});

test("an English address leads on to the language of the person", async () => {
  const code = await readFile(new URL("../site/language.js", import.meta.url), "utf8");
  const leadsTo = (address, { browser = ["en-US"], stored = null, lang = "en" } = {}) => {
    const url = new URL(address, "https://example.org/sub/");
    let target;
    const location = { search: url.search, hash: url.hash, pathname: url.pathname, replace: (to) => (target = to) };
    const document = { currentScript: { src: "https://example.org/sub/language.js", dataset: { languages: "de fr" } }, documentElement: { lang }, addEventListener() {} };
    vm.runInNewContext(code, { URL, URLSearchParams, document, location, navigator: { languages: browser }, localStorage: { getItem: () => stored } });
    return target;
  };
  assert.equal(leadsTo("contribute/?x=1#site=a", { browser: ["nl", "de-AT", "en"] }), "/sub/de/contribute/?x=1#site=a");
  assert.equal(leadsTo("contribute/", { browser: ["de"], stored: "fr" }), "/sub/fr/contribute/");
  assert.equal(leadsTo("contribute/", { browser: ["de"], stored: "en" }), undefined);
  assert.equal(leadsTo("contribute/", { browser: ["en", "de"] }), undefined);
  assert.equal(leadsTo("contribute/", { browser: ["nl"], stored: "xx" }), undefined);
  assert.equal(leadsTo("contribute/?language=en", { browser: ["de"] }), undefined);
  assert.equal(leadsTo("contribute/?mode=signIn&oobCode=1&lang=en", { browser: ["de"] }), undefined);
  assert.equal(leadsTo("de/contribute/", { browser: ["fr"], lang: "de" }), undefined);
});
