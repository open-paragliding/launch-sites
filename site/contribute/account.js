// Sending without a GitHub account: sign-in with Firebase and the queue. The rest of the page works without this file and
// without Firebase, which is loaded only when somebody wants to sign in, or comes back from an e-mail or to an address that is
// not confirmed yet. How an address is confirmed is in email-way.js.

import { readDrafts } from "./drafts.js";
import { isToResume, openEmailWay, readStored, store } from "./email-way.js";
import { FIREBASE } from "./firebase-config.js";
import { ACTIONS, CONSENT, KINDS, labelOf, TEXT_FIELDS } from "./form.js";
import { LANGUAGE, parts, t } from "./i18n.js";
import { REMOVED_NOTE, removedNote } from "./personal-data.js";
import { entryKey, isBanned, isWaiting, leaveQueue, openQueue, PER_DAY, readEntries, sendEntry, withdrawEntry } from "./queue.js";

const SDK = "./firebase-13.5.1/";
const REPOSITORY = "https://github.com/open-paragliding/launch-sites/";
/** Firebase deletes an account only shortly after a sign-in: within five minutes. */
const FRESH_MS = 4 * 60 * 1000;

const byId = (id) => document.getElementById(id);
const GITHUB_WAY = t("You can send it with a GitHub account instead.");
const PROBLEMS = {
  "auth/popup-blocked": t("The browser has blocked the window for signing in. Allow it for this page and try again."),
  "auth/popup-closed-by-user": t("The window for signing in was closed. Try again."),
  "auth/cancelled-popup-request": "",
  "auth/quota-exceeded": t("Today no more e-mails can be sent. Sign in with Google or GitHub, or send it with a GitHub account instead."),
  "auth/too-many-requests": t("There were too many tries. Sign in in another way, or try again later."),
  "auth/account-exists-with-different-credential": t("You have signed in with this e-mail address in another way before. Use that one."),
  "auth/invalid-email": t("This is not the e-mail address that the link was sent to, or it has a mistake."),
  "auth/missing-email": t("Write your e-mail address."),
  "auth/invalid-action-code": t("This link has been used or is too old. Get a new one."),
  "auth/expired-action-code": t("This link is too old. Get a new one."),
  "auth/user-disabled": t("This account cannot send contributions."),
  "auth/operation-not-allowed": `${t("This way to sign in is switched off.")} ${GITHUB_WAY}`,
  "auth/unauthorized-domain": `${t("Signing in is switched off for this address.")} ${GITHUB_WAY}`,
  "auth/user-token-expired": t("Sign in again."),
  UNAUTHENTICATED: t("Sign in again."),
  PERMISSION_DENIED: `${t("The queue does not take it.")} ${GITHUB_WAY}`,
  RESOURCE_EXHAUSTED: `${t("The queue takes no more today.")} ${GITHUB_WAY}`,
};
const UNREACHABLE = `${t("The sign-in cannot be reached. Try again later.")} ${GITHUB_WAY}`;

let firebase;
let auth;
let queue;
/** Signing in by e-mail, and who is signed in, see email-way.js. */
let emailWay;
/** What the form has prepared: `{ values, title, draftId, hasContact, isSending, isSent, isOnGithub, isConfirmed }`. */
let draft = null;
/** The draft for which somebody signs in by e-mail, when its form is not open. */
let draftToContinue;
let cameByLink = isLink();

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

function showError(error) {
  showProblem(PROBLEMS[error.code] ?? UNREACHABLE);
  if (!(error.code in PROBLEMS)) console.warn("Sign-in:", error.code ?? error.name);
}

/** Runs an action of a button: one at a time, with a plain text for what goes wrong. */
async function run(action) {
  const buttons = [...document.querySelectorAll("#account button")].filter(({ disabled }) => !disabled);
  for (const button of buttons) button.disabled = true;
  showProblem("");
  report("");
  try {
    await action();
  } catch (error) {
    showError(error);
  } finally {
    for (const button of buttons) button.disabled = false;
    render();
  }
}

