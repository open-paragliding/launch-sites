// The translations whose original has changed. A translation is found by the id of the exact words of its text, so it ends with
// them. For those that are worth a repair this keeps what they were made from:
//
//   translations/<lang>/outdated.json   "<old id>": { "lang", "text", "places": ["pge:12 rules"], "by": "person" or "machine" }
//
// It is written in the moment in which the text changes, by the step that knows the data before and after it: recordOutdated. The
// translation itself stays where it is, in the file of a person, of a source or of a contribution: so it is stored once, it
// counts again when the source takes its change back, and who takes it out of its file takes it out here too. The file is one for
// each language, because a contribution is for the texts of all sources, and apart from the big ones, which stay as they are.
//
// A record counts while its text is gone and its translation is there; that of a machine only as long as a text in the same
// place and topic waits for a translation, or for its language before: a changed text of ParaglidingEarth has none at first. That of a person stays, also when a machine has translated the new text, until the
// translation is bound to another text or taken out by hand. One that does not count any more is ignored everywhere, and the next step that writes the
// file leaves it out: so somebody who delivers translations need not change this file. Nothing of it is published.

import { rm } from "node:fs/promises";
import path from "node:path";

import { isSameLanguage, UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { withoutHiddenPersonalData } from "../site/contribute/personal-data.js";
import { displayText, shortLine } from "./contribution.mjs";
import { wordsOf } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";
import { readSources } from "./pipeline.mjs";
import { addEntries, idInLanguage, readTextFiles, writeEntries } from "./text-files.mjs";
import { hasOtherContact } from "./translation-texts.mjs";
import { assertLanguage, chooseTranslations, languageFolders, latestByPerson, machineFiles, outdatedFile, peopleFiles, readLanguage } from "./translations.mjs";

/** The name of the file for src/text-files.mjs, which has it in the place of a source. */
const FILE = { key: "outdated" };
const readRecords = async (root, lang) => (await readTextFiles(root, outdatedFile(lang), [FILE])).get(FILE.key);

const byOf = ({ isByPerson }) => (isByPerson ? "person" : "machine");

async function writeRecords(root, lang, entries) {
  const records = entries.filter(({ record }) => record).map(({ id, record, translation }) => [id, { ...record, by: byOf(translation) }]);
  if (records.length > 0) await writeEntries(root, outdatedFile(lang), FILE, Object.fromEntries(records));
  else await rm(path.join(root, outdatedFile(lang).folder, outdatedFile(lang).only), { force: true });
}

/** All texts of the sources: `byId` as `{ id, lang, text, places }`, and the same ones in `byPlace`, by "<id of the place> <topic>". */
function textsOf({ sources }) {
  const byId = new Map();
  const byPlace = new Map();
  for (const site of sources.flatMap(({ launches, landings }) => [...launches, ...landings])) {
    for (const [topic, entries] of Object.entries(site.texts ?? {})) {
      const place = `${site.id} ${topic}`;
      for (const { lang, text } of entries) {
        const id = idInLanguage({ lang, text });
        if (!byId.has(id)) byId.set(id, { id, lang, text, places: new Set() });
        byId.get(id).places.add(place);
        byPlace.set(place, (byPlace.get(place) ?? new Set()).add(byId.get(id)));
      }
    }
  }
  return { byId, byPlace };
}

/** A translation whose text can be gone, as `{ text, isByPerson, date, issue }`. */
function translationOf({ machine, people, contributed }, id) {
  const byPerson = latestByPerson(people, id);
  if (byPerson) return { ...byPerson, isByPerson: true };
  const text = [...machine.values(), ...contributed.map(({ content }) => content.translations)].find((entries) => entries[id] !== undefined)?.[id];
  return text === undefined ? undefined : { text, isByPerson: false };
}

/** The sets of the sources: they have all texts that a machine can want. */
const setsOf = ({ sources }) => sources.map(({ key, launches, landings }) => ({ id: key, launches, landings }));

/** The pairs of letters that stand side by side, with their number. */
function pairsOf(text) {
  const letters = [...wordsOf(text).toLowerCase()];
  const pairs = new Map();
  for (const [index, letter] of letters.entries()) {
    const pair = letter + (letters[index + 1] ?? "");
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
  }
  return { pairs, count: letters.length };
}
/** From 0 to 1: the share of the pairs of letters that two texts have in common. */
function similarity(a, b) {
  const [one, other] = [pairsOf(a), pairsOf(b)];
  const common = [...one.pairs].reduce((sum, [pair, count]) => sum + Math.min(count, other.pairs.get(pair) ?? 0), 0);
  return (2 * common) / (one.count + other.count);
}

/**
 * The outdated translations into a language that count, those by people first: `{ id, record, translation, now }`. `now` are the texts that can have
 * taken the place of the old one, the most similar first: those in the same places and topics without a translation, for one by a
 * person without one by a person. `record` is missing for a translation by a person that nobody has recorded. `stored` is that of
 * readLanguage.
 */
function outdatedOf(lang, { input, texts, stored, records }) {
  const { wanted, choose } = chooseTranslations(setsOf(input), lang, stored);
  const open = new Set(wanted.filter((text) => !choose(text)).map(({ id }) => id));
  const ids = new Set([...Object.keys(records), ...[...stored.people.values()].flatMap((entries) => Object.keys(entries))]);
  const found = [...ids].filter((id) => !texts.byId.has(id)).flatMap((id) => {
    const translation = translationOf(stored, id);
    const record = records[id];
    if (!translation || (!record && !translation.isByPerson)) return [];
    const isWaiting = (text) => (translation.isByPerson ? !isSameLanguage(text.lang, lang) : open.has(text.id) || text.lang === UNKNOWN_LANGUAGE) && !latestByPerson(stored.people, text.id);
    const now = [...new Set((record?.places ?? []).flatMap((place) => [...(texts.byPlace.get(place) ?? [])]))].filter(isWaiting)
      .map((text) => ({ id: text.id, lang: text.lang, text: text.text, isOpen: open.has(text.id), similarity: similarity(record.text, text.text) }))
      .sort((a, b) => b.similarity - a.similarity);
    return translation.isByPerson || now.length > 0 ? [{ id, record, translation, now }] : [];
  });
  return found.sort((a, b) => b.translation.isByPerson - a.translation.isByPerson || (a.id < b.id ? -1 : 1));
}

/** The same for the stored files. `input` is what readSources gives, `stored` what readLanguage gives. */
export async function readOutdated(root, lang, input, stored) {
  const records = await readRecords(root, lang);
  if ([records, ...stored.people.values()].every((entries) => Object.keys(entries).length === 0)) return [];
  return outdatedOf(lang, { input, stored, texts: textsOf(input), records });
}

/**
 * For a machine: the outdated translation that is the best start for a new text, as `{ lang, text, translation, by }` by the id of the new text: one
 * by a person before those by machines, then the one with the most similar original.
 */
export function formerOf(outdated) {
  const best = new Map();
  for (const { record, translation, now } of outdated) {
    for (const { id, isOpen, similarity: common } of now) {
      const value = common + (translation.isByPerson ? 2 : 0);
      if (isOpen && !(best.get(id)?.value >= value)) best.set(id, { value, was: { lang: record.lang, text: record.text, translation: translation.text, by: byOf(translation) } });
    }
  }
  return new Map([...best].map(([id, { was }]) => [id, was]));
}

/** Leaves out the records that do not count any more, after a step that has changed translations. */
export async function tidyOutdated(root, lang, input) {
  if (Object.keys(await readRecords(root, lang)).length === 0) return;
  await writeRecords(root, lang, await readOutdated(root, lang, input, await readLanguage(root, lang, input.sources)));
}

/**
 * Records the translations whose text a step has changed. `before` and `after` are what readSources gives. Returns those that
 * are new as `{ lang, outdated }` for each language that has some. A language without a lost text keeps its file as it is.
 */
export async function recordOutdated(root, before, after) {
  const [old, now] = [before, after].map(textsOf);
  const gone = [...old.byId.values()].filter(({ id }) => !now.byId.has(id));
  const changes = [];
  for (const lang of gone.length > 0 ? await languageFolders(root) : []) {
    const stored = await readLanguage(root, lang, after.sources);
    const lost = gone.filter(({ id }) => translationOf(stored, id));
    if (lost.length === 0) continue;
    // One that was renewed since counts again with the next new text, if it is not left out before.
    const known = outdatedOf(lang, { input: before, texts: old, stored, records: await readRecords(root, lang) });
    const added = lost.map(({ id, lang: from, text, places }) => [id, { lang: from, text: withoutHiddenPersonalData(text, isOfOrganisation), places: [...places] }]);
    const records = Object.fromEntries([...known.filter(({ record }) => record).map(({ id, record }) => [id, record]), ...added]);
    const outdated = outdatedOf(lang, { input: after, texts: now, stored, records });
    await writeRecords(root, lang, outdated);
    const isNew = new Set(added.map(([id]) => id));
    const found = outdated.filter(({ id }) => isNew.has(id));
    if (found.length > 0) changes.push({ lang, outdated: found });
  }
  return changes;
}

const entryText = ({ lang, text }) => `(${lang}) ${text}`;
/** An outdated translation as lines; `nowCount` limits the new texts. */
function linesOf({ id, record, translation: { text, isByPerson, date, issue }, now }, nowCount = Infinity) {
  return [
    `${id}  ${isByPerson ? `by a person, ${date}, issue ${issue}` : "by a machine"}  ${record ? record.places.join(", ") : ""}`.trim(),
    `was: ${record ? entryText(record) : "not recorded, see the history of the files"}`,
    ...now.slice(0, nowCount).map((it) => `now ${it.id}: ${entryText(it)}`),
    ...(now.length === 0 ? [record ? "now: gone, no text waits there" : "now: not known"] : []),
    `translation: ${text}`,
  ];
}
const countsOf = (outdated) => {
  const people = outdated.filter(({ translation }) => translation.isByPerson).length;
  return `${people} by people and ${outdated.length - people} by machines`;
};

/** The lines of the command that lists them. */
export const outdatedLines = (outdated, lang) =>
  [...outdated.map((entry) => `${linesOf(entry).join("\n")}\n`), `Outdated translations into ${lang}: ${countsOf(outdated)}`];

const MAX_NOTE = 20_000;
const MAX_LINE = 500;

/**
 * For the description of a pull request: how many translations a change has made outdated, and those of people. Empty without one. `room`
 * is how long it may be.
 */
export function outdatedNote(changes, room = MAX_NOTE) {
  if (changes.length === 0) return "";
  const head = `Translations that this makes outdated: ${changes.map(({ lang, outdated }) => `${countsOf(outdated)} into ${lang}`).join("; ")}.`;
  const people = changes.flatMap(({ lang, outdated }) => outdated.filter(({ translation }) => translation.isByPerson).map((entry) => ({ lang, entry })));
  const noteWith = (count) => {
    const lines = people.slice(0, count).flatMap(({ lang, entry }) => ["", `into ${lang}`, ...linesOf(entry, 1).map((line) => shortLine(line, MAX_LINE))]).slice(1);
    const left = people.length - count;
    return [
      head,
      ...(lines.length > 0 ? [`**By people.** They are not published until somebody binds or renews them, see docs/translating.md.\n\n${displayText(lines)}`] : []),
      ...(left > 0 ? [`${left} ${count > 0 ? "more " : ""}by people: \`node src/update-translations.mjs outdated <lang>\` lists them.`] : []),
    ].join("\n\n");
  };
  let count = Math.min(people.length, 50);
  while (count > 0 && noteWith(count).length > Math.min(room, MAX_NOTE)) count -= 1;
  return noteWith(count);
}

/** Records them for a step that nothing may stop, and gives the text for its pull request. Without the data of before or after there is none to compare. */
export async function noteOutdated(root, before, after, room) {
  try {
    return outdatedNote(await recordOutdated(root, before, after), room);
  } catch {
    return "The translations that this makes outdated could not be recorded.";
  }
}

/** Binds a translation to another text, for which it is right as it is. That of a person moves, that of a machine is added for the new text. */
export async function keepTranslation(root, lang, oldId, newId) {
  assertLanguage(lang);
  const input = await readSources(root);
  const { sources } = input;
  const { byId } = textsOf(input);
  const stored = await readLanguage(root, lang, sources);
  const translation = translationOf(stored, oldId);
  const text = byId.get(newId);
  const refuse = (reason) => {
    throw new Error(`Nothing is written: ${reason}`);
  };
  if (!translation) refuse(`there is no translation into ${lang} for ${oldId}`);
  if (byId.has(oldId)) refuse(`the text ${oldId} is still there`);
  if (!text || isSameLanguage(text.lang, lang)) refuse(`there is no text ${newId} to translate into ${lang}`);
  if (latestByPerson(stored.people, newId)) refuse(`${newId} has a translation by a person`);
  if (hasOtherContact(translation.text, text.text)) refuse("the translation has a contact that the new text does not have");
  if (translation.isByPerson) {
    for (const [key, { [oldId]: entry, ...others }] of stored.people) if (entry) await writeEntries(root, peopleFiles(lang), { key }, { ...others, [newId]: entry });
  } else {
    const { wanted } = chooseTranslations(setsOf(input), lang, stored);
    if (!wanted.some(({ id }) => id === newId)) refuse(`${newId} needs no translation by a machine`);
    await addEntries(root, machineFiles(lang), { sources, wanted, stored: stored.machine }, new Map([[newId, translation.text]]));
  }
  await tidyOutdated(root, lang, input);
  return translation;
}

/** What `npm run check` says: `errors` for translations of people that nobody would hear of, and the number of those by machines. */
export async function checkOutdated(root, lang, input) {
  const outdated = await readOutdated(root, lang, input, await readLanguage(root, lang, input.sources));
  const errors = outdated.filter(({ record }) => !record).map(
    ({ id }) => `${lang}: ${id} by a person has no original any more, and it is not recorded which one it had. ` +
      "Run `node src/update-translations.mjs record <folder>` with a checkout from before the change, or take the translation out",
  );
  return { errors, machineCount: outdated.filter(({ translation }) => !translation.isByPerson).length };
}
