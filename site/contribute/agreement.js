// Who has agreed to the licence in this browser: by the account and the exact text, so a text that has changed is asked anew. What is
// sent has the text of its own; this only says whether to ask. Tests: test/agreement.test.mjs.

export const AGREED = "launch-sites-agreed";

/** The same for as long as the page is open: a browser can store nothing. */
const agreedHere = new Map();

function readStored() {
  try {
    return Object(JSON.parse(localStorage.getItem(AGREED)));
  } catch {
    return {};
  }
}

function store(agreed) {
  try {
    if (Object.keys(agreed).length > 0) localStorage.setItem(AGREED, JSON.stringify(agreed));
    else localStorage.removeItem(AGREED);
  } catch {
    // Then it holds until the page is closed.
  }
}

export const hasAgreed = (uid, text) => agreedHere.get(uid) === text || readStored()[uid] === text;

export function agree(uid, text) {
  agreedHere.set(uid, text);
  store({ ...readStored(), [uid]: text });
}

/** The account is deleted. */
export function forgetAgreement(uid) {
  agreedHere.delete(uid);
  const { [uid]: _, ...others } = readStored();
  store(others);
}
