// Machine translations into English of the texts that their source does not have in English. They are ours and not the
// source's, so they are apart from its data: translations/en/<source>.json has them by the ids of the texts, see
// src/text-files.mjs. src/update-translations.mjs writes the files; nothing here translates. A text in an unknown language
// has none: src/languages.mjs has to know it first.
//
// They are added to the finished sets, and nowhere before: contributions and corrections are compared with sets that have
// none.

import { isSameLanguage, UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { fieldsWithContact } from "../site/contribute/personal-data.js";
import { isPlain } from "./clean.mjs";
import { cleanText } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";
import { collectTexts, textFile, textId } from "./text-files.mjs";

const TO = "en";
/** The sets that get no translations. */
const UNTRANSLATED_SETS = ["osm"];
/** Any tag, also those that no source has: "<15 km/h" is none. */
const TAG = /<[a-z/!]/iu;
/** Control characters but the end of a line and the tab, private ones, and the one for a letter that was lost. */
const BAD_SIGN = /(?![\n\t])\p{Cc}|\p{Co}|\uFFFD/u;

/** Checks a translation as the texts of the sources are checked. The errors do not repeat it: it can hold a contact. */
export function translationTextErrors(text) {
  if (typeof text !== "string" || cleanText(text) === undefined) return ["is empty or no text"];
  const errors = [];
  if (cleanText(text) !== text) errors.push("has white space around it or other line ends");
  if (!isPlain(text) || TAG.test(text)) errors.push("has markup");
  if (BAD_SIGN.test(text)) errors.push("has signs that cannot be shown");
  if (fieldsWithContact([{ field: "text", text }], isOfOrganisation).length > 0) errors.push("has contact data");
  return errors;
}

/** Whether a translation has a contact that its original does not have: it would be that of somebody else. */
export function hasOtherContact(text, original) {
  const bare = (value) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return fieldsWithContact([{ field: "text", text }], (contact) => bare(original).includes(bare(contact))).length > 0;
}

export const TRANSLATION_FILES = { folder: `translations/${TO}`, valueErrors: translationTextErrors };
export const translationsFile = (key) => textFile(TRANSLATION_FILES, key);

/**
 * The texts of a topic in a known language other than English, of each source that has none in English there. Another source
 * does not count: its text can say something else. In a combined set the joined places of one source are one place, so an
 * English text of one of them takes the translation from the others, which they have in the set of their source. A text such as "S" or "R.A.S." has no words to translate.
 */
function textsToTranslate(entries) {
  const isEnglish = ({ lang }) => isSameLanguage(lang, TO);
  const withEnglish = entries.filter(isEnglish).map(({ source }) => source);
  return entries.filter(({ source, lang, text }) => lang !== UNKNOWN_LANGUAGE && !withEnglish.includes(source) && /\p{L}{2}/u.test(text));
}

/** The sets with the translations; `translated` is the number of texts in a set that have one. */
export function translateSets(sets, translations) {
  return sets.map((set) => {
    if (UNTRANSLATED_SETS.includes(set.id)) return set;
    let translated = 0;
    const withTranslation = (entry) => {
      const text = translations.get(entry.source)?.[textId(entry.text)];
      // A text that was English already.
      if (text === undefined || text === entry.text) return entry;
      if (hasOtherContact(text, entry.text)) throw new Error(`The translation ${textId(entry.text)} has a contact that its original does not have`);
      translated += 1;
      return { ...entry, machineTranslations: { [TO]: text } };
    };
    const translate = (site) => {
      if (!site.texts) return site;
      const texts = Object.entries(site.texts).map(([topic, entries]) => {
        const chosen = textsToTranslate(entries);
        return [topic, entries.map((entry) => (chosen.includes(entry) ? withTranslation(entry) : entry))];
      });
      return { ...site, texts: Object.fromEntries(texts) };
    };
    return { ...set, launches: set.launches.map(translate), landings: set.landings.map(translate), translated };
  });
}

/** The texts that need a translation, as `{ id, lang, topic, text, sources }`, see collectTexts. */
export function wantedTexts(sets) {
  const places = sets.filter(({ id }) => !UNTRANSLATED_SETS.includes(id)).flatMap(({ launches, landings }) => [...launches, ...landings]);
  return collectTexts(places, textsToTranslate, ({ topic, entry }) => ({ lang: entry.lang, topic }));
}
