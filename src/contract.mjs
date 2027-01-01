// The description of format 2 as data, for the checks: docs/v2/contract.json, kept by hand. src/check-build.mjs checks every
// built file against it. As a program this compares it with the one of another state of the repository. It knows
// nothing of src/model.mjs, so that a change there cannot change the description.
//
// Usage: node src/contract.mjs <Git revision, such as origin/master>

import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Not made from the number in the code: another number there must not lead to another contract. */
const CONTRACT_FILE = "docs/v2/contract.json";
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ADD_IT = `the contract does not name it, add it to ${CONTRACT_FILE}`;

/** A contract with the types put in where `ref` and `include` name them. */
export function resolveContract({ types, ...contract }) {
  const resolve = (node) => {
    if (Array.isArray(node)) return node.map(resolve);
    if (typeof node !== "object" || node === null) return node;
    const { ref, include = [], ...rest } = node;
    const own = Object.fromEntries(Object.entries(rest).map(([name, value]) => [name, resolve(value)]));
    if (ref) return { ...resolve(types[ref]), ...own };
    if (include.length === 0) return own;
    return { ...own, fields: Object.assign({}, ...include.map((name) => resolve(types[name]).fields), own.fields) };
  };
  return { ...contract, files: resolve(contract.files) };
}

export const readContract = async () => resolveContract(JSON.parse(await readFile(path.join(ROOT, CONTRACT_FILE), "utf8")));

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const IS_TYPE = {
  string: (value) => typeof value === "string",
  boolean: (value) => typeof value === "boolean",
  integer: Number.isInteger,
  number: Number.isFinite,
  list: Array.isArray,
  object: isObject,
  map: isObject,
};

/** Reports what is wrong with a value, as `report(place, what)`. The value itself is not repeated: it can be a contact. */
function checkValue(node, value, place, isCombined, report) {
  if (!IS_TYPE[node.type](value)) report(place, `is no ${node.type}`);
  else if (node.values && !node.values.includes(value)) report(place, node.open ? `has a new value, ${ADD_IT}` : "has a value that is not in its closed list");
  else if (node.pattern && !new RegExp(node.pattern, "u").test(value)) report(place, "has another form");
  else if (node.type === "list") for (const entry of value) checkValue(node.of, entry, `${place}[]`, isCombined, report);
  else if (node.type === "map") for (const entry of Object.values(value)) checkValue(node.of, entry, `${place}{}`, isCombined, report);
  else if (node.type === "object") {
    for (const [name, field] of Object.entries(node.fields)) {
      if (Object.hasOwn(value, name)) checkValue(field, value[name], `${place}.${name}`, isCombined, report);
      else if (isAlways(field, isCombined)) report(`${place}.${name}`, "is missing");
    }
    for (const name of Object.keys(value)) if (!Object.hasOwn(node.fields, name)) report(`${place}.${name}`, node.closed ? "is not in its closed list" : `is new, ${ADD_IT}`);
  }
}
const isAlways = ({ always }, isCombined) => always === true || (always === "combined" && isCombined);

const readTsv = (text) => text.split("\n").slice(0, -1).map((line) => line.split("\t"));

function readCsv(text) {
  const rows = [[]];
  for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n)/gu)) {
    rows.at(-1).push(quoted?.replaceAll('""', '"') ?? plain);
    if (end === "\n") rows.push([]);
  }
  return rows.slice(0, -1);
}

/** The value of a cell; text that is no number or yes or no stays text, so that its type is wrong. */
function cellValue({ type, separator = " ", of }, text) {
  if (type === "list") return text.split(separator).map((entry) => cellValue(of, entry));
  if (type === "boolean") return { true: true, false: false }[text] ?? text;
  return (type === "integer" || type === "number") && /^-?\d+(?:\.\d+)?(?:e-?\d+)?$/u.test(text) ? Number(text) : text;
}

