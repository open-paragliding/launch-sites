// What a person should read after an import: new and changed names and texts with words such as "closed", and the corrections
// that the import has made doubtful, or that count again. It only points there: the words set no `status`.
// src/import-issues.mjs puts it into an
// issue.

import { withoutHiddenPersonalData } from "../site/contribute/personal-data.js";
import { applyCorrections, changedNameOf } from "./corrections.mjs";
import { TEXT_NAMES } from "./model.mjs";

/** So many of a section are listed with their text. */
const MAX_LISTED = 50;
const IDS_PER_LINE = 100;
/** Signs of the text on each side of the word. */
const CONTEXT = 60;

/** The begin of the words, so that their other forms are found too; "ferme" without an accent is a farm. */
const WORDS = [
  ...["closed", "closure", "forbidden", "prohibit", "(?:no longer|not) (?:allowed|permitted)", "fermé", "interdit"],
  ...["gesperrt", "geschlossen", "verboten", "chius[oaie]", "vietat", "cerrad[oa]", "prohibid", "fechad[oa]", "proibid"],
];
const WORD = new RegExp(String.raw`(?<!\p{L})(?:${WORDS.join("|")})`, "iu");

/** The name and the texts as `[field, text]`. */
const textsOf = (site) => [
  ...(site?.name === undefined ? [] : [["name", site.name]]),
  ...TEXT_NAMES.flatMap((name) => (site?.texts?.[name] ?? []).map(({ text }) => [name, text])),
];

/** A short piece of the text around the first of the words, on one line and without contacts; undefined without a word. */
function pieceOf(text) {
  // In this order: joined white space can make a contact visible, and one that is cut is not found.
  const plain = withoutHiddenPersonalData(text.normalize("NFC").replace(/\s+/gu, " ")).replaceAll("`", "'");
  const found = WORD.exec(plain);
  if (!found) return undefined;
  const [start, end] = [Math.max(0, found.index - CONTEXT), found.index + found[0].length + CONTEXT];
  return `${start > 0 ? "…" : ""}${plain.slice(start, end)}${end < plain.length ? "…" : ""}`;
}

/** The page of a record at its source, from its number. The addresses in the data are not used: they can lead anywhere. */
const PAGES = {
  pge: (number) => `http://www.paraglidingearth.com/?site=${number}`,
  ffvl: (number) => `https://federation.ffvl.fr/terrain/${number}`,
};
const OSM_TYPES = { n: "node", w: "way", r: "relation" };

function linkOf(id) {
  const [, type, element] = /^osm:([nwr])(\d+)$/u.exec(id) ?? [];
  if (type) return `[${id}](https://www.openstreetmap.org/${OSM_TYPES[type]}/${element})`;
  const [, key, number] = /^(\w+):(?:landing-)?(\d+)$/u.exec(id) ?? [];
  return Object.hasOwn(PAGES, key ?? "") ? `[${id}](${PAGES[key](number)})` : id;
}

/** `entries` are `{ id, text }`. No place is left out: those after the first ones are named without their text. */
function section(title, entries) {
  if (entries.length === 0) return [];
  const others = [...new Set(entries.slice(MAX_LISTED).map(({ id }) => id))];
  const lines = entries.slice(0, MAX_LISTED).map(({ id, text }) => `- ${linkOf(id)} ${text}`);
  for (let at = 0; at < others.length; at += IDS_PER_LINE) lines.push(`- Also: ${others.slice(at, at + IDS_PER_LINE).map(linkOf).join(", ")}`);
  return ["", `**${title}**`, "", ...lines];
}

/**
 * Markdown, empty when there is nothing to read. `before` and `after` are `{ launches, landings }` before the corrections
 * of the source with this key, `corrections` those before the import removes the ones that the source has taken over. `told`
 * is `changedTexts` of the import before: only what an import has told is known. A correction can be merged after the import
 * that has changed its record.
 */
export function readingList(before, after, corrections, key, told = []) {
  const [old, current] = [before, after].map(({ launches, landings }) => new Map([...launches, ...landings].map((site) => [site.id, site])));
  // One from before comes again only when its text has changed once more: it has another hash then.
  const [known, outdated] = [before, after].map((sites) => applyCorrections(sites, corrections, key).outdated);
  const nameOf = ({ id, field, state, hash }) => [id, field, state, hash].join();
  const isTold = ({ id, field, isTextChange }) => !isTextChange || told.includes(changedNameOf({ id, gone: field === "gone" }));
  const names = new Set(known.filter(isTold).map(nameOf));
  const placeOf = ({ id, field }) => [id, field].join();
  const doubtful = new Set(outdated.map(placeOf));
  const again = known
    .filter((it) => !it.isCounting && !doubtful.has(placeOf(it)))
    .map((it) => ({ ...it, state: "counts again, because the source has again what the correction was made for" }));
  const marks = [...outdated.filter((it) => !it.isTaken && !names.has(nameOf(it))), ...again];
  const pieces = [...current.values()].flatMap((site) => {
    const texts = new Set(textsOf(old.get(site.id)).map((entry) => JSON.stringify(entry)));
    const added = textsOf(site).filter((entry) => !texts.has(JSON.stringify(entry)));
    return added.map(([field, text]) => ({ id: site.id, field, piece: pieceOf(text) })).filter(({ piece }) => piece);
  });
  return [
    ...section("Corrections to check, because the source has changed:", marks.map(({ id, field, state }) => ({ id, text: `${field}: ${state}` }))),
    ...section("New or changed texts that may say that a place is closed:", pieces.map(({ id, field, piece }) => ({ id, text: `${field}: \`${piece}\`` }))),
  ].join("\n").trim();
}
