// The translations whose original has changed. A translation is found by the id of the exact words of its text, so it ends with
// them. For those that are worth a repair this keeps what they were made from:
//
//   translations/<lang>/outdated/<writer>.json   "<old id>": { "lang", "text", "places": ["pge:12 rules"], "by": "person" or "machine" }
//                                                         and "isPrivate": true for one that is not published
//
// It is written in the moment in which the text changes, by the step that knows the data before and after it: recordOutdated. Each
// writer has a file of its own, so that no two open pull requests conflict: an import that of its source, a contribution that of its
// issue, and who repairs by hand `repair`. All are read together.
//
// A contribution that corrects a translation brings the record of its text with it, marked "isInAdvance": true, see
// translation-contribution.mjs: an import can change the text before the merge. Such a record only keeps the translation for a repair. It is
// never published; what a step records that has seen the change counts instead.
//
// The translation itself stays where it is, in the file of a person, of a source or of a contribution: so it is stored once, it counts
// again when the source takes its change back, and who takes it out of its file takes it out here too.
//
// A record counts while its text is gone and its translation is there; that of a machine only as long as a text in the same
// place and topic waits for a translation, or for its language before: a changed text of ParaglidingEarth has none at first. That of a
// person stays, also when a machine has translated the new text, until the translation is bound to another text or taken out by hand.
// One that does not count is ignored everywhere. Only recordOutdated leaves it out, when it writes.
//
// formerTranslations gives what is published of them, marked as outdated. What was taken out of a text can be a name or a contact, which
// must not come back with the former text. So where a step takes out a text, or only something of it, the records of its place and topic
// become private, for good: a later text there does not show any more what it was. They still serve the repair. A step marks a record of
// another writer by a copy in its own file, and the mark in one file is enough. So private ones stay in the file also when they do not count.

import { rm } from "node:fs/promises";
import path from "node:path";

import { isSameLanguage, UNKNOWN_LANGUAGE } from "../site/contribute/form.js";
import { withoutHiddenPersonalData } from "../site/contribute/personal-data.js";
import { displayText, shortLine } from "./contribution.mjs";
import { applyLanguages } from "./languages.mjs";
import { sourceOf, wordsOf } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";
import { readSources } from "./pipeline.mjs";
import { idInLanguage, textFile, writeEntries } from "./text-files.mjs";
import { hasOtherContact } from "./translation-texts.mjs";
import { assertLanguage, chooseTranslations, joinedRecords, languageFolders, latestByPerson, outdatedFiles, peopleFiles, readLanguage, readOutdatedFiles } from "./translations.mjs";

/** The file of changes that are neither an import nor a contribution. */
export const REPAIR = "repair";
const isIssue = (writer) => /^\d+$/u.test(writer);
const byOf = ({ isByPerson }) => (isByPerson ? "person" : "machine");