function checkTable(file, text, isCombined, report) {
  let rows = file.kind === "csv" ? readCsv(text) : readTsv(text);
  if (file.head) {
    if (!isDeepStrictEqual(rows.slice(0, file.head.length).map(([word]) => word), file.head)) report("the first lines", "are others");
    rows = rows.slice(file.head.length);
    if (rows[0]?.shift() !== "#columns") report("#columns", "is missing");
  }
  const [names = [], ...lines] = rows;
  const columns = file.columns.filter(({ only }) => !only || isCombined);
  const expected = columns.map(({ name }) => name);
  if (!isDeepStrictEqual(names.slice(0, expected.length), expected)) return report("the columns", "are missing, moved or renamed");
  for (const name of names.slice(expected.length)) report(`the column ${name}`, `is new, ${ADD_IT}`);
  for (const line of lines) {
    if (line.length !== names.length) report("a line", "has another number of cells");
    for (const [index, column] of columns.entries()) {
      const text = line[index] ?? "";
      if (text !== "") checkValue(column, cellValue(column, text), column.name, isCombined, report);
      else if (isAlways(column, isCombined)) report(column.name, "is empty");
    }
  }
}

const addressPattern = (address, set) =>
  new RegExp(`^${address.replace("{set}", set).replace(/[.]/gu, "\\.").replace(/\{(?:lat|lon)\}/gu, "\\d+").replace(/\{\w+\}/gu, "[\\w-]+")}$`, "u");

/** Checks every file of every set in the folder of a built site. Each kind of error is named once, with its number. */
export async function siteErrors(dir, contract) {
  const found = new Map();
  const reportFor = (file) => (place, what) => {
    const text = `${place} ${what}`;
    if (!found.has(text)) found.set(text, { file, number: 0 });
    found.get(text).number += 1;
  };
  const check = async (entry, file, isCombined) => {
    const text = await readFile(path.join(dir, file), "utf8");
    if (entry.kind === "json") checkValue(entry.content, JSON.parse(text), "", isCombined, reportFor(file));
    else if (entry.columns) checkTable(entry, text, isCombined, reportFor(file));
  };
  const namesIn = async (folder) => {
    const written = await readdir(path.join(dir, folder), { recursive: true, withFileTypes: true }).catch(() => []);
    return written.filter((entry) => entry.isFile()).map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  };
  const { index, ...all } = contract.files;
  /** Those of each set, and those that all sets share. */
  const [files, shared] = [true, false].map((isOfSet) => Object.fromEntries(Object.entries(all).filter(([, { address }]) => address.includes("{set}") === isOfSet)));
  await check(index, index.address, false);
  const { sets } = JSON.parse(await readFile(path.join(dir, index.address), "utf8"));
  for (const { id, kind, formats } of sets) {
    const isCombined = kind === "combined";
    const manifest = files.manifest.address.replace("{set}", id);
    if (formats?.[`v${contract.format}`] !== manifest) reportFor(index.address)(".sets[].formats", "leads to another address");
    const folder = path.posix.dirname(manifest);
    const names = await namesIn(folder);
    const unknown = new Set(names);
    for (const entry of Object.values(files)) {
      if (entry.only && !isCombined) continue;
      const pattern = addressPattern(entry.address, id);
      const matching = names.filter((name) => pattern.test(name));
      // Without a place there is no tile, without a translation no file of a language, and the signatures come after the build: src/signatures.mjs checks them.
      if (matching.length === 0 && !/\{(?:lat|lang)\}/u.test(entry.address) && entry.kind !== "signature") reportFor(folder)(entry.address, "is missing");
      for (const name of matching) {
        unknown.delete(name);
        await check(entry, name, isCombined);
      }
    }
    for (const name of unknown) reportFor(name)("the file", `is new, ${ADD_IT}`);
  }
  for (const name of await namesIn(`v${contract.format}/translations`)) {
    const entry = Object.values(shared).find(({ address }) => addressPattern(address).test(name));
    if (entry) await check(entry, name, false);
    else reportFor(name)("the file", `is new, ${ADD_IT}`);
  }
  return [...found].map(([text, { file, number }]) => `${file}: ${text}${number > 1 ? `, ${number} times` : ""}`);
}

