// Reports for the people who decide about doubtful cases and outdated corrections, and what the cleaning has changed.

import { tsvText } from "./tables.mjs";

const CANDIDATE_COLUMNS = [
  "a", "name_a", "b", "name_b", "metres", "names", "names_conflict", "winds", "elevation_difference", "link_a", "link_b",
];
const CONFLICT_COLUMNS = ["id", "field", "a", "value_a", "b", "value_b", "difference"];

/** The files of the launches or of the landing places. */
function filesOf(kind, report) {
  const link = (site) => site.links?.[0].url;
  const candidates = report.candidates.map(({ a, b, siteA, siteB, distance, names, conflict, winds, climb }) => [
    a, siteA.name, b, siteB.name, Math.round(distance), names, conflict ? "yes" : "", winds, climb, link(siteA), link(siteB),
  ]);
  const conflicts = report.conflicts.map(({ id, field, a, valueA, b, valueB, difference }) => [
    id, field, a, valueA, b, valueB, difference,
  ]);
  return [
    [`${kind}/candidates.tsv`, tsvText(CANDIDATE_COLUMNS, candidates)],
    [`${kind}/conflicts.tsv`, tsvText(CONFLICT_COLUMNS, conflicts)],
  ];
}

/** Builds the reports of a combined set. Returns a map from the path of each file to its text. */
export function buildReports({ report }) {
  const unlinked = report.unlinked.map(({ launch, landing, metres }) => [launch, landing, Math.round(metres)]);
  const positions = report.positions.map(({ position, state, same, note }) => [position, state, same.join(" "), note]);
  return new Map([
    ...filesOf("launches", report.launches),
    ...filesOf("landings", report.landings),
    ["landings/unlinked.tsv", tsvText(["launch", "landing", "metres"], unlinked)],
    ["positions.tsv", tsvText(["position", "state", "same", "note"], positions)],
    ["dropped.tsv", tsvText(["record", "reason"], report.dropped.map(({ id, reason }) => [id, reason]))],
  ]);
}

/** The corrections that do not hold, of all sources. */
export function buildCorrectionReport(sources) {
  const rows = sources.flatMap(({ report }) => report.outdated.map(({ id, field, state, issue, reason }) => [id, field, state, issue, reason]));
  return new Map([["outdated.tsv", tsvText(["record", "field", "state", "issue", "reason"], rows)]]);
}

/** Every value that a rule of src/clean.mjs has changed, of all sources. */
export function buildCleaningReport(sources) {
  const shown = (field, value = "") => {
    if (field.startsWith("texts.") && value) return value.map(({ text }) => text).join(" | ");
    return typeof value === "object" ? JSON.stringify(value) : value;
  };
  const rows = sources.flatMap(({ report }) =>
    report.cleaned.map(({ rule, id, field, was, now }) => [rule, id, field, shown(field, was), shown(field, now)]),
  );
  return new Map([["changes.tsv", tsvText(["rule", "record", "field", "was", "now"], rows)]]);
}
