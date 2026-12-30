// What becomes of the lists of a place, for the page, which shows it before sending, and for the check, which does it.

import { contactKey, levelKey, otherNameKey, radioText } from "./form.js";

/** Tells the entries of a list apart. */
export const LIST_KEYS = { otherNames: otherNameKey, radio: radioText, level: levelKey, contacts: contactKey };

export const isSamePosition = (a, b) => ["lat", "lon"].every((name) => Number(a[name].toFixed(6)) === Number(b[name].toFixed(6)));

/**
 * The new list of each record: without the removed entries, wherever they are, and with the added ones, each in the record
 * that `receiverOf` gives. All other entries stay. `isSame` compares two entries.
 */
export function changedLists(field, { added, removed }, members, { isSame, receiverOf }) {
  return new Map(
    members.map((member) => {
      const kept = (member[field] ?? []).filter((entry) => !removed.some((it) => isSame(entry, it)));
      const isNew = (entry) => receiverOf(entry) === member && !kept.some((it) => isSame(it, entry));
      return [member.id, [...kept, ...added.filter(isNew)]];
    }),
  );
}

/** The lists of a field of LIST_KEYS; `removed` are entries or their keys. What no record has goes to the first one. */
export function entryLists(field, { added, removed }, members) {
  const keyOf = (entry) => (typeof entry === "string" ? entry : LIST_KEYS[field](entry));
  const isSame = (entry, it) => keyOf(entry) === keyOf(it);
  const isRemoved = (entry) => removed.some((it) => isSame(entry, it));
  const isKnown = (entry) => members.some((member) => member[field]?.some((it) => isSame(it, entry) && !isRemoved(it)));
  return changedLists(field, { added: added.filter((entry) => !isKnown(entry)), removed }, members, { isSame, receiverOf: () => members[0] });
}
