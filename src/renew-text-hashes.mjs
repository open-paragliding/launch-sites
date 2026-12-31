// Writes the hashes of the texts that corrections were read in, and of the records that were removed: `textHash` in
// corrections/<key>.json.
//
// Usage: node src/renew-text-hashes.mjs [<id> ...]
//
// Without an id it renews those that a change of our own rules has made wrong. Those whose text an import has changed stay
// as they are: somebody has to read it again. With ids it takes the present texts of these places for all their
// corrections without an issue and for a removal, also for new ones; so read the texts before. All hashes of a record are written together.

import { writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { changedNameOf, changedTextsOf, correctionHashOf, correctionsFile } from "./corrections.mjs";
import { readSources } from "./pipeline.mjs";
import { formatJson, IMPORT_FILE, readJson } from "./source.mjs";

/** Returns the number of the corrections with a new hash. */
export async function renewTextHashes(root, ids = []) {
  const { sources } = await readSources(root);
  const sites = new Map(sources.flatMap(({ originals }) => [...originals.launches, ...originals.landings]).map((site) => [site.id, site]));
  const unknown = ids.filter((id) => !sites.has(id));
  if (unknown.length > 0) throw new Error(`No such launch or landing place: ${unknown.join(", ")}`);
  let renewed = 0;
  for (const { key, folder, originals, corrections, changedTexts } of sources) {
    const byRules = changedTextsOf(originals, corrections).filter((name) => !changedTexts.includes(name));
    const isChosen = (entry) =>
      ids.length > 0 ? ids.includes(entry.id) && (entry.textHash || entry.gone || !entry.issue) : entry.textHash && byRules.includes(changedNameOf(entry));
    const changed = corrections.map((entry) => (isChosen(entry) ? { ...entry, textHash: correctionHashOf(entry, sites.get(entry.id)) } : entry));
    const count = changed.filter(({ textHash }, index) => textHash !== corrections[index].textHash).length;
    if (count > 0) await writeFile(path.join(root, correctionsFile(key)), formatJson(changed), "utf8");
    renewed += count;
    // They are read now, so the next difference is an error again.
    const left = changedTexts.filter((name) => !ids.some((id) => [id, changedNameOf({ id, gone: true })].includes(name)));
    if (left.length === changedTexts.length) continue;
    const file = path.join(root, folder, IMPORT_FILE);
    const { changedTexts: before, ...lastImport } = await readJson(file);
    await writeFile(file, formatJson({ ...lastImport, ...(left.length > 0 && { changedTexts: left }) }), "utf8");
  }
  return renewed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await renewTextHashes(fileURLToPath(new URL("..", import.meta.url)), process.argv.slice(2));
  console.log(`${count} hashes are new`);
}
