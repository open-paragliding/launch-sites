// Signing in, sending, and what became of the contributions before: Firebase and the queue. Looking at the map works without this file
// and without Firebase, which is loaded only when somebody begins a contribution, wants to sign in, or comes back from an e-mail
// or to an address that is not confirmed yet. How an address is confirmed is in email-way.js. contribute.js, the script of the page,
// loads this file when the map is there and calls what it exports; what this file needs of the page it gets in `start`.

import { readAddress } from "./address.js";
import { agree, AGREED, forgetAgreement, hasAgreed } from "./agreement.js";
import { endLink, forgetAddress, isToResume, linkOnWay, openEmailWay, readStored, store } from "./email-way.js";
import { FIREBASE } from "./firebase-config.js";
import { ACTIONS, CONSENT, KINDS, labelOf, TEXT_FIELDS } from "./form.js";
import { LANGUAGE, parts, t } from "./i18n.js";
import { REMOVED_NOTE, removedNote } from "./personal-data.js";
import { entryKey, isBanned, isWaiting, leaveQueue, openQueue, PER_DAY, readEntries, readNumber, sendEntry, withdrawEntry } from "./queue.js";
import { checkReach, isFault } from "./reach.js";
import { checkOf, isForAnother, linkOf, readCheck, readPressed, sendState } from "./steps.js";

/** Of both e-mails. Firebase gives only that of the confirmation a name too. */
const SENDER = "noreply@openlaunches.org";
const SDK = "./firebase-13.5.1/";
const REPOSITORY = "https://github.com/open-paragliding/launch-sites/";
/** Firebase deletes an account only shortly after a sign-in: within five minutes. */
const FRESH_MS = 4 * 60 * 1000;
/** The merged contributions of everybody, made by src/merged-contributions.mjs. */
const MERGED = new URL("merged.json", import.meta.url);
const MERGED_MS = 5000;

const byId = (id) => document.getElementById(id);
/** Google opens no sign-in in the browser inside another app. What the page hears of it is only that the window was closed or did not open. */
const BY_EMAIL = t("Inside another app Google often refuses to sign in: by e-mail it works there.");
const PROBLEMS = {
  "auth/popup-blocked": `${t("The browser has blocked the window for signing in. Allow it for this page and try again.")} ${BY_EMAIL}`,
  "auth/popup-closed-by-user": `${t("The window for signing in was closed. Try again.")} ${BY_EMAIL}`,
  "auth/operation-not-supported-in-this-environment": BY_EMAIL,
  "auth/web-storage-unsupported": BY_EMAIL,
  "auth/cancelled-popup-request": "",
  "auth/quota-exceeded": t("Today no more e-mails can be sent. Sign in with Google or GitHub, or try again tomorrow."),
  "auth/too-many-requests": t("There were too many tries. Sign in in another way, or try again later."),
  "auth/account-exists-with-different-credential": t("This e-mail address is already in use here. Sign in in another way, for example by e-mail."),
  "auth/invalid-email": t("This is not the e-mail address that the link was sent to, or it has a mistake."),
  "auth/missing-email": t("Write your e-mail address."),
  "auth/invalid-action-code": t("This link has been used or is too old. Get a new one."),
  "auth/expired-action-code": t("This link is too old. Get a new one."),
  "auth/user-disabled": t("This account cannot send contributions."),
  "auth/operation-not-allowed": t("This way to sign in is switched off. Take another one."),
  "auth/unauthorized-domain": t("Signing in is switched off for this address."),
  "auth/user-token-expired": t("Sign in again."),
  UNAUTHENTICATED: t("Sign in again."),
  PERMISSION_DENIED: t("The queue does not take it. Sign out and in again, then send it once more."),
  RESOURCE_EXHAUSTED: t("The queue takes no more today. Try again tomorrow."),
};
/** What is wrong when it is not the person who can solve it here, as `[title, text]`. */
const TROUBLES = {
  offline: [t("You are offline."), t("This page goes on by itself when the connection is back.")],
  blocked: [t("The servers of Google cannot be reached from here."), t("Signing in and sending need them, with every way to sign in, also GitHub and e-mail.")],
  fault: [t("The sign-in service has a fault at the moment."), t("Try again later.")],
  unloaded: [t("The sign-in could not be loaded."), t("A blocker in the browser can be the reason: switch it off for this page.")],
  failed: [t("That did not work."), t("Try again, or sign in in another way.")],
  unsent: [t("It could not be sent."), t("Try again.")],
};

