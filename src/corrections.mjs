// Corrections of the sources, one list for each source in corrections/<key>.json. They are applied to the launches and
// landing places in the common model, before these are matched, so they count in every set.
//
// A correction holds while the source still has the value `was` (null: no value). When the source has changed it, the
// source wins and the correction is reported as outdated. The value of the source is the one after the rules of
// src/clean.mjs, which its own set shows. A correction never stops a build or an import.
//
// A correction that was read in the texts of the source has their hash in `textHash`. When they change, it is reported,
// and one that fills an empty field ends. One that replaces a value stays until a person has read the texts: without it
// a place would be open again, though nobody knows that it is. src/renew-text-hashes.mjs writes the hash.
//
// The `textHash` of a removal is made of more, see `placeHashOf`. When the source changes the record afterwards, the place
// stays hidden and is reported: the source can have opened it again, or given its number to another place.
//
// src/import.mjs removes the corrections whose value the source has taken over. Else they would count again, without a word,
// when the source returns to the old value.

import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isLandingId, UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { count, day, fieldErrors, filledText, isObject, matches, optional, text } from "./fields.mjs";
import { freeTexts, hasAdditions, LANDING_FIELD_NAMES, landingErrors, launchErrors, TEXT_NAMES, withoutEmpty, wordsOf } from "./model.mjs";
import { contactsOf, fieldsWithContact } from "../site/contribute/personal-data.js";
import { compareIds, formatJson, isMissing } from "./source.mjs";
import { textId } from "./text-files.mjs";

export const CORRECTIONS_FOLDER = "corrections";
/** `position` stands for `lat` and `lon` together. */
export const FIELDS = [
  "name", "otherNames", "position", "elevation", "heightDifference", "country", "launchBy", "kind", "sports", "notFor", "flying", "level", "wind", "status", "official", "surface", "landings",
  "parking", "accessBy", "walkMinutes", "amenities", "radio", "contacts",
  ...TEXT_NAMES.map((name) => `texts.${name}`),
];
/** The others are only for launches. */
const LANDING_FIELDS = FIELDS.filter((name) => name === "position" || name.startsWith("texts.") || LANDING_FIELD_NAMES.includes(name));
/** An empty list as `value` of these removes what the source has. */
const REMOVABLE = ["otherNames", "level", "surface", "landings", "parking", "accessBy", "amenities", "radio"];
export const isEmptyList = (value) => Array.isArray(value) && value.length === 0;
const isIssue = (value) => count(value) && value > 0;
const ORIGIN = { reason: filledText, date: day };
const HASH = { textHash: optional(matches(/^[\da-f]{12}$/u)) };
/** Without an issue it is a value that the source gives itself, in a text or a name; `reason` says where. */
const ENTRY = {
  id: text,
  field: (value) => FIELDS.includes(value),
  was: () => true,
  value: (value) => value !== null,
  ...ORIGIN,
  issue: optional(isIssue),
  ...HASH,
};
const REMOVAL = { id: text, gone: (value) => value === true, ...ORIGIN, issue: isIssue, ...HASH };

export const correctionsFile = (key) => `${CORRECTIONS_FOLDER}/${key}.json`;

/** The value of a field of a launch or landing place, texts without machine translations; undefined without one. */
export function valueOf(site, field) {
  if (field === "position") return { lat: site.lat, lon: site.lon };
  if (!field.startsWith("texts.")) return site[field];
  return site.texts?.[field.slice(6)]?.map(({ machineTranslations, ...entry }) => entry);
}

export function withValue(site, field, value) {
  if (field === "position") return { ...site, lat: value.lat, lon: value.lon };
  return field.startsWith("texts.") ? { ...site, texts: { ...site.texts, [field.slice(6)]: value } } : { ...site, [field]: value };
}

/** The language of a text can be told later, and that changes no text: a correction does not depend on it. */
const withoutLanguage = (value, field) => (field.startsWith("texts.") && Array.isArray(value) ? value.map(({ lang, ...entry }) => entry) : value);
const isSameValue = (a, b, field) => isDeepStrictEqual(withoutLanguage(a, field), withoutLanguage(b, field));

/**
 * Whether the source has the corrected value `value` now. It names itself in the entries of a list and not the one who has
 * given them here, and of texts only the words count. So a correction that changes no word, but tells a language, is never
 * taken over. One that removes a value is when there is none.
 */
function isTakenOver(now, { was, value, field }) {
  if (typeof value === "object" && Object.keys(value).length === 0) return now === null;
  const withoutSource = (entry) => (isObject(entry) ? { ...entry, source: undefined } : entry);
  const bare = (entry) => (field.startsWith("texts.") ? wordsOf(entry.text) : withoutSource(entry));
  const [a, b, before] = [now, value, was].map((it) => (Array.isArray(it) ? it.map(bare) : it));
  return isDeepStrictEqual(a, b) && !isDeepStrictEqual(before, b);
}

