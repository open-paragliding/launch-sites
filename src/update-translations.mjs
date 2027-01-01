// Keeps the files of the machine translations up to date, see src/translations.mjs. It translates nothing. <lang> is the language to
// translate into, such as en or de. The translations by people are not in these files, and nothing here lists or removes them.
//
// Usage: node src/update-translations.mjs missing <lang> <file>     writes the texts without a translation: [{ id, lang, topic, text }], with
//                                                                   `was` for a changed one: its old { lang, text, translation, by }
//        node src/update-translations.mjs add <lang> <file>         takes translations: [{ id, text }], new ones and better ones
//        node src/update-translations.mjs unused <lang>             lists the translations whose text is gone, without the outdated ones
//        node src/update-translations.mjs remove-unused <lang>      removes them
//        node src/update-translations.mjs compare <lang> [<file>]   lists those with other numbers than their original, to be read;
//                                                                   with a file as for "add" those in it, else those that are published
//
// For the outdated translations, whose text has changed, also those by people, see src/outdated.mjs:
//        node src/update-translations.mjs outdated <lang>                lists them: what the text was, what it is now, the translation
//        node src/update-translations.mjs keep <lang> <old id> <new id>  binds one to the new text, where it is still right
//        node src/update-translations.mjs record <folder>                records them after a change by hand or of a script; the folder is
//                                                                        a checkout from before it
//
// For the translations of other people, see src/contributed.mjs. The folders are outside the repository, a new one each time:
//        node src/update-translations.mjs parts <lang>                              lists what is left in the sixteen big parts
//        node src/update-translations.mjs work <lang> <folder> <part>               writes the texts of a part, such as 3 or 3a, in batches
//        node src/update-translations.mjs deliver <lang> <folder> <model> <effort>  makes one file of all answers in the folder
//        node src/update-translations.mjs review <file> <folder>                    writes a contributed file with the originals beside it

import { access } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { numberDifferences } from "./compare-translations.mjs";
import { deliver, listParts, unusedContributed, writeReview, writeWork } from "./contributed.mjs";
import { cleanText, wordsOf } from "./model.mjs";
import { formerOf, keepTranslation, outdatedLines, outdatedNote, readOutdated, recordOutdated, tidyOutdated } from "./outdated.mjs";
import { makeSets, readSources } from "./pipeline.mjs";
import { addEntries, missingEntries, runCommand, unusedEntries } from "./text-files.mjs";
import { hasOtherContact } from "./translation-texts.mjs";
import { assertLanguage, chooseTranslations, machineFiles, readLanguage } from "./translations.mjs";

/** The texts that a machine should translate, what is stored of it, the choice that the published files are made with, and what is outdated. */
async function stateOf(root, lang, input) {
  assertLanguage(lang);
  const stored = await readLanguage(root, lang, input.sources);
  const outdated = await readOutdated(root, lang, input, stored);
  const { machine, contributed } = stored;
  return { input, sources: input.sources, stored: machine, contributed, outdated, former: formerOf(outdated), ...chooseTranslations(makeSets(input), lang, stored) };
}

export const readState = async (root, lang) => stateOf(root, lang, await readSources(root));

/** The texts for a machine that have no translation into a language yet. `input` is what readSources gives. */
export async function missingTranslationsIn(root, lang, input) {
  const { wanted, choose, former } = await stateOf(root, lang, input);
  const open = wanted.filter((text) => !choose(text)).map((text) => (former.has(text.id) ? { ...text, was: former.get(text.id) } : text));
  return missingEntries({ wanted: open, stored: new Map() });
}
export const missingTranslations = async (root, lang) => missingTranslationsIn(root, lang, await readSources(root));

/** Returns the ids that no text has; with an error nothing is written. */
export async function addTranslations(root, lang, list) {
  const given = new Map(list.map(({ id, text }) => [id, typeof text === "string" ? cleanText(text) : undefined]));
  const state = await readState(root, lang);
  const errors = state.wanted
    .filter(({ id, text }) => given.get(id) && hasOtherContact(given.get(id), text))
    .map(({ id }) => `${id} has a contact that its original does not have`);
  const unknown = await addEntries(root, machineFiles(lang), state, given, errors);
  await tidyOutdated(root, lang, state.input);
  return unknown;
}

/** Unused is also one whose text has one of its source in this language beside it, or no longer a known language. One that is outdated is still of use. */
export async function unusedTranslations(root, lang, options) {
  const state = await readState(root, lang);
  const sources = new Set(state.sources.map(({ key }) => key));
  const used = { ...state, wanted: [...state.wanted, ...state.outdated.map(({ id }) => ({ id, sources }))] };
  const unused = [...(await unusedEntries(root, machineFiles(lang), used, options)), ...(await unusedContributed(root, lang, used, options))];
  if (options?.isRemoved) await tidyOutdated(root, lang, state.input);
  return unused;
}

