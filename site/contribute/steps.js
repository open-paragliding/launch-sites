// The way of a contribution: what is pressed before the sign-in, which page of the form comes next, which of the steps it belongs
// to, and what the account shows. Nothing here touches the page. Tests: test/steps.test.mjs.
//
// A part is `list` or `check`, which ends with sending, the name of a topic of changes.js, BASICS, the first questions about a new place, or RING, the
// ring on the map for a new landing place of the launch, or TRANSLATION, the one question about a translation.

import { placeText, readPlace, readView, viewText } from "./address.js";
import { topicsFor } from "./changes.js";
import { ACTIONS, isLandingId, KINDS, readId, readTag, readTextId, TRANSLATION } from "./form.js";

export const BASICS = "basics";
export const RING = "landing-point";
/** What follows the first questions about a new launch. */
const AFTER_FIRST = { [BASICS]: "wind", wind: "place-landings" };
const BASIC_TOPICS = ["site-name", "other-name", "sports"];

/** The topics that a part asks for. */
export const topicsIn = (part) => (part === BASICS ? BASIC_TOPICS : ["list", "check", RING].includes(part) ? [] : [part]);

/** The first part of a form. Whoever reports that a place is gone has nothing to choose from the list. */
export const firstPart = (action) => ({ add: BASICS, correct: "list", gone: "check", translate: TRANSLATION })[action];

/** The part after a press of the main button; undefined when that goes back to where the part was opened, or sends. `isFirst`: it was not opened from the list. */
export function nextPart({ part, isFirst }, kind) {
  if (part === TRANSLATION && isFirst) return "check";
  if (isFirst) return (kind === "launch" && AFTER_FIRST[part]) || "list";
  return { list: "check" }[part];
}

const isPlace = (place) => Math.abs(place?.lat) <= 90 && Math.abs(place?.lon) <= 180;

/**
 * What somebody has pressed before they had to sign in, as the storage of the browser or an address gives it; undefined when it is
 * no such thing. It is `{ action, kind, lat, lon }` with the `id` of a published place, the `part` to open, `draftId` of a draft, and
 * for a new place `name` and `isLanding`. With `isRing` the ring asks where the place is: `view` is then the map, and `kind` is open; with
 * `isAnew` its position is that of a place of OpenStreetMap, which the ring keeps away from. For a translation `text` is the id of its text and `into` its language.
 */
export function readPressed(value) {
  const { action, kind, id, lat, lon, part: stored, draftId, name = "", isLanding = false, isRing = false, isAnew = false, view, text, into } = value ?? {};
  if (typeof name !== "string") return undefined;
  if (isRing) {
    if (action !== "add" || !(isPlace(view) && Number.isFinite(view.zoom)) || (lat !== undefined && !isPlace({ lat, lon }))) return undefined;
    return { action, isRing: true, lat, lon, view, name, isLanding: Boolean(isLanding), isAnew: Boolean(isAnew) };
  }
  if (!Object.hasOwn(ACTIONS, action ?? "") || !Object.hasOwn(KINDS, kind ?? "") || !isPlace({ lat, lon })) return undefined;
  const part = partToRestore(stored);
  const isPublished = typeof id === "string" && readId(id) !== undefined && isLandingId(id) === (kind === "landing");
  if (action === "add" ? id !== undefined : !isPublished) return undefined;
  const isTranslation = action === "translate";
  if (isTranslation && !(typeof text === "string" && readTextId(text) && typeof into === "string" && readTag(into))) return undefined;
  return {
    action, kind, id, lat, lon, name, isLanding: Boolean(isLanding), ...(isTranslation && { text, into }),
    ...((part === "check" || topicsFor(kind).includes(part)) && { part }), ...(typeof draftId === "string" && { draftId }),
  };
}

const wordOf = ({ action, part }) => (part === "wind" ? "wind" : action);
/** The names in the query of a link, see `linkOf`. */
export const LINK_NAMES = ["ask", "place", "map", "at", "from", "kind", "text", "into", "for"];
/**
 * A short check value of an e-mail address, for the link that is sent to it: a browser in which somebody else is signed in notices
 * that. The link does not say the address.
 */