const hashOf = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 12);
const readableOf = (site) => [site.name ?? null, TEXT_NAMES.map((name) => (site.texts?.[name] ?? []).map(({ text: content }) => content))];

/** A hash of what a person reads of a launch or landing place: its name and all texts. */
export const textHashOf = (site) => hashOf(readableOf(site));

/**
 * A hash of what tells whether a removed place is still the one that is gone: its name, texts, status and position. Other
 * fields say nothing about that, and `updated` can change in all records of a source at once.
 */
export const placeHashOf = (site) => hashOf([...readableOf(site), site.status ?? null, site.lat, site.lon]);

/** The `textHash` that a correction has when it was made with the present record. */
export const correctionHashOf = ({ gone }, site) => (gone ? placeHashOf(site) : textHashOf(site));

/** The name of a record in `changedTexts` of import.json. A removal has one of its own: its hash is another one. */
export const changedNameOf = ({ id, gone }) => (gone ? `${id} gone` : id);

/** The launches and landing places that are not what a correction with a `textHash` was made with, by `changedNameOf`. */
export function changedTextsOf({ launches, landings }, corrections) {
  const sites = new Map([...launches, ...landings].map((site) => [site.id, site]));
  const changed = corrections.filter(({ id, gone, textHash }) => textHash && sites.has(id) && correctionHashOf({ gone }, sites.get(id)) !== textHash);
  return [...new Set(changed.map(changedNameOf))];
}

/** The site with a corrected value; a sport is never in `sports` and in `notFor`, and the corrected one of them counts. */
function corrected(site, field, value) {
  const other = { sports: "notFor", notFor: "sports" }[field];
  const rest = other && { [other]: (site[other] ?? []).filter((sport) => !value.includes(sport)) };
  return withoutEmpty({ ...withValue(site, field, value), ...rest });
}

/** Checks a correction by itself, not against the source. */
export function correctionErrors(entry, key) {
  if (!isObject(entry)) return ["is not an object"];
  const errors = fieldErrors(entry, Object.hasOwn(entry, "gone") ? REMOVAL : ENTRY);
  if (errors.length > 0) return errors;
  if (!entry.id.startsWith(`${key}:`)) errors.push(`is not of the source ${key}`);
  const reason = { field: "reason", text: entry.reason };
  const contactErrors = (texts, isPublic) => fieldsWithContact(texts, isPublic).map((name) => `has contact data in ${name}`);
  if (entry.gone) return [...errors, ...contactErrors([reason])];
  const { field, value } = entry;
  if (field === "position" && (!isObject(value) || Object.keys(value).join() !== "lat,lon")) return [...errors, "has an invalid position"];
  // The old contact would stay in the file. One in a record of our own is changed there, see src/contribution.mjs.
  if (field === "contacts" && (entry.issue === undefined || entry.was !== null)) {
    errors.push("is a contact without an issue or with the one before");
  }
  if (field.startsWith("texts.") && [entry.was, value].some(hasAdditions)) errors.push("has a machine translation or a list of sources");
  const isLanding = isLandingId(entry.id);
  if (isLanding && !LANDING_FIELDS.includes(field)) return [...errors, `has a field that landing places do not have: ${field}`];
  const place = { id: entry.id, lat: 0, lon: 0 };
  const site = REMOVABLE.includes(field) && isEmptyList(value) ? place : withValue(place, field, value);
  errors.push(...(isLanding ? landingErrors(site) : launchErrors(site)));
  // A text that the source has can hold the contact of an organisation; src/pipeline.mjs checks it there.
  const isOfSource = ({ text: content }) => Array.isArray(entry.was) && entry.was.some((old) => old?.text === content);
  const isNew = (it) => !(field.startsWith("texts.") && isObject(it) && isOfSource(it));
  const texts = freeTexts(Array.isArray(value) ? withValue(place, field, value.filter(isNew)) : site);
  // It stays there when people correct the text.
  const isKept = field.startsWith("texts.") ? contactsOf(freeTexts(withValue(place, field, entry.was)).map((it) => it.text)) : undefined;
  errors.push(...contactErrors([reason]), ...contactErrors(texts, isKept));
  return errors;
}

/** The order in a file: by record, a removal first, then by field. */
export function compareCorrections(a, b) {
  const number = ({ id }) => id.slice(id.indexOf(":") + 1);
  const field = (entry) => (entry.gone ? -1 : FIELDS.indexOf(entry.field));
  return compareIds(number(a), number(b)) || field(a) - field(b);
}

