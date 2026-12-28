// Turns an issue of the form .github/ISSUE_TEMPLATE/launch.yml into changes of sources/own/ or corrections/.
//
// The text of an issue comes from anybody. Only the values that site/contribute/form.js accepts are used; the paths of the
// files are made from the number of the issue and from keys in sets.json; and no text of the issue gets into a comment,
// a title, a commit message or a command. The summary shows texts only in a code block, see `displayText`.

import { isDeepStrictEqual } from "node:util";

import { CONSENT, CONSENT_LABEL, FIELDS, labelOf, readValues } from "../site/contribute/form.js";
import { compareCorrections, correctionErrors, correctionsFile, valueOf, withValue } from "./corrections.mjs";
import { distanceOf } from "./match.mjs";
import { withoutEmpty } from "./model.mjs";
import { withoutHiddenPersonalData } from "./personal-data.mjs";
import { makeSets, sourceOf } from "./sets.mjs";
import { formatJson } from "./source.mjs";
import * as own from "./sources/own.mjs";

const NEAR_METRES = 300;
const NO_ANSWER = "_No response_";
/** The fields of a correction by those of the form. */
const CORRECTION_FIELDS = { landing: "landings", description: "texts.description", access: "texts.access" };
/** Where a text of the form comes from. */
const TEXT_SOURCES = {
  name: "site-name",
  description: "launch-description",
  access: "launch-access",
  landing: "landing-description",
  basis: "basis",
};

/**
 * Reads the body of an issue. It must have the headings of the form, each once and in their order; a heading inside a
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
  if (sections.map(({ label }) => label).join("\n") !== labels.join("\n")) {
    const text = "The headings of the form are changed, repeated or missing. Restore them, or open a new issue with the form.";
    return { problems: [text], notes: [] };
  }
  const texts = sections.map(({ lines }) => lines.join("\n").trim());
  const values = Object.fromEntries(FIELDS.map(({ id }, index) => [id, texts[index] === NO_ANSWER ? "" : texts[index]]));
  const { contribution, problems } = readValues(values, now);
  const found = problems.map(({ text }) => text);
  if (!["x", "X"].some((mark) => texts.at(-1) === `- [${mark}] ${CONSENT}`)) {
    found.push(`Tick the box below “${CONSENT_LABEL}” and leave its text as it is. Without this consent the data cannot be used.`);
  }
  return { contribution, problems: found, notes: found.length > 0 ? [] : cleanContribution(contribution) };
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
  for (const name of ["name", "description", "access"]) clean(fields, name, TEXT_SOURCES[name]);
  clean(fields.landing, "description", TEXT_SOURCES.landing);
  clean(contribution, "basis", TEXT_SOURCES.basis);
  return notes;
}

const textEntry = (text) => text && [{ source: own.key, lang: "und", text }];

function addLaunch({ contribution, issue, sets }) {
  const { fields, observed } = contribution;
  const { description, access, landing, position, wind, ...rest } = fields;
  const record = own.recordOf(
    withoutEmpty({
      id: String(issue),
      kind: "takeoff",
      ...rest,
      ...position,
      wind: withoutEmpty(wind ?? {}),
      landings: landing && [withoutEmpty(landing)],
      texts: withoutEmpty({ description: textEntry(description), access: textEntry(access) }),
      observed,
      issue,
    }),
  );
  const errors = own.checkRecord(record);
  if (errors.length > 0) throw new Error(`The record is not valid: ${errors.join("; ")}`);
  return {
    files: new Map([[`sources/${own.folder}/sites/${own.fileOf(record)}`, formatJson([record])]]),
    title: `Add a launch from issue ${issue}`,
    lines: Object.entries({ ...record, reason: contribution.basis }).map(([name, value]) => `${name}: ${valueText(value)}`),
    places: [["Position", record]],
    near: nearLaunches(sets, record),
  };
}

/** The launches of the combined sets as `{ site }`, and those of the sources that are in none as `{ site, set }`. */
function publishedLaunches(sets) {
  const combined = sets.filter((set) => set.kind === "combined").flatMap((set) => set.sites);
  const members = new Set(combined.flatMap((site) => site.members));
  const others = sets.filter((set) => set.kind === "source").flatMap((set) => set.sites.map((site) => ({ site, set })));
  return [...combined.map((site) => ({ site })), ...others.filter(({ site }) => !members.has(site.id))];
}

/** The launches close to a place, without the one that has the id. */
function nearLaunches(sets, place, id) {
  return publishedLaunches(sets)
    .map(({ site, set }) => ({ site, set, distance: distanceOf(site, place) }))
    .filter(({ site, distance }) => distance <= NEAR_METRES && site.id !== id)
    .sort((a, b) => a.distance - b.distance);
}

