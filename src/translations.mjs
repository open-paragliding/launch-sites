// Translations of the texts, into any language. They are ours and not the source's, so they are apart from its data, by the ids
// of the texts, see src/text-files.mjs:
//
//   translations/<lang>/<source>.json         by a machine: "<id>": "Steep meadow". src/update-translations.mjs writes them.
//   translations/<lang>/people/<source>.json  by people: "<id>": { "text", "date", "issue" }
//
// Nothing here translates. A machine has none for a text in an unknown language: src/languages.mjs has to know it first.
// src/formats/translations.mjs publishes them. The sets never have them: contributions and corrections are compared with sets.

import { readdir } from "node:fs/promises";
import path from "node:path";

import { isSameLanguage, UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { fieldsWithContact } from "../site/contribute/personal-data.js";
import { isPlain } from "./clean.mjs";
import { day, fieldErrors, text as isText } from "./fields.mjs";
import { cleanText, isLanguage, wordsOf } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";
import { isMissing } from "./source.mjs";
import { checkTextFiles, collectTexts, idInLanguage, readTextFiles } from "./text-files.mjs";

export const TRANSLATIONS_FOLDER = "translations";
const PEOPLE = "people";
/** The sets that get no machine translations. */
const UNTRANSLATED_SETS = ["osm"];
const placesOf = ({ launches, landings }) => [...launches, ...landings];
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

const PERSON_FIELDS = { text: isText, date: day, issue: (value) => Number.isSafeInteger(value) && value > 0 };
function personErrors(entry) {
  const errors = fieldErrors(entry, PERSON_FIELDS);
  return errors.length > 0 ? errors : translationTextErrors(entry.text);
}

/** Whether a translation has a contact that its original does not have: it would be that of somebody else. */
export function hasOtherContact(text, original) {
  const bare = (value) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return fieldsWithContact([{ field: "text", text }], (contact) => bare(original).includes(bare(contact))).length > 0;
}

/** The kinds of files of a language, for src/text-files.mjs. */
export const machineFiles = (lang) => ({ folder: `${TRANSLATIONS_FOLDER}/${lang}`, others: [PEOPLE], valueErrors: translationTextErrors });
export const peopleFiles = (lang) => ({ folder: `${TRANSLATIONS_FOLDER}/${lang}/${PEOPLE}`, valueErrors: personErrors });

/** Fails for what is no language that a text can be translated into. */
export function assertLanguage(lang) {
  if (!isLanguage(lang) || lang === UNKNOWN_LANGUAGE) throw new Error(`${JSON.stringify(lang)} is no tag of a language, such as de or pt-BR`);
}

/** The names in the folder of the translations: a folder for each language. */
async function languageFolders(root) {
  const names = await readdir(path.join(root, TRANSLATIONS_FOLDER)).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  return names.filter((name) => name !== "LICENSE.md").sort();
}

/** The stored translations by their language, as `{ machine, people }`: the entries by the source and the id of the text. */
export async function readTranslations(root, sources) {
  const languages = await languageFolders(root);
  languages.forEach(assertLanguage);
  return new Map(await Promise.all(languages.map(async (lang) => [
    lang, { machine: await readTextFiles(root, machineFiles(lang), sources), people: await readTextFiles(root, peopleFiles(lang), sources) },
  ])));
}

/** Checks all files of the translations. `keys` are the keys of the sources. */
export async function checkTranslations(root, keys) {
  const errors = [];
  for (const lang of await languageFolders(root)) {
    try {
      assertLanguage(lang);
    } catch (error) {
      errors.push(error.message);
      continue;
    }
    for (const kind of [machineFiles(lang), peopleFiles(lang)]) {
      errors.push(...(await checkTextFiles(root, kind, keys)).map((error) => `${kind.folder.slice(TRANSLATIONS_FOLDER.length + 1)}/${error}`));
    }
  }
  return errors;
}

/**
 * The texts of a topic for a machine to translate into a language: those in another known language, of each source that has none
 * in that language there. Another source does not count: its text can say something else. A text such as "S" or "R.A.S." has no
 * words to translate.
 */
function textsToTranslate(entries, into) {
  const isThere = ({ lang }) => isSameLanguage(lang, into);
  const withOwn = entries.filter(isThere).map(({ source }) => source);
  return entries.filter(({ source, lang, text }) => lang !== UNKNOWN_LANGUAGE && !withOwn.includes(source) && /\p{L}{2}/u.test(text));
}

/** The texts that a machine should translate into a language, as `{ id, lang, topic, text, sources }`, see collectTexts. */
export function wantedTexts(sets, into) {
  const places = sets.filter(({ id }) => !UNTRANSLATED_SETS.includes(id)).flatMap(placesOf);
  return collectTexts(places, {
    idOf: idInLanguage, choose: (entries) => textsToTranslate(entries, into), describe: ({ topic, entry }) => ({ lang: entry.lang, topic }),
  });
}

/** Whether a source gets a translation: none by a machine for OpenStreetMap. */
export const isTranslated = (source, { isByPerson }) => isByPerson || !UNTRANSLATED_SETS.includes(source);

/**
 * Chooses the translation into a language of each text of the sets of the sources, once for every set, file and archive. Gives a
 * function for an entry of `texts`: `{ text, isByPerson }`, or undefined.
 *
 * A person counts more than a machine, whichever source has the text: an import can bring the words of a correction. Of
 * several people the latest counts, then the order of the sources. The same words in the same language are one text here when
 * only their white space differs, as in a joined place.
 *
 * @param stored `{ machine, people }` of the language, as in readTranslations
 */
export function translationChoice(sets, lang, { machine, people }) {
  const spellingOf = (entry) => `${entry.lang.split("-")[0]}\n${wordsOf(entry.text)}`;
  /** The ids of the texts by their spelling, and those of these that a machine should translate. */
  const idsOf = new Map();
  const forMachine = new Set();
  for (const set of sets) {
    for (const entries of placesOf(set).flatMap(({ texts = {} }) => Object.values(texts))) {
      for (const entry of entries) idsOf.set(spellingOf(entry), (idsOf.get(spellingOf(entry)) ?? new Set()).add(idInLanguage(entry)));
      if (!UNTRANSLATED_SETS.includes(set.id)) for (const entry of textsToTranslate(entries, lang)) forMachine.add(spellingOf(entry));
    }
  }
  return (entry) => {
    if (isSameLanguage(entry.lang, lang)) return undefined;
    const spelling = spellingOf(entry);
    const id = idInLanguage(entry);
    const ids = [...new Set([id, ...(idsOf.get(spelling) ?? [])])];
    // By source, then by id: of the same date the first source counts.
    const written = [...people.values()].flatMap((entries) => ids.flatMap((it) => entries[it] ?? []));
    const latest = written.reduce((best, it) => (best && best.date >= it.date ? best : it), undefined);
    // A machine gives back what was in the language already.
    const made = forMachine.has(spelling) ? ids.flatMap((it) => [...machine.values()].flatMap((entries) => entries[it] ?? [])) : [];
    const byMachine = made.find((text) => text !== entry.text);
    const text = latest?.text ?? byMachine;
    if (text === undefined) return undefined;
    if (hasOtherContact(text, entry.text)) throw new Error(`The translation ${lang} ${id} has a contact that its original does not have`);
    return { text, isByPerson: latest !== undefined };
  };
}