/** What contribute.js gives: `{ goOnWith, endLink, onChange, onSent }`. */
let page;
let firebase;
let auth;
let queue;
/** Signing in by e-mail, and who is signed in, see email-way.js. */
let emailWay;
/** The form that is in the check, as `prepare` gets it, with `isSending` and `isSent`. */
let draft = null;
/** What the person has pressed and signs in for, with what follows, as contribute.js gives it: `{ ask, onNeeded, goOn }`. */
let asking = null;
/** What `render` has shown last, see `sendState`. */
let shownState;
/** A key of TROUBLES, or empty. */
let trouble = "";
let endCheck = () => {};
/** The person has asked for the check. */
let isChecking = false;
/** The page to sign in is opened by an e-mail or for an address that waits, not by a press. */
let isReopened = false;
/** A browser remembers that a script could not be loaded: only the page loaded anew asks for it again. */
let isUnloaded = false;
let loading;
let cameByLink = isLink();
/** What the link of an e-mail says of the address it was sent to, see `checkOf`; empty without one and when it is settled. */
let linkCheck = readCheck(new URLSearchParams(location.search));
/** The link of an e-mail is for another address than that of who is signed in here: the person chooses first. */
let isOther = false;

function isLink() {
  const query = new URLSearchParams(location.search);
  return query.get("mode") === "signIn" && query.has("oobCode");
}

// --- What the page shows ---

const report = (text) => (byId("account-result").textContent = text);
function showProblem(text) {
  byId("account-problem").textContent = text;
  if (text) byId("account-problem").scrollIntoView({ block: "nearest" });
}

const isShown = (element) => element.getClientRects().length > 0;
/** Only a message: it takes nothing away, and it comes into view only when it answers a press. */
function setTrouble(next, { isAnswer = false } = {}) {
  if (trouble === next) return;
  const hadFocus = byId("trouble").contains(document.activeElement);
  trouble = next;
  render();
  if (next && isAnswer) byId("trouble").scrollIntoView({ block: "nearest" });
  if (hadFocus && !isShown(document.activeElement)) ["sign-in-google", "queue-send", "task-title"].map(byId).find(isShown)?.focus();
}
/** Looks whether the servers can be reached. `failed` is what else is wrong when they can. */
function check(failed = "") {
  endCheck();
  isChecking = false;
  endCheck = checkReach((state) => {
    if (isChecking) report("");
    isChecking = false;
    const isBack = trouble === "offline" && state === "reached";
    // Before a form nothing is filled in yet but perhaps the address.
    if (isBack && isUnloaded && asking && !byId("email").value) location.reload();
    else setTrouble(["offline", "blocked"].includes(state) ? state : isUnloaded ? "unloaded" : failed);
    if (state === "reached") endCheck();
  });
}

function showError(error) {
  if (error.code in PROBLEMS) {
    showProblem(PROBLEMS[error.code]);
    return;
  }
  console.warn("Sign-in:", error.code ?? error.name);
  if (isFault(error.code)) {
    endCheck();
    setTrouble("fault", { isAnswer: true });
    return;
  }
  const failed = isUnloaded ? "unloaded" : draft && emailWay?.user && !emailWay.isWaiting ? "unsent" : "failed";
  setTrouble(failed, { isAnswer: true });
  check(failed);
}

/** Runs an action of a button: one at a time, with a plain text for what goes wrong. */
async function run(action) {
  const buttons = [...document.querySelectorAll("#account button, #queue-send")].filter(({ disabled }) => !disabled);
  const { activeElement } = document;
  for (const button of buttons) button.disabled = true;
  showProblem("");
  report("");
  setTrouble("");
  try {
    await action();
  } catch (error) {
    showError(error);
  } finally {
    for (const button of buttons) button.disabled = false;
    render();
    // A button that was switched off has lost the focus.
    if (document.activeElement === document.body && isShown(activeElement)) activeElement.focus({ preventScroll: true });
  }
}

/** All that could change or leave the contribution. */
const OTHER_PARTS = ["map-box", "start", "placing", "place", "form", "task-head", "send-next"];

/** While it is sent nothing else can be used, so the answer finds the page as it was. */
function setSending(isSending) {
  for (const id of OTHER_PARTS) byId(id).inert = isSending;
  draft = { ...draft, isSending };
  render();
}

const stateNow = () =>
  sendState({
    isSent: draft?.isSent, isSending: draft?.isSending, isOther, isLoading: Boolean(loading) && !auth, hasLink: Boolean(emailWay) && !cameByLink && linkOnWay() !== "",
    isWaiting: Boolean(emailWay?.isWaiting), isSignedIn: Boolean(emailWay?.user),
    // Who only looks at their account sends nothing.
    hasAgreed: !(asking || draft) || hasAgreed(emailWay?.user?.uid, CONSENT),
  });