/** Writes a file without the records that do not count. An empty one goes. */
async function writeRecords(root, lang, writer, records) {
  if (Object.keys(records).length > 0) await writeEntries(root, outdatedFiles(lang), { key: writer }, records);
  else await rm(path.join(root, textFile(outdatedFiles(lang), writer)), { force: true });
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

const peopleIds = ({ people }) => [...people.values()].flatMap((entries) => Object.keys(entries));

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

/** The text that has most likely taken the place of an old one in a place and topic, with its `similarity`; undefined when there is none. */
const successorOf = ({ text: old }, texts = []) =>
  [...texts].map((text) => ({ ...text, similarity: similarity(old, text.text) })).sort((a, b) => b.similarity - a.similarity || (a.id < b.id ? -1 : 1))[0];

const NOTE = /\[[a-z -]+ removed[^\]]*\]/gu;
/** Whether a new text is the old one without something, or has more notes about something private. */
function isCut(old, text) {
  const [were, are] = [old, text].map((it) => it.replace(NOTE, " ").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  let found = 0;
  for (const word of were) if (word === are[found]) found += 1;
  return (text.match(NOTE) ?? []).length > (old.match(NOTE) ?? []).length || (found === are.length && were.length > are.length);
}
/**
 * From here on a new text counts as another version of the old one: “Interdit par vent d'ouest.” and “… d'est.” have 0.92, “No landing in
 * June.” and “Landing forbidden from May to July.” 0.44. Texts about different places are nearly always below it.
 */
const MIN_SIMILARITY = 0.7;

/**
 * The places and topics, of those that some texts have left, where the text was taken out, as a whole or in part: no other version of it
 * has come. `before` has the texts before the change: one that was there already is no new version.
 */
const cutPlaces = (gone, now, before) => gone.flatMap((old) => [...old.places].filter((place) => {
  const next = successorOf(old, [...(now.byPlace.get(place) ?? [])].filter(({ id }) => ![...(before?.byPlace.get(place) ?? [])].some((text) => text.id === id)));
  return !(next?.similarity >= MIN_SIMILARITY) || isCut(old.text, next.text);
}));

/**
 * What is published of the outdated translations into a language: for each source the entries of docs/v2/format.md by the id of the new
 * text. Each old text leads in each of its places to the most similar one there, if that has no translation. Of several for
 * one text that by a person counts, then the most similar.
 *
 * @param sets the sets of makeSets
 * @param stored the translations of the language, as in readTranslations
 * @param choice what chooseTranslations gives for them
 */
export function formerTranslations(sets, lang, stored, { wanted, choose }) {
  const records = Object.entries(stored.outdated ?? {}).filter(([, { isPrivate, isInAdvance }]) => !isPrivate && !isInAdvance);
  if (records.length === 0) return new Map();
  const { byId, byPlace } = textsOf({ sources: sets.filter(({ kind }) => kind === "source") });
  const forMachine = new Set(wanted.map(({ id }) => id));
  const isWaiting = (text, { isByPerson }) => !isSameLanguage(text.lang, lang) && !choose(text) && (isByPerson || forMachine.has(text.id) || text.lang === UNKNOWN_LANGUAGE);
  const found = records.flatMap(([id, record]) => {
    const translation = byId.has(id) ? undefined : translationOf(stored, id);
    // What a machine gave back as it was has never been published.
    if (!translation || (!translation.isByPerson && wordsOf(translation.text) === wordsOf(record.text))) return [];
    return record.places.flatMap((place) => {
      const next = successorOf(record, byPlace.get(place));
      return next?.similarity >= MIN_SIMILARITY && !isCut(record.text, next.text) && isWaiting(next, translation) ? [{ id, record, translation, next, source: sourceOf({ id: place }) }] : [];
    });
  });
  found.sort((a, b) => b.translation.isByPerson - a.translation.isByPerson || b.next.similarity - a.next.similarity || (a.id < b.id ? -1 : 1));
  const former = new Map();
  for (const { record, translation, next, source } of found) {
    const entries = former.get(source) ?? new Map();
    if (!entries.has(next.id)) entries.set(next.id, { text: translation.text, original: record.text, ...(record.lang !== next.lang && { originalLang: record.lang }), by: byOf(translation) });
    former.set(source, entries);
  }
  return former;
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
  const ids = new Set([...Object.keys(records), ...peopleIds(stored)]);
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
  const records = joinedRecords(await readOutdatedFiles(root, lang));
  if (Object.keys(records).length + peopleIds(stored).length === 0) return [];
  return outdatedOf(lang, { input, stored, texts: textsOf(input), records });
}

/**
 * For a machine: the outdated translation that is the best start for a new text, as `{ lang, text, translation, by }` by the id of the new text: one
 * by a person for the most similar of its new texts, then the one with the most similar original.
 */
export function formerOf(outdated) {
  const best = new Map();
  for (const { record, translation, now } of outdated) {
    for (const [index, { id, isOpen, similarity: common }] of now.entries()) {
      const value = common + (translation.isByPerson && index === 0 ? 2 : 0);
      if (isOpen && !(best.get(id)?.value >= value)) best.set(id, { value, was: { lang: record.lang, text: record.text, translation: translation.text, by: byOf(translation) } });
    }
  }
  return new Map([...best].map(([id, { was }]) => [id, was]));
}

/**
 * The texts before the corrections, of which the source still has the old one where a correction has replaced it. So an import can
 * record a translation by a person that came in while the contribution with the correction was open.
 */
const correctedTexts = ({ sources, languages }) =>
  textsOf({ sources: sources.map(({ originals: { launches, landings } }) => ({ launches: applyLanguages(launches, languages), landings: applyLanguages(landings, languages) })) });

/**
 * Records the translations whose text a step has changed, in the file of `writer`: the key of an imported source, the number of an
 * issue or REPAIR. `before` and `after` are what readSources gives. Returns those that are new as `{ lang, outdated }` for each
 * language that has some. A language without any keeps its files as they are.
 */
export async function recordOutdated(root, writer, before, after) {
  const [old, now] = [before, after].map(textsOf);
  const gone = [...old.byId.values()].filter(({ id }) => !now.byId.has(id));
  // Also a text that is still at another place: where it has left, something can have been taken out.
  const left = [...old.byId.values()].map((text) => ({ ...text, places: [...text.places].filter((place) => !now.byId.get(text.id)?.places.has(place)) }));
  const cut = cutPlaces(left, now, old);
  const changes = [];
  for (const lang of await languageFolders(root)) {
    const stored = await readLanguage(root, lang, after.sources);
    const files = await readOutdatedFiles(root, lang);
    const records = joinedRecords(files);
    const lost = gone.filter(({ id }) => translationOf(stored, id));
    const unrecorded = isIssue(writer) ? [] : peopleIds(stored).filter((id) => !old.byId.has(id) && !now.byId.has(id) && !records[id]);
    const corrected = unrecorded.length > 0 ? unrecorded.flatMap((id) => correctedTexts(after).byId.get(id) ?? []) : [];
    lost.push(...corrected);
    const privatePlaces = new Set([...cut, ...cutPlaces(corrected, now)]);
    const isIn = ({ places }) => [...places].some((place) => privatePlaces.has(place));
    const hidden = Object.keys(records).filter((id) => !records[id].isPrivate && isIn(records[id]));
    if (lost.length + hidden.length === 0) continue;
    const added = Object.fromEntries(lost.map(({ id, lang: from, text, places }) => {
      const cleaned = withoutHiddenPersonalData(text, isOfOrganisation);
      return [id, { lang: from, text: cleaned, places: [...places], isPrivate: cleaned !== text }];
    }));
    // One whose new text was translated since would count again with the next new text. A private one can: its mark has to stay.
    const known = outdatedOf(lang, { input: before, texts: old, stored, records }).filter(({ record }) => record).map(({ id, record }) => [id, record]);
    const outdated = outdatedOf(lang, { input: after, texts: now, stored, records: { ...Object.fromEntries(known), ...added } });
    const counting = new Map(outdated.filter(({ record }) => record).map(({ id, record, translation }) => {
      const { lang: from, text, places, isPrivate, isInAdvance } = record;
      return [id, { lang: from, text, places, by: byOf(translation), ...((isPrivate || isIn(record)) && { isPrivate: true }), ...(isInAdvance && { isInAdvance: true }) }];
    }));
    // One that does not count can still be in the file of another writer, and count again there: it keeps its mark.
    const marked = Object.keys(records).filter((id) => (records[id].isPrivate || hidden.includes(id)) && !now.byId.has(id) && translationOf(stored, id));
    const kept = new Map([...marked.map((id) => [id, { ...records[id], isPrivate: true }]), ...counting]);
    const own = new Set([...Object.keys(files.get(writer) ?? {}), ...Object.keys(added), ...hidden]);
    await writeRecords(root, lang, writer, Object.fromEntries([...kept].filter(([id]) => own.has(id))));
    // No other open pull request changes the file of a contribution that is merged. It goes as a whole, so that two imports can do it.
    for (const [key, entries] of isIssue(writer) ? [] : files) {
      if (isIssue(key) && !Object.keys(entries).some((id) => kept.has(id))) await writeRecords(root, lang, key, {});
    }
    const found = outdated.filter(({ id }) => Object.hasOwn(added, id));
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
      ...(lines.length > 0 ? [`**By people.** They are published only as outdated until somebody binds or renews them, see docs/translating.md.\n\n${displayText(lines)}`] : []),
      ...(left > 0 ? [`${left} ${count > 0 ? "more " : ""}by people: \`node src/update-translations.mjs outdated <lang>\` lists them.`] : []),
    ].join("\n\n");
  };
  let count = Math.min(people.length, 50);
  while (count > 0 && noteWith(count).length > Math.min(room, MAX_NOTE)) count -= 1;
  return noteWith(count);
}