const LEVELS = [undefined, "combined", true];

/** The differences of two contracts as `{ text, isAllowed }`. Allowed is what no reader of the old one can stumble over. */
export function compareContracts(before, after) {
  const found = [];
  const add = (isAllowed, text) => found.push({ text, isAllowed });
  const compare = (old, node, place) => {
    if (old.type !== node.type) return add(false, `${place} has another type`);
    for (const name of ["pattern", "separator", "only", "closed"]) if (old[name] !== node[name]) add(false, `${place} has another ${name}`);
    const [was, is] = [old, node].map(({ always }) => LEVELS.indexOf(always));
    if (was !== is) add(is > was, `${place} is ${is > was ? "always there now" : "no longer always there"}`);
    if (Boolean(old.values) !== Boolean(node.values) || old.open !== node.open) add(false, `${place} has another kind of list`);
    else if (old.values) {
      for (const value of old.values) if (!node.values.includes(value)) add(false, `${place} has lost the value ${value}`);
      for (const value of node.values) if (!old.values.includes(value)) add(Boolean(old.open), `${place} has the new value ${value}`);
    }
    if (old.of) compare(old.of, node.of, `${place}[]`);
    if (old.fields) compareNamed(old.fields, node.fields, `${place}.`, compare, !old.closed);
  };
  const compareNamed = (old, now, prefix, compareOne, canGrow = true) => {
    for (const [name, value] of Object.entries(old)) {
      if (Object.hasOwn(now, name)) compareOne(value, now[name], prefix + name);
      else add(false, `${prefix}${name} is gone`);
    }
    for (const name of Object.keys(now)) if (!Object.hasOwn(old, name)) add(canGrow, `${prefix}${name} is new`);
  };
  const compareFiles = (old, file, name) => {
    for (const key of ["address", "kind", "only"]) if (old[key] !== file[key]) add(false, `${name} has another ${key}`);
    if (!isDeepStrictEqual(old.head, file.head)) add(false, `${name} has other first lines`);
    if (old.content && file.content) compare(old.content, file.content, name);
    if (!old.columns || !file.columns) return;
    const names = file.columns.map((column) => column.name);
    old.columns.forEach((column, index) => {
      if (!names.includes(column.name)) add(false, `${name}: the column ${column.name} is gone`);
      else if (names[index] !== column.name) add(false, `${name}: the column ${column.name} has moved`);
      if (names.includes(column.name)) compare(column, file.columns[names.indexOf(column.name)], `${name}: ${column.name}`);
    });
    const known = old.columns.map((column) => column.name);
    // A TSV file has no room for more columns: the format says so.
    for (const column of names) if (!known.includes(column)) add(file.kind === "csv", `${name}: the column ${column} is new`);
  };
  if (before.format !== after.format) add(false, "the number of the format is another one");
  compareNamed(before.files, after.files, "", compareFiles);
  return found;
}

/** The contract in a revision of Git; undefined when that has none. A revision that is not there is an error. */
function contractAt(revision) {
  const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1e8 });
  git("rev-parse", "--verify", "--quiet", `${revision}^{commit}`);
  if (git("ls-tree", "--name-only", revision, "--", CONTRACT_FILE) === "") return undefined;
  return resolveContract(JSON.parse(git("show", `${revision}:${CONTRACT_FILE}`)));
}

async function main() {
  const [revision] = process.argv.slice(2);
  if (!revision) throw new Error("Usage: node src/contract.mjs <Git revision, such as origin/master>");
  const after = await readContract();
  const before = contractAt(revision);
  if (!before) return console.log(`${revision} has no ${CONTRACT_FILE} yet, so there is nothing to compare.`);
  const differences = compareContracts(before, after);
  for (const { text, isAllowed } of differences) console.log(`${isAllowed ? "allowed" : "breaks apps"}: ${text}`);
  const broken = differences.filter(({ isAllowed }) => !isAllowed).length;
  console.log(`${differences.length} differences from ${revision}, ${broken} of them break apps.`);
  if (broken > 0) process.exitCode = 1;
  return undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