/** What is said below the changes, until the contribution is sent. It is there also when the sign-in has ended. */
function sendText(state) {
  if (state === "sending") return t("Sending …");
  if (trouble) return "";
  return { wait: t("Loading …"), choose: t("You are not signed in any more. Sign in again, then the button “Send” is here.") }[state] ?? "";
}

/** Waits until the person has opened the link in an e-mail: to confirm the address, or to sign in with one that has an account. */
function renderMail(state) {
  byId("confirm").hidden = !["mail", "link"].includes(state);
  if (byId("confirm").hidden) return;
  const isLink = state === "link";
  const { mail, isMailing } = emailWay;
  const email = isLink ? linkOnWay() : emailWay.user.email;
  const isSent = isLink || mail !== "none";
  const subject = isLink ? t("It comes from {address} and is called “Sign in to Open Launches”, or the same in your language.", { address: SENDER })
    : t("It comes from {address} and is called “Verify your email for Open Launches”, or the same in your language.", { address: SENDER });
  byId("confirm-text").textContent = isMailing ? t("Sending …")
    : !isSent ? t("No e-mail has been sent to {email} yet.", { email })
    : `${isLink || mail === "sent" ? t("An e-mail is on its way to {email}.", { email }) : t("It is not certain that the e-mail to {email} was sent.", { email })} ${subject}`;
  byId("confirm-open").textContent = isLink ? t("Open the link in it, in this browser.") : t("Open the link in it, on any device.");
  byId("confirm-how").textContent = t("Do not close this page: when you have opened the link, it goes on here by itself.");
  byId("confirm-title").textContent = isSent || isMailing ? t("Open your e-mail") : t("The e-mail is not sent yet");
  byId("confirm-way").hidden = byId("confirm-spam").hidden = !isSent && !isMailing;
  byId("confirm-waiting").hidden = isMailing;
  byId("confirm-look").hidden = isLink || !isSent;
  byId("confirm-again").textContent = isSent ? t("Send the e-mail again") : t("Send the e-mail");
}

/** The link of an e-mail is for another address. That of a confirmation has done its work already. */
function renderOther(state) {
  byId("other").hidden = state !== "other";
  if (state !== "other") return;
  const { email } = emailWay.user;
  byId("other-text").textContent = t("You are signed in here as {email}.", { email });
  byId("other-confirmed").hidden = cameByLink;
  byId("other-stay").textContent = t("Go on as {email}", { email });
}

function renderTrouble(isInForm, isReady) {
  const box = byId("trouble");
  box.hidden = trouble === "";
  if (box.hidden) return;
  const [title, text] = TROUBLES[trouble];
  byId("trouble-title").textContent = title;
  byId("trouble-text").textContent = text;
  byId("trouble-ways").hidden = trouble !== "blocked";
  byId("trouble-again").hidden = !["blocked", "unloaded"].includes(trouble);
  byId("trouble-kept").textContent = !isInForm ? t("Nothing is lost.")
    : trouble === "unloaded" && draft.hasContact() ? t("What you have filled in stays here, but not the contact: enter it once more after “Try again”.") : t("What you have filled in stays here.");
  byId("trouble-group").hidden = trouble === "offline";
  if (isInForm && isReady) byId("send-bar").before(box);
  else byId("account-title").after(box);
}

