// Corrections of the sources, one list for each source in corrections/<key>.json. They are applied to the launches and
// landing places in the common model, before these are matched, so they count in every set of format 2. One with a value
// `from` another source counts only in the sets that have this source as well: they name it and accept its licence.
//
// A correction holds while the source still has the value `was` (null: no value). When the source has changed it, the
// source wins and the correction is reported as outdated. It never stops a build or an import.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isLandingId } from "../site/contribute/form.js";
import { count, day, fieldErrors, filledText, isObject, optional, text } from "./fields.mjs";
import { LANDING_FIELD_NAMES, landingErrors, launchErrors, TEXT_NAMES, textValues } from "./model.mjs";
import { hasHiddenPersonalData } from "./personal-data.mjs";
import { compareIds, formatJson, isMissing } from "./source.mjs";

export const CORRECTIONS_FOLDER = "corrections";
/** `position` stands for `lat` and `lon` together. */
const FIELDS = [
  "name", "position", "kind", "elevation", "country", "sports", "flying", "wind", "status", "landings", "parking",
  ...TEXT_NAMES.map((name) => `texts.${name}`),
];
/** The others are only for launches. */
const LANDING_FIELDS = FIELDS.filter((name) => name === "position" || name.startsWith("texts.") || LANDING_FIELD_NAMES.includes(name));
const isIssue = (value) => count(value) && value > 0;
const ORIGIN = { reason: filledText, date: day };
const ENTRY = {
  id: text,
  field: (value) => FIELDS.includes(value),
  was: () => true,
  value: (value) => value !== null,
  from: optional(filledText),
  ...ORIGIN,
  issue: optional(isIssue),
};
const REMOVAL = { id: text, gone: (value) => value === true, ...ORIGIN, issue: isIssue };

export const correctionsFile = (key) => `${CORRECTIONS_FOLDER}/${key}.json`;

/** The value of a field of a launch or landing place; undefined without one. */
export function valueOf(site, field) {
  if (field === "position") return { lat: site.lat, lon: site.lon };
  return field.startsWith("texts.") ? site.texts?.[field.slice(6)] : site[field];
}

/** The source of the value of a correction; one from an issue counts as a value of the corrected source. */
export const originOf = ({ id, from }) => from ?? id.slice(0, id.indexOf(":"));

export function withValue(site, field, value) {
  if (field === "position") return { ...site, lat: value.lat, lon: value.lon };
  return field.startsWith("texts.") ? { ...site, texts: { ...site.texts, [field.slice(6)]: value } } : { ...site, [field]: value };
}

/** Checks a correction by itself, not against the source. */
export function correctionErrors(entry, key) {
  if (!isObject(entry)) return ["is not an object"];
  const errors = fieldErrors(entry, Object.hasOwn(entry, "gone") ? REMOVAL : ENTRY);
  if (errors.length > 0) return errors;
  if (!entry.id.startsWith(`${key}:`)) errors.push(`is not of the source ${key}`);
  if (entry.gone) return hasHiddenPersonalData(entry.reason) ? [...errors, "has contact data"] : errors;
  const { field, value } = entry;
  if ((entry.issue === undefined) === (entry.from === undefined)) return [...errors, "needs either an issue or the source of the value in from"];
  if (field === "position" && (!isObject(value) || Object.keys(value).join() !== "lat,lon")) return [...errors, "has an invalid position"];
  const isLanding = isLandingId(entry.id);
  if (isLanding && !LANDING_FIELDS.includes(field)) return [...errors, `has a field that landing places do not have: ${field}`];
  const site = withValue({ id: entry.id, ...(!isLanding && { kind: "takeoff" }), lat: 0, lon: 0 }, field, value);
  errors.push(...(isLanding ? landingErrors(site) : launchErrors(site)));
  if ([entry.reason, ...textValues(site)].some(hasHiddenPersonalData)) errors.push("has contact data");
  return errors;
}

/** The order in a file: by record, a removal first, then by field. */
export function compareCorrections(a, b) {
  const number = ({ id }) => id.slice(id.indexOf(":") + 1);
  const field = (entry) => (entry.gone ? -1 : FIELDS.indexOf(entry.field));
  return compareIds(number(a), number(b)) || field(a) - field(b);
}

/** Checks the text of a corrections file. `keys` are the keys of all sources, for `from`. */
export function correctionsFileErrors(content, key, keys = [key]) {
  let entries;
  try {
    entries = JSON.parse(content);
  } catch (error) {
    return [`is not valid JSON: ${error.message}`];
  }
  if (!Array.isArray(entries) || entries.length === 0) return ["is not a list of corrections"];
  const errors = formatJson(entries) === content ? [] : ["is not in the canonical formatting"];
  const wrong = entries.flatMap((entry, index) =>
    correctionErrors(entry, key).map((error) => `correction ${index + 1} (${JSON.stringify(entry?.id)}) ${error}`),
  );
  if (wrong.length > 0) return [...errors, ...wrong];
  for (const { id, from = key } of entries) if (!keys.includes(from)) errors.push(`${id} has a value from an unknown source: ${from}`);
  entries.slice(1).forEach((entry, index) => {
    const order = compareCorrections(entries[index], entry);
    if (order === 0) errors.push(`correction ${index + 2} is for the same field of ${entry.id} as the one before`);
    if (order > 0) errors.push(`correction ${index + 2} is not in the order of the records and fields`);
  });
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

/**
 * Applies the corrections of a source to its launches and landing places. A corrected launch or landing place has
 * `origins`, the sources of its values from elsewhere, for the merging. Returns
 * `{ launches, landings, applied, outdated }`: the number of corrections that hold, and the others as
 * `{ id, field, state, issue }`.
 */
export function applyCorrections({ launches, landings }, corrections, key) {
  const originals = new Map([...launches, ...landings].map((site) => [site.id, site]));
  const corrected = new Map(originals);
  const outdated = [];
  let applied = 0;
  const report = ({ id, field, issue }, state) => outdated.push({ id, field: field ?? "gone", state, issue });
  // Where a corrected value of another source comes from, by the name of the field.
  const withOrigin = (site, field, origin) => (origin === key ? site : { ...site, origins: { ...site.origins, [field]: origin } });
  for (const correction of corrections) {
    if (correctionErrors(correction, key).length > 0) {
      report(isObject(correction) ? correction : {}, "the correction is not valid");
      continue;
    }
    const { id, field, was, value, gone } = correction;
    if (!originals.has(id)) {
      report(correction, isLandingId(id) ? "the source no longer has this landing place" : "the source no longer has this launch");
      continue;
    }
    if (gone) {
      corrected.delete(id);
      applied += 1;
      continue;
    }
    const now = valueOf(originals.get(id), field) ?? null;
    if (isDeepStrictEqual(now, was)) {
      if (corrected.has(id)) {
        corrected.set(id, withOrigin(withValue(corrected.get(id), field, value), field, originOf(correction)));
      }
      applied += 1;
    } else {
      report(correction, isDeepStrictEqual(now, value) ? "the source has the corrected value now" : "the source has changed the value");
    }
  }
  const current = (sites) => sites.flatMap(({ id }) => corrected.get(id) ?? []);
  return { launches: current(launches), landings: current(landings), applied, outdated };
}
