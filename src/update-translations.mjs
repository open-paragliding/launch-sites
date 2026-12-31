// Keeps the files of src/translations.mjs up to date. It translates nothing.
//
// Usage: node src/update-translations.mjs missing <file>   writes the texts without a translation: [{ id, lang, topic, text }]
//        node src/update-translations.mjs add <file>       takes translations: [{ id, en }], new ones and better ones
//        node src/update-translations.mjs unused           lists the translations whose text is gone
//        node src/update-translations.mjs remove-unused    removes them
//        node src/update-translations.mjs compare [<file>] lists those with other numbers than their original, to be read;
//                                                          with a file as for "add" those in it, else all that are stored

import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { numberDifferences } from "./compare-translations.mjs";
import { cleanText } from "./model.mjs";
import { makeSets, readSources } from "./pipeline.mjs";
import { addEntries, missingEntries, readTextFiles, runCommand, unusedEntries } from "./text-files.mjs";
import { hasOtherContact, TRANSLATION_FILES, wantedTexts } from "./translations.mjs";

async function stateOf(root, input) {
  return { sources: input.sources, wanted: wantedTexts(makeSets(input)), stored: await readTextFiles(root, TRANSLATION_FILES, input.sources) };
}

const readState = async (root) => stateOf(root, await readSources(root));

/** `input` is what readSources gives. */
export const missingTranslationsIn = async (root, input) => missingEntries(await stateOf(root, input));
export const missingTranslations = async (root) => missingTranslationsIn(root, await readSources(root));

/** Returns the ids that no text has; with an error nothing is written. */
export async function addTranslations(root, list) {
  const given = new Map(list.map(({ id, en }) => [id, typeof en === "string" ? cleanText(en) : undefined]));
  const state = await readState(root);
  const errors = state.wanted
    .filter(({ id, text }) => given.get(id) && hasOtherContact(given.get(id), text))
    .map(({ id }) => `${id} has a contact that its original does not have`);
  return addEntries(root, TRANSLATION_FILES, state, given, errors);
}

/** Unused is also one whose text has an English one of its source beside it, or no longer a known language. */
export const unusedTranslations = async (root, options) => unusedEntries(root, TRANSLATION_FILES, await readState(root), options);

/** The translations of `list`, or all that are stored, with other numbers than their original: `{ id, lost, added, original, translation }`. */
export async function comparedTranslations(root, list) {
  const { wanted, stored } = await readState(root);
  const given = list && new Map(list.map(({ id, en }) => [id, en]));
  return wanted.flatMap(({ id, text, sources }) => {
    const translations = given ? [given.get(id)] : [...sources].map((key) => stored.get(key)?.[id]);
    return [...new Set(translations)].filter((it) => typeof it === "string").flatMap((translation) => {
      const { lost, added } = numberDifferences(text, translation);
      return lost.length + added.length > 0 ? [{ id, lost, added, original: text, translation }] : [];
    });
  });
}

async function comparedLines(root, list) {
  const found = await comparedTranslations(root, list);
  const blocks = found.map(
    ({ id, lost, added, original, translation }) =>
      `${id}  only in the original: ${lost.join(" ") || "-"}  only in the translation: ${added.join(" ") || "-"}\n${original}\n=>\n${translation}\n`,
  );
  return [...blocks, `${found.length} translations to read: their numbers differ, or are not written in the English way`];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCommand(fileURLToPath(new URL("..", import.meta.url)), {
    script: "update-translations.mjs",
    name: "translations",
    missing: missingTranslations,
    add: addTranslations,
    unused: unusedTranslations,
    compare: comparedLines,
  });
}