function render() {
  const state = stateNow();
  const isInForm = Boolean(draft) && !draft.isSent;
  const isTask = isInForm || Boolean(asking);
  const isReady = ["ready", "sending"].includes(state);
  const user = isReady || ["agree", "sent"].includes(state) ? emailWay?.user : null;
  const isAskedAnew = state === "agree" && byId("agreement").hidden;
  // Before a form and in its check the ways to sign in are there at once; elsewhere Firebase is loaded after a press.
  byId("account-start").hidden = isTask || Boolean(auth);
  byId("sign-in").hidden = state !== "choose" || !(isTask || auth);
  byId("sign-in-why").hidden = !asking;
  byId("signed-in").hidden = !user;
  byId("account-data").hidden = isInForm && state !== "choose";
  byId("agreement").hidden = state !== "agree";
  byId("agree").textContent = isInForm ? t("I agree, send") : t("I agree, continue");
  byId("draft").hidden = !isInForm || !isReady;
  byId("account-manage").hidden = isTask;
  // Who is signed in already sees only that it is loaded.
  byId("account").hidden = Boolean(asking) && state === "wait" && !trouble;
  byId("ask-state").textContent = asking && !byId("account").hidden ? "" : t("Loading …");
  renderMail(state);
  renderOther(state);
  if (draft) {
    if (draft.isSent) byId("task-title").textContent = t("Thank you, your contribution is being processed");
    byId("send-state").textContent = sendText(state);
    byId("sent").hidden = !draft.isSent;
    byId("queue-send").hidden = !isInForm || !isReady;
    byId("another").hidden = isInForm;
    byId("send-bar").hidden = byId("queue-send").hidden && byId("another").hidden;
    byId("send-count").hidden = byId("queue-send").hidden;
  }
  // What goes wrong is said where the person looks: at the button that was pressed.
  if (isInForm && isReady) {
    byId("send-bar").prepend(byId("account-problem"));
    byId("account-title").after(byId("account-result"));
  } else byId(byId("confirm").hidden ? "account-title" : "confirm-way").after(byId("account-problem"), byId("account-result"));
  renderTrouble(isInForm, isReady);
  byId("email-contact").hidden = !isInForm || !draft.hasContact() || cameByLink;
  // On the page to sign in, below the check, else at the end of the panel.
  const place = byId(asking ? "ask" : isInForm ? "send-here" : "contributions");
  if (byId("account").parentElement !== place) place.append(byId("account"));
  if (user) byId("account-name").textContent = user.email ?? user.displayName ?? t("a person without an e-mail address");
  if (state !== shownState) page.onChange();
  shownState = state;
  if (isAskedAnew && asking) goToTask();
}

const STATES = {
  waiting: () => [t("Waiting to be taken")],
  taken: ({ issue }) => (issue ? parts("On GitHub as {issue}, the pull request is being made", { issue: linkToIssue(issue) }) : [t("Being taken")]),
  // The queue does not hear what becomes of it after that.
  pull: ({ pull: number }) => parts("It is {pull}: there you see what became of it", { pull: link(`pull/${number}`, t("pull request #{number}", { number })) }),
  refused: ({ reasons = [], issue }) => [
    ...parts("Not taken: {reasons}", { reasons: answers(reasons) }), ...(issue ? [" ", ...parts("See {issue}", { issue: linkToIssue(issue) })] : []),
  ],
  merged: ({ issue }) => parts("Added to the database: {issue}", { issue: linkToIssue(issue) }),
};
const linkToIssue = (number) => link(`issues/${number}`, t("issue #{number}", { number }));
/** Texts of the worker with spaces between them. What the page cannot translate, because it has a value in it, stays English. */
const answers = (texts) =>
  texts.flatMap((text, index) => {
    const field = TEXT_FIELDS.find((id) => removedNote(id) === text);
    const translated = field ? t(REMOVED_NOTE, { label: t(labelOf(field)) }) : t(text);
    const isForeign = translated === text && LANGUAGE !== "en";
    return [index > 0 ? " " : "", isForeign ? Object.assign(document.createElement("span"), { lang: "en", textContent: text }) : translated];
  });
/** The title of an entry is stored in English: what is to be done with the place is shown in the language of the page. */
function titleOf(label) {
  const action = Object.values(ACTIONS).flatMap((titleFor) => Object.keys(KINDS).map(titleFor)).find((it) => label === it || label.startsWith(`${it}:`));
  return action ? t(action) + label.slice(action.length) : label;
}

function link(path, text) {
  return Object.assign(document.createElement("a"), { href: REPOSITORY + path, target: "_blank", rel: "noopener", textContent: text });
}

function paragraph(className, ...children) {
  const element = Object.assign(document.createElement("p"), { className });
  element.append(...children);
  return element;
}

/** The contributions of a person that are in the database, the newest first. None when that cannot be found out. */
async function readMerged(uid) {
  try {
    const [number, response] = await Promise.all([readNumber(queue, uid), fetch(MERGED, { signal: AbortSignal.timeout(MERGED_MS) })]);
    const merged = response.ok && (await response.json())?.[number];
    return Array.isArray(merged) ? merged.filter((entry) => entry?.issue && ACTIONS[entry.action] && KINDS[entry.kind]) : [];
  } catch {
    return [];
  }
}

function withdrawButton(entry) {
  const button = Object.assign(document.createElement("button"), { type: "button", textContent: t("Withdraw") });
  button.addEventListener("click", () =>
    run(async () => {
      try {
        await withdrawEntry(queue, entry);
      } catch (error) {
        if (error.code !== "PERMISSION_DENIED") throw error;
        showProblem(t("It has been taken meanwhile."));
      }
      await showEntries();
    }),
  );
  return button;
}

