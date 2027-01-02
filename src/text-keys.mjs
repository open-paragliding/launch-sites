// Finds the texts of the site in its files, and checks a translation against them.

import { readFile } from "node:fs/promises";

import { LICENCES } from "../site/contribute/form.js";
import { PRIVACY_TEXTS } from "./privacy-page.mjs";
import { keysOfPage } from "./site-pages.mjs";

const FOLDER = new URL("../site/contribute/", import.meta.url);
/** The files that show texts, each marked by t, parts or plural of i18n.js. */
export const PAGE_FILES = ["contribute.js", "account.js", "finder.js", "here.js", "placing.js", "texts.js", "wind.js"];

/** The files that the page shares with the scripts. They are English: all their texts are translated where the page shows them. */
export const SHARED_FILES = ["form.js", "positions.js", "personal-data.js", "answers.js"];
/** Texts of the shared files that the page never shows: they are about what only GitHub or a program can write wrongly. */
export const ENGLISH_ONLY = new Set([
  "Licence", "CC BY-SA 4.0", "ODbL 1.0", "landing place", "What to do", "Kind of place", "Other names to remove", "Published texts to replace", "Consent for the contact",
  "Kind of launch", "Good wind directions", "Possible wind directions", "Bad wind directions", "May anyone fly or land here",
  "Use the code of a language, for example: en", "Leave it as the page has filled it in, or empty.", "Use {words}.", "Use {words}, for example: S, SW",
  "Use add, correct or gone.", "Use launch or landing.", "Use an id such as pge:11216 or pge:landing-11216.", "A wind direction is both good and possible.",
  "A wind direction is both bad and good or possible.", "Choose at least one wind direction, or write {none} in all three fields for the wind to clear it.",
  "Use the code of two letters, for example: AT", "Use hill, winch or both.", "Use ids of landing places, or the positions of new ones, for example: pge:landing-11216; 47.12345, 11.12345",
  "Use open, restricted or closed.", "Use yes or no.", "Leave “{label}” empty for a new place.", "Leave its text as it is.",
  "Nothing can be removed from “{label}” of a new place.", "Leave “{label}” empty for a place that is missing.", "“Kind of place” and “Id” do not fit together.",
  "Leave “{label}” empty for a landing place.", "Leave “{label}” empty for a place that is gone.", "removed, see the source record]",
  "Place on the map", "Topic of the text", "Id of the text", "Language of the translation", "Published translation to replace", "Original", "Translation before",
]);

/**
 * The string and template literals of a script as `{ text, start, end, isTemplate, before }`: `text` has {} for each value of a
 * template, `before` is the code in front of the literal. Comments and regular expressions are skipped.
 */
