// The sources and the published sets: which source may enter which set, and how the launches of a combined set are made
// from those of its sources. sets.json holds the decisions of people, this file only follows them.

import path from "node:path";

import { applyCorrections, correctionsFile, readCorrections } from "./corrections.mjs";
import { compareWinds, distanceOf, groupSites } from "./match.mjs";
import { SITE_FIELD_NAMES, TEXT_NAMES, withoutEmpty } from "./model.mjs";
import { compareIds as compareRecordIds, IMPORT_FILE, isImported, loadAdapter, readJson, readSiteFiles, SOURCE_FILE } from "./source.mjs";

export const sourceOf = ({ id }) => id.slice(0, id.indexOf(":"));

/**
 * Reads a source: its description, the date of its data, its launches and the records that are no launch. `sites` are the
 * corrected launches, `originalSites` those of the source.
 */
async function readSource(root, { key, minSites }) {
  const adapter = await loadAdapter(key);
  const folder = `sources/${adapter.folder}`;
  const dir = path.join(root, folder);
  const source = await readJson(path.join(dir, SOURCE_FILE));
  const records = [...(await readSiteFiles(dir)).values()].flatMap((text) => JSON.parse(text));
  const dataDate = isImported(adapter)
    ? (await readJson(path.join(dir, IMPORT_FILE))).dataDate
    : adapter.dataDateOf(records, source);
  const originalSites = [];
  const dropped = [];
  for (const record of records) {
    const site = adapter.normalize(record);
    if (site) originalSites.push(site);
    else dropped.push({ id: `${key}:${record.id}`, reason: adapter.dropReason(record) });
  }
  const corrections = await readCorrections(root, key);
  const { sites, applied, outdated } = applyCorrections(originalSites, corrections, key);
  return {
    ...source, key, minSites, folder, dataDate, sites, dropped, originalSites, corrections, corrected: applied, outdated,
  };
}

/** Reads sets.json and all sources it names. */
export async function readSources(root) {
  const config = await readJson(path.join(root, "sets.json"));
  const sources = await Promise.all(config.sources.map((entry) => readSource(root, entry)));
  return { config, sources, decisions: await readJson(path.join(root, "matching", "decisions.json")) };
}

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

/** What decides about the launches of a source. */
const inputsOf = (source) => [source.folder, correctionsFile(source.key)];

/** What decides about the content of every set, beside the folders of its sources. */
const SHARED_INPUTS = ["sets.json", "src"];

function setOf({ id, kind, title, licences, minSites, sources, inputs, config, changedAt, ...rest }) {
  return {
    id,
    kind,
    title,
    licences: licences.map((licence) => ({ id: licence, ...config.licences[licence] })),
    minSites,
    sources,
    // Grows with every change of the content, also by the scripts and the decisions; the age of the data is `dataDate`.
    generatedAt: changedAt([...SHARED_INPUTS, ...inputs]) ?? latest(sources.map((source) => source.dataDate)),
    ...rest,
  };
}

/** The sets with one source each. */
function sourceSets({ config, sources, changedAt }) {
  return sources.map((source) => {
    const licences = grantedLicences(source, config.licences);
    return setOf({
      id: source.key,
      kind: "source",
      title: source.name,
      licences,
      minSites: source.minSites,
      sources: [sourceEntry(source, licences, config)],
      inputs: inputsOf(source),
      corrected: source.corrected,
      sites: source.sites,
      config,
      changedAt,
    });
  });
}

/** A corrected text is the same in all members of a launch. */
const withoutRepeats = (entries) => [...new Map(entries.map((entry) => [JSON.stringify(entry), entry])).values()];

const STRICTEST = ["closed", "restricted", "open"];

