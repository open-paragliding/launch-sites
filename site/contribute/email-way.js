// Signing in by e-mail: the page makes an account with the address and a random password, and Firebase asks the person by e-mail
// to confirm the address. The link in it works on any device, and this page notices it. Nothing here touches what the page
// shows, account.js does. Tests: test/email-way.test.mjs.
//
// The password is only for this page. Firebase keeps the person signed in without it, but wants it to delete an account that is
// not confirmed after some minutes, for a wrong address, and to come back into one after the sign-in was lost. So it is kept
// in this browser with the address, and forgotten as soon as the address is confirmed or given up.

/**
 * `{ email, draftId }` for a link to sign in. While an address waits for its confirmation also `password`, `mailed`, the time of
 * the last e-mail, and `tried`, that of the last one of which nobody knows whether it was sent. `draftId` is the one record of
 * the draft for which somebody signs in: it stays when the address goes. The form itself is only in drafts.js.
 */
const STORED = "launch-sites-sign-in";
/** Between two e-mails. Firebase has a limit of its own. */
export const PAUSE_MS = 60 * 1000;
/** How often an open page asks whether the address is confirmed, and for how long after an e-mail or a return to the page. */
export const LOOK_EVERY_MS = 10 * 1000;
export const LOOK_FOR_MS = 10 * 60 * 1000;
/** A page that is opened again goes on by itself so long after the e-mail. Later the person presses “Sign in”. */
const RESUME_MS = 24 * 60 * 60 * 1000;

/** What a browser that stores nothing would lose, for as long as the page is open. */
let unstored = {};

export function readStored() {
  try {
    return JSON.parse(localStorage.getItem(STORED)) ?? unstored;
  } catch {
    return unstored;
  }
}

export function store(value) {
  unstored = {};
  try {
    if (value) localStorage.setItem(STORED, JSON.stringify(value));
    else localStorage.removeItem(STORED);
  } catch {
    unstored = value ?? {};
  }
}

/** Forgets the address and its password, not the draft. */
export function forgetAddress() {
  const { draftId } = readStored();
  store(draftId ? { draftId } : null);
}

/** Whether an e-mail was sent lately and its address was not confirmed when the page was left. */
export function isToResume() {
  const { password, mailed, tried } = readStored();
  return Boolean(password) && Date.now() - (mailed ?? tried) < RESUME_MS;
}

const isSameAddress = (a, b) => a?.toLowerCase() === b?.toLowerCase();
const randomPassword = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));

/** Whether firestore.rules refuse the account because its address is not confirmed. They read the token, so it counts here too. */
async function lacksConfirmation(user) {
  if (!user) return false;
  try {
    const { signInProvider, claims } = await user.getIdTokenResult();
    return signInProvider === "password" && claims.email_verified !== true;
  } catch {
    // An old token cannot be renewed now.
    return !user.emailVerified && user.providerData.every(({ providerId }) => providerId === "password");
  }
}

/**
 * The way by e-mail for `auth`, with the functions of Firebase in `sdk`. `onChange({ user, isWaiting, isConfirmed })` is
 * called when somebody is signed in or out, and when the address is confirmed: then `isConfirmed` is true once. An account that
 * is waiting can send nothing.
 */