/** Checks the text of a corrections file. */
export function correctionsFileErrors(content, key) {
  let entries;
  try {
    entries = JSON.parse(content);
  } catch {
    // The message of the parser shows a part of the file, which can be a contact.
    return ["is not valid JSON"];
  }
  if (!Array.isArray(entries) || entries.length === 0) return ["is not a list of corrections"];
  const errors = formatJson(entries) === content ? [] : ["is not in the canonical formatting"];
  const wrong = entries.flatMap((entry, index) =>
    correctionErrors(entry, key).map((error) => `correction ${index + 1} (${JSON.stringify(entry?.id)}) ${error}`),
  );
  if (wrong.length > 0) return [...errors, ...wrong];
  entries.slice(1).forEach((entry, index) => {
    const order = compareCorrections(entries[index], entry);
    if (order === 0) errors.push(`correction ${index + 2} is for the same field of ${entry.id} as the one before`);
    if (order > 0) errors.push(`correction ${index + 2} is not in the order of the records and fields`);
  });
  // import.json names only the record whose texts have changed, so its corrections have to end together. The hash of a removal is another one.
  const hashes = new Map();
  for (const { id, textHash } of entries.filter((entry) => entry.textHash && !entry.gone)) {
    if ((hashes.get(id) ?? textHash) !== textHash) errors.push(`the corrections of ${id} have different values of textHash`);
    hashes.set(id, textHash);
  }
  return errors;
}

/** The corrections of a source; an empty list without a file. */
export async function readCorrections(root, key) {
  try {
    return JSON.parse(await readFile(path.join(root, correctionsFile(key)), "utf8"));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

/** Writes the corrections of a source; without one there is no file. */
export async function writeCorrections(root, key, entries) {
  const file = path.join(root, correctionsFile(key));
  if (entries.length === 0) await rm(file);
  else await writeFile(file, formatJson(entries), "utf8");
}

/**
 * The corrections of a source as `{ kept, taken, languages }`: `taken` are those whose value the source has now. `languages`
 * are those that people have told for its texts and that it does not tell itself, by the ids of the texts.
 */
export function splitTaken(sites, corrections, key) {
  const nameOf = ({ id, field }) => `${id} ${field}`;
  const names = new Set(applyCorrections(sites, corrections, key).outdated.filter(({ isTaken }) => isTaken).map(nameOf));
  const isTaken = (entry) => names.has(nameOf(entry));
  const taken = corrections.filter(isTaken);
  const byId = new Map([...sites.launches, ...sites.landings].map((site) => [site.id, site]));
  const languages = taken.filter(({ field }) => field.startsWith("texts.")).flatMap(({ id, field, value }) => {
    // The same words in the same order, see isTakenOver.
    const told = (valueOf(byId.get(id), field) ?? []).map((entry, index) => ({ ...entry, told: value[index].lang }));
    return told.filter((entry) => entry.lang === UNKNOWN_LANGUAGE && entry.told !== UNKNOWN_LANGUAGE).map((entry) => [textId(entry.text), entry.told]);
  });
  return { kept: corrections.filter((entry) => !isTaken(entry)), taken, languages: Object.fromEntries(languages) };
}

/**
 * Applies the corrections of a source to its launches and landing places. Returns
 * `{ launches, landings, applied, outdated }`: the number of corrections that count, and those that do not or whose text
 * has changed, as `{ id, field, state, issue, reason }`. The latter have `isTextChange` and `hash`, that of the present
 * record, and those of them that still count `isCounting`. `isTaken` says that the source has the corrected value.
 */
export function applyCorrections({ launches, landings }, corrections, key) {
  const originals = new Map([...launches, ...landings].map((site) => [site.id, site]));
  const current = new Map(originals);
  const outdated = [];
  let applied = 0;
  const report = ({ id, field, issue, reason }, state, more) => outdated.push({ id, field: field ?? "gone", state, issue, reason, ...more });
  for (const correction of corrections) {
    if (correctionErrors(correction, key).length > 0) {
      report(isObject(correction) ? correction : {}, "the correction is not valid");
      continue;
    }
    const { id, field, was, value, gone, textHash } = correction;
    if (!originals.has(id)) {
      report(correction, isLandingId(id) ? "the source no longer has this landing place" : "the source no longer has this launch");
      continue;
    }
    const hash = correctionHashOf(correction, originals.get(id));
    if (gone) {
      if (textHash && hash !== textHash) {
        const state = "the place stays hidden, but the source has changed it: check whether it is still gone";
        report(correction, state, { isTextChange: true, isCounting: true, hash });
      }
      current.delete(id);
      applied += 1;
      continue;
    }
    const now = valueOf(originals.get(id), field) ?? null;
    if (!isSameValue(now, was, field)) {
      const isTaken = isTakenOver(now, correction);
      report(correction, isTaken ? "the source has the corrected value now" : "the source has changed the value", { isTaken });
      continue;
    }
    if (textHash && hash !== textHash) {
      const ends = was === null;
      const state = ends ? "no longer counts: the text has changed, read it again" : "still counts, but the text has changed: read it again";
      report(correction, state, { isTextChange: true, isCounting: !ends, hash });
      if (ends) continue;
    }
    if (current.has(id)) current.set(id, corrected(current.get(id), field, value));
    applied += 1;
  }
  const remaining = (sites) => sites.flatMap(({ id }) => current.get(id) ?? []);
  return { launches: remaining(launches), landings: remaining(landings), applied, outdated };
}