/** Makes one launch from its members, given in the order of the sources. No value is mixed from two members. */
export function mergeSites(members, prefer = {}) {
  const [senior] = members;
  const from = { "*": sourceOf(senior) };
  const pick = (group, has) => {
    const order = prefer[group] ?? [];
    const rank = (site) => (order.includes(sourceOf(site)) ? order.indexOf(sourceOf(site)) : order.length);
    const chosen = [...members].sort((a, b) => rank(a) - rank(b)).find(has);
    if (chosen && sourceOf(chosen) !== from["*"]) from[group] = sourceOf(chosen);
    return chosen;
  };
  const position = pick("position", () => true);
  const site = { id: senior.id, lat: position.lat, lon: position.lon };
  for (const name of ["kind", "name", "elevation", "country", "sports", "flying", "wind", "landings", "parking", "updated"]) {
    // A wind that only says what is not suitable is less than one with a good direction.
    const hasBest = name === "wind" && members.some(({ wind }) => wind?.good) ? ({ wind }) => wind?.good : (member) => member[name];
    site[name] = pick(name, (member) => hasBest(member) !== undefined)?.[name];
  }
  site.status = STRICTEST.find((status) => members.some((member) => member.status === status));
  if (site.status) pick("status", (member) => member.status === site.status);
  site.texts = withoutEmpty(
    Object.fromEntries(TEXT_NAMES.map((name) => [name, withoutRepeats(members.flatMap((member) => member.texts?.[name] ?? []))])),
  );
  site.links = members.flatMap((member) => member.links ?? []);
  site.members = members.map((member) => member.id);
  site.from = from;
  return withoutEmpty(Object.fromEntries(SITE_FIELD_NAMES.map((name) => [name, site[name]])));
}

/** Values of the members of a launch that differ a lot. */
function conflictsOf(members) {
  const conflicts = [];
  members.forEach((a, index) => {
    for (const b of members.slice(index + 1)) {
      const add = (field, valueA, valueB, difference) =>
        conflicts.push({ id: members[0].id, field, a: a.id, valueA, b: b.id, valueB, difference });
      const distance = Math.round(distanceOf(a, b));
      if (distance > 100) add("position", `${a.lat},${a.lon}`, `${b.lat},${b.lon}`, distance);
      const climb = Math.abs(a.elevation - b.elevation);
      if (climb > 100) add("elevation", a.elevation, b.elevation, climb);
      if (compareWinds(a.wind, b.wind) === "opposed") add("wind", a.wind.good.join(" "), b.wind.good.join(" "), "");
    }
  });
  return conflicts;
}

function combinedSet(definition, { config, sources, decisions, changedAt }) {
  const accepted = sources.flatMap((source) => {
    const licences = grantedLicences(source, config.licences).filter((licence) => definition.accepts.includes(licence));
    return licences.length > 0 ? [{ source, licences: licences.slice(0, 1) }] : [];
  });
  if (accepted.length === 0) throw new Error(`No source may enter the set ${definition.id}`);
  // A source without launches is not named: nothing of it is in the set.
  const present = accepted.filter(({ source }) => source.sites.length > 0);
  const seniority = new Map(config.sources.map(({ key }, index) => [key, index]));
  const all = accepted.flatMap(({ source }) => source.sites);
  const byId = new Map(all.map((site) => [site.id, site]));
  const { groups, candidates, vetoed } = groupSites(all, sourceOf, decisions);

  const memberLists = groups.map((ids) =>
    ids
      .map((id) => byId.get(id))
      .sort((a, b) => seniority.get(sourceOf(a)) - seniority.get(sourceOf(b)) || compareIds(a.id, b.id)),
  );
  return setOf({
    id: definition.id,
    kind: "combined",
    title: definition.title,
    licences: [definition.licence],
    minSites: definition.minSites,
    sources: present.map(({ source, licences }) => sourceEntry(source, licences, config)),
    inputs: ["matching", ...accepted.flatMap(({ source }) => inputsOf(source))],
    corrected: accepted.reduce((sum, { source }) => sum + (source.corrected ?? 0), 0),
    sites: memberLists.map((members) => mergeSites(members, definition.prefer)),
    report: {
      candidates: candidates.map((pair) => ({ ...pair, siteA: byId.get(pair.a), siteB: byId.get(pair.b) })),
      conflicts: memberLists.flatMap(conflictsOf),
      vetoed,
      dropped: accepted.flatMap(({ source }) => source.dropped),
    },
    config,
    changedAt,
  });
}

/** Orders ids by their source, then as in the files of the source. */
function compareIds(a, b) {
  const [sourceA, sourceB] = [sourceOf({ id: a }), sourceOf({ id: b })];
  if (sourceA !== sourceB) return sourceA < sourceB ? -1 : 1;
  return compareRecordIds(a.slice(sourceA.length + 1), b.slice(sourceB.length + 1));
}

/**
 * All sets: one for each source and those of sets.json.
 *
 * @param changedAt gives the time of the last change of some files and folders; without an answer the date of the
 * newest data counts
 */
export function makeSets({ changedAt = () => undefined, ...rest }) {
  const input = { ...rest, changedAt };
  return [...sourceSets(input), ...input.config.sets.map((definition) => combinedSet(definition, input))].map((set) => ({
    ...set,
    sites: [...set.sites].sort((a, b) => compareIds(a.id, b.id)),
  }));
}
