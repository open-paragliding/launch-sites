// Turns an issue of the form .github/ISSUE_TEMPLATE/launch.yml into changes of sources/own/ or corrections/, and one with a corrected
// translation into those of src/translation-contribution.mjs.
//
// The text of an issue comes from anybody. Only the values that site/contribute/form.js accepts are used; the paths of the
// files are made from the number of the issue and from keys in sets.json; and no text of the issue gets into a comment,
// a title, a commit message or a command. The summary shows texts only in a code block, see `displayText`.

import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

import { ANSWERS } from "../site/contribute/answers.js";
import { countryAt, countryFor, partOf } from "../site/contribute/borders.js";
import { BOX_SEPARATOR, CONSENT, CONSENT_LABEL, contactKey, FAR_LANDING_PROBLEM, FIELDS, fieldsOf, isSameLanguage, KINDS, labelOf, lacksRules, MAX_LANDING_METRES, NONE, readValues, replacedTexts, RULES_PROBLEM, SAME_LANDING_METRES, TEXT_TOPICS, textKey, typedText, UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { applyCorrections, compareCorrections, correctionErrors, correctionsFile, isEmptyList, placeHashOf, valueOf, withValue } from "./corrections.mjs";
import { markedBy, seenBy } from "./languages.mjs";
import { distanceOf, nameKey } from "./match.mjs";
import { groupTexts } from "./merge.mjs";
import { sourceOf, withoutEmpty } from "./model.mjs";
import { changedLists, entryLists, isSamePosition, LIST_KEYS } from "../site/contribute/lists.js";
import { contactProblems, publicContactsFor, removedNote, withoutHiddenPersonalData } from "../site/contribute/personal-data.js";
import { makeSets } from "./pipeline.mjs";
import { formatJson, isMissing } from "./source.mjs";
import * as own from "./sources/own.mjs";
import { idInLanguage } from "./text-files.mjs";
import { planTranslation, shownValues } from "./translation-contribution.mjs";

const NEAR_METRES = 300;
/** So many of the places nearby are named in the pull request, the nearest first. */
const MAX_NEAR = 20;
const PLURALS = { launch: "launches", landing: "landing places" };
const NO_ANSWER = "_No response_";
const CONTACTS = "contacts";
const OTHER_NAMES = "otherNames";
/** The fields of a correction by those of the form. */
const CORRECTION_FIELDS = Object.fromEntries(Object.values(TEXT_TOPICS).map((topic) => [topic, `texts.${topic}`]));
/**
 * Fields that the form did not have at first: an issue made before has no headings for them, and says nothing about them. The form
 * on GitHub does not ask for the country and for `contact-note`, only the page does.
 */
const LATER_FIELDS = [
  "country",
  "other-name", "other-name-language", "removed-names", "wind-bad", "text-language", "replaced-texts", "launch-type", "place-warnings", "place-access-by", "place-parking", "place-landings",
  "place-status", "place-rules", "place-official", "place-surface", "place-amenities", "place-radio", "pilot-level",
  "place-contact", "contact-note", "contact-role", "contact-name", "contact-phone", "contact-email", "contact-url", "contact-consent",
];
/** The list in a source or set by the kind of the form. */
const LISTS = { launch: "launches", landing: "landings" };
/** Where a text of the form comes from. */
const TEXT_SOURCES = {
  name: "site-name",
  otherName: "other-name",
  description: "place-description",
  warnings: "place-warnings",
  access: "place-access",
  rules: "place-rules",
  basis: "basis",
};

/** The sections of an issue as `{ label, lines }`, by the headings with these labels; `label` is null for what stands before the first. */
function sectionsOf(body, labels) {
  const sections = [];
  for (const line of String(body ?? "").replace(/\r\n?/gu, "\n").split("\n")) {
    const label = labels.find((it) => line.trimEnd() === `### ${it}`);
    if (label) sections.push({ label, lines: [] });
    else if (sections.length > 0) sections.at(-1).lines.push(line);
    else if (line.trim() !== "") sections.push({ label: null, lines: [] });
  }
  return sections;
}
const textOf = ({ lines }) => lines.join("\n").trim();

/**
 * Reads the body of an issue. It must have the headings of the form, each once and in their order, only those of
 * LATER_FIELDS and those that only say something to people may be missing; a heading inside a
 * text makes the issue invalid, it cannot fill another field.
 *
 * `textsOf` gives the published texts of the place that a contribution corrects.
 *
 * @returns `{ contribution, problems, notes }`; `problems` and `notes` are texts without any words from the issue
 */
export function readIssue(body, now = new Date(), textsOf = () => undefined) {
  const [first] = sectionsOf(body, FIELDS.slice(0, 2).map(({ label }) => label));
  const fields = fieldsOf(first?.label === FIELDS[0].label ? textOf(first) : undefined);
  const labels = [...fields.map(({ label }) => label), CONSENT_LABEL];
  const sections = sectionsOf(body, labels);
  const found = new Map(sections.map((section) => [section.label, textOf(section)]));
  const mayMiss = [...LATER_FIELDS.map(labelOf), ...fields.filter(({ isShown }) => isShown).map(({ label }) => label)];
  const expected = labels.filter((label) => found.has(label) || !mayMiss.includes(label));
  if (sections.map(({ label }) => label).join("\n") !== expected.join("\n")) {
    const text = "The headings of the form are changed, repeated or missing. Restore them, or open a new issue with the form.";
    return { problems: [text], notes: [] };
  }
  const valueFor = ({ label, isBox }) => {
    const text = found.get(label) ?? "";
    if (text === NO_ANSWER) return "";
    if (!isBox) return text;
    // Only the ticked boxes count. A line that is no box becomes a text that is refused.
    const lines = text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("- [ ] "));
    return lines.map((line) => /^- \[[xX]\] (.+)$/u.exec(line)?.[1] ?? "?").join(BOX_SEPARATOR);
  };
  const values = Object.fromEntries(fields.filter(({ isShown }) => !isShown).map((field) => [field.id, valueFor(field)]));
  const { contribution, problems } = readValues(values, now);
  const wrong = [...problems.map(({ text }) => text), ...contactProblems(contribution.fields).map(({ text }) => text)];
  if (!["x", "X"].some((mark) => found.get(CONSENT_LABEL) === `- [${mark}] ${CONSENT}`)) {
    wrong.push(`Tick the box below “${CONSENT_LABEL}” and leave its text as it is. Without this consent the data cannot be used.`);
  }
  if (wrong.length > 0) return { contribution, problems: wrong, notes: [] };
  return { contribution, problems: [], notes: cleanContribution(contribution, textsOf(contribution)) };
}

