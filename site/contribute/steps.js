// The way of a contribution: what is pressed before the sign-in, which page of the form comes next, which of the steps it belongs
// to, and what the account shows. Nothing here touches the page. Tests: test/steps.test.mjs.
//
// A part is `list`, `check` or `send`, the name of a topic of changes.js, BASICS, the first questions about a new place, or RING, the
// ring on the map for a new landing place of the launch.

import { topicsFor } from "./changes.js";
import { ACTIONS, isLandingId, KINDS, readId } from "./form.js";

export const BASICS = "basics";
export const RING = "landing-point";
/** What follows the first questions about a new launch. */
const AFTER_FIRST = { [BASICS]: "wind", wind: "place-landings" };
const BASIC_TOPICS = ["site-name", "other-name", "sports"];

/** The topics that a part asks for. */
export const topicsIn = (part) => (part === BASICS ? BASIC_TOPICS : ["list", "check", "send", RING].includes(part) ? [] : [part]);

/** The first part of a form. Whoever reports that a place is gone has nothing to choose from the list. */
export const firstPart = (action) => ({ add: BASICS, correct: "list", gone: "check" })[action];

/** The part after a press of the main button; undefined when that goes back to where the part was opened. `isFirst`: it was not opened from the list. */
export function nextPart({ part, isFirst }, kind) {
  if (isFirst) return (kind === "launch" && AFTER_FIRST[part]) || "list";
  return { list: "check", check: "send" }[part];
}

const isPlace = (place) => Math.abs(place?.lat) <= 90 && Math.abs(place?.lon) <= 180;

/**
 * What somebody has pressed before they had to sign in, as the storage of the browser or an address gives it; undefined when it is
 * no such thing. It is `{ action, kind, lat, lon }` with the `id` of a published place, the `part` to open, `draftId` of a draft, and
 * for a new place `name` and `isLanding`. With `isRing` the ring asks where the place is: `view` is then the map, and `kind` is open; with
 * `isAnew` its position is that of a place of OpenStreetMap, which the ring keeps away from.
 */
export function readPressed(value) {
  const { action, kind, id, lat, lon, part, draftId, name = "", isLanding = false, isRing = false, isAnew = false, view } = value ?? {};
  if (typeof name !== "string") return undefined;
  if (isRing) {
    if (action !== "add" || !(isPlace(view) && Number.isFinite(view.zoom)) || (lat !== undefined && !isPlace({ lat, lon }))) return undefined;
    return { action, isRing: true, lat, lon, view, name, isLanding: Boolean(isLanding), isAnew: Boolean(isAnew) };
  }
  if (!Object.hasOwn(ACTIONS, action ?? "") || !Object.hasOwn(KINDS, kind ?? "") || !isPlace({ lat, lon })) return undefined;
  const isPublished = typeof id === "string" && readId(id) !== undefined && isLandingId(id) === (kind === "landing");
  if (action === "add" ? id !== undefined : !isPublished) return undefined;
  return {
    action, kind, id, lat, lon, name, isLanding: Boolean(isLanding),
    ...((part === "send" || topicsFor(kind).includes(part)) && { part }), ...(typeof draftId === "string" && { draftId }),
  };
}

/**
 * What was pressed, for a link that is opened elsewhere: only the action, of which the wind is one, and the id of the place. Where a
 * new place is stays in this browser.
 */
export const linkOf = ({ action, id, part }) => new URLSearchParams({ ask: part === "wind" ? "wind" : action, ...(id && { place: id }) }).toString();
/** The same, read from the query of an address; `view` is the map as it is shown there. It says no name: that is shown when the place is found. */
export function askOfLink(query, view) {
  const word = query.get("ask");
  const id = query.get("place") ?? undefined;
  if (word === "add") return readPressed({ action: word, isRing: true, view });
  const kind = id && isLandingId(id) ? "landing" : "launch";
  return readPressed({ action: word === "wind" ? "correct" : word, kind, id, lat: view.lat, lon: view.lon, part: word });
}

/** The part with which a form comes back. What the browser has not kept is said before the last step, which could send without it. */
export const partToRestore = (part, lacksContact) => (part === "send" && lacksContact ? "check" : part);

/** Where the button Back leads from a part that is `depth` entries after the first: to the `part` before, to `leave` the form, or `stay`. */
export const wayBack = (depth = 0, isLost = () => false) => (depth > 0 ? "part" : isLost() ? "stay" : "leave");

/** Whether the marker of a topic can be moved in a part. */
export const isPlacedIn = (topic, part) => topic === part;

/** The steps as `[name, state]`; the state is `done`, `now` or `later`. With `hasSignIn` the person had to sign in on this way. */
export function stepsOf(action, part, { isSent = false, hasSignIn = false } = {}) {
  const form = action === "gone" ? ["check", "send"] : ["change", "check", "send"];
  const names = hasSignIn ? ["sign-in", ...form] : form;
  const now = isSent ? names.length : names.indexOf(names.includes(part) ? part : form[0]);
  return names.map((name, index) => [name, index < now ? "done" : index === now ? "now" : "later"]);
}

/**
 * What the sign-in or the last step asks for: `wait` until it is known who is signed in, `choose` a way to sign in, `mail` or `link` to open
 * the e-mail, `agree` to the licence, `ready` to send, `sending`, `sent`.
 */
export function sendState({ isSent, isSending, isLoading, isWaiting, isSignedIn, hasAgreed, hasLink }) {
  if (isSent) return "sent";
  if (isSending) return "sending";
  if (isWaiting) return "mail";
  if (isSignedIn) return hasAgreed ? "ready" : "agree";
  if (hasLink) return "link";
  return isLoading ? "wait" : "choose";
}
