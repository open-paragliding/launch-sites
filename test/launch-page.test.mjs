// The addresses of the page with the map, and what it does with the texts of strangers.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { addressOf, readAddress } from "../site/contribute/address.js";
import { linkParts, readsOriginal, topicName, topicsOf, translationOf } from "../site/contribute/texts.js";
import { translationLoader } from "../site/contribute/translations.js";

test("an address keeps the map and the place, and the older form without a place stays valid", () => {
  const view = { zoom: 14, centre: [47.66341, -11.5] };
  assert.equal(addressOf({ zoom: 14, lat: 47.663412, lon: -11.5, id: "pge:landing-8612" }), "#map=14/47.66341/-11.5&place=pge:landing-8612");
  assert.deepEqual(readAddress("#map=14/47.66341/-11.5&place=pge:landing-8612"), { view, id: "pge:landing-8612" });
  assert.deepEqual(readAddress("#map=14/47.66341/-11.5"), { view, id: undefined });
  assert.deepEqual(readAddress("#map%3D14%2F47.66341%2F-11.5%26place%3Dpge%3A1"), { view, id: "pge:1" });
  assert.deepEqual(readAddress("#place=ffvl:1000"), { view: undefined, id: "ffvl:1000" });
  for (const hash of ["", "#", "#map=1/47/11", "#map=14/91/11", "#map=14/47", "#place=<b>", "#place=pge", "#%"]) assert.deepEqual(readAddress(hash), { view: undefined, id: undefined }, hash);
});

test("the warnings come first, the rules next, and a topic that nobody knows yet at the end", () => {
  const entry = (lang) => ({ source: "pge", lang, text: "x" });
  const texts = { nightFlying: [entry("en")], comments: [entry("en")], weather: [], rules: [entry("fr"), entry("und"), entry("en-GB")], warnings: [entry("fr")] };
  const [warnings, others] = topicsOf(texts, "en");
  assert.deepEqual(warnings.map(([topic]) => topic), ["warnings"]);
  assert.deepEqual(others.map(([topic]) => topicName(topic)), ["Rules and permission", "Comments", "Night flying"]);
  assert.deepEqual(others[0][1].map(({ lang }) => lang), ["en-GB", "fr", "und"]);
  assert.deepEqual(topicsOf(undefined, "en"), [[], []]);
});

test("only somebody whose browser prefers the language of a text reads the original before its translation", () => {
  const isFirst = (...languages) => readsOriginal("fr", "en", languages);
  assert.deepEqual([isFirst("fr-CH", "en"), isFirst("de", "fr"), isFirst("en-GB", "fr"), isFirst("de"), isFirst()], [true, true, false, false, false]);
});

test("every text is shown for itself: translated into the language of the page by a person or a machine, into English, or as it is", () => {
  const list = (lang, translations, machineTranslations) => ({ lang, translations, machineTranslations });
  const german = list("de", { a: "Person" }, { a: "Maschine", b: "Maschine" });
  const english = list("en", { c: "Person" }, { a: "Machine", b: "Machine", c: "Machine", d: "Machine" });
  const shown = (id, lang = "fr", dictionaries = [german, english]) => translationOf({ id, lang }, dictionaries, "de");
  assert.deepEqual(shown("a"), { lang: "de", text: "Person", isByPerson: true });
  assert.deepEqual(shown("b"), { lang: "de", text: "Maschine", isByPerson: false });
  assert.deepEqual(shown("c"), { lang: "en", text: "Person", isByPerson: true });
  assert.deepEqual(shown("d"), { lang: "en", text: "Machine", isByPerson: false });
  for (const id of ["e", undefined]) assert.equal(shown(id), undefined);
  assert.equal(shown("a", "fr", []), undefined);
  for (const id of ["a", "d"]) assert.equal(shown(id, "de-AT"), undefined, "the reader has it in the original");
});

