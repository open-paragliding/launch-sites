// Cleans the launches and landing places of all sources, in the common model. A rule removes what is certainly junk; it
// never guesses a better value. A rule is a function from a site to the site without the junk.
// To add one, write the function, put it into RULES and add cases to test/fixtures/cleaning-cases.json.
//
// Corrections come after the rules: `was` of a correction is the cleaned value, and people can restore a value.

import { isDeepStrictEqual } from "node:util";

import { isNullText } from "../site/contribute/form.js";
import { FIELDS, valueOf } from "./corrections.mjs";
import { isPossibleElevation, withoutEmpty } from "./model.mjs";

/** The site with each text as `change` returns it, given the text and its field. An empty one is removed. */
function withTexts(site, change) {
  const texts = Object.entries(site.texts ?? {}).map(([name, entries]) => [
    name,
    entries.map((entry) => ({ ...entry, text: change(entry.text, name) })).filter(({ text }) => text !== ""),
  ]);
  return withoutEmpty({ ...site, texts: withoutEmpty(Object.fromEntries(texts)) });
}

/** Where the notes in the data are from, as they are written there. */
const ORIGINS = [
  ...["International", "DHV XC Contest", "Brasilian", "Brasilian ABVL", "Bulgarian Skynomad", "Greek", "Ukrainian", "Turkish"],
  ...["NHPC", "Israeli", "Chilian", "Australian", "Czesh"],
].map((name) => `${name} Leonardo`).concat("Liga XC Portugal", "FAVL Argentina League", "an unidentified web source");
const NOTE = `initiall?y imported from (?:${ORIGINS.join("|")})`;
/**
 * The note of an old import at the begin of a comment, also in brackets, with its full stop. A text or an address after
 * it stays, and so does a note with another origin.
 */
const IMPORT_NOTE = new RegExp(String.raw`^(?:${NOTE}|\(${NOTE}\)|\[${NOTE}\])\.?(?:\s+|$)`, "iu");
const importNotes = (site) => withTexts(site, (text, name) => (name === "comments" ? text.replace(IMPORT_NOTE, "") : text));

/**
 * Only these are markup, and only with attributes that have a value: a text can also have "<15 km/h", "10 <U and wind > 20"
 * or an address in such brackets.
 */
const ATTRIBUTE = String.raw`\s+(?!href\s*=)[a-z][\w:-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=]+)`;
const tag = (names) => String.raw`<\/?(?:${names})(?:${ATTRIBUTE}|\s+href\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))*\s*\/?>`;
const INLINE_TAGS = new RegExp(`(?:${tag("a|b|strong|i|em|u|span|font")})+`, "giu");
// A match begins only where the white space does, else a long run would be read once more from each of its signs.
const LINE_BREAK = new RegExp(String.raw`(?<![^\S\n])[^\S\n]*${tag("br")}[^\S\n]*\n?`, "giu");
const BLOCK_TAGS = new RegExp(String.raw`(?<!\s)\s*(?:${tag("ul|ol|li|p|div")}\s*)+`, "giu");
/** A complete link to a page; its label ends before the next link. */
const LINK = new RegExp(
  String.raw`<a(?:${ATTRIBUTE})*\s+href\s*=\s*(["']?)(https?:[^\s"'<>]+)\1(?:${ATTRIBUTE})*\s*>((?:[^<]|<(?!\/?a[\s>]))*)<\/a\s*>`,
  "giu",
);
const ENTITY = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(lt|gt|amp|quot|apos|nbsp));/giu;
const NAMED = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: " " };

/** The sign of an entity; one that cannot be shown stays as it is written. */
function signOf(entity, decimal, hex, name) {
  if (name) return NAMED[name.toLowerCase()];
  const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
  const sign = code <= 0x10ffff ? String.fromCodePoint(code) : "";
  return /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u.test(sign) ? sign : entity;
}

const withSigns = (text) => text.replace(ENTITY, signOf);

/** A space takes the place of the tags between two signs: they must not glue words, nor a contact to a word. */
const withoutInlineTags = (text) =>
  text.replace(INLINE_TAGS, (tags, offset) => {
    const [before, after] = [text[offset - 1] ?? "", text[offset + tags.length] ?? ""];
    return /[^\s([{]/u.test(before) && /[^\s,.;:!?)\]}]/u.test(after) ? " " : "";
  });

/** The label with the address in brackets, still between tags. */
function withAddress(link, quote, url, label) {
  const words = withoutInlineTags(label).trim();
  return `<a>${words === "" || withSigns(words) === withSigns(url) ? url : `${label} (${url})`}</a>`;
}

/** The entities are read last: a "<" that was written as one is no tag. */
const withoutMarkup = (text) =>
  withSigns(withoutInlineTags(text.replace(LINK, withAddress)).replace(LINE_BREAK, "\n").replace(BLOCK_TAGS, "\n"));

/** Names are not checked for contacts, so only the letters are read there, and a name with tags stays. */
const withLetters = (name) => name.replace(ENTITY, (...entity) => (/\p{L}/u.test(signOf(...entity)) ? signOf(...entity) : entity[0]));

function htmlMarkup(site) {
  const isPlain = site.name !== undefined && withoutInlineTags(site.name) === site.name;
  return withTexts(isPlain ? { ...site, name: withLetters(site.name) } : site, (text) => {
    const plain = withoutMarkup(text);
    return plain === text ? text : plain.trim();
  });
}

/** Answers that say nothing, without their punctuation and in small letters. */
const NO_ANSWER = new Set(["n a", "na", "not applicable", "unknown", "unknown yet", "don t know", "tbc", "tba", "xx", "xxx", "empty", "no comments"]);
/** In the rules these say that there are none. */
const NONE = new Set(["no", "none", "nil", "nothing"]);
/** A sign that says something without a word, such as a warning or an arrow for the wind. */
const SYMBOL = /(?!\uFFFD)[\p{So}\u2190-\u21FF]/u;
function isNoAnswer(text, topic) {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // "NO" is also the north-west in French and other languages.
  const isNone = topic !== "rules" && NONE.has(words) && !/\bNO\b/u.test(text);
  if (words === "") return !SYMBOL.test(text);
  return NO_ANSWER.has(words) || isNone;
}
const emptyAnswers = (site) => withTexts(site, (text, name) => (isNoAnswer(text, name) ? "" : text));

const nullTexts = (site) => withTexts(site, (text) => (isNullText(text) ? "" : text));

/** A wrong unit is not converted: nobody knows it for certain. */
const impossibleElevation = (site) =>
  site.elevation === undefined || isPossibleElevation(site.elevation) ? site : withoutEmpty({ ...site, elevation: undefined });

/** They run from top to bottom: a note can stand above a "null", and a tag around either. */
export const RULES = [htmlMarkup, importNotes, nullTexts, emptyAnswers, impossibleElevation];

/** Applies all rules. `changes` has every changed field as `{ rule, id, field, was, now }`. */
export function cleanSites({ launches, landings }) {
  const changes = [];
  const applyRule = (site, rule) => {
    const cleaned = rule(site);
    for (const field of FIELDS) {
      const [was, now] = [valueOf(site, field), valueOf(cleaned, field)];
      if (!isDeepStrictEqual(was, now)) changes.push({ rule: rule.name, id: site.id, field, was, now });
    }
    return cleaned;
  };
  const clean = (site) => RULES.reduce(applyRule, site);
  return { launches: launches.map(clean), landings: landings.map(clean), changes };
}
