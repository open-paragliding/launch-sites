// The sources and the published sets: which source may enter which set, and how the launches and landing places of a
// combined set are made from those of its sources. sets.json holds the decisions of people, this file only follows them.

import path from "node:path";

import { applyCorrections, correctionsFile, readCorrections } from "./corrections.mjs";
import { compareWinds, distanceOf, groupSites, LANDING_RULES, LAUNCH_RULES, nameKey } from "./match.mjs";
import { DIRECTIONS, LANDING_FIELD_NAMES, LAUNCH_FIELD_NAMES, TEXT_NAMES, withoutEmpty } from "./model.mjs";
import { compareIds as compareRecordIds, IMPORT_FILE, isImported, loadAdapter, readJson, readSiteFiles, SOURCE_FILE } from "./source.mjs";

export const sourceOf = ({ id }) => id.slice(0, id.indexOf(":"));

/** A landing place further from its launch is as a rule an error in one of the two positions. */
const MAX_LANDING_METRES = 25_000;

/**
 * Follows the ids of the landing places in the launches: those that are gone or far away are left out.
 *
 * @param farLandings the ids of those that are far away and still right
 * @returns `{ launches, unlinked }`; `unlinked` are those that are far away, for the report
 */
function linkLandings(launches, landings, farLandings = new Set()) {
  const byId = new Map(landings.map((landing) => [landing.id, landing]));
  const unlinked = [];
  const isLinked = (launch, landing) => {
    if (!landing) return false;
    const metres = distanceOf(launch, landing);
    if (metres <= MAX_LANDING_METRES || farLandings.has(landing.id)) return true;
    unlinked.push({ launch: launch.id, landing: landing.id, metres });
    return false;
  };
  const linked = launches.map((launch) => {
    if (!launch.landings) return launch;
    return withoutEmpty({ ...launch, landings: launch.landings.filter((id) => isLinked(launch, byId.get(id))) });
  });
  return { launches: linked, unlinked };
}

/**
 * Reads a source: its description, the date of its data, its launches and landing places, and the other records.
 * `launches` and `landings` are corrected, `originals` has both as the source gives them.
 */