/** All that could change or leave the contribution. */
const OTHER_PARTS = ["map-box", "start", "placing", "place", "form", "send-github", "send-next"];

/** While it is sent nothing else can be used, so the answer finds the page as it was. */
function setSending(isSending) {
  for (const id of OTHER_PARTS) byId(id).inert = isSending;
  draft = { ...draft, isSending };
  render();
}

/** Whether the draft is sent, and what is to be done until it is: a title and a text. */
function stateOfDraft() {
  if (draft.isSent) {
    return [t("Sent"), t("Thank you. It is in the queue, and a pull request will be made from it. Come back to see what became of it.")];
  }
  if (draft.isSending) return [t("Not sent yet"), t("Sending …")];
  if (draft.isOnGithub) {
    const text = t("It is sent when you have pressed the button at the end of the form there. Then GitHub shows it with a number.");
    return [t("Finish it on GitHub"), text];
  }
  if (emailWay?.isWaiting) return [t("Not sent yet"), t("First confirm your e-mail address, below. Then you can send it here.")];
  if (emailWay?.user) {
    const text = t("Tick the box for the licence and press “Send”.");
    return [t("Not sent yet"), draft.isConfirmed ? `${t("Address confirmed.")} ${text}` : text];
  }
  return [t("Not sent yet"), t("Sign in to send it here, or open GitHub and send it there.")];
}

/** The address that waits for its confirmation. */
function renderConfirmation() {
  const isWaiting = Boolean(emailWay?.isWaiting);
  byId("confirm").hidden = !isWaiting;
  if (!isWaiting) return;
  const { isMailed, isMailing } = emailWay;
  const { email } = emailWay.user;
  byId("confirm-text").textContent = isMailing ? t("Sending …")
    : isMailed ? t("An e-mail from Open Launches is on its way to {email}. It asks you to confirm this address.", { email })
    : t("No e-mail has been sent to {email} yet.", { email });
  byId("confirm-how").hidden = !isMailed;
  byId("confirm-look").hidden = !isMailed;
  byId("confirm-again").textContent = isMailed ? t("Send the e-mail again") : t("Send the e-mail");
}

function render() {
  const user = emailWay?.isWaiting ? null : emailWay?.user;
  const isReady = Boolean(auth);
  byId("account-start").hidden = isReady;
  byId("sign-in").hidden = !isReady || Boolean(emailWay.user);
  byId("signed-in").hidden = !user;
  renderConfirmation();
  byId("account-public").hidden = Boolean(user);
  const inForm = Boolean(draft);
  const [title, text] = draft ? stateOfDraft() : [];
  byId("account-title").textContent = draft && !draft.isSent ? t("Send it here") : t("Your contributions");
  if (inForm) {
    byId("send-title").textContent = title;
    byId("send-state").textContent = text;
    byId("send-licence").hidden = draft.isSent;
  }
  byId("account-text").textContent = draft
    ? t("Sign in with Google, GitHub or your e-mail address.")
    : t("Sign in to see what became of a contribution that you have sent here.");
  byId("account-open").classList.toggle("primary", Boolean(draft));
  const isToSend = Boolean(user && draft && !draft.isSent);
  byId("draft").hidden = !draft || draft.isSent;
  // What goes wrong is said where the person looks: at the button that was pressed.
  if (isToSend) {
    byId("account-title").after(byId("account-result"));
    byId("draft").append(byId("account-problem"));
  } else if (emailWay?.isWaiting) byId("confirm").append(byId("account-problem"), byId("account-result"));
  else byId("account-title").after(byId("account-problem"), byId("account-result"));
  const { draftId } = readStored();
  const toContinue = draftToContinue ?? (emailWay?.isWaiting ? draftId : undefined);
  byId("draft-continue").hidden = inForm || !readDrafts().some(({ id }) => id === toContinue);
  byId("send-github").hidden = inForm && draft.isSent;
  byId("email-contact").hidden = !draft?.hasContact || cameByLink;
  // Beside the prepared contribution, else at the end of the panel.
  const place = inForm ? byId("send-here") : byId("contributions");
  byId("contributions").hidden = inForm;
  if (byId("account").parentElement !== place) place.append(byId("account"));
  if (user) byId("account-name").textContent = user.email ?? user.displayName ?? t("a person without an e-mail address");
}