/** For a log that everybody can read: the message of the JSON parser shows a part of the file. */
const logError = (error) => console.error(error instanceof SyntaxError ? "A file is not valid JSON" : error.message);

/** What readSources gives for a step that nothing may stop: undefined when it fails, as the checks of the pull request find that too. */
export const tryReadSources = (root) => readSources(root).catch(logError);

/** Records them for such a step, and gives the text for its pull request, see recordOutdated and outdatedNote. */
export async function noteOutdated(root, writer, before, after, room) {
  try {
    if (!before || !after) throw new Error("Outdated translations: the data before or after the change could not be read");
    return outdatedNote(await recordOutdated(root, writer, before, after), room);
  } catch (error) {
    logError(error);
    return "The translations that this makes outdated could not be recorded.";
  }
}

/** Binds a translation by a person to another text, for which it is right as it is. */
export async function keepTranslation(root, lang, oldId, newId) {
  assertLanguage(lang);
  const input = await readSources(root);
  const { byId } = textsOf(input);
  const { people } = await readLanguage(root, lang, input.sources);
  const translation = latestByPerson(people, oldId);
  const text = byId.get(newId);
  const refuse = (reason) => {
    throw new Error(`Nothing is written: ${reason}`);
  };
  if (byId.has(oldId)) refuse(`the text ${oldId} is still there`);
  if (!translation) refuse(`there is no translation into ${lang} by a person for ${oldId}. For one by a machine take \`add\``);
  if (!text || isSameLanguage(text.lang, lang)) refuse(`there is no text ${newId} to translate into ${lang}`);
  if (latestByPerson(people, newId)) refuse(`${newId} has a translation by a person`);
  if (hasOtherContact(translation.text, text.text)) refuse("the translation has a contact that the new text does not have");
  for (const [key, { [oldId]: entry, ...others }] of people) if (entry) await writeEntries(root, peopleFiles(lang), { key }, { ...others, [newId]: entry });
  return translation;
}

/** What `npm run check` says: `errors` for translations of people that nobody would hear of, and the number of those by machines. */
export async function checkOutdated(root, lang, input) {
  const outdated = await readOutdated(root, lang, input, await readLanguage(root, lang, input.sources));
  const errors = outdated.filter(({ record }) => !record).map(
    ({ id }) => `${lang}: ${id} by a person has no original any more, and it is not recorded which one it had. ` +
      "Run `node src/update-translations.mjs record <folder>` with a checkout of the commit before the text changed, or take the translation out",
  );
  return { errors, machineCount: outdated.filter(({ translation }) => !translation.isByPerson).length };
}