export function openEmailWay({ sdk, auth, onChange, page = document }) {
  let state = { user: null, isWaiting: false };
  let isMailing = false;
  let settling = Promise.resolve();
  let looking;
  let timer;
  let lookUntil = 0;

  async function readState() {
    const user = auth.currentUser;
    const isWaiting = await lacksConfirmation(user);
    // Somebody else has signed in meanwhile, or nobody is: that is settled next.
    if (auth.currentUser !== user) return;
    const before = state;
    state = { user, isWaiting };
    const isSameUser = before.user?.uid === user?.uid;
    if (isSameUser && before.isWaiting === isWaiting) return;
    const { password, email } = readStored();
    const isConfirmed = Boolean(user) && !isWaiting && ((isSameUser && before.isWaiting) || (Boolean(password) && isSameAddress(email, user.email)));
    if (isConfirmed) forgetAddress();
    onChange({ user, isWaiting, isConfirmed });
    watch();
  }
  /** Reads who is signed in and whether the address is confirmed, one after the other. */
  const settle = () => (settling = settling.then(readState));

  /** Asks Firebase whether the address is confirmed. Returns whether it still waits. */
  function look() {
    looking ??= (async () => {
      const user = auth.currentUser;
      await user?.reload();
      // The token of before says that the address is not confirmed, and the queue would refuse it.
      if (state.isWaiting && user?.emailVerified) await user.getIdToken(true);
      await settle();
      return state.isWaiting;
    })().finally(() => (looking = undefined));
    return looking;
  }

  function planLook() {
    clearTimeout(timer);
    if (!state.isWaiting || page.visibilityState !== "visible" || Date.now() >= lookUntil) return;
    timer = setTimeout(async () => {
      // Without a network the next time can be better. The button of the person says what is wrong.
      await look().catch(() => {});
      planLook();
    }, LOOK_EVERY_MS);
  }
  function watch() {
    lookUntil = Date.now() + LOOK_FOR_MS;
    planLook();
  }
  page.addEventListener("visibilitychange", () => {
    if (state.isWaiting && page.visibilityState === "visible") look().catch(() => {});
    watch();
  });

  /** How long the person has to wait for one more e-mail, in milliseconds. */
  const pauseLeft = () => Math.min(PAUSE_MS, Math.max(0, (readStored().mailed ?? 0) + PAUSE_MS - Date.now()));

  /** Sends the e-mail unless one has just been sent. Returns how long to wait for one more, 0 when it is sent. */
  async function sendMail() {
    const left = pauseLeft();
    if (left > 0) return left;
    const { user } = state;
    const { tried } = readStored();
    isMailing = true;
    // Before it is sent: the answer can be lost, or the page closed.
    store({ ...readStored(), email: user.email, tried: Date.now() });
    try {
      await sdk.sendEmailVerification(user);
    } catch (error) {
      if (error.code !== "auth/network-request-failed") store({ ...readStored(), tried });
      throw error;
    } finally {
      isMailing = false;
    }
    store({ ...readStored(), mailed: Date.now(), tried: undefined });
    watch();
    return 0;
  }

  /** Signs in with the password that this browser has kept; false when the account has another one now. */
  async function signInAgain(email, password) {
    try {
      await sdk.signInWithEmailAndPassword(auth, email, password);
      return true;
    } catch (error) {
      if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(error.code)) return false;
      throw error;
    }
  }

  /**
   * Makes the account and sends the e-mail. Returns false when the address has an account whose password is not here: only a
   * link to sign in leads into it. Without a `draftId` the draft stays the one that is stored.
   */
  async function begin(email, draftId = readStored().draftId) {
    isMailing = true;
    try {
      return await makeAccount(email, draftId);
    } finally {
      isMailing = false;
    }
  }
  async function makeAccount(email, draftId) {
    const stored = readStored();
    const isKnown = Boolean(stored.password) && isSameAddress(stored.email, email);
    const password = isKnown ? stored.password : randomPassword();
    // Before the account is made: when the answer is lost, the next try gets into it.
    store({ ...(isKnown && stored), email, password, draftId });
    try {
      await sdk.createUserWithEmailAndPassword(auth, email, password);
    } catch (error) {
      if (error.code === "auth/network-request-failed") throw error;
      if (error.code !== "auth/email-already-in-use") {
        store(stored);
        throw error;
      }
      if (!isKnown || !(await signInAgain(email, password))) {
        store(isKnown ? { draftId } : { ...stored, draftId });
        return false;
      }
    }
    await settle();
    if (state.isWaiting) await sendMail();
    return true;
  }

  /**
   * Gives up the address that waits, also a wrong one: its account is deleted. Returns the address, or undefined when it has
   * been confirmed meanwhile and stays.
   */
  async function giveUp() {
    if (!(await look())) return undefined;
    const { user } = state;
    const { password } = readStored();
    try {
      await sdk.deleteUser(user);
    } catch (error) {
      if (error.code !== "auth/requires-recent-login") throw error;
      if (password && (await signInAgain(user.email, password))) await sdk.deleteUser(auth.currentUser);
      else await sdk.signOut(auth);
    }
    forgetAddress();
    await settle();
    return user.email;
  }

  auth.onAuthStateChanged(settle);

  return {
    get user() {
      return state.user;
    },
    get isWaiting() {
      return state.isWaiting;
    },
    get isMailing() {
      return isMailing;
    },
    /** What this browser knows of the e-mail to the address that waits: `sent`, `unsure` or `none`. */
    get mail() {
      const { mailed, tried } = readStored();
      return mailed ? "sent" : tried ? "unsure" : "none";
    },
    begin,
    look,
    sendMail,
    giveUp,
    settle,
  };
}