function itemOf(entry) {
  const item = document.createElement("li");
  item.append(paragraph("", titleOf(entry.label)), paragraph("state", ...(STATES[entry.state]?.(entry) ?? [])));
  if (entry.notes?.length > 0) item.append(paragraph("state", ...answers(entry.notes)));
  if (isWaiting(entry)) item.append(withdrawButton(entry));
  return item;
}

/**
 * Puts the merged contributions into the list, also those that the queue has forgotten. `items` are those of the queue by their issue.
 * What is there stays in place: somebody can be using it already.
 */
function addMerged(list, items, merged) {
  for (const entry of merged) {
    const state = items.get(entry.issue)?.querySelector(".state");
    if (!state) {
      list.append(itemOf({ ...entry, state: "merged", label: ACTIONS[entry.action](entry.kind) }));
      continue;
    }
    const hadFocus = state.contains(document.activeElement);
    state.replaceChildren(...STATES.merged(entry));
    if (hadFocus) state.querySelector("a").focus({ preventScroll: true });
  }
  if (merged.length > 0) list.before(paragraph("", t("In the database: {count}", { count: merged.length })));
}

/** The last call of showEntries; an earlier one has nothing to show any more. */
let lastShown = 0;
/** What is known of the merged ones, so that a new list has them at once: `{ uid, merged }`. */
let known = {};
async function showEntries() {
  const { uid } = emailWay.user;
  const own = (lastShown += 1);
  const isCurrent = () => own === lastShown && auth.currentUser?.uid === uid;
  const coming = known.uid === uid ? undefined : readMerged(uid);
  const entries = await readEntries(queue, uid);
  if (!isCurrent()) return;
  const list = Object.assign(document.createElement("ul"), { className: "entries" });
  const items = new Map();
  for (const entry of entries) {
    const item = itemOf(entry);
    list.append(item);
    if (entry.issue) items.set(entry.issue, item);
  }
  // Beside a contribution that is ready to be sent an empty list says nothing.
  const empty = paragraph("state", t("Loading …"));
  empty.hidden = entries.length > 0 || Boolean(draft);
  byId("entries").replaceChildren(list, empty);
  const finish = (merged) => {
    addMerged(list, items, merged);
    empty.textContent = t("You have sent nothing here yet.");
    empty.hidden = list.childElementCount > 0 || Boolean(draft);
  };
  if (!coming) finish(known.merged);
  // The list does not wait for it.
  else coming.then((merged) => {
    if (!isCurrent()) return;
    if (merged.length > 0) known = { uid, merged };
    finish(merged);
  });
}

// --- Signing in ---

/** Loads it once; what has failed is tried again the next time. */
const loadFirebase = () => (loading ??= startFirebase().finally(() => (loading = undefined)));
async function startFirebase() {
  if (auth) return;
  const [{ initializeApp }, sdk] = await Promise.all([import(`${SDK}firebase-app.js`), import(`${SDK}firebase-auth.js`)]).catch((error) => {
    isUnloaded = true;
    throw error;
  });
  firebase = sdk;
  const loaded = sdk.initializeAuth(initializeApp(FIREBASE), {
    persistence: [sdk.indexedDBLocalPersistence, sdk.browserLocalPersistence],
    popupRedirectResolver: sdk.browserPopupRedirectResolver,
  });
  // For the e-mail with the link and the windows of the services.
  if (LANGUAGE !== "en") loaded.languageCode = LANGUAGE;
  await loaded.authStateReady();
  let first;
  const onChange = (change) => (emailWay ? showPerson(change) : (first = change));
  const way = openEmailWay({ sdk, auth: loaded, onChange });
  await way.settle();
  isOther = await isForAnother(linkCheck, way.user?.email);
  auth = loaded;
  emailWay = way;
  settleLink();
  queue = openQueue({ projectId: FIREBASE.projectId, token: () => auth.currentUser.getIdToken() });
  if (first) showPerson(first, { isFirst: true });
}

/** Something else is asked for now: it gets the focus and comes into view. Below the check that is not at the top of the page. */
function goToTask() {
  const state = stateNow();
  const isInForm = Boolean(draft) && !draft.isSent;
  const title = byId({ agree: "agree-title", other: "other-title", mail: "confirm-title", link: "confirm-title", choose: isInForm && "send-state" }[state] || "task-title");
  title.focus({ preventScroll: true });
  if (isInForm && title.id !== "task-title") title.scrollIntoView({ block: "start" });
  else scrollTo(0, 0);
}
/** Nobody is taken away from a field of the check. */
const isFilling = () => byId("form").contains(document.activeElement);

