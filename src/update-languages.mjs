// Keeps the files of src/languages.mjs up to date. It finds no language.
//
// Usage: node src/update-languages.mjs missing <file>   writes the texts in an unknown language: [{ id, topic, country, text }]
//        node src/update-languages.mjs add <file>       takes languages: [{ id, lang }], new ones and better ones
//        node src/update-languages.mjs unused           lists the marks whose text is gone, or has a language without them
//        node src/update-languages.mjs remove-unused    removes them

import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { LANGUAGE_FILES, unknownTexts } from "./languages.mjs";
import { readSources } from "./pipeline.mjs";
import { addEntries, collectTexts, missingEntries, runCommand, unusedEntries } from "./text-files.mjs";

async function readState(root) {
  const { sources, languages } = await readSources(root);
  const places = sources.flatMap(({ launches, landings }) => [...launches, ...landings]);
  const wanted = collectTexts(places, (entries) => unknownTexts(entries, languages), ({ topic, place }) => ({ topic, country: place.country }));
  return { sources, wanted, stored: languages };
}

export const missingLanguages = async (root) => missingEntries(await readState(root));

/** Returns the ids that no text in an unknown language has; with an error nothing is written. */
export const addLanguages = async (root, list) =>
  addEntries(root, LANGUAGE_FILES, await readState(root), new Map(list.map(({ id, lang }) => [id, lang])));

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
