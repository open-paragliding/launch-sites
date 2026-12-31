// Merges the records of one place, a launch or a landing place, that src/match.mjs has grouped: which value comes from
// which record. Also what people should look at: values that differ a lot, and decisions that do not count.

import { ACCESS_WAYS, AMENITIES, isSameLanguage, SURFACES, UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { compareWinds, distanceOf, nameKey } from "./match.mjs";
import { DIRECTIONS, FLYING, LAUNCH_FIELD_NAMES, LAUNCH_METHODS, sourceOf, SPORTS, TEXT_NAMES, uniqueLandings, withoutEmpty, wordsOf } from "./model.mjs";
import { compareIds as compareRecordIds } from "./source.mjs";

/** Orders ids by their source, then as in the files of the source. */
export function compareSiteIds(a, b) {
  const [sourceA, sourceB] = [sourceOf({ id: a }), sourceOf({ id: b })];
  if (sourceA !== sourceB) return sourceA < sourceB ? -1 : 1;
  return compareRecordIds(a.slice(sourceA.length + 1), b.slice(sourceB.length + 1));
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

/**
 * The names of the members, and their other names, that are not only another spelling of `name` or of one before, with
 * their sources. One with a language says what the place is called in it, so it always stays, once for each language.
 */
function otherNamesOf(members, name) {
  const entries = members.flatMap((member) => [{ source: sourceOf(member), name: member.name }, ...(member.otherNames ?? [])]);
  const inLanguages = new Map(entries.filter(({ lang }) => lang).reverse().map((entry) => [`${entry.lang} ${entry.name}`, entry]));
  const keys = new Set(["", nameKey(name), ...[...inLanguages.values()].map((entry) => nameKey(entry.name))]);
  return entries.filter((entry) => {
    if (entry.lang) return inLanguages.get(`${entry.lang} ${entry.name}`) === entry;
    const key = nameKey(entry.name);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

/**
 * Makes one launch, or with LANDING_FIELD_NAMES one landing place, from its members, given in the order of the sources.
 * No value is mixed from two members, except the bad wind directions, which are warnings, and `launchBy`, `flying`,
 * `accessBy`, `surface`, `amenities` and `notFor`: what one source lists there does not contradict another one. All levels stay, for the
 * reader to compare. `place` is the member whose position and elevation count, if people have chosen one; without an
 * elevation of its own there is none.
 */
export function mergeSites(members, prefer = {}, fieldNames = LAUNCH_FIELD_NAMES, place = undefined) {
  const [senior] = members;
  const from = { "*": [sourceOf(senior)] };
  const pick = (group, has) => {
    const order = prefer[group] ?? [];
    const rank = (site) => (order.includes(sourceOf(site)) ? order.indexOf(sourceOf(site)) : order.length);
    const candidates = place && ["position", "elevation"].includes(group) ? [place] : [...members];
    const chosen = candidates.sort((a, b) => rank(a) - rank(b)).find(has);
    if (chosen && sourceOf(chosen) !== sourceOf(senior)) from[group] = [sourceOf(chosen)];
    return chosen;
  };
  const position = pick("position", () => true);
  const site = { id: senior.id, lat: position.lat, lon: position.lon };
  const single = ["name", "elevation", "heightDifference", "country", "kind", "sports", "wind", "official", "parking", "walkMinutes", "updated"];
  for (const name of single.filter((field) => fieldNames.includes(field))) {
    // A wind that only says what is not suitable is less than one with a good direction.
    const hasBest = name === "wind" && members.some(({ wind }) => wind?.good) ? ({ wind }) => wind?.good : (member) => member[name];
    const chosen = pick(name, (member) => hasBest(member) !== undefined);
    site[name] = chosen?.[name];
    if (name === "wind" && chosen) {
      const { bad, sources } = mergeBadWinds(members, chosen);
      if (bad.length > 0) site.wind = { ...chosen.wind, bad };
      if (sources) from["wind.bad"] = sources;
    }
  }
  const noteGivers = (name, givers) => {
    const sources = unique(givers.map(sourceOf));
    if (sources.some((key) => key !== sourceOf(senior))) from[name] = sources;
  };
  const collect = (name, allowed) => {
    const givers = members.filter((member) => member[name]?.some((value) => allowed.includes(value)));
    site[name] = allowed.filter((value) => givers.some((member) => member[name].includes(value)));
    noteGivers(name, givers);
  };
  collect("launchBy", LAUNCH_METHODS);
  collect("flying", FLYING);
  collect("accessBy", Object.keys(ACCESS_WAYS));
  collect("surface", Object.keys(SURFACES));
  collect("amenities", Object.keys(AMENITIES));
  collect("notFor", SPORTS.filter((sport) => !site.sports?.includes(sport)));
  site.level = unique(members.flatMap((member) => member.level ?? []));
  noteGivers("level", members.filter(({ level }) => level));
  site.otherNames = otherNamesOf(members, site.name);
  site.status = STRICTEST.find((status) => members.some((member) => member.status === status));
  if (site.status) pick("status", (member) => member.status === site.status);
  site.texts = withoutEmpty(
    Object.fromEntries(TEXT_NAMES.map((name) => [name, unique(members.flatMap((member) => member.texts?.[name] ?? []))])),
  );
  for (const name of ["radio", "contacts"]) site[name] = unique(members.flatMap((member) => member[name] ?? []));
  site.links = members.flatMap((member) => member.links ?? []);
  site.landings = uniqueLandings(members.flatMap((member) => member.landings ?? []));
  site.members = members.map((member) => member.id);
  site.from = from;
  return withoutEmpty(Object.fromEntries(fieldNames.map((name) => [name, site[name]])));
}

/**
 * The texts of a topic in groups of the same text: the same words, in one language or in an unknown one. The same words in
 * two known languages stay apart: one of the languages is wrong, and nothing here says which.
 */
export function groupTexts(entries) {
  const groups = [];
  for (const entry of entries) {
    const isSame = (it) => wordsOf(it.text) === wordsOf(entry.text);
    const languageOf = (group) => group.find(({ lang }) => lang !== UNKNOWN_LANGUAGE)?.lang ?? UNKNOWN_LANGUAGE;
    const fits = (group) => [entry.lang, languageOf(group)].includes(UNKNOWN_LANGUAGE) || isSameLanguage(entry.lang, languageOf(group));
    const group = groups.find((it) => isSame(it[0]) && fits(it));
    if (group) group.push(entry);
    else groups.push([entry]);
  }
  return groups;
}

/** One text of a group: that of the first source, with the known language, the translations and all sources. */
function joinedText(group) {
  const [first] = group;
  const sources = unique(group.map(({ source }) => source));
  const { source, lang, text, ...rest } = first;
  const known = group.find((entry) => entry.lang !== UNKNOWN_LANGUAGE) ?? first;
  const { machineTranslations } = group.find((entry) => entry.machineTranslations) ?? {};
  return { source, ...(sources.length > 1 && { sources }), lang: known.lang, text, ...rest, ...(machineTranslations && { machineTranslations }) };
}

/**
 * A combined set in which every text of a topic of a place is there once, whichever sources have it. It is the last step: the
 * languages, the translations and the corrections belong to the texts of one source.
 */
export function joinTexts(set) {
  if (set.kind !== "combined") return set;
  const joined = (site) => {
    if (!site.texts) return site;
    const topics = Object.entries(site.texts).map(([topic, entries]) => {
      return [topic, groupTexts(entries).map((group) => (group.length > 1 ? joinedText(group) : group[0]))];
    });
    return { ...site, texts: Object.fromEntries(topics) };
  };
  return { ...set, launches: set.launches.map(joined), landings: set.landings.map(joined) };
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
export function unusedPositions(decisions, groups, keys) {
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
 * Merges the groups of launches or of landing places.
 *
 * @param grouped the result of groupSites for `sites`
 * @param seniority the rank of each source: the first one gives the id and all values without a preference
 * @returns `{ merged, report }`: the results in the order of the groups, and the cases for people
 */
export function mergeGroups(sites, { groups, candidates, vetoed }, { decisions, seniority, prefer, fieldNames }) {
  const byId = new Map(sites.map((site) => [site.id, site]));
  const rank = (site) => seniority.get(sourceOf(site));
  const memberLists = groups.map((ids) =>
    ids.map((id) => byId.get(id)).sort((a, b) => rank(a) - rank(b) || compareSiteIds(a.id, b.id)),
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
