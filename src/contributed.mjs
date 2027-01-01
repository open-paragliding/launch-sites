// The machine translations that other people send, see docs/machine-translation/README.md. A file is one contribution, and the build
// reads it as it is, see chooseTranslations in src/translations.mjs. To take a contribution out, delete its file.
//
//   translations/<lang>/contributed/<part>-<date>-<model>-<hash>.json   { lang, model, effort, date, translations: { "<id>": "Steep meadow" } }
//
// A part is all texts whose id begins with the same one or two signs, so two parts never overlap. The hash only keeps two files
// apart: it stays when a file is corrected.
//
// Anybody can write these files. The messages about them repeat nothing but ids and names that were checked.

import { lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { day, isObject, matches } from "./fields.mjs";
import { cleanText } from "./model.mjs";
import { formatJson, isMissing, readJson } from "./source.mjs";
import { idOfWords } from "./text-files.mjs";
import { contributedTextErrors, hasSureLink, translationTextErrors } from "./translation-texts.mjs";

export const CONTRIBUTED = "contributed";
const folderOf = (lang) => `translations/${lang}/${CONTRIBUTED}`;
/** Far more than a sixteenth of a language. */
const MAX_BYTES = 2 * 1024 * 1024;
/** In longer batches a model begins to skip and to shorten. */
const MAX_BATCH_TEXTS = 80;
const MAX_BATCH_SIGNS = 14_000;
/** What `work` notes in its folder: the language, the part, and the file that `deliver` has written. */
const NOTE = "part.json";
const FIRST_TOPICS = ["warnings", "rules"];

const isId = matches(/^[\da-f]{16}$/u);
const FILE_NAME = /^([\da-f]{1,2})-(\d{4}-\d\d-\d\d)-(.+)-[\da-f]{8}\.json$/u;
/** A plain name such as claude-opus-5-6. The length and the digits leave no room for a contact. */
const isModel = (value) =>
  matches(/^(?!.*\d{9})[a-z][a-z\d]*(?:[.-][a-z\d]+){0,7}$/u)(value) && value.length <= 50 && !hasSureLink(value) && translationTextErrors(value).length === 0;
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "unknown"];
const FIELDS = { lang: matches(/./u), model: isModel, effort: (value) => EFFORTS.includes(value), date: day, translations: isObject };

/** Checks the content of a file for a language and a part. `originals` are the texts by their ids, when they are known. */
function contentErrors(content, { lang, part, originals = new Map() }) {
  if (!isObject(content)) return ["is not an object"];
  if (Object.keys(content).join() !== Object.keys(FIELDS).join()) return [`has other fields than ${Object.keys(FIELDS).join(", ")}`];
  const errors = Object.keys(FIELDS).filter((name) => !FIELDS[name](content[name])).map((name) => `has no valid ${name}`);
  if (content.lang !== lang) errors.push("is not of the language of its folder");
  if (errors.length > 0) return errors;
  const ids = Object.keys(content.translations);
  if (ids.length === 0) return ["has no translations"];
  if (!ids.every(isId)) return ["has an invalid id"];
  if (!ids.every((id) => id.startsWith(part))) errors.push(`has ids of another part than ${part}`);
  if (ids.some((id, index) => index > 0 && ids[index - 1] > id)) errors.push("is not in the order of the ids");
  // An id whose text is gone is no error: an import changes texts every week.
  return [...errors, ...ids.flatMap((id) => contributedTextErrors(content.translations[id], originals.get(id)).map((error) => `${id} ${error}`))];
}

/** Reads and checks one file. Returns `{ content, errors }`. */
async function readContribution(file, lang, originals) {
  const found = await lstat(file);
  // A link could lead anywhere.
  if (!found.isFile()) return { errors: ["is no file"] };
  if (found.size > MAX_BYTES) return { errors: [`has more than ${MAX_BYTES} bytes`] };
  const bytes = await readFile(file);
  let content;
  try {
    content = JSON.parse(bytes.toString("utf8"));
  } catch {
    return { errors: ["is not valid JSON"] };
  }
  const [, part, date, model] = FILE_NAME.exec(path.basename(file)) ?? [];
  if (!part) return { errors: ["is not called <part>-<date>-<model>-<hash>.json"] };
  const errors = contentErrors(content, { lang: lang ?? content?.lang, part, originals });
  if (errors.length === 0 && (content.date !== date || content.model !== model)) errors.push("has another date or model in its name");
  // This also finds a key that is there twice: only the last one is read.
  if (errors.length === 0 && !Buffer.from(formatJson(content)).equals(bytes)) errors.push("is not in the canonical formatting");
  return { content, errors };
}