export function literalsOf(source) {
  const found = [];
  const open = [];
  let at = 0;
  let last = "";
  const add = (start, text, isTemplate) => {
    found.push({ text, start, end: at, isTemplate, before: source.slice(Math.max(0, start - 40), start) });
    last = '"';
  };
  /** Reads up to one of the ends; returns the raw text. */
  const readTo = (...ends) => {
    const start = at;
    while (at < source.length && !ends.some((end) => source.startsWith(end, at))) at += source[at] === "\\" ? 2 : 1;
    return source.slice(start, at);
  };
  const readTemplate = (template) => {
    template.text += readTo("`", "${");
    if (source[at] === "`") {
      at += 1;
      add(template.start, template.text, true);
    } else {
      at += 2;
      open.push({ ...template, text: `${template.text}{}`, depth: 0 });
    }
  };
  while (at < source.length) {
    const char = source[at];
    const start = at;
    if (source.startsWith("//", at)) readTo("\n");
    else if (source.startsWith("/*", at)) {
      readTo("*/");
      at += 2;
    } else if (char === '"' || char === "'") {
      at += 1;
      const text = readTo(char);
      at += 1;
      add(start, text.replace(/\\(.)/gu, "$1"), false);
    } else if (char === "`") {
      at += 1;
      readTemplate({ start, text: "" });
    } else if (char === "}" && open.at(-1)?.depth === 0) {
      at += 1;
      readTemplate(open.pop());
    } else if (char === "/" && /^$|[(,=:[!&|?{};>]/u.test(last)) {
      // A regular expression: here no value has ended that could be divided.
      at += 1;
      for (let isInClass = false; at < source.length && (source[at] !== "/" || isInClass); at += 1) {
        if (source[at] === "\\") at += 1;
        else if (source[at] === "[") isInClass = true;
        else if (source[at] === "]") isInClass = false;
      }
      at += 1;
      last = '"';
    } else {
      if (open.length > 0 && char === "{") open.at(-1).depth += 1;
      if (open.length > 0 && char === "}") open.at(-1).depth -= 1;
      if (!/\s/u.test(char)) last = char;
      at += 1;
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The texts that a script marks with t, parts, plural or problemOf, as `{ text, start, isPlural }`; of a plural only the form that is its key. */
export function markedTexts(source) {
  const literals = literalsOf(source);
  return literals.flatMap((literal, index) => {
    const { text, start, end, isTemplate, before } = literal;
    if (isTemplate) return [];
    if (/(?<!\w|\w\.)(?:t|parts)\($|problemOf\("[\w-]+",$/u.test(before.trimEnd())) return [{ text, start, isPlural: false }];
    const next = literals[index + 1];
    const isPlural = /(?<!\w|\w\.)plural(?:Parts)?\([^"]*$/u.test(before) && next && /^,\s*$/u.test(source.slice(end, next.start));
    return isPlural ? [{ text: next.text, start: next.start, one: text, isPlural }] : [];
  });
}

const isTechnical = (text) => /^(?:(?:[A-Z]{2} ?)+$|\.{0,2}\/|https?:|[#.@[]|M\d|input|overlay|translate\(|\(|projects\/)|\.(?:js|json)$|^\{\} \(OpenStreetMap\)$|class="|^(?:© )?<a href="[^"]*">[^<]*<\/a>|^pin |^(?:Enter|Escape|Delete|Backspace|Arrow\w+)$/u.test(text);
/** Whether a literal has words for people: several, or one with a capital. */
export function hasWords(text) {
  const words = text.replace(/\{\}/gu, " ").replace(/<[^>]*>/gu, " ").trim();
  return !isTechnical(text) && (/\p{L}{2,}[,.…:]?\s+\p{L}/u.test(words) || /^[^\p{L}]*\p{Lu}\p{Ll}/u.test(words));
}

/** The literals with words that nothing marks. Names of classes and the texts of errors for the console are no such words. */
export function unmarkedTexts(source) {
  const marked = new Set(markedTexts(source).flatMap(({ text, one }) => [text, one]));
  return literalsOf(source).filter(({ text, before }) => hasWords(text) && !marked.has(text) && !/(?:className: [^,{}]*|new Error\(|console\.warn\(|rel: )$/u.test(before));
}

export const readPageFile = (name) => readFile(new URL(name, FOLDER), "utf8");

/** The texts that the scripts of the page show, as `{ text, file, isPlural, before }`, each once. */
export async function scriptTexts() {
  const texts = new Map();
  const add = (entry) => texts.has(entry.text) || texts.set(entry.text, entry);
  for (const file of PAGE_FILES) for (const { text, isPlural } of markedTexts(await readPageFile(file))) add({ text, file, isPlural });
  for (const file of SHARED_FILES) {
    for (const { text, isTemplate } of literalsOf(await readPageFile(file)).filter((literal) => hasWords(literal.text))) {
      // A text with values in it is written with {names}, else nobody can translate it.
      if (isTemplate) throw new Error(`${file} has a text with values in it: ${text}`);
      if (!ENGLISH_ONLY.has(text)) add({ text, file, isPlural: false });
    }
  }
  return [...texts.values()];
}

/**
 * All texts of the site, as `{ text, isPlural, files }`: those of the scripts, of the contribution page and of the pages that the
 * build writes, docs/privacy.md included, with the titles of the combined sets.
 */
export async function siteTexts() {
  const texts = new Map();
  const add = (file, text, isPlural = false) => {
    const known = texts.get(text) ?? { text, isPlural, files: [] };
    if (known.isPlural !== isPlural) throw new Error(`With and without a plural: ${text}`);
    if (!known.files.includes(file)) known.files.push(file);
    texts.set(text, known);
  };
  for (const { file, text, isPlural } of await scriptTexts()) add(`site/contribute/${file}`, text, isPlural);
  for (const text of keysOfPage(await readPageFile("index.html"))) add("site/contribute/index.html", text);
  for (const file of ["landing-page.mjs", "translations-page.mjs"]) {
    for (const { text, isPlural } of markedTexts(await readFile(new URL(file, import.meta.url), "utf8"))) add(`src/${file}`, text, isPlural);
  }
  for (const text of PRIVACY_TEXTS) add("docs/privacy.md", text);
  for (const { title } of JSON.parse(await readFile(new URL("../sets.json", import.meta.url), "utf8")).sets) add("sets.json", title);
  return [...texts.values()];
}

/** The forms of a number that a language needs, for whole numbers below a million. */
export const formsOf = (language) => [...new Set(Array.from({ length: 200 }, (_, count) => new Intl.PluralRules(language).select(count)))].sort();

const namesIn = (text) => [...text.matchAll(/\{(\w+)(:?)[^{}]*\}/gu)].map(([, name, colon]) => name + colon).sort().join();

/**
 * What is wrong with the translations of a language: `texts` by their English text, as in its file. `keys` are the texts of the
 * site, as siteTexts gives them.
 */
export function translationErrors(language, texts, keys) {
  const known = new Map(keys.map((key) => [key.text, key]));
  const errors = Object.keys(texts).filter((text) => !known.has(text)).map((text) => `not used: ${text}`);
  const forms = formsOf(language);
  for (const { text, isPlural } of keys) {
    const value = Object.hasOwn(texts, text) ? texts[text] : undefined;
    if (value === undefined || value === null || value === "") {
      errors.push(`missing: ${text}`);
      continue;
    }
    if (isPlural !== (typeof value === "object")) {
      errors.push(`${isPlural ? "needs its plural forms" : "has no plural"}: ${text}`);
      continue;
    }
    if (isPlural && Object.keys(value).sort().join() !== forms.join()) errors.push(`needs the forms ${forms.join(", ")}: ${text}`);
    if ((isPlural ? Object.values(value) : [value]).some((it) => typeof it !== "string")) {
      errors.push(`is no text: ${text}`);
      continue;
    }
    for (const it of isPlural ? Object.values(value) : [value]) {
      if (namesIn(it) !== namesIn(text) || /[{}]/u.test(it.replace(/\{\w+(?::[^{}]+)?\}/gu, ""))) errors.push(`other names in braces: ${text}`);
      for (const licence of Object.keys(LICENCES)) if (text.includes(licence) && !it.includes(licence)) errors.push(`does not name ${licence}: ${text}`);
      if (it.trim() !== it || it === "") errors.push(`is empty or has spaces around it: ${text}`);
    }
    // A button that a text names has the words of the button.
    for (const [, name] of text.matchAll(/“([^”{}]+)”/gu)) {
      if (typeof texts[name] === "string" && !isPlural && !value.includes(texts[name])) errors.push(`does not name “${texts[name]}”: ${text}`);
    }
  }
  return errors;
}
