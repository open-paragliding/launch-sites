// The texts of the page and their translations.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";

import { CONSENT, CONTACT_CONSENT, licenceParts, LICENCES, ORGANISATION_CONSENT, problemOf } from "../site/contribute/form.js";
import { translator } from "../site/contribute/i18n.js";
import { buildSite } from "../src/build-site.mjs";
import { languageErrors, readLanguages } from "../src/page-texts.mjs";
import { blocksOf } from "../src/privacy-page.mjs";
import { CONTRIBUTE, contributePages, keysOfPage, LANDING, pageErrors, PRIVACY, textsOfPage, TRANSLATED, translatePage } from "../src/site-pages.mjs";
import { idInLanguage } from "../src/text-files.mjs";
import { ENGLISH_ONLY, literalsOf, markedTexts, PAGE_FILES, readPageFile, scriptTexts, SHARED_FILES, siteTexts, translationErrors, unmarkedTexts } from "../src/text-keys.mjs";
import { DATASET } from "./sites.mjs";

/** A few texts in German. */
const GERMAN = {
  "Show all": "Alles zeigen",
  "{count} results": { one: "{count} Treffer", other: "{count} Treffer" },
  "“{label}” cannot be read.": "„{label}“ ist nicht lesbar.",
  Cancel: "Abbrechen",
  "Your form is still open. “Cancel” closes it.": "Dein Formular ist noch offen. „Abbrechen“ schließt es.",
  "Tell me in the {group:Telegram group}.": "Sag es mir in der {group:Telegram-Gruppe}.",
};