/** The new value of a field for one record, in the common model; undefined when it cannot be made. */
function correctedValue(name, value, site) {
  if (name === "description" || name === "access") return textEntry(value);
  if (name === "wind") {
    const bad = (site.wind?.bad ?? []).filter((direction) => !value.good.includes(direction) && !value.possible.includes(direction));
    return withoutEmpty({ ...value, bad });
  }
  if (name !== "landing") return value;
  const [main = {}, ...others] = site.landings ?? [];
  // The altitude of the old place says nothing about a new one.
  const { elevation, ...kept } = main;
  const landing = withoutEmpty({ ...kept, elevation: value.lat === undefined ? elevation : undefined, ...value });
  return landing.lat === undefined ? undefined : [landing, ...others];
}

/**
 * The value of the form for one record. The page fills the text about the landing place with the published one, so an
 * edited text belongs to the source of that one: `origin` is its record. The others get only the new position.
 */
function valueFor(name, value, site, origin) {
  if (name !== "landing" || site === origin) return value;
  const { description, ...position } = value;
  return position;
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

function changeLaunch({ contribution, issue, sources, sets }) {
  const { action, launch: id, fields, observed, basis } = contribution;
  const launch = publishedLaunches(sets).find(({ site }) => site.id === id || site.members?.includes(id))?.site;
  if (!launch) return { problems: ["“Launch” is not the id of a published launch."] };
  const siteIn = (list) => (member) => sources.find(({ key }) => key === sourceOf({ id: member }))[list].find((site) => site.id === member);
  const members = (launch.members ?? [launch.id]).map(siteIn("sites"));
  const originalOf = siteIn("originalSites");
  const origin = { reason: basis, date: observed, issue };
  const result = { places: [["Position", launch]] };
  const head = [`${launch.id}: ${valueText(launch.name)}`, `records: ${members.map((site) => site.id).join(", ")}`];

  if (action === "gone") {
    const changes = members.map((site) => ({ entry: { id: site.id, gone: true, ...origin }, isNeeded: true }));
    const lines = [...head, `reason: ${valueText(basis)}`, `observed: ${observed}`];
    result.near = nearLaunches(sets, launch, launch.id);
    result.nearIntro = "They stay published. Each one that is gone needs a report of its own";
    return { ...result, files: correctionFiles(changes, sources), title: `Remove a launch that is gone, from issue ${issue}`, lines };
  }

  const changes = [];
  const lines = [...head];
  for (const [name, value] of Object.entries(fields)) {
    const field = CORRECTION_FIELDS[name] ?? name;
    // Every record that has the field, else the first one gets it.
    const holders = members.filter((site) => valueOf(site, field) !== undefined);
    const receivers = holders.length > 0 ? holders : members.slice(0, 1);
    const shown = launch.from?.[field] ?? launch.from?.["*"];
    const source = receivers.find((site) => sourceOf(site) === shown) ?? receivers[0];
    for (const site of receivers) {
      const corrected = correctedValue(name, valueFor(name, value, site, source), site);
      if (corrected === undefined) return { problems: [`“${labelOf("landing-position")}” is missing.`] };
      const published = valueOf(site, field);
      if (isDeepStrictEqual(published, corrected)) continue;
      const was = valueOf(originalOf(site.id), field) ?? null;
      const entry = { id: site.id, field, was, value: corrected, ...origin };
      changes.push({ entry, isNeeded: !isDeepStrictEqual(was, corrected) });
      lines.push("", `${site.id} ${field}`, `  was: ${valueText(published)}`, `  new: ${valueText(corrected)}`);
    }
  }
  if (changes.length === 0) return { problems: ["The published launch has these values already."] };
  if (fields.position) {
    const moved = withValue(launch, "position", fields.position);
    lines.push("", `moved by ${Math.round(distanceOf(launch, moved))} m`);
    result.places = [["Old position", launch], ["New position", moved]];
    result.near = nearLaunches(sets, moved, launch.id);
  }
  lines.push("", `reason: ${valueText(basis)}`, `observed: ${observed}`);
  return { ...result, files: correctionFiles(changes, sources), title: `Correct a launch from issue ${issue}`, lines };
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

function nearText(near, intro = "Perhaps one of them is the same launch") {
  if (near.length === 0) return `No other published launch is within ${NEAR_METRES} m.`;
  const lines = near.map(
    ({ site, set, distance }) => `${Math.round(distance)} m  ${site.id}  ${valueText(site.name)}${set ? `  (set ${set.id}: ${set.title})` : ""}`,
  );
  return `**Other published launches within ${NEAR_METRES} m.** ${intro}.\n\n${displayText(lines)}`;
}

function summaryOf({ issue, lines, places, near, nearIntro, notes }) {
  const parts = [
    `Closes #${issue}`,
    displayText(lines),
    places.map(([label, place]) => `- ${label}: ${mapLinks(place)}`).join("\n"),
    ...(near ? [nearText(near, nearIntro)] : []),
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
  const plan = (contribution.action === "add" ? addLaunch : changeLaunch)({ contribution, issue, sets, sources: input.sources });
  if (plan.problems) return plan;
  return { problems: [], files: plan.files, title: plan.title, summary: summaryOf({ issue, notes, ...plan }), notes };
}
