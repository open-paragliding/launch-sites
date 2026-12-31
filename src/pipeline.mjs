// Read this first: how the stored records of the sources become the published sets, step by step from top to bottom.
//
//   readSources   1 read, 2 normalize, 3 clean, 4 correct, 5 check for contact data: every source by itself;
//                 then link the launches with their landing places and mark the languages of texts
//   makeSets      6 deduplicate, 7 merge: the sources together
//   src/build-site.mjs calls both, puts the translations into files of their own (8, src/formats/translations.mjs), joins the same
//                 texts of several sources (joinTexts in src/merge.mjs) and writes the files (9).
//
// The records come from the weekly import, src/import.mjs. The snapshot for Cloudbase Predictor has
// them as they are and takes no part in this: src/build.mjs.

import path from "node:path";

import { cleanSites } from "./clean.mjs";
import { applyCorrections, readCorrections } from "./corrections.mjs";
import { applyLanguages, LANGUAGE_FILES } from "./languages.mjs";
import { distanceOf, groupSites, LANDING_RULES, LAUNCH_RULES } from "./match.mjs";
import { compareSiteIds, mergeGroups, unusedPositions } from "./merge.mjs";
import { freeTexts, LANDING_FIELD_NAMES, LAUNCH_FIELD_NAMES, sourceOf, uniqueLandings, withoutEmpty } from "./model.mjs";
import { isOrganisationOf } from "./organisation-contacts.mjs";
import { fieldsWithContact } from "../site/contribute/personal-data.js";
import { acceptedSources, describeCombinedSet, describeSourceSet } from "./sets.mjs";
import { IMPORT_FILE, isImported, loadAdapter, readJson, readSiteFiles, SOURCE_FILE } from "./source.mjs";
import { key as OWN } from "./sources/own.mjs";
import { readTextFiles } from "./text-files.mjs";

/** Prepares all sources of sets.json. */
export async function readSources(root) {
  const config = await readJson(path.join(root, "sets.json"));
  const languages = await readTextFiles(root, LANGUAGE_FILES, config.sources);
  const linked = linkLandings(await Promise.all(config.sources.map((entry) => prepareSource(root, entry)))); // 5
  // Step 5 too, src/languages.mjs. Not before: a mark is found by the hash of the text as it is published, so after the rules
  // and the corrections, and a correction repeats the unchanged texts beside its own, which would lose their mark. Not later:
  // the sets, and so also the tiles, are all made from these.
  const sources = linked.map(({ launches, landings, ...source }) => ({
    ...source,
    launches: applyLanguages(launches, languages),
    landings: applyLanguages(landings, languages),
    // With the languages that a source or a person tells, and no other. Only this says which are from a mark; it is not published.
    unmarked: { launches, landings },
  }));
  return { config, sources, languages, decisions: await readJson(path.join(root, "matching", "decisions.json")) };
}

/** One source: its stored records become launches and landing places that are ready for the sets. */
async function prepareSource(root, entry) {
  const adapter = await loadAdapter(entry.key); // src/sources/<key>.mjs
  const { records, ...source } = await readStored(root, adapter); // 1
  const { dropped, ...normalized } = normalizeRecords(records, adapter); // 2
  const { changes: cleaned, ...originals } = cleanSites(normalized); // 3, src/clean.mjs
  const corrections = await readCorrections(root, entry.key);
  const { launches, landings, applied, outdated } = applyCorrections(originals, corrections, entry.key); // 4, src/corrections.mjs
  assertNoContacts([normalized, originals, { launches, landings }]); // 5
  return {
    ...source,
    ...entry,
    hasLandingRecords: adapter.hasLandingRecords,
    farLandings: adapter.farLandings,
    launches,
    landings,
    // Before the corrections: `was` of a correction is compared with these.
    originals,
    // Before the cleaning, for a new version of a stored record.
    stored: normalized,
    corrections,
    report: { dropped, cleaned, applied, outdated },
  };
}

/**
 * All sets: one for each source, and the combined ones of sets.json.
 *
 * @param changedAt gives the time of the last change of some files and folders; without an answer the date of the
 * newest data counts
 */
