// The languages of the site beside English: one file for each, src/page-texts/<code>.json, as docs/languages.md describes it. A file
// that is there is offered on the site, so it must be complete.
//
// Usage: node src/page-texts.mjs [file ...]   checks these files, or all of src/page-texts/

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { isMissing } from "./source.mjs";
import { siteTexts, translationErrors } from "./text-keys.mjs";

const FOLDER = fileURLToPath(new URL("page-texts/", import.meta.url));

/** What is wrong with a file of a language: `code` is its name, `content` what it has. */
export function languageErrors(code, content, keys) {
  if (!/^[a-z]{2}$/u.test(code) || code === "en") return ["the name of the file must be the code of a language, such as de.json"];
  const { name, texts, ...others } = content ?? {};
  if (typeof name !== "string" || name.trim() === "" || typeof texts !== "object" || texts === null || Object.keys(others).length > 0) {
    return ['the file must have "name", how the language calls itself, and "texts", and nothing else'];
  }
  return translationErrors(code, texts, keys);
}

async function readLanguage(file, keys) {
  const code = path.basename(file, ".json");
  try {
    const content = JSON.parse(await readFile(file, "utf8"));
    return { code, ...content, errors: languageErrors(code, content, keys) };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { code, errors: [`no JSON: ${error.message}`] };
  }
}

/** The languages as `{ code, name, texts, errors }`, by their code. */
export async function readLanguages(files) {
  const names = files ?? (await readdir(FOLDER).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  })).filter((name) => name.endsWith(".json")).sort().map((name) => path.join(FOLDER, name));
  const keys = names.length > 0 ? await siteTexts() : [];
  return Promise.all(names.map((file) => readLanguage(file, keys)));
}

/** The languages for the build, by their code, as `{ name, texts }`. An incomplete one stops it. */
export async function offeredLanguages() {
  const languages = await readLanguages();
  for (const { code, errors } of languages) if (errors.length > 0) throw new Error(`${code}.json has ${errors.length} errors, see: node src/page-texts.mjs`);
  return Object.fromEntries(languages.map(({ code, name, texts }) => [code, { name, texts }]));
}

async function main() {
  const files = process.argv.slice(2);
  for (const { code, errors, texts } of await readLanguages(files.length > 0 ? files : undefined)) {
    if (errors.length === 0) console.log(`${code}: complete, ${Object.keys(texts).length} texts`);
    else {
      console.error(`${code}: ${errors.length} errors`);
      for (const error of errors) console.error(`  - ${error}`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