/**
 * Somebody has signed in or out, or the address is confirmed. Also when that was in another tab: this one, with the form, is
 * signed in as well.
 */
async function showPerson({ user, isWaiting, isConfirmed }, { isFirst = false } = {}) {
  // Another tab can have signed in with the address of the link meanwhile.
  const wasOther = isOther && !isFirst;
  if (wasOther) {
    const isStillOther = Boolean(user) && (await isForAnother(linkCheck, user.email));
    if (emailWay.user !== user) return;
    isOther = isStillOther;
  }
  const isDone = Boolean(user) && !isWaiting;
  if (user) endLink();
  settleLink();
  if (isDone) {
    endCheck();
    setTrouble("");
    // It was about signing in, which can have been done in another tab.
    report("");
  }
  if (isConfirmed) showProblem("");
  render();
  if (isConfirmed) report(t("Address confirmed."));
  if (canBegin() && asking) goOn();
  // Signing in is not sending: what is left to do comes into view. Who is signed out sees how to sign in again.
  const isToSend = Boolean(draft) && !draft.isSent && !isFirst && !isFilling();
  if ((isDone && isToSend) || (!user && (asking || isToSend))) goToTask();
  if (wasOther && !user && cameByLink) askForAddress();
  byId("entries").replaceChildren();
  if (user && !isWaiting) showEntries().catch(showError);
}

const isSignedIn = () => Boolean(emailWay?.user) && !emailWay.isWaiting && !isOther;
/** Whether the person is signed in and has agreed to the licence: then a form opens at once. */
export const canBegin = () => isSignedIn() && hasAgreed(emailWay.user.uid, CONSENT);

/** The person is signed in and has agreed: what they have pressed opens. */
function goOn() {
  const { goOn: open } = asking;
  asking = null;
  store(null);
  endCheck();
  setTrouble("");
  report("");
  render();
  open();
}

/** Loads Firebase and tells who is signed in: what was pressed opens, or the ways to sign in or the licence are shown. */
async function decide() {
  const own = asking;
  try {
    await loadFirebase();
  } catch (error) {
    if (asking || draft) showError(error);
    return;
  } finally {
    render();
  }
  if (!own || asking !== own) return;
  if (canBegin()) goOn();
  else own.onNeeded();
  if (isOther) goToTask();
}

/** What the person signs in for comes back also in a page that is opened anew. */
function remember(ask) {
  const { ask: before, ...stored } = readStored();
  const next = { ...stored, ...(ask && { ask }) };
  store(Object.keys(next).length > 0 ? next : null);
}

/** The page to sign in is open for what the person has pressed; `next` is `{ ask, onNeeded, goOn }`. */
export function ask(next) {
  asking = next;
  remember(asking.ask);
  // What was said about a link is about this page.
  if (!isReopened) {
    showProblem("");
    report("");
  }
  isReopened = false;
  setTrouble("");
  check();
  decide();
  render();
}
byId("trouble-again").addEventListener("click", () => {
  if (trouble === "unloaded") {
    location.reload();
    return;
  }
  check();
  isChecking = true;
  report(t("Checking …"));
});

async function signInWith(provider) {
  await firebase.signInWithPopup(auth, provider);
  forgetAddress();
}

const askNow = () => asking?.ask ?? draft?.ask;

/** What the link of an e-mail to this address leads back to. */
const linkBack = async (ask, email) => `${location.origin}${location.pathname}?${linkOf(ask, await checkOf(email))}`;
/** Only for an address that has an account already. Opened in another browser, the link knows from its address what was pressed. */
const sendLink = async (email) => emailWay.sendLink(email, await linkBack(askNow(), email));
/** Leads from the page of Firebase to what the person has pressed. */
const wayBack = async (email) => (askNow() ? linkBack(askNow(), email) : undefined);

const SECONDS = new Intl.NumberFormat(LANGUAGE, { style: "unit", unit: "second", unitDisplay: "long" });
const sentText = (left) => (left > 0 ? t("An e-mail has just been sent. You can get another one in {time}.", { time: SECONDS.format(Math.ceil(left / 1000)) }) : t("The e-mail is sent."));

async function beginWithEmail(email) {
  try {
    const left = (await emailWay.begin(email, askNow(), await wayBack(email))) ? 0 : await sendLink(email);
    if (left > 0) report(sentText(left));
  } catch (error) {
    if (error.code !== "auth/invalid-email") throw error;
    showProblem(t("There is a mistake in this e-mail address."));
    return;
  }
  render();
  if (byId("confirm").hidden) return;
  // The form with the button is gone.
  if (asking || draft) goToTask();
  else byId("confirm-title").focus({ preventScroll: true });
}

