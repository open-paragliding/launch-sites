// The files with what we add to single texts of the sources: translations/ (src/translations.mjs) and languages/
// (src/languages.mjs). There is one for each source, with one text on a line, by an id of the published text. The id is a
// hash, so an entry ends by itself when its text changes. The two folders have different ids: a translation is of words in their
// language, idInLanguage, and that is the id in the published files too; languages/ tells the language, so there it is only of the
// words, idOfWords.
//
// A kind of these files is `{ folder, others, only, valueErrors }`: `others` names what else is in the folder, `only` the one file of
// this kind when it is not of a source, `valueErrors` gives what is wrong with one value. The lower half is for the scripts that keep the files up to date.

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import { isObject } from "./fields.mjs";
import { wordsOf } from "./model.mjs";
import { formatJson, isMissing, readJson } from "./source.mjs";
import { sha256 } from "./tiles.mjs";

const shortHash = (text) => sha256(text).slice(0, 16);
/** The id in languages/: of the text as it is written, whatever its language. */
export const idOfWords = (text) => shortHash(text);
/**
 * The id in translations/ and in the published files, of the words in their language: “NO” in French is another text than “NO”
 * in English. White space makes no difference, so a joined text has the id of the member with its language.
 */
export const idInLanguage = ({ lang, text }) => shortHash(`${lang}\n${wordsOf(text)}`);

export const textFile = ({ folder }, key) => `${folder}/${key}.json`;

/** Checks the content of a file. An entry whose text is gone is no error: an import changes texts every week. */
export function textFileErrors(entries, { valueErrors }) {
  if (!isObject(entries)) return ["is not an object"];
  const ids = Object.keys(entries);
  return [
    ...(ids.some((id, index) => index > 0 && ids[index - 1] > id) ? ["is not in the order of the ids"] : []),
    ...ids.filter((id) => !/^[\da-f]{16}$/u.test(id)).map((id) => `has an invalid id: ${JSON.stringify(id)}`),
    ...ids.flatMap((id) => valueErrors(entries[id]).map((error) => `${id} ${error}`)),
  ];
}

/** Checks all files of a kind. `keys` are the keys of the sources. No folder is no error. */
export async function checkTextFiles(root, kind, keys) {
  const dir = path.join(root, kind.folder);
  const names = await readdir(dir).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  const errors = [];
  for (const name of names.filter((it) => (kind.only ? it === kind.only : !["LICENSE.md", ...(kind.others ?? [])].includes(it))).sort()) {
    if (!kind.only && !keys.some((key) => name === `${key}.json`)) {
      errors.push(`${name} is not of a source`);
      continue;
    }
    const content = await readFile(path.join(dir, name), "utf8");
    const entries = JSON.parse(content);
    const found = [...textFileErrors(entries, kind), ...(formatJson(entries) === content ? [] : ["is not in the canonical formatting"])];
    errors.push(...found.map((error) => `${name} ${error}`));
  }
  return errors;
}

/** The entries of all sources, by the key of the source and the id of the text. A source without a file has none. */
export async function readTextFiles(root, kind, sources) {
  const read = async ({ key }) => {
    const entries = await readJson(path.join(root, textFile(kind, key))).catch((error) => {
      if (isMissing(error)) return {};
      throw error;
    });
    const errors = textFileErrors(entries, kind);
    if (errors.length > 0) throw new Error(`${textFile(kind, key)} ${errors.slice(0, 20).join("; ")}`);
    return [key, entries];
  };
  return new Map(await Promise.all(sources.map(read)));
}

/**
 * Texts of launches and landing places, each once: what `describe` gives for `{ topic, place, entry }`, with `id`, `text`
 * and `sources`, the keys of the sources that have it. `idOf` gives the id of an entry, `choose` those of the texts of one
 * topic that count.
 */
export function collectTexts(places, { idOf, choose, describe }) {
  const found = new Map();
  for (const place of places) {
    for (const [topic, entries] of Object.entries(place.texts ?? {})) {
      for (const entry of choose(entries)) {
        const id = idOf(entry);
        if (!found.has(id)) found.set(id, { id, ...describe({ topic, place, entry }), text: entry.text, sources: new Set() });
        found.get(id).sources.add(entry.source);
      }
    }
  }
  return [...found.values()];
}