/** Removes contact data from the texts, in place. Returns what was done, for the contributor. `published` as in withoutContacts. */
function cleanContribution(contribution, published) {
  const notes = [];
  const clean = (holder, name, id, isPublic) => {
    if (holder?.[name] === undefined) return;
    const text = withoutHiddenPersonalData(holder[name], isPublic);
    if (text !== holder[name]) notes.push(removedNote(id));
    holder[name] = text;
  };
  const { fields } = contribution;
  // The plan of a translation does it: it knows the original.
  if (contribution.action === "translate") return notes;
  clean(fields, "name", TEXT_SOURCES.name);
  for (const topic of Object.values(TEXT_TOPICS)) clean(fields, topic, TEXT_SOURCES[topic], publicContactsFor(topic, contribution, published));
  clean(fields.otherNames?.added[0], "name", TEXT_SOURCES.otherName);
  clean(contribution, "basis", TEXT_SOURCES.basis);
  return notes;
}

const textEntry = (text, lang = UNKNOWN_LANGUAGE) => text && { source: own.key, lang, text };
const ownEntries = (entries = []) => entries.map((entry) => ({ source: own.key, ...entry }));
/** The contact is not repeated in the pull request, so it can be removed in fewer places. */
const CONTACT_LINE = "given, and its publication here is agreed to; see the changed file";

