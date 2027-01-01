// The form as topics: what a person corrects one at a time, checks and takes back. Nothing here touches the page.
// Tests: test/changes.test.mjs.

import { TRANSLATION } from "./form.js";
import { changedLists, entryLists, isSamePosition } from "./lists.js";

/**
 * In the order of the list. The key is that of the field that asks for it; the names beside it are those of its other fields,
 * and of its entries in the state of the form that contribute.js keeps in a draft, such as "wind N" or "landing pge:landing-1".
 */
const TOPIC_NAMES = {
  "site-name": [], position: [], sports: [], "launch-type": ["launch-by"], wind: ["wind-good", "wind-possible", "wind-bad"],
  "place-status": [], "place-rules": [], "place-landings": ["landing"], "place-description": [], "place-warnings": [], "place-access": [],
  "place-access-by": ["accessBy"], "place-parking": ["parking", "published-parking"],
  "place-contact": ["contact-note", "contact-role", "contact-name", "contact-phone", "contact-email", "contact-url", "contact-consent"],
  "other-name": ["other-name-language", "removed-names", "otherNames"], altitude: [], country: [], "place-official": [],
  "place-surface": ["surface"], "place-amenities": ["amenities"], "place-radio": ["radio", "radio-channel", "radio-use"],
  "pilot-level": ["level", "level-system", "level-name", "level-value"],
};
const ONLY_OF_LAUNCHES = ["launch-type", "wind", "place-landings"];
export const topicsFor = (kind) => Object.keys(TOPIC_NAMES).filter((topic) => kind === "launch" || !ONLY_OF_LAUNCHES.includes(topic));

/** A corrected translation is a contribution of its own, and in no list of topics. */
const topicByName = new Map(Object.entries({ ...TOPIC_NAMES, [TRANSLATION]: [] }).flatMap(([topic, names]) => [topic, ...names].map((name) => [name, topic])));
/** The topic of a field; undefined for what belongs to the whole contribution, such as its date. */
export const topicOfField = (id) => topicByName.get(id);

/** The topics of the values that are sent: they alone say what is changed. */
export const changedTopics = (values) => new Set(Object.keys(values).map(topicOfField).filter(Boolean));

/** The topic of an entry of a draft, such as "text altitude", "box surface grass" or "parking 0". */
export function topicOfEntry(name) {
  const [type, id] = name.split(" ");
  return topicOfField(["text", "box", "edited", "language"].includes(type) ? id : type);
}

/** The changes of a draft without those of one topic. */
export const withoutTopic = (changes, topic) => Object.fromEntries(Object.entries(changes).filter(([name]) => topicOfEntry(name) !== topic));

/**
 * The place as it will be: `fields` are what the check has read, `landings` the ids of all its landing places. Its texts are
 * not changed here.
 */
export function placeAfter(site, fields, landings) {
  const { otherNames, parking, landings: ignored, radio, level, contacts, position, ...simple } = fields;
  const none = { added: [], removed: [] };
  return {
    ...site, ...simple, ...position,
    parking: changedLists("parking", parking ?? none, [site], { isSame: isSamePosition, receiverOf: () => site }).get(site.id),
    landings: landings.map((id) => ({ id })),
    ...Object.fromEntries(Object.entries({ otherNames, radio, level, contacts }).map(([name, change]) => [name, entryLists(name, change ?? none, [site]).get(site.id)])),
  };
}