test("the page loads its language for the area and the sources of the set, English only for a text without one, and each file once", async () => {
  const line = (source, area) => ({ source, area, path: `${source}/${area}.json` });
  const site = "https://example.org/v2/";
  const files = {
    "translations/de/index.json": { lang: "de", files: [line("ffvl", "44_6_2"), line("pge", "44_6_2"), line("ffvl", "42_6_2"), line("osm", "44_6_2")] },
    "translations/de/ffvl/44_6_2.json": { lang: "de", machineTranslations: { a: "Wiese" } },
    "translations/de/pge/44_6_2.json": { lang: "de", translations: { b: "Hang" } },
    "translations/en/index.json": { lang: "en", files: [line("ffvl", "44_6_2")] },
    "translations/en/ffvl/44_6_2.json": { lang: "en", machineTranslations: { a: "Meadow", c: "Hill" } },
  };
  const set = { manifestUrl: new URL(`${site}all/manifest.json`), sources: ["ffvl", "pge"], translations: ["de", "en"].map((lang) => ({ lang, index: { path: `../translations/${lang}/index.json` } })) };
  const asked = [];
  const broken = new Set();
  const load = translationLoader(async (address) => {
    const file = address.slice(site.length);
    asked.push(file);
    if (broken.has(file)) throw new Error("HTTP 404");
    return files[file];
  });
  const texts = (...ids) => ids.map((id) => ({ id, lang: "fr" }));
  const shown = async (entries, language = "de", from = set) => {
    let found = [];
    await load(from, "44_6_2", entries, language, (lists) => { found = lists; });
    return entries.map((entry) => translationOf(entry, found, language)?.text);
  };

  broken.add("translations/de/index.json").add("translations/en/index.json");
  assert.deepEqual(await shown(texts("a")), [undefined], "without the files the originals stay");
  broken.clear();
  // A file or an index into another language counts as missing too, and is asked for again.
  for (const file of ["translations/en/index.json", "translations/en/ffvl/44_6_2.json"]) {
    const right = files[file];
    files[file] = { ...right, lang: "fr" };
    assert.deepEqual(await shown(texts("c"), "en"), [undefined], file);
    files[file] = right;
  }
  assert.deepEqual(await shown(texts("c"), "en"), ["Hill"]);
  assert.deepEqual(asked.filter((file) => file === "translations/en/ffvl/44_6_2.json").length, 2);
  assert.deepEqual(await shown(texts("a", "b")), ["Wiese", "Hang"]);
  assert.deepEqual(asked.slice(-3), ["translations/de/index.json", "translations/de/ffvl/44_6_2.json", "translations/de/pge/44_6_2.json"]);
  assert.deepEqual(await shown([...texts("a", "c", "d"), { id: "e", lang: "de" }]), ["Wiese", "Hill", undefined, undefined]);
  assert.deepEqual(await shown(texts("a"), "it"), ["Meadow"]);
  assert.deepEqual(await shown([{ id: "a", lang: "en" }], "en"), [undefined]);
  assert.deepEqual(await shown(texts("a"), "de", { ...set, translations: [] }), [undefined]);
  assert.equal(asked.length, new Set(asked).size + 4, "only what has failed is loaded twice");
});

test("only http addresses in a text become links, without what stands around them", () => {
  const links = (text) => linkParts(text).filter((part) => typeof part !== "string").map(({ url }) => url);
  assert.deepEqual(linkParts("See https://example.org/a, or call."), ["See ", { text: "https://example.org/a", url: "https://example.org/a" }, ", or call."]);
  assert.deepEqual(links("(http://example.org/b) https://example.org/c_(d)."), ["http://example.org/b", "https://example.org/c_(d)"]);
  assert.deepEqual(links('javascript:alert(1) data:text/html,x <a href="https://example.org/e">f</a> https:// xhttp://example.org'), ["https://example.org/e"]);
  const text = "a\nhttps://example.org/?q=1&r=[2].\nb";
  assert.equal(linkParts(text).map((part) => part.text ?? part).join(""), text);
});

test("a long text of a stranger takes no long time", () => {
  const started = performance.now();
  for (const text of [`https://${".".repeat(50_000)}x${")".repeat(50_000)}`, `https://x/${"(".repeat(50_000)}${")".repeat(50_000)}`, "https://x/).".repeat(20_000)]) {
    assert.equal(linkParts(text).map((part) => part.text ?? part).join(""), text);
  }
  assert.ok(performance.now() - started < 2000);
});

test("the previews of the page name its address and a picture of the promised size", async () => {
  const page = await readFile(new URL("../site/contribute/index.html", import.meta.url), "utf8");
  assert.match(page, /<link rel="canonical" href="https:\/\/openlaunches\.org\/contribute\/">/u);
  assert.match(page, /property="og:image" content="https:\/\/openlaunches\.org\/images\/preview\.jpg"/u);
  const picture = await readFile(new URL("../site/images/preview.jpg", import.meta.url));
  assert.ok(picture.length < 300_000);
  // The frame header of a JPEG has the height and the width.
  const frame = picture.findIndex((byte, index) => byte === 0xff && [0xc0, 0xc2].includes(picture[index + 1]) && picture.readUInt16BE(index + 2) === 17);
  assert.deepEqual([picture.readUInt16BE(frame + 7), picture.readUInt16BE(frame + 5)], [1200, 630]);
});
