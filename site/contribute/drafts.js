// The forms that a person has not finished, only on the device; also for the way through the link of an e-mail. Nothing here
// is needed: without the storage of the browser, or when it is full, the form works as well. A draft has no contact data:
// contribute.js leaves the fields of the contact out, and what the check removes from texts is removed here too. A contact that
// is published in the text that the person edits stays.

import { ACTIONS, cleanValues, isChannel, isLandingId, isLevelValue, KINDS, readId, readTag, readTextId, readTranslationKey } from "./form.js";
import { hasHiddenPersonalData, withoutHiddenPersonalData } from "./personal-data.js";
import { readPosition } from "./positions.js";

const STORED = "launch-sites-drafts";
const MAX_DRAFTS = 5;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
/** Another version of the page can have written it. Its action, kind and place have to fit together. */
const isDraft = (draft) =>
  isObject(draft) && ["id", "title"].every((name) => typeof draft[name] === "string") && Number.isFinite(draft.time) &&
  Object.hasOwn(ACTIONS, draft.action) && Object.hasOwn(KINDS, draft.kind) &&
  (draft.action === "add"
    ? draft.site === undefined
    : typeof draft.site === "string" && readId(draft.site) !== undefined && isLandingId(draft.site) === (draft.kind === "landing")) &&
  Number.isFinite(draft.place?.lat) && Number.isFinite(draft.place?.lon) &&
  // For a translation: the id of its text, its language, and the key of the published one that the person has begun with.
  (draft.action !== "translate" || [[draft.text, readTextId], [draft.into, readTag], [draft.key, readTranslationKey]].every(([value, read]) => typeof value === "string" && read(value) !== undefined)) &&
  isObject(draft.changes) && Object.values(draft.changes).every((value) => typeof value === "string");

/** The drafts, the newest first. */
export function readDrafts(now = Date.now()) {
  let drafts = [];
  try {
    drafts = JSON.parse(localStorage.getItem(STORED));
  } catch {
    // Then there is nothing.
  }
  return (Array.isArray(drafts) ? drafts : []).filter((draft) => isDraft(draft) && now - draft.time < KEEP_MS);
}

function store(drafts) {
  try {
    if (drafts.length > 0) localStorage.setItem(STORED, JSON.stringify(drafts.slice(0, MAX_DRAFTS)));
    else localStorage.removeItem(STORED);
  } catch {
    // Then what is stored stays as it is.
  }
}

/** The fields in which contact data is refused, not removed, with the check of what they can have. Anything else is not kept. */
const isPrivate = hasHiddenPersonalData;
const STRICT_FIELDS = [
  [/^(?:text position|parking \d+)$/u, readPosition],
  [/^text radio-channel$/u, (value) => isChannel(value) && !isPrivate(value)],
  [/^text level-(?:name|value)$/u, (value) => isLevelValue(value) && !isPrivate(value)],
  [/^text altitude$/u, (value) => /^-?\d{1,4}$/u.test(value)],
];
/** The changes of a form as they may be kept: without contact data. */
const keptChanges = (changes, isPublicIn) =>
  Object.entries(changes).flatMap(([name, value]) => {
    const [, isPossible] = STRICT_FIELDS.find(([pattern]) => pattern.test(name)) ?? [];
    const id = name.replace(/^text /u, "");
    // The same text as the page asks about and sends.
    if (value === "" || !isPossible) return [[name, withoutHiddenPersonalData(cleanValues({ [id]: value })[id] ?? value, isPublicIn(id))]];
    // As the form reads it: spaces around it do not count.
    return isPossible(value.replace(/\s+/gu, " ").trim()) ? [[name, value]] : [];
  });

/**
 * Keeps the changes of a form under its id; without changes nothing is kept. `site` is the id of the published place, `place`
 * the position where the form was opened, and `isPublicIn` as `publicTests` gives it.
 */
export function saveDraft({ changes, title, isPublicIn = () => undefined, ...draft }, now = Date.now()) {
  const others = readDrafts(now).filter(({ id }) => id !== draft.id);
  const kept = Object.fromEntries(keptChanges(changes, isPublicIn));
  const own = { ...draft, title: withoutHiddenPersonalData(title), time: now, changes: kept };
  store(Object.keys(kept).length === 0 ? others : [own, ...others]);
}

/** Gives a draft the id of the form that goes on with it, and returns it; undefined when it is not there any more. */
export function takeDraft(from, to) {
  const drafts = readDrafts().map((draft) => (draft.id === from ? { ...draft, id: to } : draft));
  const taken = drafts.find(({ id }) => id === to);
  if (taken) store(drafts);
  return taken;
}

/** The draft is sent or discarded. */
export const endDraft = (draftId) => store(readDrafts().filter(({ id }) => id !== draftId));

/** The drafts, the newest first, for an action at a published place, or at the position of a new one; with `text` and `into` only that for this translation. */
export function draftsFor({ action, kind, site, place, text, into }) {
  const isOfText = (draft) => text === undefined || (draft.text === text && draft.into === into);
  const isHere = (draft) =>
    site
      ? draft.site === site.id || Boolean(site.members?.includes(draft.site))
      : ["lat", "lon"].every((name) => draft.place[name].toFixed(6) === place[name].toFixed(6));
  return readDrafts().filter((draft) => draft.action === action && draft.kind === kind && isHere(draft) && isOfText(draft));
}
export const draftFor = (about) => draftsFor(about)[0];
