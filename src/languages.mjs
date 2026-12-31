// The languages of texts whose source does not tell them, such as all of ParaglidingEarth. A machine has found them, so they
// can be wrong. They are ours, so they are apart from the data of the source: languages/<source>.json has them by the ids of
// the texts, see src/text-files.mjs. src/update-languages.mjs writes the files; nothing here finds a language. src/import.mjs
// adds what a person has told, when the source takes over the text without its language.
//
// A mark only takes the place of `und`. What the source or a person says about a language always wins. A text without words,
// or in several languages, gets no mark and stays `und`.

import { textKey, UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { LANGUAGES } from "../site/contribute/languages.js";
import { isLanguage } from "./model.mjs";
import { idOfWords, textFile } from "./text-files.mjs";

/** What is wrong with the language of a text: it has to be one that the page can name. The wrong value can be a text, so it is not repeated. */
export function languageErrors(lang) {
  return isLanguage(lang) && LANGUAGES.includes(lang.split("-")[0]) ? [] : ["has no known language"];
}

export const LANGUAGE_FILES = { folder: "languages", valueErrors: languageErrors };
export const languagesFile = (key) => textFile(LANGUAGE_FILES, key);

const isUnknown = ({ lang }) => lang === UNKNOWN_LANGUAGE;
/** `languages` is what readTextFiles gives. A text belongs to the source in its entry: a correction can bring one of `own`. */
const markOf = (languages, { source, text }) => languages.get(source)?.[idOfWords(text)];

/** Gives a function for a text: with its marked language, when nobody tells one. */
export const markedBy = (languages) => (entry) => (isUnknown(entry) ? { ...entry, lang: markOf(languages, entry) ?? entry.lang } : entry);

/** The launches or landing places with the marked languages. */
export function applyLanguages(sites, languages) {
  const marked = markedBy(languages);
  return sites.map((site) => {
    if (!site.texts) return site;
    return { ...site, texts: Object.fromEntries(Object.entries(site.texts).map(([topic, entries]) => [topic, entries.map(marked)])) };
  });
}

/** The launches and landing places of all sources before the marks. */
export const unmarkedPlaces = (sources) => sources.flatMap(({ unmarked }) => [...unmarked.launches, ...unmarked.landings]);

/** The texts of a topic, before the marks, that need one. */
export const unknownTexts = (entries) => entries.filter(isUnknown);

/**
 * Gives a function for the texts before the marks: the text with the language that somebody has seen who names it by `key`,
 * see `textKey`. The page can be older than a mark, or than its repair, so every language that a mark can have is tried. A
 * text that the key does not name stays as it is, and so does one whose language a source or a person tells.
 */
export function seenBy(key, languages) {
  const tags = key ? new Set([...LANGUAGES, ...[...languages.values()].flatMap((marks) => Object.values(marks))]) : [];
  return (entry) => {
    if (!isUnknown(entry) || textKey(entry) === key) return entry;
    const lang = [...tags].find((tag) => textKey({ ...entry, lang: tag }) === key);
    return lang ? { ...entry, lang } : entry;
  };
}

/** The marks that do nothing, as the source or a person tells the language of the text. */
export function needlessMarks(sources, languages) {
  const [told, unknown] = [new Set(), new Set()];
  for (const entry of unmarkedPlaces(sources).flatMap(({ texts = {} }) => Object.values(texts).flat())) {
    if (markOf(languages, entry) !== undefined) (isUnknown(entry) ? unknown : told).add(`${entry.source}.json ${idOfWords(entry.text)}`);
  }
  return [...told].filter((name) => !unknown.has(name)).map((name) => `${name} is for a text whose language is told`);
}