/** All files of a language in the order of their names, as `{ name, content, errors }`. `name` can be printed. */
async function readFolder(root, lang, originals) {
  const dir = path.join(root, folderOf(lang));
  try {
    if (!(await lstat(dir)).isDirectory()) return [{ name: "it", errors: ["is no folder"] }];
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  return Promise.all((await readdir(dir)).sort().map(async (name, index) => {
    const isPrintable = isModel(FILE_NAME.exec(name)?.[3]);
    return { name: isPrintable ? name : `file ${index + 1} by name`, ...(await readContribution(path.join(dir, name), lang, originals)) };
  }));
}

const errorLines = (lang, files) => files.flatMap(({ name, errors }) => errors.map((error) => `${lang}/${CONTRIBUTED}/${name} ${error}`));

/** The contributions into a language in the order in which they count, as `{ name, content }`. Fails when one is broken. */
export async function readContributed(root, lang) {
  const files = await readFolder(root, lang);
  const errors = errorLines(lang, files);
  if (errors.length > 0) throw new Error(`There are broken translations:\n  - ${errors.slice(0, 20).join("\n  - ")}`);
  return files;
}

/**
 * Checks all contributions into a language. `wanted` are the texts to translate, see chooseTranslations. Returns `{ errors, notices }`: the
 * links and contacts of a translation without an original cannot be compared, so a notice tells how many there are.
 */
export async function checkContributed(root, lang, wanted) {
  const originals = new Map(wanted.map(({ id, text }) => [id, text]));
  const files = await readFolder(root, lang, originals);
  const notices = files.filter(({ errors }) => errors.length === 0).flatMap(({ name, content }) => {
    const count = Object.keys(content.translations).filter((id) => !originals.has(id)).length;
    return count > 0 ? [`${lang}/${CONTRIBUTED}/${name} has ${count} translations without an original to translate`] : [];
  });
  return { errors: errorLines(lang, files), notices };
}

/** The entries whose text is gone, as `{ source, id }`; `isRemoved` also takes them out, and deletes a file without any other. */
export async function unusedContributed(root, lang, { wanted, contributed }, { isRemoved = false } = {}) {
  const used = new Set(wanted.map(({ id }) => id));
  const unused = [];
  for (const { name, content } of contributed) {
    const entries = Object.entries(content.translations);
    const kept = entries.filter(([id]) => used.has(id));
    unused.push(...entries.filter(([id]) => !used.has(id)).map(([id]) => ({ source: `${CONTRIBUTED}/${name}`, id })));
    if (!isRemoved || kept.length === entries.length) continue;
    const file = path.join(root, folderOf(lang), name);
    if (kept.length === 0) await rm(file);
    else await writeFile(file, formatJson({ ...content, translations: Object.fromEntries(kept) }), "utf8");
  }
  return unused;
}

// The commands. `state` is that of src/update-translations.mjs.

const openTexts = ({ wanted, choose }) => wanted.filter((entry) => !choose(entry));

/** The sixteen big parts with the number of texts that are left, in random order: so two people rarely take the same. */
export function listParts(state) {
  const parts = new Map();
  for (const { id } of openTexts(state)) parts.set(id[0], (parts.get(id[0]) ?? 0) + 1);
  return [...parts].map(([part, count]) => ({ part, count, order: Math.random() })).sort((a, b) => a.order - b.order).map(({ part, count }) => ({ part, count }));
}

/** Writes texts as `<name>-001.json` and so on into a new folder, the warnings and rules first. Returns the names with the number of texts. */
async function writeBatches(dir, name, texts) {
  const keyOf = ({ topic, text }) => `${FIRST_TOPICS.includes(topic) ? 0 : 1} ${topic} ${text}`;
  const lengthOf = ({ text, was }) => text.length + (was ? was.text.length + was.translation.length : 0);
  const batches = [];
  let signs = Infinity;
  for (const text of texts.toSorted((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))) {
    if (signs + lengthOf(text) > MAX_BATCH_SIGNS || batches.at(-1).length === MAX_BATCH_TEXTS) {
      batches.push([]);
      signs = 0;
    }
    batches.at(-1).push(text);
    signs += lengthOf(text);
  }
  await mkdir(dir, { recursive: true });
  if ((await readdir(dir)).length > 0) throw new Error("The folder is not empty. Take a new one");
  const written = batches.map((batch, index) => ({ name: `${name}-${String(index + 1).padStart(3, "0")}.json`, batch }));
  for (const { name: file, batch } of written) await writeFile(path.join(dir, file), formatJson(batch), "utf8");
  return written.map(({ name: file, batch }) => ({ name: file, count: batch.length }));
}

/** Writes the texts of a part without a translation in batches of [{ id, lang, topic, text, was }], with `was` as formerOf in src/outdated.mjs gives it. */
export async function writeWork(lang, dir, part, state) {
  if (!/^[\da-f]{1,2}$/u.test(part)) throw new Error("A part is the first sign or the first two of the ids, such as 3 or 3a");
  const texts = openTexts(state).filter(({ id }) => id.startsWith(part))
    .map(({ id, lang: from, topic, text }) => ({ id, lang: from, topic, text, was: state.former.get(id) }));
  const written = await writeBatches(dir, lang, texts);
  await writeFile(path.join(dir, NOTE), formatJson({ lang, part }), "utf8");
  return written;
}

/** Writes the translations of a contributed file beside their originals: [{ id, lang, topic, text, translation }]. `stateFor` gives the state of a language. */
export async function writeReview(file, dir, stateFor) {
  const { content, errors } = await readContribution(file);
  if (errors.length > 0) throw new Error(`The file is broken:\n  - ${errors.join("\n  - ")}`);
  const { lang, translations } = content;
  const texts = (await stateFor(lang)).wanted.filter(({ id }) => Object.hasOwn(translations, id))
    .map(({ id, lang: from, topic, text }) => ({ id, lang: from, topic, text, translation: translations[id] }));
  return { lang, written: await writeBatches(dir, "review", texts), goneCount: Object.keys(translations).length - texts.length };
}

/** The answers to a batch, or undefined when there are none yet. */
async function readAnswers(file) {
  try {
    return await readJson(file);
  } catch (error) {
    if (isMissing(error)) return undefined;
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

const hashOf = (content) => idOfWords(content).slice(0, 8);

/** Removes the file of an earlier `deliver`, unless somebody has corrected it since: then its content is not that of the hash in its name. */
async function removeDelivered(file) {
  const content = await readFile(file, "utf8").catch((error) => {
    if (isMissing(error)) return undefined;
    throw error;
  });
  if (content === undefined) return;
  if (!file.endsWith(`-${hashOf(content)}.json`)) {
    throw new Error(`Nothing is written: ${path.basename(file)} was changed after it was delivered. Take the changes over into your answers, delete the file and deliver again`);
  }
  await rm(file);
}

/**
 * Puts all answers in a folder of `work`, `<batch>.out.json` with [{ id, text }], into one file and replaces the one that was
 * made of this folder before. With an error nothing is written. Returns `{ file, translations, askedCount }`.
 */
export async function deliver(root, lang, dir, { wanted }, { model, effort, now = new Date() }) {
  if (!isModel(model)) throw new Error("The model needs its full name in small letters, such as gpt-6.3-astra or claude-opus-5-6");
  if (!EFFORTS.includes(effort)) throw new Error(`The effort is one of ${EFFORTS.join(", ")}`);
  const note = await readAnswers(path.join(dir, NOTE));
  if (note?.lang !== lang) throw new Error(`This is no folder that \`work ${lang}\` has made`);
  const errors = [];
  const translations = new Map();
  let askedCount = 0;
  for (const name of (await readdir(dir)).filter((it) => /-\d{3,}\.json$/u.test(it)).sort()) {
    const asked = new Set((await readJson(path.join(dir, name))).map(({ id }) => id));
    askedCount += asked.size;
    const file = name.replace(/\.json$/u, ".out.json");
    const answers = await readAnswers(path.join(dir, file));
    if (answers === undefined) continue;
    if (!Array.isArray(answers)) {
      errors.push(`${file} is no valid JSON list`);
      continue;
    }
    for (const [index, answer] of answers.entries()) {
      const { id, text } = isObject(answer) ? answer : {};
      const report = (error) => errors.push(`${file}: answer ${index + 1} ${error}`);
      if (!asked.has(id)) report("has an id that is not in the batch");
      else if (Object.keys(answer).sort().join() !== "id,text") report("has other fields than id and text");
      else if (translations.has(id)) report(`is a second one for ${id}`);
      else translations.set(id, typeof text === "string" ? cleanText(text) : undefined);
    }
  }
  const sorted = Object.fromEntries([...translations].sort(([a], [b]) => (a < b ? -1 : 1)));
  const content = { lang, model, effort, date: now.toISOString().slice(0, 10), translations: sorted };
  const originals = new Map(wanted.map(({ id, text }) => [id, text]));
  if (errors.length === 0) errors.push(...contentErrors(content, { lang, part: note.part, originals }));
  if (errors.length > 0) throw new Error(`Nothing is written:\n  - ${errors.join("\n  - ")}`);
  const name = `${note.part}-${content.date}-${model}-${hashOf(formatJson(content))}.json`;
  const folder = path.join(root, folderOf(lang));
  await mkdir(folder, { recursive: true });
  if (FILE_NAME.test(note.file)) await removeDelivered(path.join(folder, path.basename(note.file)));
  await writeFile(path.join(folder, name), formatJson(content), "utf8");
  await writeFile(path.join(dir, NOTE), formatJson({ lang, part: note.part, file: name }), "utf8");
  return { file: `${folderOf(lang)}/${name}`, translations: sorted, askedCount };
}
