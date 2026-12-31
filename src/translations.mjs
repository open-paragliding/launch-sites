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
import { cleanText, isLanguage } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";
import { isMissing } from "./source.mjs";
import { checkTextFiles, collectTexts, idInLanguage, readTextFiles } from "./text-files.mjs";

export const TRANSLATIONS_FOLDER = "translations";
const PEOPLE = "people";
/** The sets that get no machine translations. */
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

/**
 * The translations of the texts of the sets into a language, chosen in one way for the files, the archive and the script:
 *
 * - `wanted`: the texts that a machine should translate, as `{ id, lang, topic, text, sources }`, see collectTexts;
 * - `choose` gives the translation of an entry of `texts` as `{ text, isByPerson }`, or undefined. The latest by a person counts,
 *   in the file of whichever source: an import can bring the words of a correction. Else that of the machine for a source that wants it.
 *
 * `stored` is `{ machine, people }` of the language, as in readTranslations. The sources count in their order.
 */
export function chooseTranslations(sets, into, { machine, people }) {
  const places = sets.filter(({ id }) => !UNTRANSLATED_SETS.includes(id)).flatMap(({ launches, landings }) => [...launches, ...landings]);
  const wanted = collectTexts(places, {
    idOf: idInLanguage, choose: (entries) => textsToTranslate(entries, into), describe: ({ topic, entry }) => ({ lang: entry.lang, topic }),
  });
  const wanting = new Map(wanted.map(({ id, sources }) => [id, sources]));
  const choose = ({ lang, text: original }) => {
    if (isSameLanguage(lang, into)) return undefined;
    const id = idInLanguage({ lang, text: original });
    const latest = [...people.values()].flatMap((entries) => entries[id] ?? []).reduce((best, it) => (best?.date >= it.date ? best : it), undefined);
    const text = latest?.text ?? [...machine].filter(([key]) => wanting.get(id)?.has(key)).flatMap(([, entries]) => entries[id] ?? [])[0];
    if (text === undefined) return undefined;
    if (hasOtherContact(text, original)) throw new Error(`The translation ${into} ${id} has a contact that its original does not have`);
    return { text, isByPerson: latest !== undefined };
  };
  return { wanted, choose };
}
