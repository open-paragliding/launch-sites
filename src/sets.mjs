// The licences and the description of the published sets: which source may enter which set, and what a set says about
// itself. sets.json holds the decisions of people, this file only follows them. src/pipeline.mjs fills the sets.

import { correctionsFile } from "./corrections.mjs";
import { languagesFile } from "./languages.mjs";
import { translationsFile } from "./translations.mjs";

/** The licences a source is offered under, the recipient's choice. */
function grantedLicences(source, licences) {
  for (const { licence, scope } of source.grants) {
    if (!Object.hasOwn(licences, licence)) throw new Error(`${source.key}: sets.json does not know the licence ${licence}`);
    if (scope !== "all") throw new Error(`${source.key}: a grant for a part of the fields is not supported yet`);
  }
  return source.grants.map((grant) => grant.licence);
}

const latest = (dates) => dates.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));

/** What a set says about one of its sources. `licences` are those that count in this set. */
function sourceEntry(source, licences, config) {
  const fill = (text) => text.replaceAll("{dataDate}", source.dataDate.slice(0, 10));
  return {
    key: source.key,
    name: source.name,
    url: source.url,
    licences: licences.map((id) => ({ id, ...config.licences[id] })),
    attribution: fill(source.attribution),
    attributionShort: fill(source.attributionShort),
    changes: source.changes,
    dataDate: source.dataDate,
  };
}

/** What decides about the launches and landing places of a source. */
const inputsOf = (source) => [source.folder, correctionsFile(source.key), languagesFile(source.key), translationsFile(source.key)];

/**
 * What decides about the content of every set, beside the folders of its sources. A corrected text is of the source `own`,
 * and so are its language and its translation.
 */
const SHARED_INPUTS = ["sets.json", "src", languagesFile("own"), translationsFile("own")];

function setOf({ id, kind, title, licences, sources, inputs, config, changedAt, ...rest }) {
  return {
    id,
    kind,
    title,
    licences: licences.map((licence) => ({ id: licence, ...config.licences[licence] })),
    sources,
    // Grows with every change of the content, also by the scripts and the decisions; the age of the data is `dataDate`.
    generatedAt: changedAt([...SHARED_INPUTS, ...inputs]) ?? latest(sources.map((source) => source.dataDate)),
    ...rest,
  };
}

/** The set of one source, without its launches and landing places. */
export function describeSourceSet(source, { config, changedAt }) {
  const licences = grantedLicences(source, config.licences);
  return setOf({
    id: source.key,
    kind: "source",
    title: source.name,
    licences,
    sources: [sourceEntry(source, licences, config)],
    inputs: inputsOf(source),
    corrected: source.report.applied,
    config,
    changedAt,
  });
}

/** The sources that may enter a combined set, as `{ source, licences }` with the licence that counts there. */
export function acceptedSources(definition, sources, config) {
  const accepted = sources.flatMap((source) => {
    const licences = grantedLicences(source, config.licences).filter((licence) => definition.accepts.includes(licence));
    return licences.length > 0 ? [{ source, licences: licences.slice(0, 1) }] : [];
  });
  if (accepted.length === 0) throw new Error(`No source may enter the set ${definition.id}`);
  return accepted;
}

/** A combined set, without its launches and landing places. `accepted` is the result of acceptedSources. */
export function describeCombinedSet(definition, accepted, { config, changedAt }) {
  // A source that gives nothing is not named.
  const present = accepted.filter(({ source }) => source.launches.length + source.landings.length > 0);
  return setOf({
    id: definition.id,
    kind: "combined",
    title: definition.title,
    licences: [definition.licence],
    sources: present.map(({ source, licences }) => sourceEntry(source, licences, config)),
    inputs: ["matching", ...accepted.flatMap(({ source }) => inputsOf(source))],
    corrected: accepted.reduce((sum, { source }) => sum + source.report.applied, 0),
    config,
    changedAt,
  });
}