/**
 * The translations by a machine with other numbers than their original, of `list` or else those that are published:
 * `{ id, lost, added, original, translation }`.
 */
export const comparedTranslations = async (root, lang, list) => compared(await readState(root, lang), lang, list);
function compared({ wanted, choose }, lang, list) {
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

function comparedLines(state, lang, list) {
  const found = compared(state, lang, list);
  const blocks = found.map(
    ({ id, lost, added, original, translation }) =>
      `${id}  only in the original: ${lost.join(" ") || "-"}  only in the translation: ${added.join(" ") || "-"}\n${original}\n=>\n${translation}\n`,
  );
  return [...blocks, `${found.length} translations to read: their numbers differ, or are not written in the way of the language`];
}

/** What to read before the work: the rules, and the glossary of the language when there is one. */
async function guides(root, lang) {
  const folder = "docs/machine-translation";
  const glossary = `${folder}/glossary-${lang.split("-")[0]}.md`;
  const isThere = await access(path.join(root, glossary)).then(() => true, () => false);
  return [`Rules: ${folder}/rules.md`, isThere ? `Glossary: ${glossary}` : `There is no glossary for ${lang} yet, see ${folder}/README.md`];
}

async function batchLines(root, lang, written) {
  const count = written.reduce((sum, batch) => sum + batch.count, 0);
  return [...written.map((batch) => `${batch.name}  ${batch.count} texts`), `${count} texts in ${written.length} batches`, ...(await guides(root, lang))];
}

/** Records what has become outdated since the checkout in a folder. Its own scripts read it: they can be what has changed. */
export async function recordSince(root, folder) {
  const before = path.resolve(folder);
  const { readSources: readBefore } = await import(pathToFileURL(path.join(before, "src", "pipeline.mjs")).href);
  return recordOutdated(root, await readBefore(before), await readSources(root));
}

/** The commands for outdated translations and for those of other people: the number of their arguments, and what gives the lines to print. */
const SHARED_COMMANDS = {
  outdated: [1, async (root, lang) => outdatedLines((await readState(root, lang)).outdated, lang)],
  keep: [3, async (root, lang, oldId, newId) => [`${newId} has the translation now: ${(await keepTranslation(root, lang, oldId, newId)).text}`]],
  record: [1, async (root, folder) => [outdatedNote(await recordSince(root, folder)) || "No translation is outdated by the change"]],
  parts: [1, async (root, lang) => {
    const parts = listParts(await readState(root, lang));
    return [...parts.map(({ part, count }) => `${part}  ${count} texts`), `${parts.length} parts with texts to translate`];
  }],
  work: [3, async (root, lang, dir, part) => batchLines(root, lang, await writeWork(lang, dir, part, await readState(root, lang)))],
  deliver: [4, async (root, lang, dir, model, effort) => {
    const state = await readState(root, lang);
    const { file, translations, askedCount } = await deliver(root, lang, dir, state, { model, effort });
    const list = Object.entries(translations).map(([id, text]) => ({ id, text }));
    return [...comparedLines(state, lang, list), `${list.length} of ${askedCount} texts are in ${file}`];
  }],
  review: [2, async (root, file, dir) => {
    const { lang, written, goneCount } = await writeReview(file, dir, (it) => readState(root, it));
    return [...(await batchLines(root, lang, written)), ...(goneCount > 0 ? [`${goneCount} more have no original any more`] : [])];
  }],
};
const SHARED_USAGE = "outdated <lang> | keep <lang> <old id> <new id> | record <folder> | parts <lang> | work <lang> <folder> <part> | deliver <lang> <folder> <model> <effort> | review <file> <folder>";

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const [command, ...args] = process.argv.slice(2);
  if (Object.hasOwn(SHARED_COMMANDS, command ?? "")) {
    const [count, run] = SHARED_COMMANDS[command];
    try {
      if (args.length !== count) throw new Error(`Usage: node src/update-translations.mjs ${SHARED_USAGE}`);
      console.log((await run(root, ...args)).join("\n"));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  } else {
    const [lang, file] = args;
    await runCommand(root, {
      script: "update-translations.mjs",
      args: [lang && command, file],
      before: "<lang> ",
      name: `translations into ${lang}`,
      missing: (root) => missingTranslations(root, lang),
      add: (root, list) => addTranslations(root, lang, list),
      unused: (root, options) => unusedTranslations(root, lang, options),
      compare: async (root, list) => comparedLines(await readState(root, lang), lang, list),
    });
  }
}
