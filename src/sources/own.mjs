// Launches that people have contributed here, already in the common model. A record has the number of its issue as id:
// issues are counted up, no number comes twice, and two open pull requests never write the same file.

import { count, day, isObject } from "../fields.mjs";
import { SITE_FIELD_NAMES, siteErrors, textValues } from "../model.mjs";
import { hasHiddenPersonalData } from "../personal-data.mjs";

export const key = "own";
export const folder = "own";
/** People write this source: it has no import.json, may be empty, and src/import.mjs refuses it. */
export const isImported = false;

const ISSUES_URL = "https://github.com/CloudbasePredictor/launch-sites/issues/";
/** Made by `normalize` or by the sets. */
const DERIVED = ["links", "updated", "members", "from"];
const FIELDS = [...SITE_FIELD_NAMES.filter((name) => !DERIVED.includes(name)), "observed", "issue"];

/** The newest observation; without launches the day on which the source began. */
export function dataDateOf(records, source) {
  const days = [source.since, ...records.map((record) => record.observed)].sort();
  return `${days.at(-1)}T00:00:00.000Z`;
}

/** The record with its fields in their order. */
export function recordOf(values) {
  return Object.fromEntries(FIELDS.filter((name) => values[name] !== undefined).map((name) => [name, values[name]]));
}

export function fileOf({ id }) {
  return `${id}.json`;
}

export function position({ lat, lon }) {
  return { latitude: lat, longitude: lon };
}

export function checkRecord(record) {
  const unknown = Object.keys(record).filter((name) => !FIELDS.includes(name));
  if (unknown.length > 0) return [`has unknown fields: ${unknown.join(", ")}`];
  const errors = [];
  if (Object.keys(record).join() !== Object.keys(recordOf(record)).join()) errors.push("has its fields in another order");
  if (!count(record.issue) || record.id !== String(record.issue)) errors.push("has an id that is not the number of its issue");
  if (!day(record.observed)) errors.push(`has an invalid observed: ${JSON.stringify(record.observed)}`);
  if (record.texts !== undefined && !isObject(record.texts)) return [...errors, "has invalid texts"];
  errors.push(...siteErrors(normalize(record)));
  if (textValues(record).some(hasHiddenPersonalData)) errors.push("has contact data in a text");
  return errors;
}

export function dropReason() {
  return null;
}

export function normalize({ id, observed, issue, ...site }) {
  return { id: `${key}:${id}`, ...site, links: [{ source: key, url: `${ISSUES_URL}${issue}` }], updated: observed };
}