// For the scripts. `state` is `{ sources, wanted, stored }`: the sources, the texts that can have an entry as collectTexts
// gives them, and the entries as readTextFiles gives them.

/** Writes the file of a source in the order of the ids. */
export async function writeEntries(root, kind, { key }, entries) {
  const sorted = Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1));
  await mkdir(path.join(root, kind.folder), { recursive: true });
  await writeFile(path.join(root, textFile(kind, key)), formatJson(Object.fromEntries(sorted)), "utf8");
}

/** The texts that have no entry yet. */
export function missingEntries({ wanted, stored }) {
  return wanted
    .filter(({ id, sources }) => [...sources].some((key) => stored.get(key)?.[id] === undefined))
    .map(({ sources, ...text }) => text)
    .sort((a, b) => (`${a.topic} ${a.text}` < `${b.topic} ${b.text}` ? -1 : 1));
}

/**
 * Adds values, a map by the ids, to the files of all sources that have the text. Returns the ids that no text has; with an
 * error, also one of `errors`, nothing is written.
 */
export async function addEntries(root, kind, { sources, wanted, stored }, given, errors = []) {
  const wrong = [...[...given].flatMap(([id, value]) => kind.valueErrors(value).map((error) => `${id} ${error}`)), ...errors];
  if (wrong.length > 0) throw new Error(`Nothing is written:\n  - ${wrong.join("\n  - ")}`);
  for (const source of sources) {
    const added = wanted.filter((text) => given.has(text.id) && text.sources.has(source.key)).map(({ id }) => [id, given.get(id)]);
    if (added.length > 0) await writeEntries(root, kind, source, { ...stored.get(source.key), ...Object.fromEntries(added) });
  }
  const known = new Set(wanted.map(({ id }) => id));
  return [...given.keys()].filter((id) => !known.has(id));
}

/** Adds entries to the file of one source, without a look at the texts. */
export async function putEntries(root, kind, key, added) {
  const stored = await readTextFiles(root, kind, [{ key }]);
  await writeEntries(root, kind, { key }, { ...stored.get(key), ...added });
}

/** The entries that no text can have any more, as `{ source, id }`; `isRemoved` also takes them out of the files. */
export async function unusedEntries(root, kind, { sources, wanted, stored }, { isRemoved = false } = {}) {
  const unused = [];
  for (const source of sources) {
    const used = new Set(wanted.filter((text) => text.sources.has(source.key)).map(({ id }) => id));
    const entries = Object.entries(stored.get(source.key));
    const kept = entries.filter(([id]) => used.has(id));
    unused.push(...entries.filter(([id]) => !used.has(id)).map(([id]) => ({ source: source.key, id })));
    if (isRemoved && kept.length < entries.length) await writeEntries(root, kind, source, Object.fromEntries(kept));
  }
  return unused;
}

/**
 * Runs the command of a script. `name` is what the files hold, in the plural; the others are the functions of the script.
 * `args` are the command and its file, `before` what stands between them in the usage. `compare` is only in one of them: it gives the lines to print.
 */
export async function runCommand(root, { script, args = process.argv.slice(2), before = "", name, missing, add, unused, compare }) {
  const [command, file] = args;
  if (command === "missing" && file) {
    const texts = await missing(root);
    await writeFile(file, formatJson(texts), "utf8");
    console.log(`${texts.length} texts are without ${name}`);
  } else if (command === "add" && file) {
    const list = await readJson(file);
    const unknown = await add(root, list);
    console.log(`${list.length - unknown.length} ${name} are written`);
    if (unknown.length > 0) console.log(`No text has these ids: ${unknown.join(", ")}`);
  } else if (["unused", "remove-unused"].includes(command)) {
    const isRemoved = command === "remove-unused";
    const found = await unused(root, { isRemoved });
    for (const { source, id } of found) console.log(`${source} ${id}`);
    console.log(`${found.length} ${name} ${isRemoved ? "were unused and are removed" : "are unused"}`);
  } else if (command === "compare" && compare) {
    for (const line of await compare(root, file && (await readJson(file)))) console.log(line);
  } else throw new Error(`Usage: node src/${script} missing ${before}<file> | add ${before}<file> | unused ${before}| remove-unused ${before}${compare ? `| compare ${before}[<file>]` : ""}`.trim());
}