export async function checkOf(address) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(address.toLowerCase())));
  return [...bytes.slice(0, 3)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
/** The check value in the query of an address; empty when there is none or it is wrong. */
export const readCheck = (query) => /^[0-9a-f]{6}$/u.exec(query.get("for") ?? "")?.[0] ?? "";
/** Whether a link with this check value is for another address. Without one of both nobody knows, and it goes on. */
export const isForAnother = async (check, address) => Boolean(check && address) && (await checkOf(address)) !== check;
/**
 * What was pressed, for a link that is opened elsewhere: the action, of which the wind is one, and the id of the place. For a new
 * place `map` is the view below the ring, `at` where it is, and `kind` what it is once its form is open; `from` is the place of
 * OpenStreetMap from which the ring keeps away. What was typed stays in this browser. For a translation `text` and `into` name it. The link of an e-mail has the `check` of its
 * address too, see `checkOf`, also when nothing was pressed.
 */
export function linkOf(ask, check) {
  const query = ask ? queryOf(ask) : new URLSearchParams();
  if (check) query.set("for", check);
  return query.toString();
}
function queryOf({ id, kind, lat, lon, isRing, isAnew, view, text, into, ...pressed }) {
  const query = new URLSearchParams({ ask: wordOf(pressed), ...(id && { place: id }), ...(pressed.action === "translate" && { text, into }) });
  if (pressed.action !== "add") return query;
  if (isRing) query.set("map", viewText(view));
  else query.set("kind", kind);
  // As exact as a draft is found by its position.
  if (lat !== undefined) query.set(isRing && isAnew ? "from" : "at", placeText({ lat, lon }, 6));
  return query;
}
/**
 * The same, read from the query of an address; `view` is the map as it is shown there. What is wrong in it is left out. It says no name:
 * that is shown when the place is found.
 */
export function askOfLink(query, view) {
  const word = query.get("ask");
  const id = query.get("place") ?? undefined;
  if (word === "add") {
    const from = readPlace(query.get("from") ?? "");
    const at = from ?? readPlace(query.get("at") ?? "");
    const isForm = at && !from && Object.hasOwn(KINDS, query.get("kind") ?? "");
    if (isForm) return readPressed({ action: word, kind: query.get("kind"), ...at });
    return readPressed({ action: word, isRing: true, view: readView(query.get("map") ?? "") ?? view, ...at, isAnew: Boolean(from) });
  }
  const kind = id && isLandingId(id) ? "landing" : "launch";
  return readPressed({ action: word === "wind" ? "correct" : word, kind, id, lat: view.lat, lon: view.lon, part: word, text: query.get("text") ?? undefined, into: query.get("into") ?? undefined });
}

/** The part with which a form comes back. Before, sending was a part of its own after the check: a browser can still remember it. */
export const partToRestore = (part) => (part === "send" ? "check" : part);

/** Where the button Back leads from a part that is `depth` entries after the first: to the `part` before, to `leave` the form, or `stay`. */
export const wayBack = (depth = 0, isLost = () => false) => (depth > 0 ? "part" : isLost() ? "stay" : "leave");

/** Whether the marker of a topic can be moved in a part. */
export const isPlacedIn = (topic, part) => topic === part;

/** The steps until it is sent, as `[name, state]`; the state is `done`, `now` or `later`. With `hasSignIn` the person had to sign in on this way. */
export function stepsOf(action, part, { hasSignIn = false } = {}) {
  const form = action === "gone" ? ["check"] : ["change", "check"];
  const names = hasSignIn ? ["sign-in", ...form] : form;
  const now = names.indexOf(names.includes(part) ? part : form[0]);
  return names.map((name, index) => [name, index < now ? "done" : index === now ? "now" : "later"]);
}

/**
 * What the sign-in or the check asks for: `wait` until it is known who is signed in, `choose` a way to sign in, `mail` or `link` to open
 * the e-mail, `other` when the link of an e-mail is for another address than that of who is signed in, `agree` to the licence, `ready` to send, `sending`, `sent`.
 */
export function sendState({ isSent, isSending, isOther, isLoading, isWaiting, isSignedIn, hasAgreed, hasLink }) {
  if (isSent) return "sent";
  if (isSending) return "sending";
  if (isOther) return "other";
  if (isWaiting) return "mail";
  if (isSignedIn) return hasAgreed ? "ready" : "agree";
  if (hasLink) return "link";
  return isLoading ? "wait" : "choose";
}
