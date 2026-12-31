// Keeps the files of the machine translations up to date, see src/translations.mjs. It translates nothing. <lang> is the language to
// translate into, such as en or de. The translations by people are not in these files, and nothing here lists or removes them.
//
// Usage: node src/update-translations.mjs missing <lang> <file>     writes the texts without a translation: [{ id, lang, topic, text }]
//        node src/update-translations.mjs add <lang> <file>         takes translations: [{ id, text }], new ones and better ones
//        node src/update-translations.mjs unused <lang>             lists the translations whose text is gone
//        node src/update-translations.mjs remove-unused <lang>      removes them
//        node src/update-translations.mjs compare <lang> [<file>]   lists those with other numbers than their original, to be read;
//                                                                   with a file as for "add" those in it, else those that are published

import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { numberDifferences } from "./compare-translations.mjs";
import { cleanText, wordsOf } from "./model.mjs";
import { makeSets, readSources } from "./pipeline.mjs";
import { addEntries, missingEntries, readTextFiles, runCommand, unusedEntries } from "./text-files.mjs";
import { assertLanguage, chooseTranslations, hasOtherContact, machineFiles, peopleFiles } from "./translations.mjs";

/** The texts that a machine should translate, what is stored of it, and the choice that the published files are made with. */
async function stateOf(root, lang, input) {
  assertLanguage(lang);
  const [stored, people] = await Promise.all([machineFiles(lang), peopleFiles(lang)].map((kind) => readTextFiles(root, kind, input.sources)));
  return { sources: input.sources, stored, ...chooseTranslations(makeSets(input), lang, { machine: stored, people }) };
}

const readState = async (root, lang) => stateOf(root, lang, await readSources(root));

/** The texts for a machine that have no translation into a language yet. `input` is what readSources gives. */
export async function missingTranslationsIn(root, lang, input) {
  const { wanted, choose } = await stateOf(root, lang, input);
  return missingEntries({ wanted: wanted.filter((text) => !choose(text)), stored: new Map() });
}
export const missingTranslations = async (root, lang) => missingTranslationsIn(root, lang, await readSources(root));

/** Returns the ids that no text has; with an error nothing is written. */
export async function addTranslations(root, lang, list) {
  const given = new Map(list.map(({ id, text }) => [id, typeof text === "string" ? cleanText(text) : undefined]));
  const state = await readState(root, lang);
  const errors = state.wanted
    .filter(({ id, text }) => given.get(id) && hasOtherContact(given.get(id), text))
    .map(({ id }) => `${id} has a contact that its original does not have`);
  return addEntries(root, machineFiles(lang), state, given, errors);
}

/** Unused is also one whose text has one of its source in this language beside it, or no longer a known language. */
export const unusedTranslations = async (root, lang, options) => unusedEntries(root, machineFiles(lang), await readState(root, lang), options);

/**
 * The translations by a machine with other numbers than their original, of `list` or else those that are published:
 * `{ id, lost, added, original, translation }`.
 */
export async function comparedTranslations(root, lang, list) {
  const { wanted, choose } = await readState(root, lang);
  const given = list && new Map(list.map(({ id, text }) => [id, text]));
  // What the machine has given back as it was is not published.
  const published = (entry) => [choose(entry)].find((it) => it && !it.isByPerson && wordsOf(it.text) !== wordsOf(entry.text))?.text;
  return wanted.flatMap((entry) => {
    const { id, text, lang: from } = entry;
    const translation = given ? given.get(id) : published(entry);
    if (typeof translation !== "string") return [];
    const { lost, added } = numberDifferences(text, translation, { from, into: lang });
    return lost.length + added.length > 0 ? [{ id, lost, added, original: text, translation }] : [];
  });
}

async function comparedLines(root, lang, list) {
  const found = await comparedTranslations(root, lang, list);
  const blocks = found.map(
    ({ id, lost, added, original, translation }) =>
      `${id}  only in the original: ${lost.join(" ") || "-"}  only in the translation: ${added.join(" ") || "-"}\n${original}\n=>\n${translation}\n`,
  );
  return [...blocks, `${found.length} translations to read: their numbers differ, or are not written in the way of the language`];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, lang, file] = process.argv.slice(2);
  await runCommand(fileURLToPath(new URL("..", import.meta.url)), {
    script: "update-translations.mjs",
    args: [lang && command, file],
    before: "<lang> ",
    name: `translations into ${lang}`,
    missing: (root) => missingTranslations(root, lang),
    add: (root, list) => addTranslations(root, lang, list),
    unused: (root, options) => unusedTranslations(root, lang, options),
    compare: (root, list) => comparedLines(root, lang, list),
  });
}