const STATES = {
  waiting: () => [t("Waiting to be taken")],
  taken: ({ issue }) => (issue ? parts("On GitHub as {issue}, the pull request is being made", { issue: linkToIssue(issue) }) : [t("Being taken")]),
  pull: ({ pull: number }) => parts("Became {pull}, a person looks at it there", { pull: link(`pull/${number}`, t("pull request #{number}", { number })) }),
  refused: ({ reasons = [], issue }) => [
    ...parts("Not taken: {reasons}", { reasons: answers(reasons) }), ...(issue ? [" ", ...parts("See {issue}", { issue: linkToIssue(issue) })] : []),
  ],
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
  const action = Object.values(ACTIONS).flatMap((titleFor) => Object.keys(KINDS).map(titleFor)).find((it) => label.startsWith(`${it}:`));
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

async function showEntries() {
  const { uid } = emailWay.user;
  const entries = await readEntries(queue, uid);
  if (auth.currentUser?.uid !== uid) return;
  const items = entries.map((entry) => {
    const item = document.createElement("li");
    item.append(paragraph("", titleOf(entry.label)), paragraph("state", ...(STATES[entry.state]?.(entry) ?? [])));
    if (entry.notes?.length > 0) item.append(paragraph("state", ...answers(entry.notes)));
    if (isWaiting(entry)) {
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
      item.append(button);
    }
    return item;
  });
  const list = Object.assign(document.createElement("ul"), { className: "entries" });
  list.append(...items);
  // Beside a contribution that is ready to be sent an empty list says nothing.
  byId("entries").replaceChildren(...(items.length > 0 ? [list] : draft ? [] : [paragraph("state", t("You have sent nothing here yet."))]));
}

// --- Signing in ---

async function loadFirebase() {
  if (auth) return;
  const [{ initializeApp }, sdk] = await Promise.all([import(`${SDK}firebase-app.js`), import(`${SDK}firebase-auth.js`)]);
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
  auth = loaded;
  emailWay = way;
  queue = openQueue({ projectId: FIREBASE.projectId, token: () => auth.currentUser.getIdToken() });
  if (first) showPerson(first);
}

/**
 * Somebody has signed in or out, or the address is confirmed. Also when that was in another tab: this one, with the form, is
 * signed in as well.
 */
function showPerson({ user, isWaiting, isConfirmed, draftId }) {
  // The button with the focus goes away.
  const hadFocus = byId("confirm").contains(document.activeElement);
  // Who has gone to GitHub while the address was not confirmed is still there.
  if (user && draft && !isConfirmed) draft.isOnGithub = false;
  if (!user) draftToContinue = undefined;
  if (isConfirmed) {
    showProblem("");
    if (draft) draft.isConfirmed = true;
    else draftToContinue = draftId;
  }
  render();
  if (isConfirmed) {
    const isKept = !byId("draft-continue").hidden;
    report(draft ? "" : isKept ? `${t("Address confirmed.")} ${t("Your contribution is not sent yet.")}` : t("Address confirmed."));
    if (hadFocus) byId(draft ? "send-title" : "account-title").focus({ preventScroll: true });
  }
  // Signing in is not sending: what is left to do comes into view.
  if (user && !isWaiting && draft && !draft.isSent) byId("send-title").scrollIntoView({ block: "start" });
  byId("entries").replaceChildren();
  if (user && !isWaiting) showEntries().catch(showError);
}

async function signInWith(provider) {
  await firebase.signInWithPopup(auth, provider);
  store(null);
}

/** Only for an address that has an account already: Firebase sends few of these links a day. */
async function sendLink(email) {
  await firebase.sendSignInLinkToEmail(auth, email, { url: `${location.origin}${location.pathname}`, handleCodeInApp: true });
  store({ email, draftId: draft?.draftId ?? draftToContinue });
  const isKept = draft && readDrafts().some(({ id }) => id === draft.draftId);
  const next = !draft ? t("Then you are signed in here too.")
    : isKept ? t("Your contribution is sent only when you have pressed “Send” after that.")
    : t("This browser cannot keep the form, so leave this page open and send it from here after that.");
  report(`${t("The link is on its way. Open it in this browser.")} ${next}`);
}

async function beginWithEmail(email) {
  try {
    if (!(await emailWay.begin(email, draft?.draftId ?? draftToContinue))) return await sendLink(email);
  } catch (error) {
    if (error.code !== "auth/invalid-email") throw error;
    showProblem(t("There is a mistake in this e-mail address."));
    return;
  }
  // The form with the button is gone.
  render();
  if (emailWay.isWaiting) byId("confirm-title").focus();
}

/** The link works once; from here on the form sends a new one. */
function forgetLink() {
  cameByLink = false;
  history.replaceState(null, "", location.pathname);
  byId("email-button").textContent = t("E-mail me the link");
}

/** Finishes the sign-in with the link of the e-mail that has opened this page. */
async function finishLink(email) {
  try {
    await firebase.signInWithEmailLink(auth, email, location.href);
  } catch (error) {
    if (emailWay.isWaiting || ["auth/invalid-action-code", "auth/expired-action-code"].includes(error.code)) forgetLink();
    throw error;
  }
  await emailWay.settle();
  continueAfterLink();
}

/** The person is signed in: the form for which the link was ordered comes back from its draft. */
function continueAfterLink() {
  // An address that has waited for its confirmation is confirmed by the link too.
  const draftId = readStored().draftId ?? draftToContinue;
  forgetLink();
  store(null);
  draftToContinue = undefined;
  render();
  byId("account").scrollIntoView({ block: "center" });
  if (!draftId) report(t("You are signed in."));
  else {
    const isKept = readDrafts().some(({ id }) => id === draftId);
    report(isKept ? t("You are signed in.") : t("You are signed in. The form is not in this browser any more, or it was continued: then it is in the list “Not finished yet”."));
    byId("send").dispatchEvent(new CustomEvent("continue", { detail: { draftId } }));
  }
}

byId("account-open").addEventListener("click", () =>
  run(async () => {
    await loadFirebase();
    render();
  }),
);
byId("sign-in-google").addEventListener("click", () => run(() => signInWith(new firebase.GoogleAuthProvider())));
byId("sign-in-github").addEventListener("click", () => run(() => signInWith(new firebase.GithubAuthProvider())));
byId("sign-in-email").addEventListener("submit", (event) => {
  event.preventDefault();
  const email = byId("email").value.trim();
  if (email === "") showProblem(PROBLEMS["auth/missing-email"]);
  else run(() => (cameByLink ? finishLink(email) : beginWithEmail(email)));
});
byId("confirm-look").addEventListener("click", () =>
  run(async () => {
    if (await emailWay.look()) showProblem(t("The address is not confirmed yet. Open the link in the e-mail first."));
  }),
);
byId("confirm-again").addEventListener("click", () =>
  run(async () => {
    const seconds = Math.ceil((await emailWay.sendMail()) / 1000);
    report(seconds > 0 ? t("The e-mail has just been sent. You can get another one in {seconds} s.", { seconds }) : t("The e-mail is sent."));
  }),
);
byId("confirm-other").addEventListener("click", () =>
  run(async () => {
    const { draftId } = readStored();
    const email = await emailWay.giveUp();
    if (!email) return;
    if (!draft) draftToContinue = draftId;
    render();
    // To correct it.
    byId("email").value = email;
    byId("email").focus();
  }),
);
byId("draft-continue").addEventListener("click", () => {
  const draftId = draftToContinue ?? readStored().draftId;
  draftToContinue = undefined;
  report("");
  byId("send").dispatchEvent(new CustomEvent("continue", { detail: { draftId } }));
  render();
});
byId("sign-out").addEventListener("click", () =>
  run(async () => {
    await firebase.signOut(auth);
    store(null);
  }),
);

// --- Sending ---

byId("send").addEventListener("prepared", ({ detail }) => {
  const isSame = JSON.stringify(detail.values) === JSON.stringify(draft?.values);
  draft = { ...(isSame ? draft : { isSent: false }), ...detail };
  if (!isSame) byId("agree").checked = false;
  // The link of the e-mail brings back what the form has now, not what it had when the link was ordered.
  const stored = readStored();
  if (stored.email) store({ ...stored, draftId: draft.draftId });
  draftToContinue = undefined;
  showProblem("");
  report("");
  render();
});
/** The form is left or changed: the account goes back to the end of the panel. */
new MutationObserver(() => {
  if (!byId("send").hidden || !draft) return;
  draft = null;
  render();
}).observe(byId("send"), { attributes: true, attributeFilter: ["hidden"] });

byId("open-issue").addEventListener("click", () => {
  draft.isOnGithub = true;
  render();
});

byId("queue-send").addEventListener("click", () => {
  if (!byId("agree").checked) {
    showProblem(t("Tick the box for the licence first."));
    byId("agree").focus();
    return;
  }
  run(async () => {
    const { uid } = emailWay.user;
    const { values, title } = draft;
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
      showProblem(`${t("You have sent {count} contributions today, more are not possible here.", { count: PER_DAY })} ${GITHUB_WAY}`);
      return;
    }
    draft = { ...draft, isSent: true };
    render();
    byId("send").dispatchEvent(new CustomEvent("sent"));
    await showEntries().catch(() => showProblem(t("It is sent, but the list of your contributions cannot be loaded now.")));
  }).then(() => {
    // A button that was switched off meanwhile has lost the focus.
    if (draft && !draft.isSent) byId("queue-send").focus({ preventScroll: true });
  });
});

