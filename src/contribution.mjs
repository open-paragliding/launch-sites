// Turns an issue of the form .github/ISSUE_TEMPLATE/launch.yml into changes of sources/own/ or corrections/.
//
// The text of an issue comes from anybody. Only the values that site/contribute/form.js accepts are used; the paths of the
// files are made from the number of the issue and from keys in sets.json; and no text of the issue gets into a comment,
// a title, a commit message or a command. The summary shows texts only in a code block, see `displayText`.

import { isDeepStrictEqual } from "node:util";

import { CONSENT, CONSENT_LABEL, FAR_LANDING_PROBLEM, FIELDS, KINDS, labelOf, lacksRules, MAX_LANDING_METRES, readValues, RULES_PROBLEM } from "../site/contribute/form.js";
import { compareCorrections, correctionErrors, correctionsFile, isEmptyList, valueOf, withValue } from "./corrections.mjs";
import { distanceOf, nameKey } from "./match.mjs";
import { sourceOf, withoutEmpty } from "./model.mjs";
import { withoutHiddenPersonalData } from "./personal-data.mjs";
import { makeSets } from "./pipeline.mjs";
import { formatJson } from "./source.mjs";
import * as own from "./sources/own.mjs";

const NEAR_METRES = 300;
const PLURALS = { launch: "launches", landing: "landing places" };
const NO_ANSWER = "_No response_";
const CONTACT = "texts.contact";
/** The fields of a correction by those of the form. */
const CORRECTION_FIELDS = {
  description: "texts.description",
  warnings: "texts.warnings",
  access: "texts.access",
  rules: "texts.rules",
  contact: CONTACT,
};
/** Fields that the form did not have at first: an issue made before has no headings for them, and says nothing about them. */
const LATER_FIELDS = [
  "launch-type", "place-warnings", "place-parking", "place-landings",
  "place-status", "place-rules", "place-contact", "contact-consent",
];
/** The list in a source or set by the kind of the form. */
const LISTS = { launch: "launches", landing: "landings" };
/** Where a text of the form comes from. */
const TEXT_SOURCES = {
  name: "site-name",
  description: "place-description",
  warnings: "place-warnings",
  access: "place-access",
  rules: "place-rules",
  basis: "basis",
};

/**
 * The ids of the fields with free text, in which contact data is looked for. The others allow only a few characters, but the
 * contact, which is published as it is written.
 */
export const TEXT_FIELDS = Object.values(TEXT_SOURCES);

/**
 * Reads the body of an issue. It must have the headings of the form, each once and in their order, only those of
 * LATER_FIELDS may be missing; a heading inside a
 * text makes the issue invalid, it cannot fill another field.
 *
 * @returns `{ contribution, problems, notes }`; `problems` and `notes` are texts without anything from the issue
 */
export function readIssue(body, now = new Date()) {
  const labels = [...FIELDS.map(({ label }) => label), CONSENT_LABEL];
  const sections = [];
  for (const line of String(body ?? "").replace(/\r\n?/gu, "\n").split("\n")) {
    const label = labels.find((it) => line.trimEnd() === `### ${it}`);
    if (label) sections.push({ label, lines: [] });
    else if (sections.length > 0) sections.at(-1).lines.push(line);
    else if (line.trim() !== "") sections.push({ label: null, lines: [] });
  }
  const found = new Map(sections.map(({ label, lines }) => [label, lines.join("\n").trim()]));
  const mayMiss = LATER_FIELDS.map(labelOf);
  const expected = labels.filter((label) => found.has(label) || !mayMiss.includes(label));
  if (sections.map(({ label }) => label).join("\n") !== expected.join("\n")) {
    const text = "The headings of the form are changed, repeated or missing. Restore them, or open a new issue with the form.";
    return { problems: [text], notes: [] };
  }
  const valueFor = ({ label, isBox }) => {
    const text = found.get(label) ?? "";
    if (text === NO_ANSWER || (isBox && text.startsWith("- [ ] "))) return "";
    return isBox ? text.replace(/^- \[[xX]\] /u, "") : text;
  };
  const values = Object.fromEntries(FIELDS.map((field) => [field.id, valueFor(field)]));
  const { contribution, problems } = readValues(values, now);
  const wrong = problems.map(({ text }) => text);
  if (!["x", "X"].some((mark) => found.get(CONSENT_LABEL) === `- [${mark}] ${CONSENT}`)) {
    wrong.push(`Tick the box below “${CONSENT_LABEL}” and leave its text as it is. Without this consent the data cannot be used.`);
  }
  return { contribution, problems: wrong, notes: wrong.length > 0 ? [] : cleanContribution(contribution) };
}