export function makeSets({ config, sources, decisions, changedAt = () => undefined }) {
  const sets = [
    ...sources.map((source) => ({
      ...describeSourceSet(source, { config, changedAt }),
      launches: withLandingIds(source.launches, (id) => (sourceOf({ id }) === source.key ? id : undefined)),
      landings: source.landings,
    })),
    ...config.sets.map((definition) => {
      const accepted = acceptedSources(definition, sources, config);
      return {
        ...describeCombinedSet(definition, accepted, { config, changedAt }),
        ...combine(accepted.map(({ source }) => source), { definition, config, decisions }),
      };
    }),
  ];
  const sorted = (sites) => [...sites].sort((a, b) => compareSiteIds(a.id, b.id));
  return sets.map((set) => ({ ...set, launches: sorted(set.launches), landings: sorted(set.landings) }));
}

/** The launches and landing places of several sources, every place once. */
function combine(sources, { definition, config, decisions }) {
  const allLaunches = sources.flatMap((source) => source.launches);
  const allLandings = withLaunchNames(sources);
  const launchGroups = groupSites(allLaunches, sourceOf, decisions, LAUNCH_RULES); // 6, src/match.mjs
  const landingGroups = groupSites(allLandings, sourceOf, decisions, LANDING_RULES);

  const seniority = new Map(config.sources.map(({ key }, index) => [key, index]));
  const rules = { decisions, seniority, prefer: definition.prefer };
  const launches = mergeGroups(allLaunches, launchGroups, { ...rules, fieldNames: LAUNCH_FIELD_NAMES }); // 7, src/merge.mjs
  const landings = mergeGroups(allLandings, landingGroups, { ...rules, fieldNames: LANDING_FIELD_NAMES });

  // A launch names the merged landing place instead of its members.
  const mergedId = new Map(landings.merged.flatMap(({ id, members }) => members.map((member) => [member, id])));
  const memberLists = [...launches.merged, ...landings.merged].map(({ members }) => members);
  return {
    launches: withLandingIds(launches.merged, (id) => mergedId.get(id)),
    landings: landings.merged,
    report: {
      launches: launches.report,
      landings: landings.report,
      positions: unusedPositions(decisions, memberLists, sources.map(({ key }) => key)),
      unlinked: sources.flatMap(({ report }) => report.unlinked),
      dropped: sources.flatMap(({ report }) => report.dropped),
    },
  };
}

/** The launches with the ids that their landing places have in the set; `idOf` gives none for one that is only in another set. */
function withLandingIds(launches, idOf) {
  return launches.map((launch) => {
    if (!launch.landings) return launch;
    return withoutEmpty({ ...launch, landings: uniqueLandings(launch.landings.map((entry) => ({ ...entry, id: idOf(entry.id) })).filter(({ id }) => id)) });
  });
}

// The steps that need no file of their own.

/** Step 1: the description of a source, the date of its data and its records. */
async function readStored(root, adapter) {
  const folder = `sources/${adapter.folder}`;
  const dir = path.join(root, folder);
  const source = await readJson(path.join(dir, SOURCE_FILE));
  const records = [...(await readSiteFiles(dir)).values()].flatMap((text) => JSON.parse(text));
  const { dataDate, changedTexts = [] } = isImported(adapter)
    ? await readJson(path.join(dir, IMPORT_FILE))
    : { dataDate: adapter.dataDateOf(records, source) };
  return { ...source, folder, dataDate, changedTexts, records };
}

/** Step 2: the adapter turns a record into a launch, landing places, or both; `dropped` are the records that are neither. */
function normalizeRecords(records, adapter) {
  const launches = [];
  // By their ids: several launches of a source can name the same one.
  const landings = new Map();
  const dropped = [];
  for (const record of records) {
    const launch = adapter.normalize(record);
    const ownLandings = adapter.landingsOf(record);
    if (launch) launches.push(launch);
    for (const landing of ownLandings) landings.set(landing.id, landing);
    if (!launch && ownLandings.length === 0) dropped.push({ id: `${adapter.key}:${record.id}`, reason: adapter.dropReason(record) });
  }
  return { launches, landings: [...landings.values()], dropped };
}