/** The link works once; from here on the form sends a new one. */
function forgetLink() {
  cameByLink = false;
  linkCheck = "";
  isOther = false;
  page.endLink();
  byId("email-button").textContent = t("E-mail me the link");
}
/** Somebody is signed in, or it was only the link of a confirmation: then it has nothing more to say. */
function settleLink() {
  if (!isOther && (cameByLink ? isSignedIn() : linkCheck)) forgetLink();
}

/** Finishes the sign-in with the link of the e-mail that has opened this page. */
async function finishLink(email) {
  try {
    await firebase.signInWithEmailLink(auth, email, location.href);
  } catch (error) {
    if (emailWay.isWaiting || ["auth/invalid-action-code", "auth/expired-action-code"].includes(error.code)) {
      endLink();
      forgetLink();
    }
    throw error;
  }
  // Before the form opens and writes its own entries.
  forgetLink();
  await emailWay.settle();
  showSignedIn();
}

/** Nothing of a sign-in is left but what the person has pressed, as long as it is not open. */
const endSignIn = () => store(asking ? { ask: asking.ask } : null);

/** The person is signed in. Without something that they have pressed the account shows it. */
function showSignedIn() {
  if (cameByLink) forgetLink();
  endSignIn();
  render();
  if (byId("account").closest("#contributions")) report(t("You are signed in."));
}

/** The person wants to sign in under “Your contributions”. */
export const open = () =>
  run(async () => {
    await loadFirebase();
    render();
  });
/** In the check Firebase is there already, unless it could not be loaded: a window that opens late is blocked. */
const signIn = (action) => run(() => (auth ? action() : loadFirebase().then(action)));
byId("sign-in-google").addEventListener("click", () => signIn(() => signInWith(new firebase.GoogleAuthProvider())));
byId("sign-in-github").addEventListener("click", () => signIn(() => signInWith(new firebase.GithubAuthProvider())));
byId("sign-in-email").addEventListener("submit", (event) => {
  event.preventDefault();
  const email = byId("email").value.trim();
  if (email === "") showProblem(PROBLEMS["auth/missing-email"]);
  else signIn(() => (cameByLink ? finishLink(email) : beginWithEmail(email)));
});
byId("confirm-look").addEventListener("click", () =>
  run(async () => {
    if (await emailWay.look()) showProblem(t("The address is not confirmed yet. Open the link in the e-mail first."));
  }),
);
byId("confirm-again").addEventListener("click", () =>
  run(async () => {
    report(sentText(stateNow() === "link" ? await sendLink(linkOnWay()) : await emailWay.sendMail(await wayBack(emailWay.user.email))));
  }),
);
byId("confirm-other").addEventListener("click", () =>
  run(async () => {
    const email = stateNow() === "link" ? linkOnWay() : await emailWay.giveUp();
    endLink();
    if (!email) return;
    render();
    // To correct it.
    byId("email").value = email;
    byId("email").focus();
  }),
);
byId("sign-out").addEventListener("click", () =>
  run(async () => {
    await firebase.signOut(auth);
    endSignIn();
  }),
);

byId("other-stay").addEventListener("click", () => {
  // What waits for another address stays.
  forgetLink();
  if (isSignedIn()) showSignedIn();
  else render();
  if (!asking) byId(emailWay.isWaiting ? "confirm-title" : "account-name").focus();
  else if (canBegin()) goOn();
  else goToTask();
});
byId("other-change").addEventListener("click", () =>
  run(async () => {
    await firebase.signOut(auth);
    await emailWay.settle();
    if (cameByLink) {
      await finishWithLink();
      return;
    }
    endSignIn();
    byId("email").focus();
  }),
);

// --- Sending ---

/**
 * The check is open: `{ ask, hasContact, contributionToSend }`. The form can still change, so the last two are functions; `contributionToSend`
 * gives `{ values, title }`, or undefined when something is wrong, which the form has said then.
 */