/** Removes contact data from the texts, in place. Returns what was done, for the contributor. */
function cleanContribution(contribution) {
  const notes = [];
  const clean = (holder, name, id) => {
    if (holder?.[name] === undefined) return;
    const text = withoutHiddenPersonalData(holder[name]);
    if (text !== holder[name]) notes.push(`Contact data or a name was removed from “${labelOf(id)}”.`);
    holder[name] = text;
  };
  const { fields } = contribution;
  for (const name of ["name", "description", "warnings", "access", "rules"]) clean(fields, name, TEXT_SOURCES[name]);
  clean(contribution, "basis", TEXT_SOURCES.basis);
  return notes;
}

const textEntry = (text) => text && [{ source: own.key, lang: "und", text }];
/** The contact is not repeated in the pull request, so it can be removed in fewer places. */
const CONTACT_LINE = "given, and its publication here is agreed to; see the changed file";

function addPlace({ contribution, issue, sets }) {
  const { kind, fields, observed } = contribution;
  const { description, warnings, access, rules, contact, position, wind, landings: landingIds = [], ...rest } = fields;
  const texts = withoutEmpty(Object.fromEntries(Object.entries({ warnings, description, access, rules }).map(([name, text]) => [name, textEntry(text)])));
  const landings = landingsFor(sets).named(landingIds);
  if (landings.includes(undefined)) return { problems: [UNKNOWN_LANDING] };
  if (landings.some((landing) => isFar(position, landing))) return { problems: [FAR_LANDING_PROBLEM.text] };
  const record = own.recordOf(
    withoutEmpty({
      id: String(issue),
      kind: kind === "landing" ? "landing" : "takeoff",
      ...rest,
      ...position,
      wind: withoutEmpty(wind ?? {}),
      landings: landings.map((landing) => idIn(landing, own.key) ?? landing.id),
      texts: withoutEmpty({ ...texts, contact: textEntry(contact) }),
      observed,
      issue,
    }),
  );
  const errors = own.checkRecord(record);
  if (errors.length > 0) throw new Error(`The record is not valid: ${errors.join("; ")}`);
  return {
    files: new Map([[`sources/${own.folder}/sites/${own.fileOf(record)}`, formatJson([record])]]),
    title: `Add a ${KINDS[kind]} from issue ${issue}`,
    lines: Object.entries({ ...withoutEmpty({ ...record, texts, contact: contact && CONTACT_LINE }), reason: contribution.basis }).map(
      ([name, value]) => `${name}: ${valueText(value)}`,
    ),
    places: [["Position", record], ...furtherPlaces(record.parking, landings)],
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
const UNKNOWN_LANDING =
  `“${labelOf("place-landings")}” has an id that is not one of a published landing place in the same set as the launch.`;
const isFar = (launch, landing) => distanceOf(launch, landing) > MAX_LANDING_METRES;
/** The id of the record of a source in a published place. */
const idIn = (place, key) => [place.id, ...(place.members ?? [])].find((id) => sourceOf({ id }) === key);

/**
 * The landing places that a published launch can name: those of its set. A new launch gets into the combined sets.
 * `named` gives those with the ids, undefined for an unknown one.
 */
function landingsFor(sets, launch) {
  const isIn = (set) => (launch && !launch.members ? set.id === sourceOf(launch) : set.kind === "combined");
  const known = sets.filter(isIn).flatMap((set) => set.landings);
  return { named: (ids) => ids.map((id) => placeWith(known, id)) };
}

/**
 * The landing places of each record of a launch when `wanted` are to be those of the launch. A record keeps its own, but
 * those that the person has taken away. A new one goes to the records whose source has it, else to the first record.
 */
function landingsOfMembers(members, wanted, { named }, isNew) {
  const added = wanted.filter(isNew);
  return new Map(
    members.map((member) => {
      const kept = (member.landings ?? []).filter((id) => named([id]).every((landing) => !landing || wanted.includes(landing)));
      const isHolder = (landing) => idIn(landing, sourceOf(member));
      const newIds = added.flatMap((landing) => {
        if (isHolder(landing)) return idIn(landing, sourceOf(member));
        return member === members[0] && !members.some((it) => idIn(landing, sourceOf(it))) ? landing.id : [];
      });
      return [member.id, [...new Set([...kept, ...newIds])]];
    }),
  );
}

/** The parking and landing places for the links to the maps. */
const furtherPlaces = (parking = [], landings = []) => [
  ...parking.map((place) => ["Parking", place]),
  ...landings.map((place) => ["Landing place", place]),
];

/** The published places of a kind close to a position, without the one that has the id. */
function nearPlaces(sets, kind, place, id) {
  return publishedPlaces(sets, kind)
    .map(({ site, set }) => ({ site, set, distance: distanceOf(site, place) }))
    .filter(({ site, distance }) => distance <= NEAR_METRES && site.id !== id)
    .sort((a, b) => a.distance - b.distance);
}

/** The new value of a field for one record, in the common model. */
function correctedValue(name, value, site) {
  if (CORRECTION_FIELDS[name]) return textEntry(value);
  if (name === "wind") {
    const bad = (site.wind?.bad ?? []).filter((direction) => !value.good.includes(direction) && !value.possible.includes(direction));
    return withoutEmpty({ ...value, bad });
  }
  // A person sees only the position: an entry that stays keeps what else the source says about it.
  if (name === "parking") {
    return value.map((place) => (site.parking ?? []).find((old) => ["lat", "lon"].every((it) => Number(old[it].toFixed(6)) === place[it])) ?? place);
  }
  return value;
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
    // A null stands for a file that is not needed any more.
    files.set(correctionsFile(key), entries.length > 0 ? formatJson(entries) : null);
  }
  return files;
}

/** The file of a record of our own with another contact, or without one. A correction would keep the old one in the record. */
function withContact(site, contact) {
  const { contact: old, ...texts } = site.texts ?? {};
  const record = own.recordOfSite(withoutEmpty({ ...site, texts: withoutEmpty({ ...texts, contact }) }));
  return [`sources/${own.folder}/sites/${own.fileOf(record)}`, formatJson([record])];
}

function changePlace({ contribution, issue, sources, sets }) {
  const { action, kind, id, fields, observed, basis } = contribution;
  const place = placeWith(publishedPlaces(sets, kind).map(({ site }) => site), id);
  if (!place) return { problems: [`“Id” is not the id of a published ${KINDS[kind]}.`] };
  const sourceOfId = (member) => sources.find(({ key }) => key === sourceOf({ id: member }));
  const siteIn = (lists, member) => lists[LISTS[kind]].find((site) => site.id === member);
  const members = (place.members ?? [place.id]).map((member) => siteIn(sourceOfId(member), member));
  const originalOf = (member) => siteIn(sourceOfId(member).originals, member);
  const storedOf = (member) => siteIn(sourceOfId(member).stored, member);
  const origin = { reason: basis, date: observed, issue };
  const result = { places: [["Position", place]] };
  const files = new Map();
  const isOwn = (site) => sourceOf(site) === own.key;
  const head = [`${place.id}: ${valueText(place.name)}`, `records: ${members.map((site) => site.id).join(", ")}`];

  if (action === "gone") {
    // Nobody can choose the place any more to have its contact removed, so that goes now.
    const changes = members.flatMap(({ id: member }) => [
      { entry: { id: member, gone: true, ...origin }, isNeeded: true },
      { entry: { id: member, field: CONTACT }, isNeeded: false },
    ]);
    for (const site of members.filter(isOwn).map((member) => storedOf(member.id)).filter(({ texts }) => texts?.contact)) {
      files.set(...withContact(site));
    }
    for (const [name, text] of correctionFiles(changes, sources)) files.set(name, text);
    const lines = [...head, `reason: ${valueText(basis)}`, `observed: ${observed}`];
    result.near = nearPlaces(sets, kind, place, place.id);
    result.nearIntro = "They stay published. Each one that is gone needs a report of its own";
    return { ...result, files, title: `Remove a ${KINDS[kind]} that is gone, from issue ${issue}`, lines };
  }

  if (lacksRules(fields, place)) return { problems: [RULES_PROBLEM.text] };
  let landings = [];
  let memberLandings;
  if (fields.landings) {
    const known = landingsFor(sets, place);
    landings = known.named(fields.landings);
    if (landings.includes(undefined)) return { problems: [UNKNOWN_LANDING] };
    const isNew = (landing) => !place.landings?.includes(landing.id);
    if (landings.some((landing) => isNew(landing) && isFar(fields.position ?? place, landing))) return { problems: [FAR_LANDING_PROBLEM.text] };
    memberLandings = landingsOfMembers(members, landings, known, isNew);
  }
  const changes = [];
  const lines = [...head];
  for (const [name, value] of Object.entries(fields)) {
    const field = CORRECTION_FIELDS[name] ?? name;
    // Every record that has the field, else the first one gets it. Of the names only the published one changes.
    const isOtherName = (site) => field === "name" && nameKey(site.name) !== nameKey(place.name);
    const holders = members.filter((site) => valueOf(site, field) !== undefined && !isOtherName(site));
    // A launch without a published altitude can have records with one: that of the chosen position decides, see mergeSites.
    const isHidden = field === "elevation" && place.elevation === undefined;
    const receivers = isHidden || field === "landings" ? members : holders.length > 0 ? holders : members.slice(0, 1);
    for (const site of receivers) {
      const wanted = field === "landings" ? memberLandings.get(site.id) : correctedValue(name, value, site);
      // Null is no value, also for a list without entries.
      const corrected = isEmptyList(wanted) ? null : wanted;
      const published = valueOf(site, field) ?? null;
      if (isDeepStrictEqual(published, corrected)) continue;
      if (field === CONTACT) lines.push("", `${site.id} contact: ${corrected ? CONTACT_LINE : "removed"}`);
      if (field === CONTACT && isOwn(site)) {
        files.set(...withContact(storedOf(site.id), corrected ?? undefined));
        continue;
      }
      const was = valueOf(originalOf(site.id), field) ?? null;
      const entry = { id: site.id, field, was, value: wanted, ...origin };
      changes.push({ entry, isNeeded: !isDeepStrictEqual(was, corrected) });
      if (field !== CONTACT) lines.push("", `${site.id} ${field}`, `  was: ${valueText(published)}`, `  new: ${valueText(corrected)}`);
    }
  }
  if (changes.length + files.size === 0) return { problems: [`The published ${KINDS[kind]} has these values already.`] };
  if (fields.position) {
    const moved = withValue(place, "position", fields.position);
    lines.push("", `moved by ${Math.round(distanceOf(place, moved))} m`);
    result.places = [["Old position", place], ["New position", moved]];
    result.near = nearPlaces(sets, kind, moved, place.id);
  }
  result.places.push(...furtherPlaces(fields.parking, landings));
  lines.push("", `reason: ${valueText(basis)}`, `observed: ${observed}`);
  for (const [name, text] of correctionFiles(changes, sources)) files.set(name, text);
  return { ...result, files, title: `Correct a ${KINDS[kind]} from issue ${issue}`, lines };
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
  const lines = near.map(
    ({ site, set, distance }) => `${Math.round(distance)} m  ${site.id}  ${valueText(site.name)}${set ? `  (set ${set.id}: ${set.title})` : ""}`,
  );
  return `**Other published ${PLURALS[kind]} within ${NEAR_METRES} m.** ${intro}.\n\n${displayText(lines)}`;
}

function summaryOf({ issue, kind, lines, places, near, nearIntro, notes }) {
  const parts = [
    `Closes #${issue}`,
    displayText(lines),
    places.map(([label, place]) => `- ${label}: ${mapLinks(place)}`).join("\n"),
    ...(near ? [nearText(near, kind, nearIntro)] : []),
    ...notes,
    "An edit of the issue replaces this branch and takes back every approval. If the branch has conflicts, run the last run " +
      "of the workflow “Contribution” for this issue again.",
  ];
  return `${parts.join("\n\n")}\n`;
}

/**
 * What a contribution changes. `input` is the result of readSources.
 *
 * @returns `{ problems }` or `{ files, title, summary, notes }`; `files` is a map from paths below the root to texts, null
 *   for a file to delete
 */
export function planContribution({ body, issue, input, now }) {
  if (!Number.isSafeInteger(issue) || issue <= 0) throw new Error("Not a number of an issue");
  const { contribution, problems, notes } = readIssue(body, now);
  if (problems.length > 0) return { problems };
  const sets = makeSets(input);
  const plan = (contribution.action === "add" ? addPlace : changePlace)({ contribution, issue, sets, sources: input.sources });
  if (plan.problems) return plan;
  return { problems: [], files: plan.files, title: plan.title, summary: summaryOf({ issue, kind: contribution.kind, notes, ...plan }), notes };
}
