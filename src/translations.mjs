// Machine translations into English of the texts that exist only in French. They are ours and not the source's, so they are
// apart from its data: translations/en/<source>.json has one on a line, by the id of the published text, which is a hash of
// it. So a translation ends by itself when its text changes. src/update-translations.mjs writes the files; nothing here
// translates.
//
// They are added to the finished sets, and nowhere before: contributions and corrections are compared with sets that have
// none.

import path from "node:path";

import { isSameLanguage } from "../site/contribute/form.js";
import { fieldsWithContact } from "../site/contribute/personal-data.js";
import { isPlain } from "./clean.mjs";
import { isObject } from "./fields.mjs";
import { cleanText } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";
import { isMissing, readJson } from "./source.mjs";
import { sha256 } from "./tiles.mjs";

const FROM = "fr";
const TO = "en";
export const TRANSLATIONS_FOLDER = `translations/${TO}`;
export const translationsFile = (key) => `${TRANSLATIONS_FOLDER}/${key}.json`;
/** The sets that get no translations. */
const UNTRANSLATED_SETS = ["osm"];
/** Any tag, also those that no source has: "<15 km/h" is none. */
const TAG = /<[a-z/!]/iu;
/** Control characters but the end of a line and the tab, private ones, and the one for a letter that was lost. */
const BAD_SIGN = /(?![\n\t])\p{Cc}|\p{Co}|\uFFFD/u;

export const textId = (text) => sha256(text).slice(0, 16);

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

/** Checks the content of a file. An entry whose text is gone is no error: an import changes texts every week. */
export function translationErrors(translations) {
  if (!isObject(translations)) return ["is not an object"];
  const ids = Object.keys(translations);
  return [
    ...(ids.some((id, index) => index > 0 && ids[index - 1] > id) ? ["is not in the order of the ids"] : []),
    ...ids.filter((id) => !/^[\da-f]{16}$/u.test(id)).map((id) => `has an invalid id: ${JSON.stringify(id)}`),
    ...ids.flatMap((id) => translationTextErrors(translations[id]).map((error) => `${id} ${error}`)),
  ];
}

/** The translations of all sources, by the key of the source and the id of the text. */
export async function readTranslations(root, sources) {
  const read = async ({ key }) => {
    const file = path.join(root, translationsFile(key));
    const translations = await readJson(file).catch((error) => {
      if (isMissing(error)) return {};
      throw error;
    });
    const errors = translationErrors(translations);
    if (errors.length > 0) throw new Error(`${translationsFile(key)} ${errors.slice(0, 20).join("; ")}`);
    return [key, translations];
  };
  return new Map(await Promise.all(sources.map(read)));
}

/** The French texts of a topic, when it has none in English. A text such as "S" or "R.A.S." has no words to translate. */
const textsToTranslate = (entries) =>
  entries.some(({ lang }) => isSameLanguage(lang, TO)) ? [] : entries.filter(({ lang, text }) => isSameLanguage(lang, FROM) && /\p{L}{2}/u.test(text));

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

/** The texts that need a translation, each once, as `{ id, lang, topic, text, sources }`; `sources` are the keys of those that have it. */
export function wantedTexts(sets) {
  const wanted = new Map();
  for (const { launches, landings } of sets.filter(({ id }) => !UNTRANSLATED_SETS.includes(id))) {
    for (const [topic, entries] of [...launches, ...landings].flatMap(({ texts = {} }) => Object.entries(texts))) {
      for (const { source, lang, text } of textsToTranslate(entries)) {
        const id = textId(text);
        if (!wanted.has(id)) wanted.set(id, { id, lang, topic, text, sources: new Set() });
        wanted.get(id).sources.add(source);
      }
    }
  }
  return [...wanted.values()];
}
