// The files with the translations of the texts, docs/v2/format.md: which of them a place needs, each loaded once.

import { isSameLanguage } from "./form.js";
import { translationOf } from "./texts.js";

/** What everybody gets for a text without a translation into the language of the page. */
const SECOND_LANGUAGE = "en";

/** `readJson` loads a file. One that fails, or is of another language than asked for, is loaded again the next time. */
export function translationLoader(readJson) {
  const loads = new Map();
  const load = async ({ href }, lang) => {
    if (!loads.has(href)) {
      const read = readJson(href).then((content) => {
        if (content.lang !== lang) throw new Error(`${href} is not into ${lang}`);
        return content;
      });
      loads.set(href, read.catch((error) => {
        loads.delete(href);
        throw error;
      }));
    }
    return loads.get(href);
  };

  /** The translations into a language for an area, of all sources of a set; undefined when there are none. */
  async function dictionaryOf({ manifestUrl, sources, translations }, area, language) {
    const entry = translations.find(({ lang }) => lang === language) ?? translations.find(({ lang }) => isSameLanguage(lang, language));
    if (!entry) return undefined;
    const indexUrl = new URL(entry.index.path, manifestUrl);
    const { files } = await load(indexUrl, entry.lang);
    const wanted = files.filter((file) => file.area === area && sources.includes(file.source));
    // Without the file of one source the others still count.
    const contents = await Promise.all(wanted.map((file) => load(new URL(file.path, indexUrl), entry.lang).catch(() => ({}))));
    const join = (name) => Object.assign({}, ...contents.map((content) => content[name]));
    return { lang: entry.lang, translations: join("translations"), machineTranslations: join("machineTranslations") };
  }

  /**
   * Loads the translations of some texts into the language of the page, and into English only when a text has none. `onFound`
   * gets the lists for translationOf each time that there is one more. A failure gives none.
   *
   * @param set `{ manifestUrl, sources, translations }`, the last two as in the manifest, the sources by their keys
   * @param area the area of the tile that has the texts
   */
  return async function loadTranslations(set, area, entries, language, onFound) {
    const found = [];
    for (const into of new Set([language, SECOND_LANGUAGE])) {
      const isOpen = (entry) => ![language, into].some((lang) => isSameLanguage(entry.lang, lang)) && !translationOf(entry, found, language);
      if (!entries.some(isOpen)) continue;
      const dictionary = await dictionaryOf(set, area, into).catch(() => undefined);
      if (!dictionary) continue;
      found.push(dictionary);
      onFound(found);
    }
  };
}