/** What the map says about the country of a position, see `countryAt`. */
function countryOnMap(position) {
  const file = new URL(`../site/contribute/borders/${partOf(position)}`, import.meta.url);
  try {
    return countryAt(position, JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    // Open sea.
    if (isMissing(error)) return {};
    throw error;
  }
}

/**
 * What becomes of the positions of new landing places, `points`, that come with a launch. `ids` are the landing places to name, in
 * the same order; `sites` those that are new, as published, and `files` their records. Where one that the launch can name, of
 * `known`, is so close that it is the same, that one is named and nothing new is made; `notes` say so.
 */
function newLandings(points, { known, issue, observed, sources }) {
  const [ids, sites, notes, files] = [[], [], [], new Map()];
  const isSame = (point) => (landing) => distanceOf(point, landing) <= SAME_LANDING_METRES;
  for (const point of points) {
    const at = `${point.lat}, ${point.lon}`;
    const near = sources.flatMap(({ landings }) => landings).filter(isSame(point)).sort((a, b) => distanceOf(point, a) - distanceOf(point, b));
    const [ready] = placesWith(known, near.map(({ id }) => id)).filter(Boolean);
    const twin = ready ? undefined : sites.find(isSame(point));
    if (ready) notes.push(`A published landing place, ${ready.id}, is within ${SAME_LANDING_METRES} m of ${at}. It is linked, and no new one is made.`);
    if (twin) notes.push(`Two of the new landing places are within ${SAME_LANDING_METRES} m of each other. They are one, and ${at} is left out.`);
    if (ready || twin) {
      ids.push((ready ?? twin).id);
      continue;
    }
    const record = own.recordOf({ id: `${issue}-${sites.length + 1}`, place: "landing", country: countryFor(countryOnMap(point)), ...point, observed, issue });
    const errors = own.checkRecord(record);
    if (errors.length > 0) throw new Error(`The record is not valid: ${errors.join("; ")}`);
    const [site] = own.landingsOf(record);
    files.set(`sources/${own.folder}/sites/${own.fileOf(record)}`, formatJson([record]));
    sites.push(site);
    ids.push(site.id);
  }
  return { ids, sites, notes, files };
}
/** The new landing places for the pull request, with their distance from the launch. */
const madeLandings = ({ sites }, launch, sets) =>
  sites.map((site) => ({ site, distance: distanceOf(launch, site), isAtBorder: Boolean(countryOnMap(site).choices), near: nearPlaces(sets, "landing", site) }));
const withNew = ({ sites }) => (sites.length === 0 ? "" : ` with ${sites.length} new landing ${sites.length === 1 ? "place" : "places"}`);

function addPlace({ contribution, issue, sources, sets }) {
  const { kind, fields, observed, language } = contribution;
  const { description, warnings, access, rules, otherNames, contacts, radio, level, position, wind, parking, landings: chosen, country, ...rest } = fields;
  const texts = withoutEmpty(Object.fromEntries(Object.entries({ warnings, description, access, rules }).map(([name, text]) => [name, [textEntry(text, language)].filter(Boolean)])));
  const known = landingsFor(sets);
  const ready = placesWith(known, chosen?.added ?? []);
  if (ready.includes(undefined)) return { problems: [UNKNOWN_LANDING] };
  const made = newLandings(chosen?.points ?? [], { known, issue, observed, sources });
  const landings = placesWith([...known, ...made.sites], [...(chosen?.added ?? []), ...made.ids]);
  const landingRecords = landings.map((landing) => nearestRecord(landing, position, [...sources, { landings: made.sites }]));
  if (landingRecords.some((landing) => isFar(position, landing))) return { problems: [FAR_LANDING_PROBLEM.text] };
  const record = own.recordOf(
    withoutEmpty({
      id: String(issue),
      place: kind,
      ...rest,
      country: countryFor(countryOnMap(position), country),
      otherNames: ownEntries(otherNames?.added),
      ...position,
      wind: withoutEmpty(wind ?? {}),
      parking: parking?.added,
      landings: landingRecords.map(({ id }) => ({ id })),
      level: level?.added,
      radio: ownEntries(radio?.added),
      contacts: ownEntries(contacts?.added),
      texts,
      observed,
      issue,
    }),
  );
  const errors = own.checkRecord(record);
  if (errors.length > 0) throw new Error(`The record is not valid: ${errors.join("; ")}`);
  return {
    files: new Map([[`sources/${own.folder}/sites/${own.fileOf(record)}`, formatJson([record])], ...made.files]),
    notes: made.notes,
    title: `Add a ${KINDS[kind]}${withNew(made)} from issue ${issue}`,
    lines: Object.entries({ ...record, ...(record.contacts && { contacts: CONTACT_LINE }), reason: contribution.basis }).map(
      ([name, value]) => `${name}: ${valueText(value)}`,
    ),
    places: [["Position", record], ...furtherPlaces(record.parking, landings.filter((landing) => !made.sites.includes(landing)), position)],
    made: madeLandings(made, position, sets),
    near: nearPlaces(sets, kind, record),
  };
}

/**
 * The launches or landing places of the combined sets as `{ site }`, and those of the sources that are in none as
 * `{ site, set }`.
 */
function publishedPlaces(sets, kind) {
  const list = LISTS[kind];
  const combined = sets.filter((set) => set.kind === "combined").flatMap((set) => set[list]);
  const members = new Set(combined.flatMap((site) => site.members));
  const others = sets.filter((set) => set.kind === "source").flatMap((set) => set[list].map((site) => ({ site, set })));
  return [...combined.map((site) => ({ site })), ...others.filter(({ site }) => !members.has(site.id))];
}

const placeWith = (places, id) => places.find((site) => site.id === id || site.members?.includes(id));
const publishedPlace = (sets, { kind, id }) => placeWith(publishedPlaces(sets, kind).map(({ site }) => site), id);
/** The records of a published place, before the marks of src/languages.mjs: a contribution must not take one for what a person says. */
const recordsOf = (place, kind, sources) =>
  (place.members ?? [place.id]).map((id) => {
    const source = sources.find(({ key }) => key === sourceOf({ id }));
    return (source.unmarked ?? source)[LISTS[kind]].find((site) => site.id === id);
  });
/**
 * The published texts of the place that a contribution corrects, by their topics, in the languages that the person has seen; for a
 * translation with their ids.
 */
export function publishedTexts({ sources, languages = new Map() }, sets, contribution) {
  const { action } = contribution;
  const place = ["correct", "translate"].includes(action) ? publishedPlace(sets, contribution) : undefined;
  if (!place) return undefined;
  if (action === "translate") {
    return Object.fromEntries(Object.entries(place.texts ?? {}).map(([topic, entries]) => [topic, entries.map((entry) => ({ id: idInLanguage(entry), ...entry }))]));
  }
  const records = recordsOf(place, contribution.kind, sources);
  const textsOf = (topic) => records.flatMap(({ texts }) => texts?.[topic] ?? []).map(seenBy(contribution.replaced[topic], languages));
  return Object.fromEntries(Object.values(TEXT_TOPICS).map((topic) => [topic, textsOf(topic)]));
}
/** What an issue of the queue says beside the values, for who reads it. */
export const shownInIssue = ({ translations }, sets, contribution) =>
  contribution.action === "translate" ? shownValues(contribution, { place: publishedPlace(sets, contribution), sets, translations }) : {};
const UNKNOWN_LANDING =
  `“${labelOf("place-landings")}” has an id that is not one of a published landing place in the same set as the launch.`;
const NO_NEW_LANDING =
  `“${labelOf("place-landings")}” can have no new landing place for a launch of OpenStreetMap: its data is kept apart. Add the landing place as a contribution of its own.`;
/** The id of the record of a source in a published place. */
const idIn = (place, key) => [place.id, ...(place.members ?? [])].find((id) => sourceOf({ id }) === key);

/** The landing places that a published launch can name: those of its set. A new launch gets into the combined sets. */
function landingsFor(sets, launch) {
  const isIn = (set) => (launch && !launch.members ? set.id === sourceOf(launch) : set.kind === "combined");
  return sets.filter(isIn).flatMap((set) => set.landings);
}

/** The landing places with these ids, each once; undefined stands for an unknown one. */
const placesWith = (known, ids) => [...new Set(ids.map((id) => placeWith(known, id)))];

/** The record of a landing place nearest to a launch: the build measures to the record whose id the launch names. */
function nearestRecord({ id, members = [id] }, launch, sources) {
  const records = sources.flatMap(({ landings }) => landings).filter((landing) => members.includes(landing.id));
  return records.sort((a, b) => distanceOf(launch, a) - distanceOf(launch, b))[0];
}
const isFar = (launch, landing) => distanceOf(launch, landing) > MAX_LANDING_METRES;

const isClash = ({ added, removed }, isSame) => added.some((entry) => removed.some((it) => isSame(entry, it)));
const clashProblem = (id) => ({ problems: [`“${labelOf(id)}” names the same entry to add and to remove.`] });

/** The lists of parking places. A new one goes to the record whose list is published, so that it shows. */
function parkingLists(change, place, members) {
  const from = [place.from?.parking ?? place.from?.["*"] ?? sourceOf(place)].flat();
  const receiver = members.find((member) => member.parking && from.includes(sourceOf(member))) ?? members[0];
  return changedLists("parking", change, members, { isSame: isSamePosition, receiverOf: () => receiver });
}

function contactLists({ added, removed }, members) {
  const all = members.flatMap(({ contacts = [] }) => contacts.map(contactKey));
  return entryLists(CONTACTS, { added: ownEntries(added), removed: removed === NONE ? all : removed }, members);
}

/**
 * The lists of the texts of a topic: each record that has the edited text gets the new one in its place, so that it is one
 * text again in the joined place, and all others stay. The same text of another source is that text too: the place shows
 * it once. A text that replaces none goes into a record without this topic, if
 * there is one: there it does not depend on a text of the source. The same text is not added twice, in whatever language.
 */
function textLists(topic, text, { language, replaced }, members, languages) {
  const lists = new Map(members.map((member) => [member.id, [...(valueOf(member, CORRECTION_FIELDS[topic]) ?? [])]]));
  // The person decides by the language on the page, which can be a mark, but only a language that somebody tells is kept.
  const key = replaced[topic];
  const named = seenBy(key, languages);
  const asSeen = (entry) => (textKey(named(entry)) === key ? named(entry) : markedBy(languages)(entry));
  const shown = new Map([...lists.values()].flat().map((entry) => [asSeen(entry), entry]));
  const edited = groupTexts([...shown.keys()]).filter((group) => group.some((entry) => textKey(entry) === key)).flat();
  const old = edited.filter((entry) => replacedTexts([entry], { lang: language, key: textKey(entry) }).length > 0).map((entry) => shown.get(entry));
  // The published tag of the same language can say more, such as pt-BR.
  const lang = old.find((entry) => language && isSameLanguage(entry.lang, language))?.lang ?? language;
  // Only the language of a published text is told: it stays the text of its source.
  const isUnchanged = (entry) => typedText(entry.text).trim() === text;
  const isTold = (entry) => asSeen(entry).lang === UNKNOWN_LANGUAGE;
  const newEntry = (entry) => {
    if (!isUnchanged(entry)) return textEntry(text, lang);
    return isTold(entry) ? { ...entry, lang: lang ?? entry.lang } : entry;
  };
  if (old.length === 0) {
    if ([...lists.values()].flat().some(isUnchanged)) return lists;
    const receiver = members.find(({ id }) => lists.get(id).length === 0) ?? members[0];
    lists.get(receiver.id).push(textEntry(text, lang));
    return lists;
  }
  const unique = (entries) => entries.filter((entry, index) => entries.findIndex((it) => isDeepStrictEqual(it, entry)) === index);
  return new Map([...lists].map(([id, entries]) => [id, unique(entries.map((entry) => (old.includes(entry) ? newEntry(entry) : entry)))]));
}

/**
 * The lists of landing places as `{ lists }`, or `{ problems }`. A new one goes to the record that names it already, else to
 * one of a source that has it, else to the first. `position` is the new one of the launch, if it moves.
 */
function landingLists({ added, removed }, { known, members, sources, position }) {
  const isSame = (a, b) => a === b || (placeWith(known, a) !== undefined && placeWith(known, a) === placeWith(known, b));
  if (isClash({ added, removed }, isSame)) return clashProblem("place-landings");
  const receivers = new Map();
  for (const landing of placesWith(known, added)) {
    const receiver =
      members.find(({ landings = [] }) => landings.some(({ id }) => isSame(id, landing.id))) ??
      members.find((member) => idIn(landing, sourceOf(member))) ??
      members[0];
    const record = nearestRecord(landing, position ?? receiver, sources);
    if (isFar(position ?? receiver, record)) return { problems: [FAR_LANDING_PROBLEM.text] };
    receivers.set(record.id, receiver);
  }
  const entries = (ids) => ids.map((id) => ({ id }));
  const change = { added: entries([...receivers.keys()]), removed: entries(removed) };
  return { lists: changedLists("landings", change, members, { isSame: (a, b) => isSame(a.id, b.id), receiverOf: ({ id }) => receivers.get(id) }) };
}

/** The parking and landing places for the links to the maps, the latter with their distance from the launch. */
const furtherPlaces = (parking = [], landings = [], launch) => [
  ...parking.map((place) => ["Parking", place]),
  ...landings.map((place) => [`Landing place, ${Math.round(distanceOf(launch, place))} m from the launch`, place]),
];

/** The published places of a kind close to a position, without the one that has the id. */
function nearPlaces(sets, kind, place, id) {
  return publishedPlaces(sets, kind)
    .map(({ site, set }) => ({ site, set, distance: distanceOf(site, place) }))
    .filter(({ site, distance }) => distance <= NEAR_METRES && site.id !== id)
    .sort((a, b) => a.distance - b.distance);
}

/**
 * The new value of a field for one record, in the common model. Of the wind a list that is not given stays, without the
 * directions that the given ones have. Without any direction it is an empty object, which clears the wind.
 */
function correctedValue(name, value, site) {
  if (name !== "wind") return value;
  const given = Object.values(value).flat();
  const rest = Object.entries(site.wind ?? {}).map(([state, list]) => [state, list.filter((direction) => !given.includes(direction))]);
  return withoutEmpty({ ...Object.fromEntries(rest), ...value });
}

/** The corrections of a source with the given ones in place of those for the same record and field. */
function correctionFiles(changes, sources) {
  const files = new Map();
  for (const key of new Set(changes.map(({ entry }) => sourceOf(entry)))) {
    const changed = changes.filter(({ entry }) => sourceOf(entry) === key);
    const stored = sources.find((source) => source.key === key).corrections;
    const kept = stored.filter((old) => !changed.some(({ entry }) => compareCorrections(old, entry) === 0));
    const added = changed.filter(({ isNeeded }) => isNeeded).map(({ entry }) => entry);
    const wrong = added.flatMap((entry) => correctionErrors(entry, key));
    if (wrong.length > 0) throw new Error(`The correction is not valid: ${wrong.join("; ")}`);
    const entries = [...kept, ...added].sort(compareCorrections);
    // A null stands for a file that is not needed any more. One that was never there is not named.
    if (entries.length > 0) files.set(correctionsFile(key), formatJson(entries));
    else if (stored.length > 0) files.set(correctionsFile(key), null);
  }
  return files;
}

/** The file of a record of our own with other values. */
function ownFile(site) {
  const record = own.recordOfSite(withoutEmpty(site));
  return [`sources/${own.folder}/sites/${own.fileOf(record)}`, formatJson([record])];
}

function changePlace({ contribution, issue, sources, languages = new Map(), sets }) {
  const { action, kind, id, fields, observed, basis } = contribution;
  const place = publishedPlace(sets, contribution);
  if (!place) return { problems: [`“Id” is not the id of a published ${KINDS[kind]}.`] };
  const sourceOfId = (member) => sources.find(({ key }) => key === sourceOf({ id: member }));
  const siteIn = (lists, member) => lists[LISTS[kind]].find((site) => site.id === member);
  // With all landing places that the records name, also those that are not published: they stay in a changed list.
  const withNamedLandings = (site) => {
    const { originals, corrections, key } = sourceOfId(site.id);
    const launches = originals.launches.filter((launch) => launch.id === site.id);
    const { landings } = applyCorrections({ launches, landings: [] }, corrections.filter((entry) => entry.id === site.id), key).launches[0];
    return withoutEmpty({ ...site, landings });
  };
  const published = recordsOf(place, kind, sources);
  const members = fields.landings ? published.map(withNamedLandings) : published;
  const originalOf = (member) => siteIn(sourceOfId(member).originals, member);
  const storedOf = (member) => siteIn(sourceOfId(member).stored, member);
  const origin = { reason: basis, date: observed, issue };
  const result = { places: [["Position", place]], notes: [] };
  const files = new Map();
  const isOwn = (site) => sourceOf(site) === own.key;
  /**
   * Changes a record of our own itself, where a correction does not do: it would keep the old contact in the record, and it cannot
   * say that there is no country.
   */
  const ownRecords = new Map();
  const changeOwn = ({ id: member }, values) => ownRecords.set(member, { ...(ownRecords.get(member) ?? storedOf(member)), ...values });
  const ownFiles = () => [...ownRecords.values()].map(ownFile);
  const head = [`${place.id}: ${valueText(place.name)}`, `records: ${members.map((site) => site.id).join(", ")}`];

  if (action === "gone") {
    // Nobody can choose the place any more to have its contact removed, so that goes now.
    const changes = members.flatMap(({ id: member }) => [
      { entry: { id: member, gone: true, ...origin, textHash: placeHashOf(originalOf(member)) }, isNeeded: true },
      { entry: { id: member, field: CONTACTS }, isNeeded: false },
    ]);
    for (const site of members.filter(isOwn).filter(({ id: member }) => storedOf(member).contacts)) changeOwn(site, { contacts: undefined });
    for (const [name, text] of [...ownFiles(), ...correctionFiles(changes, sources)]) files.set(name, text);
    const lines = [...head, `reason: ${valueText(basis)}`, `observed: ${observed}`];
    result.near = nearPlaces(sets, kind, place, place.id);
    result.nearIntro = "They stay published. Each one that is gone needs a report of its own";
    return { ...result, files, title: `Remove a ${KINDS[kind]} that is gone, from issue ${issue}`, lines };
  }

  if (fields.otherNames?.added.some(({ name }) => name === (fields.name ?? place.name))) {
    return { problems: [`“${labelOf("other-name")}” is the published name of the place already.`] };
  }
  if (lacksRules(fields, place)) return { problems: [RULES_PROBLEM.text] };
  const known = landingsFor(sets, place);
  const ready = placesWith(known, fields.landings?.added ?? []);
  if (ready.includes(undefined)) return { problems: [UNKNOWN_LANDING] };
  const points = fields.landings?.points ?? [];
  // Its set has no records of our own, so the link would show nowhere.
  if (points.length > 0 && !place.members) return { problems: [NO_NEW_LANDING] };
  const made = newLandings(points, { known, issue, observed, sources });
  const added = [...(fields.landings?.added ?? []), ...made.ids];
  const withMade = { known: [...known, ...made.sites], members, sources: [...sources, { landings: made.sites }], position: fields.position };
  if (fields.parking && isClash(fields.parking, isSamePosition)) return clashProblem("place-parking");
  for (const [name, id] of Object.entries({ radio: "place-radio", level: "pilot-level" })) {
    if (fields[name] && isClash(fields[name], (a, b) => LIST_KEYS[name](a) === LIST_KEYS[name](b))) return clashProblem(id);
  }
  const shortLists = (name, added) => fields[name] && entryLists(name, { added, removed: fields[name].removed }, members);
  const named = fields.landings && landingLists({ added, removed: fields.landings.removed }, withMade);
  if (named?.problems) return named;
  const lists = {
    parking: fields.parking && parkingLists(fields.parking, place, members),
    landings: named?.lists,
    radio: shortLists("radio", ownEntries(fields.radio?.added)),
    level: shortLists("level", fields.level?.added),
    contacts: fields.contacts && contactLists(fields.contacts, members),
    otherNames: fields.otherNames && entryLists(OTHER_NAMES, { ...fields.otherNames, added: ownEntries(fields.otherNames.added) }, members),
  };
  for (const [name, field] of Object.entries(CORRECTION_FIELDS)) {
    if (!fields[name]) continue;
    lists[field] = textLists(name, fields[name], contribution, members, languages);
    const key = contribution.replaced[name];
    if (key && !members.some((site) => valueOf(site, field)?.map(seenBy(key, languages)).some((entry) => textKey(entry) === key))) {
      result.notes.push(`The published text that was edited for “${labelOf(TEXT_SOURCES[name])}” is not there any more, or has changed. The new text is added and replaces none: check whether one of the others has to go.`);
    }
  }
  const changes = [];
  const lines = [...head];
  const { country, ...others } = fields;
  const onMap = countryOnMap(fields.position ?? place);
  const isCountryGiven = Boolean(onMap.choices?.includes(country));
  const isMoved = fields.position !== undefined && !isDeepStrictEqual(fields.position, valueOf(place, "position"));
  for (const site of members.filter((member) => isOwn(member) && (isCountryGiven || isMoved))) {
    const wanted = countryFor(onMap, country, site.country);
    if (wanted === site.country) continue;
    changeOwn(site, { country: wanted });
    changes.push({ entry: { id: site.id, field: "country" }, isNeeded: false });
    lines.push("", `${site.id} country`, `  was: ${valueText(site.country)}`, `  new: ${valueText(wanted)}`);
  }
  for (const [name, value] of Object.entries(isCountryGiven ? { ...others, country } : others)) {
    const field = CORRECTION_FIELDS[name] ?? name;
    // Every record that has the field, else the first one gets it. Of the names only the published one changes.
    const isOtherName = (site) => field === "name" && nameKey(site.name) !== nameKey(place.name);
    const holders = members.filter((site) => valueOf(site, field) !== undefined && !isOtherName(site));
    // A launch without a published altitude can have records with one: that of the chosen position decides, see mergeSites.
    const isHidden = field === "elevation" && place.elevation === undefined;
    const receivers = isHidden || lists[field] ? members : holders.length > 0 ? holders : members.slice(0, 1);
    for (const site of receivers.filter((member) => field !== "country" || !isOwn(member))) {
      const wanted = lists[field]?.get(site.id) ?? correctedValue(name, value, site);
      // Null is no value, also for a list without entries and for a wind without directions.
      const corrected = isEmptyList(wanted) || (field === "wind" && Object.keys(wanted).length === 0) ? null : wanted;
      const published = valueOf(site, field) ?? null;
      if (isDeepStrictEqual(published, corrected)) continue;
      if (field === CONTACTS) {
        const isAdded = corrected?.some((contact) => !published?.some((it) => contactKey(it) === contactKey(contact)));
        lines.push("", `${site.id} contacts: ${isAdded ? CONTACT_LINE : "removed"}`);
      }
      if (field === CONTACTS && isOwn(site)) {
        changeOwn(site, { contacts: corrected ?? undefined });
        continue;
      }
      const was = valueOf(originalOf(site.id), field) ?? null;
      const entry = { id: site.id, field, was, value: wanted, ...origin };
      changes.push({ entry, isNeeded: !isDeepStrictEqual(was, corrected) });
      if (field !== CONTACTS) lines.push("", `${site.id} ${field}`, `  was: ${valueText(published)}`, `  new: ${valueText(corrected)}`);
    }
  }
  if (changes.length + ownRecords.size === 0) return { problems: [{ launch: ANSWERS.sameLaunch, landing: ANSWERS.sameLanding }[kind]] };
  if (fields.position) {
    const moved = withValue(place, "position", fields.position);
    lines.push("", `moved by ${Math.round(distanceOf(place, moved))} m`);
    result.places = [["Old position", place], ["New position", moved]];
    result.near = nearPlaces(sets, kind, moved, place.id);
  }
  const launch = { ...place, ...fields.position };
  const landings = placesWith(known, added).filter(Boolean);
  result.places.push(...furtherPlaces(fields.parking?.added, landings, launch));
  result.made = madeLandings(made, launch, sets);
  result.notes.push(...made.notes);
  lines.push("", `reason: ${valueText(basis)}`, `observed: ${observed}`);
  for (const [name, text] of [...ownFiles(), ...made.files, ...correctionFiles(changes, sources)]) files.set(name, text);
  return { ...result, files, title: `Correct a ${KINDS[kind]}${withNew(made)} from issue ${issue}`, lines };
}

/** A value of the common model as one readable text. */
function valueText(value) {
  if (value === undefined || value === null) return "-";
  if (Array.isArray(value)) return value.map(valueText).join(typeof value[0] === "object" ? " | " : " ");
  if (typeof value !== "object") return String(value);
  return Object.entries(value).map(([name, entry]) => `${name} ${valueText(entry)}`).join(", ");
}

/**
 * Text for a code block of a pull request. GitHub reads neither markup nor mentions there. What mentions people and
 * issues or makes a link is replaced as well: a merge can copy the description into the commit message.
 */
export function displayText(lines) {
  const signs = { "@": "＠", "#": "＃", "`": "ˋ", "\n": " ⏎ ", "://": "：//" };
  const plain = lines.map((line) => line.replace(/[@#`\n]|:\/\//gu, (sign) => signs[sign]).replace(/(GH)-/giu, "$1‑"));
  return `\`\`\`text\n${plain.join("\n")}\n\`\`\``;
}

function mapLinks({ lat, lon }) {
  const [a, b] = [lat.toFixed(6), lon.toFixed(6)];
  return (
    `[OpenStreetMap](https://www.openstreetmap.org/?mlat=${a}&mlon=${b}#map=16/${a}/${b}), ` +
    `[Google Maps](https://www.google.com/maps/search/?api=1&query=${a},${b})`
  );
}

function nearText(near, kind, intro = `Perhaps one of them is the same ${KINDS[kind]}`) {
  if (near.length === 0) return `No other published ${KINDS[kind]} is within ${NEAR_METRES} m.`;
  const lines = near.slice(0, MAX_NEAR).map(
    ({ site, set, distance }) => `${Math.round(distance)} m  ${site.id}  ${valueText(site.name)}${set ? `  (set ${set.id}: ${set.title})` : ""}`,
  );
  if (near.length > MAX_NEAR) lines.push(`and ${near.length - MAX_NEAR} more`);
  return `**Other published ${PLURALS[kind]} within ${NEAR_METRES} m.** ${intro}.\n\n${displayText(lines)}`;
}

function madeText({ site, distance, isAtBorder, near }) {
  const country = `country ${valueText(site.country)}${isAtBorder ? " by the map, but a border is so close that another one is possible" : ""}`;
  return `**New landing place ${site.id}**, ${site.lat}, ${site.lon}, ${Math.round(distance)} m from the launch, ${country}: ${mapLinks(site)}\n\n${nearText(near, "landing")}`;
}

/** GitHub takes 65,536 characters. */
const MAX_SUMMARY_LENGTH = 65_000;
const SHORTENED_NOTE = "**Not everything is shown here.** Where a line says that characters are left out, read the whole text in the changed file before you approve.";

/** A line with at most about `max` characters of its text, and how many are left out. */
export function shortLine(line, max) {
  const letters = [...line];
  return letters.length <= max ? line : `${letters.slice(0, max).join("")} […] (${letters.length - max} characters are left out here)`;
}

/** The description of the pull request. If it is too long for GitHub, its longest lines are shortened, and it says so. */
export function summaryOf(plan) {
  let summary = summaryWith(plan, plan.lines);
  for (let max = 16_000; summary.length > MAX_SUMMARY_LENGTH && max >= 100; max = Math.floor(max / 2)) {
    summary = summaryWith({ ...plan, notes: [SHORTENED_NOTE, ...plan.notes] }, plan.lines.map((line) => shortLine(line, max)));
  }
  return summary;
}

function summaryWith({ issue, kind, page, places, near, nearIntro, made = [], notes }, lines) {
  const parts = [
    `Closes #${issue}`,
    displayText(lines),
    ...(page ? [page] : []),
    places.map(([label, place]) => `- ${label}: ${mapLinks(place)}`).join("\n"),
    ...(near ? [nearText(near, kind, nearIntro)] : []),
    ...made.map(madeText),
    ...notes,
    "An edit of the issue replaces this branch and takes back every approval. If the branch has conflicts, run the last run " +
      "of the workflow “Contribution” for this issue again.",
  ];
  return `${parts.join("\n\n")}\n`;
}

/**
 * What a contribution changes. `input` is the result of readSources, for a translation with withTranslations, `sets` that of makeSets for it.
 *
 * @returns `{ problems }` or `{ action, kind, files, title, summary, notes }`; `files` is a map from paths below the root to texts, null
 *   for a file to delete
 */
export function planContribution({ body, issue, input, sets = makeSets(input), now }) {
  if (!Number.isSafeInteger(issue) || issue <= 0) throw new Error("Not a number of an issue");
  const { contribution, problems, notes } = readIssue(body, now, (it) => publishedTexts(input, sets, it));
  if (problems.length > 0) return { problems };
  const { sources, languages, translations } = input;
  const plan = contribution.action === "translate"
    ? planTranslation({ contribution, issue, place: publishedPlace(sets, contribution), sets, sources, translations, now })
    : (contribution.action === "add" ? addPlace : changePlace)({ contribution, issue, sets, sources, languages });
  if (plan.problems) return plan;
  const all = [...notes, ...(plan.notes ?? [])];
  const { action, kind } = contribution;
  return { problems: [], action, kind, files: plan.files, title: plan.title, summary: summaryOf({ issue, kind, ...plan, notes: all }), notes: all };
}
