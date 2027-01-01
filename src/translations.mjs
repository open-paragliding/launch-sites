// Translations of the texts, into any language. They are ours and not the source's, so they are apart from its data, by the ids
// of the texts, see src/text-files.mjs:
//
//   translations/<lang>/<source>.json         by a machine: "<id>": "Steep meadow". src/update-translations.mjs writes them.
//   translations/<lang>/people/<source>.json  by people: "<id>": { "text", "date", "issue" }
//   translations/<lang>/contributed/          by the machines of other people, for all sources, see src/contributed.mjs
//   translations/<lang>/outdated/             the former originals of translations whose text has changed, see src/outdated.mjs
//
// Nothing here translates. A machine has none for a text in an unknown language: src/languages.mjs has to know it first.
// src/formats/translations.mjs publishes them. The sets never have them: contributions and corrections are compared with sets.

import { readdir } from "node:fs/promises";
import path from "node:path";

import { isSameLanguage, UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { fieldsWithContact } from "../site/contribute/personal-data.js";
import { CONTRIBUTED, readContributed } from "./contributed.mjs";
import { day, fieldErrors, filledText, matches, optional, text as isText } from "./fields.mjs";
import { isLanguage } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";
import { isMissing } from "./source.mjs";
import { checkTextFiles, collectTexts, idInLanguage, readTextFiles } from "./text-files.mjs";
import { hasOtherContact, translationTextErrors } from "./translation-texts.mjs";

export const TRANSLATIONS_FOLDER = "translations";
const PEOPLE = "people";
const OUTDATED = "outdated";
/** The sets that get no machine translations. */
const UNTRANSLATED_SETS = ["osm"];

const PERSON_FIELDS = { text: isText, date: day, issue: (value) => Number.isSafeInteger(value) && value > 0 };
function personErrors(entry) {
  const errors = fieldErrors(entry, PERSON_FIELDS);
  return errors.length > 0 ? errors : translationTextErrors(entry.text);
}

const isPlace = matches(/^[a-z][a-z\d]*:[\w.-]+ [a-zA-Z]+$/u);
const OUTDATED_FIELDS = { lang: isLanguage, text: filledText, places: (value) => Array.isArray(value) && value.length > 0 && value.every(isPlace), by: (value) => ["person", "machine"].includes(value), isPrivate: optional((value) => value === true), isInAdvance: optional((value) => value === true) };
/** In the place of a contact that was removed from an old text, which then has another id. */
const REMOVED = /\[[a-z -]+ removed\]/u;
function outdatedErrors(record, id) {
  const errors = fieldErrors(record, OUTDATED_FIELDS);
  if (errors.length > 0) return errors;
  return [
    ...(fieldsWithContact([{ field: "text", text: record.text }], isOfOrganisation).length > 0 ? ["has contact data"] : []),
    ...(idInLanguage(record) !== id && !REMOVED.test(record.text) ? ["has another text than its id says"] : []),
  ];
}

/** The kinds of files of a language, for src/text-files.mjs. */
export const machineFiles = (lang) => ({ folder: `${TRANSLATIONS_FOLDER}/${lang}`, others: [PEOPLE, CONTRIBUTED, OUTDATED], valueErrors: translationTextErrors });
export const peopleFiles = (lang) => ({ folder: `${TRANSLATIONS_FOLDER}/${lang}/${PEOPLE}`, valueErrors: personErrors });
export const outdatedFiles = (lang) => ({ folder: `${TRANSLATIONS_FOLDER}/${lang}/${OUTDATED}`, valueErrors: outdatedErrors });

/** Fails for what is no language that a text can be translated into. */
export function assertLanguage(lang) {
  if (!isLanguage(lang) || lang === UNKNOWN_LANGUAGE) throw new Error(`${JSON.stringify(lang)} is no tag of a language, such as de or pt-BR`);
}

/** The names in the folder of the translations: a folder for each language. */
export async function languageFolders(root) {
  const names = await readdir(path.join(root, TRANSLATIONS_FOLDER)).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  return names.filter((name) => name !== "LICENSE.md").sort();
}

/** The names of the files of outdated translations: of a source, `repair`, or the number of an issue. */
export async function outdatedKeys(root, lang) {
  const names = await readdir(path.join(root, outdatedFiles(lang).folder)).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  return names.filter((name) => /^(?:[a-z][a-z\d]*|[1-9]\d*)\.json$/u.test(name)).map((name) => name.slice(0, -".json".length)).sort();
}

/** The records of outdated translations by their file and the old id. */
export const readOutdatedFiles = async (root, lang) => readTextFiles(root, outdatedFiles(lang), (await outdatedKeys(root, lang)).map((key) => ({ key })));

/**
 * The records of all files by the old id. Two changes at the same time can each record a text, with the places that they know. Beside
 * one of a step that has seen the change, one in advance counts no more, but for a private mark.
 */
export function joinedRecords(files) {
  const records = {};
  for (const [id, record] of [...files.values()].flatMap(Object.entries)) {
    const known = records[id];
    const isPrivate = known?.isPrivate || record.isPrivate;
    const counting = [known, record].filter(Boolean);
    const seen = counting.filter(({ isInAdvance }) => !isInAdvance);
    const used = seen.length > 0 ? seen : counting;
    records[id] = { ...used.at(-1), places: [...new Set(used.flatMap(({ places }) => places))], ...(isPrivate && { isPrivate: true }) };
  }
  return records;
}

/** The stored translations into a language as `{ machine, people, contributed }`: the entries by the source and the id of the text, and the files of readContributed. */
export const readLanguage = async (root, lang, sources) => ({
  machine: await readTextFiles(root, machineFiles(lang), sources),
  people: await readTextFiles(root, peopleFiles(lang), sources),
  contributed: await readContributed(root, lang),
});

/** The same for all languages, by the language, with `outdated`: the records of joinedRecords. */
export async function readTranslations(root, sources) {
  const languages = await languageFolders(root);
  languages.forEach(assertLanguage);
  return new Map(await Promise.all(languages.map(async (lang) => [lang, { ...(await readLanguage(root, lang, sources)), outdated: joinedRecords(await readOutdatedFiles(root, lang)) }])));
}

/** What readSources gives, with the stored translations, for the contributions that correct one. */
export const withTranslations = async (root, input) => ({ ...input, translations: await readTranslations(root, input.sources) });

/** Checks all files of the translations but the contributed ones, which need the texts: checkContributed. `keys` are the keys of the sources. */
export async function checkTranslations(root, keys) {
  const errors = [];
  for (const lang of await languageFolders(root)) {
    try {
      assertLanguage(lang);
    } catch (error) {
      errors.push(error.message);
      continue;
    }
    for (const [kind, names] of [[machineFiles(lang), keys], [peopleFiles(lang), keys], [outdatedFiles(lang), await outdatedKeys(root, lang)]]) {
      errors.push(...(await checkTextFiles(root, kind, names)).map((error) => `${kind.folder.slice(TRANSLATIONS_FOLDER.length + 1)}/${error}`));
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

/** The latest translation by a person, in the file of whichever source. */
export const latestByPerson = (people, id) =>
  [...people.values()].flatMap((entries) => entries[id] ?? []).reduce((best, it) => (best?.date >= it.date ? best : it), undefined);

/**
 * The translations of the texts of the sets into a language, chosen in one way for the files, the archive and the script:
 *
 * - `wanted`: the texts that a machine should translate, as `{ id, lang, topic, text, sources }`, see collectTexts;
 * - `choose` gives the translation of an entry of `texts` as `{ text, isByPerson }`, or undefined. The latest by a person counts,
 *   in the file of whichever source: an import can bring the words of a correction. Else that of the machine for a source that wants it,
 *   else the first contributed one.
 *
 * `stored` is `{ machine, people, contributed }` of the language, as in readTranslations. The sources count in their order.
 */
export function chooseTranslations(sets, into, { machine, people, contributed = [] }) {
  const places = sets.filter(({ id }) => !UNTRANSLATED_SETS.includes(id)).flatMap(({ launches, landings }) => [...launches, ...landings]);
  const wanted = collectTexts(places, {
    idOf: idInLanguage, choose: (entries) => textsToTranslate(entries, into), describe: ({ topic, entry }) => ({ lang: entry.lang, topic }),
  });
  const wanting = new Map(wanted.map(({ id, sources }) => [id, sources]));
  // The first file counts: the last entry for an id stays in a Map.
  const byOthers = new Map(contributed.toReversed().flatMap(({ content }) => Object.entries(content.translations)));
  const choose = ({ lang, text: original }) => {
    if (isSameLanguage(lang, into)) return undefined;
    const id = idInLanguage({ lang, text: original });
    const latest = latestByPerson(people, id);
    const text = latest?.text ?? [...machine].filter(([key]) => wanting.get(id)?.has(key)).flatMap(([, entries]) => entries[id] ?? [])[0]
      ?? (wanting.has(id) ? byOthers.get(id) : undefined);
    if (text === undefined) return undefined;
    if (hasOtherContact(text, original)) throw new Error(`The translation ${into} ${id} has a contact that its original does not have`);
    return { text, isByPerson: latest !== undefined };
  };
  return { wanted, choose };
}