async function readSource(root, { key, minLaunches, minLandings }) {
  const adapter = await loadAdapter(key);
  const folder = `sources/${adapter.folder}`;
  const dir = path.join(root, folder);
  const source = await readJson(path.join(dir, SOURCE_FILE));
  const records = [...(await readSiteFiles(dir)).values()].flatMap((text) => JSON.parse(text));
  const dataDate = isImported(adapter)
    ? (await readJson(path.join(dir, IMPORT_FILE))).dataDate
    : adapter.dataDateOf(records, source);
  const launches = [];
  // By their ids: several launches of a source can name the same one.
  const landings = new Map();
  const dropped = [];
  for (const record of records) {
    const launch = adapter.normalize(record);
    const ownLandings = adapter.landingsOf(record);
    if (launch) launches.push(launch);
    for (const landing of ownLandings) landings.set(landing.id, landing);
    if (!launch && ownLandings.length === 0) dropped.push({ id: `${key}:${record.id}`, reason: adapter.dropReason(record) });
  }
  const originals = { launches, landings: [...landings.values()] };
  const corrections = await readCorrections(root, key);
  const { applied, outdated, ...corrected } = applyCorrections(originals, corrections, key);
  return {
    ...source,
    key,
    minLaunches,
    minLandings,
    folder,
    hasLandingRecords: adapter.hasLandingRecords,
    dataDate,
    ...linkLandings(corrected.launches, corrected.landings, adapter.farLandings),
    landings: corrected.landings,
    dropped,
    originals,
    corrections,
    corrected: applied,
    outdated,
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

/** What decides about the launches and landing places of a source. */
const inputsOf = (source) => [source.folder, correctionsFile(source.key)];

/** What decides about the content of every set, beside the folders of its sources. */
const SHARED_INPUTS = ["sets.json", "src"];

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

/** The sets with one source each. */
function sourceSets({ config, sources, changedAt }) {
  return sources.map((source) => {
    const licences = grantedLicences(source, config.licences);
    return setOf({
      id: source.key,
      kind: "source",
      title: source.name,
      licences,
      sources: [sourceEntry(source, licences, config)],
      inputs: inputsOf(source),
      corrected: source.corrected,
      launches: source.launches,
      landings: source.landings,
      config,
      changedAt,
    });
  });
}

/** The values without repeats. */
const unique = (values) => [...new Map(values.map((value) => [JSON.stringify(value), value])).values()];

const STRICTEST = ["closed", "restricted", "open"];

/**
 * The bad directions of a merged wind: those of `chosen`, the member whose wind counts, and those of the other members
 * that `chosen` does not call good or possible. `sources` are the sources of the list, that of `chosen` first; they are
 * left out when it is the only one.
 */
function mergeBadWinds(members, chosen) {
  const suitable = [...(chosen.wind.good ?? []), ...(chosen.wind.possible ?? [])];
  const bad = new Set(chosen.wind.bad);
  const main = sourceOf(chosen);
  const sources = new Set(bad.size > 0 ? [main] : []);
  for (const member of members) {
    const added = (member.wind?.bad ?? []).filter((direction) => !bad.has(direction) && !suitable.includes(direction));
    for (const direction of added) bad.add(direction);
    if (added.length > 0) sources.add(sourceOf(member));
  }
  const isMixed = [...sources].some((key) => key !== main);
  return { bad: DIRECTIONS.filter((direction) => bad.has(direction)), sources: isMixed ? [...sources] : undefined };
}

/** The names of the members that are not only another spelling of `name` or of one before, with their sources. */
function otherNamesOf(members, name) {
  const keys = new Set(["", nameKey(name)]);
  return members.flatMap((member) => {
    const key = nameKey(member.name);
    if (keys.has(key)) return [];
    keys.add(key);
    return [{ source: sourceOf(member), name: member.name }];
  });
}

/**
 * Makes one launch, or with LANDING_FIELD_NAMES one landing place, from its members, given in the order of the sources.
 * No value is mixed from two members, except the bad wind directions, which are warnings. `place` is the member whose
 * position and elevation count, if people have chosen one; without an elevation of its own there is none.
 */
export function mergeSites(members, prefer = {}, fieldNames = LAUNCH_FIELD_NAMES, place = undefined) {
  const [senior] = members;
  const from = { "*": sourceOf(senior) };
  const pick = (group, has) => {
    const order = prefer[group] ?? [];
    const rank = (site) => (order.includes(sourceOf(site)) ? order.indexOf(sourceOf(site)) : order.length);
    const candidates = place && ["position", "elevation"].includes(group) ? [place] : [...members];
    const chosen = candidates.sort((a, b) => rank(a) - rank(b)).find(has);
    if (chosen && sourceOf(chosen) !== from["*"]) from[group] = sourceOf(chosen);
    return chosen;
  };
  const position = pick("position", () => true);
  const site = { id: senior.id, lat: position.lat, lon: position.lon };
  const single = ["kind", "name", "elevation", "country", "sports", "flying", "wind", "parking", "updated"];
  for (const name of single.filter((field) => fieldNames.includes(field))) {
    // A wind that only says what is not suitable is less than one with a good direction.
    const hasBest = name === "wind" && members.some(({ wind }) => wind?.good) ? ({ wind }) => wind?.good : (member) => member[name];
    const chosen = pick(name, (member) => hasBest(member) !== undefined);
    site[name] = chosen?.[name];
    if (name === "wind" && chosen) {
      const { bad, sources } = mergeBadWinds(members, chosen);
      if (bad.length > 0) site.wind = { ...chosen.wind, bad };
      if (sources) from["wind.bad"] = sources.join(" ");
    }
  }
  site.otherNames = otherNamesOf(members, site.name);
  site.status = STRICTEST.find((status) => members.some((member) => member.status === status));
  if (site.status) pick("status", (member) => member.status === site.status);
  site.texts = withoutEmpty(
    Object.fromEntries(TEXT_NAMES.map((name) => [name, unique(members.flatMap((member) => member.texts?.[name] ?? []))])),
  );
  site.links = members.flatMap((member) => member.links ?? []);
  site.landings = unique(members.flatMap((member) => member.landings ?? []));
  site.members = members.map((member) => member.id);
  site.from = from;
  return withoutEmpty(Object.fromEntries(fieldNames.map((name) => [name, site[name]])));
}

/** Values of the members of a launch or landing place that differ a lot. */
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

/**
 * The decisions whose `position` does not count, with the reason as `state`: its record is missing, so the ordinary merge
 * applies, or the group has a second decision with another one. An import can cause both. `groups` are the lists of
 * members, `keys` the sources of the set; a position from another source is no case for people.
 */
function unusedPositions(decisions, groups, keys) {
  const groupOf = new Map(groups.flatMap((members) => members.map((id) => [id, members])));
  const places = placesOf(decisions);
  return decisions.flatMap((decision) => {
    const { position } = decision;
    if (!position || !keys.includes(sourceOf({ id: position }))) return [];
    const counting = groupOf.get(position)?.find((id) => places.has(id));
    if (counting === position) return [];
    return [{ ...decision, state: counting ? `${counting} of another decision counts` : "missing" }];
  });
}

/** What the build and the check say about the decisions whose position does not count. */
export const positionNotices = ({ id, report }) =>
  (report?.positions ?? []).map(({ position, same, state }) => `${id}: position ${position} for ${same.join(", ")}: ${state}`);

/** The ids of the records whose position people have chosen. */
const placesOf = (decisions) => new Set(decisions.flatMap(({ position }) => position ?? []));

/**
 * Joins the launches or the landing places of several sources.
 *
 * @returns `{ merged, report }`: the results in the order of the groups, and the cases for people
 */
function joinRecords(records, { rules, decisions, seniority, prefer, fieldNames }) {
  const byId = new Map(records.map((record) => [record.id, record]));
  const { groups, candidates, vetoed } = groupSites(records, sourceOf, decisions, rules);
  const memberLists = groups.map((ids) =>
    ids
      .map((id) => byId.get(id))
      .sort((a, b) => seniority.get(sourceOf(a)) - seniority.get(sourceOf(b)) || compareIds(a.id, b.id)),
  );
  const places = placesOf(decisions);
  const placeOf = (members) => members.find(({ id }) => places.has(id));
  return {
    merged: memberLists.map((members) => mergeSites(members, prefer, fieldNames, placeOf(members))),
    report: {
      candidates: candidates.map((pair) => ({ ...pair, siteA: byId.get(pair.a), siteB: byId.get(pair.b) })),
      conflicts: memberLists.flatMap(conflictsOf),
      vetoed,
    },
  };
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
      for (const id of launch.landings ?? []) if (!isItself(launch, id, source)) names.get(id).push(launch.name);
    }
  }
  return landings.map((landing) => ({ ...landing, launches: names.get(landing.id) }));
}

