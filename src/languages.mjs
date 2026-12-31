// The languages of texts whose source does not tell them, such as all of ParaglidingEarth. A machine has found them, so they
// can be wrong. They are ours, so they are apart from the data of the source: languages/<source>.json has them by the ids of
// the texts, see src/text-files.mjs. src/update-languages.mjs writes the files; nothing here finds a language.
//
// A mark only takes the place of `und`. What the source or a person says about a language always wins. A text without words,
// or in several languages, gets no mark and stays `und`.

import { UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { LANGUAGES } from "../site/contribute/languages.js";
import { isLanguage } from "./model.mjs";
import { textFile, textId } from "./text-files.mjs";

/** What is wrong with the language of a text. It has to be one that the page can name. */
export function languageErrors(lang) {
  return isLanguage(lang) && LANGUAGES.includes(lang.split("-")[0]) ? [] : [`has no known language: ${JSON.stringify(lang)}`];
}

export const LANGUAGE_FILES = { folder: "languages", valueErrors: languageErrors };
export const languagesFile = (key) => textFile(LANGUAGE_FILES, key);

const withEntries = (sites, change) =>
  sites.map((site) => {
    if (!site.texts) return site;
    return { ...site, texts: Object.fromEntries(Object.entries(site.texts).map(([topic, entries]) => [topic, entries.map(change)])) };
  });

const isUnknown = ({ lang }) => lang === UNKNOWN_LANGUAGE;
/** `languages` is what readTextFiles gives. A text belongs to the source in its entry: a correction can bring one of `own`. */
const markOf = (languages, { source, text }) => languages.get(source)?.[textId(text)];

/** The launches or landing places with the marked languages. */
export const applyLanguages = (sites, languages) =>
  withEntries(sites, (entry) => (isUnknown(entry) ? { ...entry, lang: markOf(languages, entry) ?? entry.lang } : entry));

/** An entry of `texts` without the language that it has from a mark. */
export const withoutMark = (entry, languages) => (entry.lang === markOf(languages, entry) ? { ...entry, lang: UNKNOWN_LANGUAGE } : entry);

/** The published texts whose language only a mark can tell, with or without one, as collectTexts takes them. */
export const unknownTexts = (entries, languages) => entries.filter((entry) => isUnknown(withoutMark(entry, languages)));

/** The marks for texts whose source tells the language itself. */
export function needlessMarks(sources, languages) {
  const [told, unknown] = [new Set(), new Set()];
  for (const { originals } of sources) {
    for (const entry of [...originals.launches, ...originals.landings].flatMap(({ texts = {} }) => Object.values(texts).flat())) {
      if (markOf(languages, entry) !== undefined) (isUnknown(entry) ? unknown : told).add(`${entry.source}.json ${textId(entry.text)}`);
    }
  }
  return [...told].filter((name) => !unknown.has(name)).map((name) => `${name} is for a text whose source tells the language`);
}
