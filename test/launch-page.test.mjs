// The addresses of the page with the map, and what it does with the texts of strangers.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { addressOf, readAddress } from "../site/contribute/address.js";
import { linkParts, readsOriginal, topicName, topicsOf, translationFor } from "../site/contribute/texts.js";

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

test("a machine translation is into the language of the page, else into one that the browser names, else into English", () => {
  const into = (language, languages, ...others) => translationFor({ lang: "fr", machineTranslations: Object.fromEntries(["en", ...others].map((lang) => [lang, "x"])) }, { language, languages });
  assert.deepEqual([into("en", ["de"]), into("de", ["en"], "de"), into("de", ["de-AT", "it"], "it"), into("ru", ["ru"], "it")], ["en", "de", "it", "en"]);
  // The page is in the language of the text.
  assert.equal(into("fr", ["en"]), undefined);
  assert.equal(translationFor({ lang: "fr" }, { language: "en", languages: ["en"] }), undefined);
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