function combinedSet(definition, { config, sources, decisions, changedAt }) {
  const accepted = sources.flatMap((source) => {
    const licences = grantedLicences(source, config.licences).filter((licence) => definition.accepts.includes(licence));
    return licences.length > 0 ? [{ source, licences: licences.slice(0, 1) }] : [];
  });
  if (accepted.length === 0) throw new Error(`No source may enter the set ${definition.id}`);
  // A source that gives nothing is not named.
  const present = accepted.filter(({ source }) => source.launches.length + source.landings.length > 0);
  const seniority = new Map(config.sources.map(({ key }, index) => [key, index]));
  const allLaunches = accepted.flatMap(({ source }) => source.launches);
  const rules = { decisions, seniority, prefer: definition.prefer };
  const launches = joinRecords(allLaunches, { ...rules, rules: LAUNCH_RULES, fieldNames: LAUNCH_FIELD_NAMES });
  const landings = joinRecords(withLaunchNames(accepted.map(({ source }) => source)), {
    ...rules,
    rules: LANDING_RULES,
    fieldNames: LANDING_FIELD_NAMES,
  });
  const landingOf = new Map(landings.merged.flatMap(({ id, members }) => members.map((member) => [member, id])));
  return setOf({
    id: definition.id,
    kind: "combined",
    title: definition.title,
    licences: [definition.licence],
    sources: present.map(({ source, licences }) => sourceEntry(source, licences, config)),
    inputs: ["matching", ...accepted.flatMap(({ source }) => inputsOf(source))],
    corrected: accepted.reduce((sum, { source }) => sum + (source.corrected ?? 0), 0),
    launches: launches.merged.map((launch) =>
      launch.landings ? { ...launch, landings: unique(launch.landings.map((id) => landingOf.get(id))) } : launch,
    ),
    landings: landings.merged,
    report: {
      launches: launches.report,
      landings: landings.report,
      positions: unusedPositions(
        decisions,
        [...launches.merged, ...landings.merged].map(({ members }) => members),
        accepted.map(({ source }) => source.key),
      ),
      unlinked: accepted.flatMap(({ source }) => source.unlinked ?? []),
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
    launches: [...set.launches].sort((a, b) => compareIds(a.id, b.id)),
    landings: [...set.landings].sort((a, b) => compareIds(a.id, b.id)),
  }));
}
