// Whether what signing in and sending need can be reached from here: the servers of Google, or nothing at all. Nothing here touches the
// page, account.js says what it means. Tests: test/reach.test.mjs.

/** The answers of the servers cannot be read by a page, only that they came. No document of Firestore is read, and nothing is sent. */
export const SERVERS = ["https://identitytoolkit.googleapis.com/v1/", "https://firestore.googleapis.com/v1/projects/open-launches/"];
/** A small file of our own site. */
export const OWN = new URL("./firebase-config.js", import.meta.url).href;
/** So long an answer may take before the person hears of it. A later one takes that back. */
export const LIMIT_MS = 8000;
/** So often it is tried again while the device is offline. */
export const RETRY_MS = 5000;

/**
 * Asks and calls `onChange` with what is known now, each time that it is something else: `reached`; `blocked` when our own site
 * answers and a server of Google does not; `offline` when the browser says so or our own site fails too, which time alone never
 * proves; `slow` when after LIMIT_MS there is nothing to say. It is a hint: only a real try shows whether signing in works. What
 * has failed is asked once more when the connection is back. Returns a function that ends it.
 */
export function checkReach(onChange, { fetch = globalThis.fetch.bind(globalThis), isOnline = () => navigator.onLine, events = globalThis } = {}) {
  /** By address: `true` came, `false` failed, undefined on its way. */
  const answers = {};
  let isEnded = false;
  let isLate = false;
  let said;
  let limit;
  let retry;

  const lacks = (url) => answers[url] === false || (isLate && !answers[url]);
  function stateNow() {
    if (SERVERS.every((url) => answers[url])) return "reached";
    if (!SERVERS.some(lacks)) return undefined;
    if (!isOnline() || answers[OWN] === false) return "offline";
    return answers[OWN] ? "blocked" : isLate ? "slow" : undefined;
  }
  function tell() {
    if (isEnded) return;
    const now = stateNow();
    if (now === "offline") retry ??= setTimeout(askAgain, RETRY_MS);
    if (!now || now === said) return;
    said = now;
    onChange(now);
  }
  async function ask(url) {
    answers[url] = undefined;
    const options = url === OWN ? {} : { mode: "no-cors", credentials: "omit", referrerPolicy: "no-referrer" };
    answers[url] = await fetch(url, { cache: "no-store", ...options }).then(() => true, () => false);
    tell();
  }
  function start(urls) {
    isLate = false;
    clearTimeout(limit);
    limit = setTimeout(() => {
      isLate = true;
      tell();
    }, LIMIT_MS);
    urls.forEach(ask);
  }
  function askAgain() {
    clearTimeout(retry);
    retry = undefined;
    // What is still on its way may come.
    start([OWN, ...SERVERS].filter((url) => answers[url] === false));
    tell();
  }

  events.addEventListener("online", askAgain);
  start([OWN, ...SERVERS]);
  return () => {
    isEnded = true;
    clearTimeout(limit);
    clearTimeout(retry);
    events.removeEventListener("online", askAgain);
  };
}

/** Whether the code says that a server has a fault of its own. "auth/internal-error" does not: a script that is blocked gives it too. */
export const isFault = (code = "") => ["INTERNAL", "UNAVAILABLE", "DEADLINE_EXCEEDED", "UNKNOWN", "ABORTED"].includes(code) || /^HTTP_5|^auth\/.*(?:internal-error-|unavailable|backend-error)/u.test(code);
