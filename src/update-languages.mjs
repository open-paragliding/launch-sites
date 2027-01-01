// Keeps the files of src/languages.mjs up to date. It finds no language.
//
// Usage: node src/update-languages.mjs missing <file>   writes the texts in an unknown language: [{ id, topic, country, text }]
//        node src/update-languages.mjs add <file>       takes languages: [{ id, lang }], new ones and better ones
//        node src/update-languages.mjs unused           lists the marks whose text is gone, or has a language without them
//        node src/update-languages.mjs remove-unused    removes them

import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { LANGUAGE_FILES, unknownTexts, unmarkedPlaces } from "./languages.mjs";
import { recordOutdated, REPAIR } from "./outdated.mjs";
import { readSources } from "./pipeline.mjs";
import { addEntries, collectTexts, idOfWords, missingEntries, runCommand, unusedEntries } from "./text-files.mjs";

function stateOf({ sources, languages }) {
  const wanted = collectTexts(unmarkedPlaces(sources), {
    idOf: ({ text }) => idOfWords(text), choose: unknownTexts, describe: ({ topic, place }) => ({ topic, country: place.country }),
  });
  return { sources, wanted, stored: languages };
}

const readState = async (root) => stateOf(await readSources(root));

/** `input` is what readSources gives. */
export const missingLanguagesIn = (input) => missingEntries(stateOf(input));
export const missingLanguages = async (root) => missingLanguagesIn(await readSources(root));

/** Returns the ids that no text in an unknown language has; with an error nothing is written. A text in another language is another text for its translations. */
export async function addLanguages(root, list) {
  const before = await readSources(root);
  const unknown = await addEntries(root, LANGUAGE_FILES, stateOf(before), new Map(list.map(({ id, lang }) => [id, lang])));
  await recordOutdated(root, REPAIR, before, await readSources(root));
  return unknown;
}

export const unusedLanguages = async (root, options) => unusedEntries(root, LANGUAGE_FILES, await readState(root), options);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCommand(fileURLToPath(new URL("..", import.meta.url)), {
    script: "update-languages.mjs",
    name: "languages",
    missing: missingLanguages,
    add: addLanguages,
    unused: unusedLanguages,
  });
}