test("a text without a translation is shown in English, with its values", () => {
  for (const { t, plural } of [translator("en"), translator("de", {})]) {
    assert.equal(t("No launch is known within {metres} m.", { metres: 300 }), "No launch is known within 300\u00a0m.", "a number and its unit stay in one line");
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
  assert.deepEqual(translator("de", GERMAN).parts("Tell me in the {group:Telegram group}.", { group: (words) => [words] }), ["Sag es mir in der ", "Telegram-Gruppe", "."]);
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

test("the search for texts ends with the file, also inside a comment, a text or an expression", () => {
  for (const source of ["// A comment", "/* A comment", 'const a = "Open', "const a = `Open ${b", "const a = /[open"]) assert.ok(Array.isArray(literalsOf(source)), source);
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

test("every language that the site offers has all its texts and no other", async () => {
  for (const { code, errors } of await readLanguages()) assert.deepEqual(errors, [], code);
});

test("the check of a language finds missing, unknown and wrong texts", () => {
  const keys = [
    { text: "Show all" }, { text: "{count} result", isPlural: true }, { text: "“{label}” cannot be read." }, { text: "Your form is still open. “Cancel” closes it." }, { text: "Cancel" },
    { text: "Tell me in the {group:Telegram group}." },
  ].map((key) => ({ isPlural: false, ...key, text: key.isPlural ? `${key.text}s` : key.text }));
  assert.deepEqual(translationErrors("de", GERMAN, keys), []);
  assert.deepEqual(translationErrors("de", { ...GERMAN, Cancel: "Schließen", "Show all": "", Old: "Alt" }, keys), [
    "not used: Old", "missing: Show all", "does not name “Schließen”: Your form is still open. “Cancel” closes it.",
  ]);
  assert.deepEqual(translationErrors("de", { ...GERMAN, "“{label}” cannot be read.": "„{name}“ ist nicht lesbar." }, keys), ["other names in braces: “{label}” cannot be read."]);
  assert.deepEqual(translationErrors("de", { ...GERMAN, "Tell me in the {group:Telegram group}.": "Sag es mir in der {group}." }, keys), ["other names in braces: Tell me in the {group:Telegram group}."]);
  assert.deepEqual(translationErrors("de", { ...GERMAN, Cancel: 5, "Show all": " Alles" }, keys), ["is empty or has spaces around it: Show all", "is no text: Cancel"]);
  assert.match(languageErrors("german", { name: "Deutsch", texts: GERMAN }, keys)[0], /code of a language/u);
  assert.match(languageErrors("de", { texts: GERMAN }, keys)[0], /must have "name"/u);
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

test("what a person agrees to is stored and sent in English on every page", async () => {
  // The texts that are sent come from form.js, which knows no language; the translation is only shown.
  for (const name of SHARED_FILES) assert.doesNotMatch(await readPageFile(name), /i18n\.js|navigator|document/u, name);
  const [account, form] = await Promise.all(["account.js", "contribute.js"].map(readPageFile));
  assert.match(account, /sendEntry\(queue, \{[^}]*\bconsent: CONSENT, values \}\)/u);
  assert.match(form, /const consentText = \(\) => consentFor\(byId\("contact-role"\)\.value\);/u);
  assert.match(form, /values\["contact-consent"\] = byId\("contact-consent"\)\.checked \? consentText\(\) : "";/u);
  assert.equal(CONSENT, "I collected this data myself or have the right to share it. I license it under CC BY-SA 4.0 or ODbL 1.0, at the choice of the recipient. The project may also contribute it to OpenStreetMap under its Contributor Terms and release it under other free and open licences.");
});

test("the names of the licences are links in the statement, and a translation without them is refused", () => {
  const parts = licenceParts(CONSENT);
  assert.deepEqual(parts.filter((part) => typeof part !== "string"), Object.entries(LICENCES).map(([text, url]) => ({ text, url })));
  assert.equal(parts.map((part) => part.text ?? part).join(""), CONSENT);
  for (const text of [CONTACT_CONSENT, ORGANISATION_CONSENT]) assert.deepEqual(licenceParts(text), [text]);
  const check = (text) => translationErrors("de", { [CONSENT]: text }, [{ text: CONSENT, isPlural: false }]);
  assert.deepEqual(check("Lizenz: CC BY-SA 4.0 oder ODbL 1.0."), []);
  assert.deepEqual(check("Lizenz: CC-BY-SA 4.0 oder ODbL 1.0."), [`does not name CC BY-SA 4.0: ${CONSENT}`]);
});

/** A language in which every letter is another one: what stays Latin on a page is not translated. */
async function strangeLanguage(forms) {
  const strange = (text) => text.replace(/\{\w+:?|CC BY-SA 4\.0|ODbL 1\.0|\p{L}/gu, (part) => (/^(?:\{|CC|ODbL)/u.test(part) ? part : "ж"));
  const texts = (await siteTexts()).map(({ text, isPlural }) => [text, isPlural ? Object.fromEntries(forms.map((form) => [form, strange(text)])) : strange(text)]);
  return { name: "Deutsch", texts: Object.fromEntries(texts) };
}

test("each language has pages of its own that name the others and lead to files that are there", async () => {
  const html = await readHtml();
  const languages = { de: await strangeLanguage(["one", "other"]), ru: await strangeLanguage(["one", "few", "many"]) };
  for (const [code, { name, texts }] of Object.entries(languages)) assert.deepEqual(languageErrors(code, { name, texts }, await siteTexts()), []);
  const licences = [{ id: "ODbL-1.0", name: "ODbL 1.0", url: "https://example.org/odbl" }];
  const from = (key) => ({ key, name: "Hill club", url: DATASET.url, licences, attribution: "Credit.", attributionShort: "©", changes: "None.", dataDate: DATASET.generatedAt });
  const texts = { rules: [{ source: "a", lang: "fr", text: "Interdit" }] };
  const stored = new Map([["en", { machine: new Map([["a", { [idInLanguage(texts.rules[0])]: "Forbidden" }]]), people: new Map() }]]);
  const launches = [{ id: "a:1", texts, lat: 46.7, lon: 7.75, country: "CH", members: ["a:1", "a:2"] }, { id: "a:3", lat: 47, lon: 8, country: "AT", members: ["a:3"] }];
  const set = (id, more) => ({ id, kind: "source", title: "Hill club", licences, sources: [from(id)], generatedAt: DATASET.generatedAt, launches, landings: [], ...more });
  const [{ title }] = JSON.parse(await readFile(new URL("../sets.json", import.meta.url), "utf8")).sets;
  const site = buildSite({ sets: [set("a"), set("b"), set("all", { kind: "combined", title, sources: [from("a")], landings: [{ id: "a:landing-1", lat: 46.7, lon: 7.7, members: ["a:landing-1"] }] })], stored, languages });
  const pages = new Map([...site.pages, ...contributePages(html, { languages, scriptKeys: (await scriptTexts()).map(({ text }) => text) })]);
  for (const [folder, files] of site.folders) for (const [file, text] of files) pages.set(`${folder}/${file}`, text);
  const read = async (file) => pages.get(file) ?? readFile(new URL(`../site/${file}`, import.meta.url), "utf8").catch(() => undefined);
  assert.deepEqual(await pageErrors(read, ["de", "ru"]), []);

  const page = pages.get(`de/${CONTRIBUTE}index.html`);
  assert.match(page, /<html lang="de">[^]*<title>ж[^]*<span translate="no">Deutsch<\/span>/u);
  assert.match(page, /<a href="\.\.\/\.\.\/de\/" translate="no">Open Launches Database<\/a>/u);
  assert.match(page, /href="\.\.\/\.\.\/contribute\/\?language=en" hreflang="en"/u);
  assert.match(pages.get("sitemap.xml"), /<loc>https:\/\/openlaunches\.org\/ru\/contribute\/<\/loc>/u);
  const landing = pages.get(`de/${LANDING}index.html`);
  assert.match(landing, /href="\.\.\/de\/contribute\/"[^]*href="\.\.\/de\/translations\/"[^]*href="\.\.\/index\.json"/u);
  const translated = pages.get(`de/${TRANSLATED}index.html`);
  assert.match(translated, /<a href="\.\.\/\.\.\/de\/" translate="no">Open Launches Database<\/a>[^]*<h3>Englisch<\/h3>[^]*<strong>100\s%<\/strong>[^]*href="\.\.\/\.\.\/v2\/all\/translations\/en\.json"/u);

  const privacy = pages.get(`de/${PRIVACY}index.html`);
  assert.match(privacy, /<a href="\.\.\/\.\.\/de\/contribute\/">ж+<\/a>/u);
  assert.match(landing, /<footer[^]*href="\.\.\/de\/privacy\/"/u);

  // The line with both addresses leads to the same page in the same language.
  for (const [file, end] of [["index.html", "?language=en"], ["de/index.html", "de/"], ["contribute/index.html", "contribute/?language=en"], ["de/translations/index.html", "de/translations/"], ["de/privacy/index.html", "de/privacy/"], ["ru/contribute/index.html", "ru/contribute/"]]) {
    for (const address of ["https://openlaunches.org/", "https://open-paragliding.github.io/launch-sites/"]) assert.ok(pages.get(file).split("<footer")[1].includes(`href="${address}${end}"`), `${file} ${address}`);
  }

  // Only names, numbers, addresses and the code example have Latin letters.
  const names = /Open Launches Database|Cloudbase Predictor|Hill club|ODbL|GeoJSON|CSV|JSON|ZIP|LICENSE\.txt|NOTICE\.txt|index\.json|llms\.txt|v2\/all\/manifest\.json|openlaunches\.org|#sources|open-paragliding\.github\.io\/launch-sites|https:\/\/|GitHub Pages|launch-sites|Credit\.|Österreich|Schweiz|Englisch|\b(?:all|a|b)\b/gu;
  const isPlain = (text) => !/\p{Script=Latin}/u.test(text.replace(names, ""));
  const code = /<pre[^]*?<\/pre>/gu;
  assert.deepEqual(textsOfPage(landing.replace(code, "")).filter((text) => !isPlain(text)), []);
  assert.deepEqual(textsOfPage(page).filter((text) => !isPlain(text)), []);
  assert.deepEqual(textsOfPage(privacy).filter((text) => !isPlain(text)), []);
  assert.deepEqual(textsOfPage(translated.replaceAll("<code>id</code>", "")).filter((text) => !isPlain(text)), []);

  // Without another language nobody sees anything of it.
  assert.equal(contributePages(html, { languages: {}, scriptKeys: [] }).get("contribute/index.html"), html);
  pages.delete("ru/contribute/index.html");
  assert.ok((await pageErrors(read, ["de", "ru"])).includes("ru/contribute/index.html is missing"));
});

test("a document becomes a page only as long as the page can show its Markdown", () => {
  assert.deepEqual(blocksOf("# Title\n\n- **Bold** and\n  a [map](https://example.org/).\n- Two\n\n*End*\n"), [
    { kind: "title", text: "Title", link: undefined },
    { kind: "item", text: "{strong:Bold} and a {link:map}.", link: "https://example.org/" },
    { kind: "item", text: "Two", link: undefined },
    { kind: "paragraph", text: "{em:End}", link: undefined },
  ]);
  for (const text of ["### Deeper", "[a](b) [c](d)", "| a | b |", "`code`", "*one* *two*"]) assert.throws(() => blocksOf(text), /more Markdown/u, text);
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

test("a text of the page goes into the HTML that Leaflet reads only with its characters escaped", async () => {
  const source = await readPageFile("contribute.js");
  // Markup in a template, and what names a layer or gives its credit.
  for (const [literal] of source.matchAll(/`[^`\n]*<\/?\w[^`\n]*`/gu)) assert.doesNotMatch(literal, /\$\{(?:t\(|plural\(|title\b)/u, literal);
  const names = [...source.matchAll(/\.add(?:BaseLayer|Overlay)\([^\n]*?, (escapeHtml\(t\("[^"]+"\)\)|`[^`]*`)\)/gu)];
  assert.equal(names.length, 3);
  assert.equal(source.match(/\.add(?:BaseLayer|Overlay)\(/gu).length, 3);
  assert.doesNotMatch(source, /attribution: (?:t|plural)\(|control\.layers\(\{|html: (?:t|plural)\(|setContent\((?:t|plural)?\(?[`"]/u);
});

test("the page has one script of its own, which needs no file of the account to run", async () => {
  // A blocker can take one of these files by its name, and a slow one must not hold back the map.
  const ofAccount = ["account.js", "agreement.js", "email-way.js", "firebase-config.js", "queue.js", "reach.js"];
  const html = await readHtml();
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)" type="module">/gu)].map(([, src]) => src), ["contribute.js"]);
  const needed = new Set(["contribute.js"]);
  for (const name of needed) {
    for (const [, file] of (await readPageFile(name)).matchAll(/^(?:import|export)\b[^;]*?["']\.\/([^"']+)["'];/gmu)) needed.add(file);
  }
  assert.ok(needed.has("steps.js") && needed.has("i18n.js"), "the imports are found");
  assert.deepEqual(ofAccount.filter((name) => needed.has(name)), []);
  const [account, form] = await Promise.all(["account.js", "contribute.js"].map(readPageFile));
  assert.equal(form.match(/import\("\.\/account\.js"\)/gu).length, 1);
  assert.doesNotMatch(account, /contribute\.js"/u);
  // i18n.js waits for the texts of every language but English: an event of the page could be over by then.
  for (const source of [account, form]) assert.doesNotMatch(source, /DOMContentLoaded|readyState|CustomEvent/u);
});
