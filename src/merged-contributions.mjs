// Which contributions of each contributor are in the database. The pull request of a contribution from the queue brings a file for it:
//
//   contributions/<issue>.json   { "contributor": 3, "action": "add", "kind": "launch" }
//
// It comes with the merge and goes with a revert. An issue that somebody has opened with their own GitHub account has no number of a
// contributor, and no file.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { ACTIONS, KINDS } from "../site/contribute/form.js";
import { count, fieldErrors } from "./fields.mjs";
import { formatJson, isMissing } from "./source.mjs";

export const CONTRIBUTIONS_FOLDER = "contributions";
/** The file of the site with all of them, for the page only: no part of the format. */
export const MERGED_FILE = "contribute/merged.json";

const FILE_NAME = /^([1-9]\d{0,9})\.json$/u;
const FIELDS = {
  contributor: (value) => count(value) && value > 0,
  action: (value) => Object.keys(ACTIONS).includes(value),
  kind: (value) => Object.keys(KINDS).includes(value),
};

/** The file of a contribution, as a map from its path to its text. */
export const contributionFile = ({ issue, contributor, action, kind }) =>
  new Map([[`${CONTRIBUTIONS_FOLDER}/${issue}.json`, formatJson({ contributor, action, kind })]]);

/** What is in the folder; nothing before the first contribution. */
const listFolder = (root) =>
  readdir(path.join(root, CONTRIBUTIONS_FOLDER), { withFileTypes: true }).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });

/** Checks the files. The messages repeat no name or value that could be somebody's text. */
export async function checkContributions(root) {
  const errors = [];
  for (const [index, entry] of (await listFolder(root)).entries()) {
    if (!entry.isFile() || !FILE_NAME.test(entry.name)) {
      errors.push(`entry ${index + 1} is no file called <issue>.json`);
      continue;
    }
    const text = await readFile(path.join(root, CONTRIBUTIONS_FOLDER, entry.name), "utf8");
    let content;
    try {
      content = JSON.parse(text);
    } catch {
      errors.push(`${entry.name} is not valid JSON`);
      continue;
    }
    const isKnown = fieldErrors(content, FIELDS).length === 0;
    if (!isKnown) errors.push(`${entry.name} must have a valid ${Object.keys(FIELDS).join(", ")}, in this order and nothing else`);
    else if (formatJson(content) !== text) errors.push(`${entry.name} is not in the canonical formatting`);
  }
  return errors;
}

/** The contributions by the number of the contributor, as `{ issue, action, kind }` with the newest issue first. */
export async function readMerged(root) {
  const issues = (await listFolder(root)).map(({ name }) => Number(FILE_NAME.exec(name)?.[1])).filter(Boolean).sort((a, b) => b - a);
  const merged = {};
  for (const issue of issues) {
    const { contributor, action, kind } = JSON.parse(await readFile(path.join(root, CONTRIBUTIONS_FOLDER, `${issue}.json`), "utf8"));
    (merged[contributor] ??= []).push({ issue, action, kind });
  }
  return merged;
}