byId("delete-account").addEventListener("click", () => {
  const user = auth.currentUser;
  run(async () => {
    if (Date.now() - Date.parse(user.metadata.lastSignInTime) > FRESH_MS) {
      await firebase.signOut(auth);
      showProblem(t("Sign in once more to show that it is you, then press “Delete my account” again."));
      return;
    }
    if (!confirm(t("Delete your account and what is waiting? What is on GitHub already stays there."))) return;
    await leaveQueue(queue, user.uid);
    await firebase.deleteUser(user);
    store(null);
    report(t("Your account is deleted."));
  });
});

// The page before kept the whole contribution there.
if (readStored().draft) store(null);
render();
if (cameByLink) {
  byId("contributions").open = true;
  byId("account").scrollIntoView({ block: "center" });
  run(async () => {
    await loadFirebase();
    render();
    if (emailWay.user && !emailWay.isWaiting) {
      continueAfterLink();
      return;
    }
    const email = emailWay.isWaiting ? emailWay.user.email : readStored().email;
    if (email) await finishLink(email);
    else {
      byId("email-button").textContent = t("Finish");
      report(
        t("This is not the browser in which you asked for the link. A contribution that you have prepared there is not sent and is not here: open the link in that browser to send it. To sign in here, write your e-mail address once more."),
      );
      byId("email").focus();
    }
  });
} else if (isToResume()) {
  // The page was closed or loaded anew before the address was confirmed.
  byId("contributions").open = true;
  byId("account").scrollIntoView({ block: "center" });
  run(async () => {
    await loadFirebase();
    render();
    if (emailWay.isWaiting) await emailWay.look();
  });
}