export function prepare(detail) {
  draft = detail;
  // The link of the e-mail brings back what the form has now, not what it had when the link was ordered.
  remember(draft.ask);
  showProblem("");
  report("");
  setTrouble("");
  // Who is signed in here already goes on at once. What fails is said after a press.
  if (!auth) decide();
  render();
}
byId("agree").addEventListener("click", () => {
  if (!isSignedIn()) return;
  agree(emailWay.user.uid, CONSENT);
  if (asking) goOn();
  else send();
});
// In another tab the person has agreed, or taken what this browser remembers away.
addEventListener("storage", ({ key }) => {
  if (key !== AGREED && key !== null) return;
  if (asking && canBegin()) {
    goOn();
    return;
  }
  const isChanged = stateNow() !== shownState;
  render();
  if (isChanged && draft && !isFilling()) goToTask();
});
/** The page to sign in or the check is left: the account goes back to the end of the panel. */
const leaving = new MutationObserver(() => {
  const isLeft = (asking && byId("ask").hidden) || (draft && byId("send").hidden);
  if (asking && byId("ask").hidden) asking = null;
  if (draft && byId("send").hidden) draft = null;
  if (!isLeft) return;
  // Who goes back does not sign in for it any more, and the link of an e-mail does not open it again.
  remember(undefined);
  if (cameByLink || linkCheck) forgetLink();
  endCheck();
  setTrouble("");
  render();
});
for (const id of ["ask", "send"]) leaving.observe(byId(id), { attributes: true, attributeFilter: ["hidden"] });

function send() {
  // Without the agreement the page asks for it.
  if (stateNow() !== "ready") {
    render();
    goToTask();
    return;
  }
  render();
  const contribution = draft.contributionToSend();
  if (!contribution) return;
  run(async () => {
    const { uid } = emailWay.user;
    const { values, title } = contribution;
    let result;
    setSending(true);
    try {
      result = await sendEntry(queue, { uid, key: await entryKey(values), label: title, consent: CONSENT, values });
    } catch (error) {
      if (error.code !== "PERMISSION_DENIED" || !(await isBanned(queue, uid))) throw error;
      showProblem(PROBLEMS["auth/user-disabled"]);
      return;
    } finally {
      setSending(false);
    }
    if (result === "limit") {
      showProblem(t("You have sent {count} contributions today, more are not possible. Try again tomorrow.", { count: PER_DAY }));
      return;
    }
    draft = { ...draft, isSent: true };
    store(null);
    render();
    page.onSent();
    await showEntries().catch(() => showProblem(t("It is sent, but the list of your contributions cannot be loaded now.")));
  }).then(() => {
    // A button that was switched off meanwhile has lost the focus.
    if (draft && !draft.isSent) byId("queue-send").focus({ preventScroll: true });
  });
}
byId("queue-send").addEventListener("click", send);

byId("delete-account").addEventListener("click", () => {
  const user = auth.currentUser;
  run(async () => {
    if (Date.now() - Date.parse(user.metadata.lastSignInTime) > FRESH_MS) {
      await firebase.signOut(auth);
      showProblem(t("Sign in once more to show that it is you, then press “Delete my account” again."));
      return;
    }
    if (!confirm(t("Delete your account and what is waiting? What is on GitHub and on this site already stays there."))) return;
    await leaveQueue(queue, user.uid);
    await firebase.deleteUser(user);
    forgetAgreement(user.uid);
    store(null);
    report(t("Your account is deleted."));
  });
});

/** The page is there: goes on with what this browser remembers, and with the link of an e-mail. */
export function start(given) {
  page = given;
  // The page before kept the whole contribution there.
  if (readStored().draft) store(null);
  render();
  const isResumed = !cameByLink && isToResume();
  const isAsked = page.goOnWith(readPressed(readStored().ask), isResumed);
  if (linkCheck && !cameByLink && !isAsked) forgetLink();
  if (!cameByLink && !isResumed) return;
  isReopened = cameByLink && isAsked;
  if (!isAsked) {
    byId("contributions").open = true;
    if (cameByLink || !readAddress(location.hash).id) byId("account").scrollIntoView({ block: "center" });
  }
  // The page was closed or loaded anew before the link in the e-mail was opened, or that link has opened it.
  run(cameByLink ? finishWithLink : async () => {
    await loadFirebase();
    render();
    if (emailWay.isWaiting) await emailWay.look();
  });
}

/** The address of the link, if this browser remembers it. */
async function addressOfLink() {
  const { link, email } = readStored();
  for (const address of [link?.email, email]) if (address && !(await isForAnother(linkCheck, address))) return address;
  return undefined;
}

/** The link is here, but not the address that it was sent to. */
function askForAddress() {
  byId("email-button").textContent = t("Finish");
  report(t("This is not the browser in which you asked for the link. Open it there, or write your e-mail address once more to sign in here."));
  byId("email").focus();
}

async function finishWithLink() {
  await loadFirebase();
  render();
  if (isOther) {
    if (!asking) byId("other-title").focus();
    return;
  }
  const email = emailWay.isWaiting ? emailWay.user.email : await addressOfLink();
  if (isSignedIn()) showSignedIn();
  else if (email) await finishLink(email);
  else askForAddress();
}
