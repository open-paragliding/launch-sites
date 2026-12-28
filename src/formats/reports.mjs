// Reports of a combined set for the people who decide about doubtful cases.

import { tsvText } from "./tables.mjs";

/** Builds the reports of a combined set. Returns a map from the path of each file to its text. */
export function buildReports({ report }) {
  const link = (site) => site.links?.[0].url;
  const candidates = report.candidates.map(({ a, b, siteA, siteB, distance, names, conflict, winds, climb }) => [
    a, siteA.name, b, siteB.name, Math.round(distance), names, conflict ? "yes" : "", winds, climb, link(siteA), link(siteB),
  ]);
  const conflicts = report.conflicts.map(({ id, field, a, valueA, b, valueB, difference }) => [
    id, field, a, valueA, b, valueB, difference,
  ]);
  return new Map([
    [
      "candidates.tsv",
      tsvText(
        ["a", "name_a", "b", "name_b", "metres", "names", "names_conflict", "winds", "elevation_difference", "link_a", "link_b"],
        candidates,
      ),
    ],
    ["conflicts.tsv", tsvText(["id", "field", "a", "value_a", "b", "value_b", "difference"], conflicts)],
    ["dropped.tsv", tsvText(["record", "reason"], report.dropped.map(({ id, reason }) => [id, reason]))],
  ]);
}
