// Keeps the files of src/translations.mjs up to date. It translates nothing.
//
// Usage: node src/update-translations.mjs missing <file>   writes the texts without a translation: [{ id, lang, topic, text }]
//        node src/update-translations.mjs add <file>       takes translations: [{ id, en }], new ones and better ones
//        node src/update-translations.mjs unused           lists the translations whose text is gone
//        node src/update-translations.mjs remove-unused    removes them

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { cleanText } from "./model.mjs";
import { makeSets, readSources } from "./pipeline.mjs";
import { formatJson, readJson } from "./source.mjs";
import { hasOtherContact, readTranslations, TRANSLATIONS_FOLDER, translationsFile, translationTextErrors, wantedTexts } from "./translations.mjs";

async function readAll(root) {
  const input = await readSources(root);
  return { sources: input.sources, wanted: wantedTexts(makeSets(input)), translations: await readTranslations(root, input.sources) };
}

/** Writes the file of a source in the order of the ids. */
async function write(root, { key }, translations) {
  const sorted = Object.entries(translations).sort(([a], [b]) => (a < b ? -1 : 1));
  await mkdir(path.join(root, TRANSLATIONS_FOLDER), { recursive: true });
  await writeFile(path.join(root, translationsFile(key)), formatJson(Object.fromEntries(sorted)), "utf8");
}

export async function missingTranslations(root) {
  const { wanted, translations } = await readAll(root);
  return wanted
    .filter(({ id, sources }) => [...sources].some((key) => translations.get(key)?.[id] === undefined))
    .map(({ sources, ...text }) => text)
    .sort((a, b) => (`${a.topic} ${a.text}` < `${b.topic} ${b.text}` ? -1 : 1));
}

/** Adds translations to the files of all sources that have the text. Returns the ids that no text has; with an error nothing is written. */
export async function addTranslations(root, list) {
  const given = new Map(list.map(({ id, en }) => [id, typeof en === "string" ? cleanText(en) : undefined]));
  const errors = [...given].flatMap(([id, text]) => translationTextErrors(text).map((error) => `${id} ${error}`));
  const { sources, wanted, translations } = await readAll(root);
  for (const { id, text } of wanted) {
    if (given.get(id) && hasOtherContact(given.get(id), text)) errors.push(`${id} has a contact that its original does not have`);
  }
  if (errors.length > 0) throw new Error(`Nothing is written:\n  - ${errors.join("\n  - ")}`);
  for (const source of sources) {
    const added = wanted.filter((text) => given.has(text.id) && text.sources.has(source.key)).map(({ id }) => [id, given.get(id)]);
    if (added.length > 0) await write(root, source, { ...translations.get(source.key), ...Object.fromEntries(added) });
  }
  const known = new Set(wanted.map(({ id }) => id));
  return [...given.keys()].filter((id) => !known.has(id));
}

/** The translations whose text is gone or has an English one beside it, as `{ source, id }`; `isRemoved` also takes them out of the files. */
export async function unusedTranslations(root, { isRemoved = false } = {}) {
  const { sources, wanted, translations } = await readAll(root);
  const unused = [];
  for (const source of sources) {
    const used = new Set(wanted.filter((text) => text.sources.has(source.key)).map(({ id }) => id));
    const entries = Object.entries(translations.get(source.key));
    const kept = entries.filter(([id]) => used.has(id));
    unused.push(...entries.filter(([id]) => !used.has(id)).map(([id]) => ({ source: source.key, id })));
    if (isRemoved && kept.length < entries.length) await write(root, source, Object.fromEntries(kept));
  }
  return unused;
}

async function main() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const [command, file] = process.argv.slice(2);
  if (command === "missing" && file) {
    const texts = await missingTranslations(root);
    await writeFile(file, formatJson(texts), "utf8");
    console.log(`${texts.length} texts have no translation`);
  } else if (command === "add" && file) {
    const list = await readJson(file);
    const unknown = await addTranslations(root, list);
    console.log(`${list.length - unknown.length} translations are written`);
    if (unknown.length > 0) console.log(`No text has these ids: ${unknown.join(", ")}`);
  } else if (["unused", "remove-unused"].includes(command)) {
    const isRemoved = command === "remove-unused";
    const unused = await unusedTranslations(root, { isRemoved });
    for (const { source, id } of unused) console.log(`${source} ${id}`);
    console.log(`${unused.length} translations ${isRemoved ? "were unused and are removed" : "are unused"}`);
  } else throw new Error("Usage: node src/update-translations.mjs missing <file> | add <file> | unused | remove-unused");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
