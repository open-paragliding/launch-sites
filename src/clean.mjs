// Cleans the launches and landing places of all sources, in the common model. A rule removes what is certainly junk; it
// never guesses a better value. A rule is a function from a site to the site without the junk.
// To add one, write the function, put it into RULES and add cases to test/fixtures/cleaning-cases.json.
//
// Corrections come after the rules: `was` of a correction is the cleaned value, and people can restore a value.

import { isDeepStrictEqual } from "node:util";

import { isNullText } from "../site/contribute/form.js";
import { FIELDS, valueOf } from "./corrections.mjs";
import { isPossibleElevation, withoutEmpty } from "./model.mjs";

/** The site with each text as `change` returns it, given the text and its field. An empty one is removed. */
function withTexts(site, change) {
  const texts = Object.entries(site.texts ?? {}).map(([name, entries]) => [
    name,
    entries.map((entry) => ({ ...entry, text: change(entry.text, name) })).filter(({ text }) => text !== ""),
  ]);
  return withoutEmpty({ ...site, texts: withoutEmpty(Object.fromEntries(texts)) });
}

/** Where the notes in the data are from, as they are written there. */
const ORIGINS = [
  ...["International", "DHV XC Contest", "Brasilian", "Brasilian ABVL", "Bulgarian Skynomad", "Greek", "Ukrainian", "Turkish"],
  ...["NHPC", "Israeli", "Chilian", "Australian", "Czesh"],
].map((name) => `${name} Leonardo`).concat("Liga XC Portugal", "FAVL Argentina League", "an unidentified web source");
const NOTE = `initiall?y imported from (?:${ORIGINS.join("|")})`;
/**
 * The note of an old import at the begin of a comment, also in brackets, with its full stop. A text or an address after
 * it stays, and so does a note with another origin.
 */
const IMPORT_NOTE = new RegExp(String.raw`^(?:${NOTE}|\(${NOTE}\)|\[${NOTE}\])\.?(?:\s+|$)`, "iu");
const importNotes = (site) => withTexts(site, (text, name) => (name === "comments" ? text.replace(IMPORT_NOTE, "") : text));

const nullTexts = (site) => withTexts(site, (text) => (isNullText(text) ? "" : text));

/** A wrong unit is not converted: nobody knows it for certain. */
const impossibleElevation = (site) =>
  site.elevation === undefined || isPossibleElevation(site.elevation) ? site : withoutEmpty({ ...site, elevation: undefined });

/** They run from top to bottom: a note can stand above a "null". */
export const RULES = [importNotes, nullTexts, impossibleElevation];

/** Applies all rules. `changes` has every changed field as `{ rule, id, field, was, now }`. */
export function cleanSites({ launches, landings }) {
  const changes = [];
  const applyRule = (site, rule) => {
    const cleaned = rule(site);
    for (const field of FIELDS) {
      const [was, now] = [valueOf(site, field), valueOf(cleaned, field)];
      if (!isDeepStrictEqual(was, now)) changes.push({ rule: rule.name, id: site.id, field, was, now });
    }
    return cleaned;
  };
  const clean = (site) => RULES.reduce(applyRule, site);
  return { launches: launches.map(clean), landings: landings.map(clean), changes };
}
