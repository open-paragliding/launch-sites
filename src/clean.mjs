// Cleans the launches and landing places of all sources, in the common model. A rule removes what is certainly junk; it
// never guesses a better value. A rule is a function from a site to the site without the junk, or to the same object.
// To add one, write the function, put it into RULES and add cases to test/fixtures/cleaning-cases.json.
//
// Corrections come after the rules: `was` of a correction is the cleaned value, and people can restore a value.

import { isDeepStrictEqual } from "node:util";

import { FIELDS, valueOf } from "./corrections.mjs";

/** They run from top to bottom. */
export const RULES = [];

/** Applies all rules. `changes` has every changed field as `{ rule, id, field, was, now }`. */
export function cleanSites({ launches, landings }) {
  const changes = [];
  const applyRule = (site, rule) => {
    const cleaned = rule(site);
    if (cleaned === site) return site;
    for (const field of FIELDS) {
      const [was, now] = [valueOf(site, field), valueOf(cleaned, field)];
      if (!isDeepStrictEqual(was, now)) changes.push({ rule: rule.name, id: site.id, field, was, now });
    }
    return cleaned;
  };
  const clean = (site) => RULES.reduce(applyRule, site);
  return { launches: launches.map(clean), landings: landings.map(clean), changes };
}