/** A landing place further from its launch is as a rule an error in one of the two positions. */
const MAX_LANDING_METRES = 25_000;

/**
 * Step 5: follows the ids of the landing places in the launches: those that are gone or far away are left out. A person can
 * have chosen a landing place of another source; one that no longer exists is reported with the outdated corrections.
 * `farLandings` of a source has the ids of those that are far away and still right; `unlinked` in its report are the others.
 */
function linkLandings(sources) {
  const byId = new Map(sources.flatMap(({ landings }) => landings).map((landing) => [landing.id, landing]));
  return sources.map(({ farLandings = new Set(), ...source }) => {
    const unlinked = [];
    const missing = [];
    const isLinked = (launch, id) => {
      const landing = byId.get(id);
      if (!landing) {
        const origin = whoNamed(source, launch, id);
        if (origin) missing.push({ id: launch.id, field: "landings", state: `the landing place ${id} no longer exists`, ...origin });
        return false;
      }
      const metres = distanceOf(launch, landing);
      if (metres <= MAX_LANDING_METRES || farLandings.has(landing.id)) return true;
      unlinked.push({ launch: launch.id, landing: landing.id, metres });
      return false;
    };
    const launches = source.launches.map((launch) => {
      if (!launch.landings) return launch;
      return withoutEmpty({ ...launch, landings: launch.landings.filter(({ id }) => isLinked(launch, id)) });
    });
    return { ...source, launches, report: { ...source.report, outdated: [...source.report.outdated, ...missing], unlinked } };
  });
}

/** The `{ issue, reason }` by which people have added a landing place to a launch; undefined when the source names it. */
function whoNamed({ key, corrections }, launch, landing) {
  const names = (list) => list?.some(({ id }) => id === landing);
  const correction = corrections.find(({ id, field, value, was }) => id === launch.id && field === "landings" && names(value) && !names(was));
  if (correction) return { issue: correction.issue, reason: correction.reason };
  return key === OWN ? { issue: Number(launch.id.slice(OWN.length + 1)), reason: "" } : undefined;
}

/**
 * Step 5 too: the adapters have removed contact data from the texts, and nothing they have missed may be published,
 * neither in a set nor in the report of the cleaning, which also shows removed values and places that are gone. So the
 * sites of every step are checked. Contacts of listed organisations and those in `contacts`, given with a consent, are meant
 * to be there. Names are not checked: some look like a contact. The message goes into public logs, so it does not repeat
 * the contact.
 */
function assertNoContacts(stages) {
  const sites = stages.flatMap(({ launches, landings }) => [...launches, ...landings]);
  const found = sites.flatMap((site) => {
    const isPublic = isOrganisationOf(site.id.replace(":landing-", ":"));
    const texts = freeTexts(site).filter(({ field }) => !["name", "otherNames"].includes(field));
    return fieldsWithContact(texts, isPublic).map((field) => `${site.id} ${field}`);
  });
  if (found.length > 0) {
    throw new Error(`Contact data is left in ${[...new Set(found)].join(", ")}. See “When the check finds a contact” in docs/contacts.md`);
  }
}

/**
 * Adds the names of the launches that lead to a landing place: often it has no name of its own. Only for the matching.
 * In a source with records of landing places, a launch that is the same record does not count: it names only itself.
 */
function withLaunchNames(sources) {
  const landings = sources.flatMap((source) => source.landings);
  const isItself = (launch, id, { key, hasLandingRecords }) =>
    hasLandingRecords && id === launch.id.replace(`${key}:`, `${key}:landing-`);
  const names = new Map(landings.map(({ id }) => [id, []]));
  for (const source of sources) {
    for (const launch of source.launches) {
      for (const { id } of launch.landings ?? []) if (!isItself(launch, id, source)) names.get(id)?.push(launch.name);
    }
  }
  return landings.map((landing) => ({ ...landing, launches: names.get(landing.id) }));
}
