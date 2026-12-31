// Launches and landing places that people have contributed here, already in the common model; `place` says which of the
// two a record is. A record has the number of its issue as id, and the new landing places that came with a launch have
// `<issue>-1`, `<issue>-2`: issues are counted up, no number comes twice, and two open pull requests never write the same file.

import { isLandingId } from "../../site/contribute/form.js";
import { count, day, isObject } from "../fields.mjs";
import { FIELD_NAMES, freeTexts, hasAdditions, landingErrors, launchErrors } from "../model.mjs";
import { fieldsWithContact } from "../../site/contribute/personal-data.js";

export const key = "own";
export const folder = "own";
/** People write this source: it has no import.json, may be empty, and src/import.mjs refuses it. */
export const isImported = false;

const ISSUES_URL = "https://github.com/open-paragliding/launch-sites/issues/";
/** Made by `normalize` or by the sets. */
const DERIVED = ["links", "updated", "members", "from"];
const PLACES = ["launch", "landing"];
const [ID, ...VALUES] = FIELD_NAMES.filter((name) => !DERIVED.includes(name));
const FIELDS = [ID, "place", ...VALUES, "observed", "issue"];

/** The newest observation; without records the day on which the source began. */
export function dataDateOf(records, source) {
  const days = [source.since, ...records.map((record) => record.observed)].sort();
  return `${days.at(-1)}T00:00:00.000Z`;
}

/** The record with its fields in their order. */
export function recordOf(values) {
  return Object.fromEntries(FIELDS.filter((name) => values[name] !== undefined).map((name) => [name, values[name]]));
}

/** The record of a launch or landing place that `normalize` or `landingsOf` has made. */
export function recordOfSite({ id, updated, ...site }) {
  const isLanding = isLandingId(id);
  const own = id.slice(`${key}:${isLanding ? "landing-" : ""}`.length);
  return recordOf({ ...site, place: isLanding ? "landing" : "launch", id: own, observed: updated, issue: Number.parseInt(own, 10) });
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
  const [issue, ...further] = String(record.id).split(/-(?=[1-9]\d*$)/u);
  if (!count(record.issue) || issue !== String(record.issue) || (further.length > 0 && record.place !== "landing")) {
    errors.push("has an id that is not the number of its issue");
  }
  if (!day(record.observed)) errors.push("has an invalid observed");
  if (!PLACES.includes(record.place)) return [...errors, "has an invalid place"];
  if (record.texts !== undefined && !isObject(record.texts)) return [...errors, "has invalid texts"];
  const [landing] = landingsOf(record);
  errors.push(...(landing ? landingErrors(landing) : launchErrors(normalize(record))));
  if (Object.values(record.texts ?? {}).some(hasAdditions)) errors.push("has an id of a text, a translation or a list of sources");
  errors.push(...fieldsWithContact(freeTexts(record)).map((field) => `has contact data in ${field}`));
  return errors;
}

export function dropReason() {
  return null;
}

/** The fields that a launch and a landing place get alike. */
const derivedOf = ({ observed, issue }) => ({ links: [{ source: key, url: `${ISSUES_URL}${issue}` }], updated: observed });

/** The launch; null when the record is a landing place. */
export function normalize(record) {
  if (record.place === "landing") return null;
  const { id, place, observed, issue, ...launch } = record;
  return { id: `${key}:${id}`, ...launch, ...derivedOf(record) };
}

export function landingsOf(record) {
  if (record.place !== "landing") return [];
  const { id, place, observed, issue, ...landing } = record;
  return [{ id: `${key}:landing-${id}`, ...landing, ...derivedOf(record) }];
}
