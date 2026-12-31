// Signing in by e-mail with a Firebase in memory, which behaves as its documentation and its library say. Nothing is sent.

import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

import { endLink, isToResume, linkOnWay, LOOK_EVERY_MS, LOOK_FOR_MS, openEmailWay, PAUSE_MS, readStored, store } from "../site/contribute/email-way.js";

const FRESH_MS = 5 * 60 * 1000;
const ADDRESS = "anna@example.org";
/** What somebody has pressed and signs in for. */
const [ASK_1, ASK_2] = ["a:1", "a:2"].map((id) => ({ action: "correct", kind: "launch", id, lat: 47, lon: 11 }));
const fail = (code) => {
  throw Object.assign(new Error(code), { code: `auth/${code}` });
};

/** The accounts of Firebase, and `open()` for a browser or a tab with its own sign-in. `faults` has a code for the next calls. */
function fakeFirebase() {
  const accounts = new Map();
  const mails = [];
  /** Where the button on the page leads that each e-mail opens. */
  const buttons = [];
  const links = [];
  const faults = {};
  let last = 0;
  const reach = (name) => {
    const code = faults[name] ?? faults.all;
    if (code) fail(code);
  };
  const find = (email) => [...accounts.values()].find((it) => it.email === email.toLowerCase());
  function open() {
    const listeners = [];
    const calls = { reload: 0 };
    const auth = { currentUser: null, onAuthStateChanged: (listener) => listeners.push(listener) };
    const setUser = (user) => {
      auth.currentUser = user;
      for (const listener of listeners) listener(user);
    };
    const signIn = (account, provider = "password") => {
      account.signedIn = Date.now();
      let claims = { email_verified: account.isVerified };
      const user = {
        uid: account.uid, email: account.email, emailVerified: account.isVerified, providerData: [{ providerId: provider }],
        async reload() {
          calls.reload += 1;
          reach("reload");
          if (!accounts.has(account.uid)) {
            setUser(null);
            fail("user-token-expired");
          }
          user.emailVerified = account.isVerified;
        },
        async getIdToken(isForced) {
          reach("token");
          if (isForced) claims = { email_verified: account.isVerified };
        },
        async getIdTokenResult() {
          reach("token");
          return { signInProvider: provider, claims };
        },
      };
      setUser(user);
    };
    const sdk = {
      async createUserWithEmailAndPassword(_, email, password) {
        reach("create");
        if (!/@.+\../u.test(email)) fail("invalid-email");
        if (find(email)) fail("email-already-in-use");
        const account = { uid: `uid-${(last += 1)}`, email: email.toLowerCase(), password, isVerified: false };
        accounts.set(account.uid, account);
        reach("answer");
        signIn(account);
      },
      async signInWithEmailAndPassword(_, email, password) {
        reach("signIn");
        if (find(email)?.password !== password) fail("invalid-credential");
        signIn(find(email));
      },
      async sendEmailVerification({ email }, { url } = {}) {
        reach("mail");
        mails.push(email);
        buttons.push(url);
      },
      async sendSignInLinkToEmail(_, email, { url }) {
        reach("link");
        links.push([email, url]);
      },
      async deleteUser({ uid }) {
        reach("delete");
        if (Date.now() - accounts.get(uid).signedIn > FRESH_MS) fail("requires-recent-login");
        accounts.delete(uid);
        setUser(null);
      },
      signOut: async () => setUser(null),
    };
    const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const show = (visibilityState) => {
      page.visibilityState = visibilityState;
      page.dispatchEvent(new Event("visibilitychange"));
    };
    const changes = [];
    const way = openEmailWay({ sdk, auth, page, onChange: ({ user, ...change }) => changes.push({ email: user?.email, ...change }) });
    return { way, auth, calls, changes, show, signIn, setUser };
  }
  return { accounts, mails, buttons, links, faults, find, open, confirm: (email = ADDRESS) => (find(email).isVerified = true) };
}

let stored;
let firebase;
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2027-03-01T12:00:00Z") });
  stored = new Map();
  globalThis.localStorage = {
    getItem: (name) => stored.get(name) ?? null,
    setItem: (name, value) => stored.set(name, value),
    removeItem: (name) => stored.delete(name),
  };
  store(null);
  firebase = fakeFirebase();
});

/** Lets all promises go on that wait for nothing else. */
const rest = () => new Promise((resolve) => setImmediate(resolve));
/** The time goes on in steps, as looks at the account are planned one after the other. */
async function pass(ms) {
  for (let left = ms; left > 0; left -= LOOK_EVERY_MS) {
    mock.timers.tick(Math.min(left, LOOK_EVERY_MS));
    await rest();
  }
}

test("the page that the e-mail opens has a button back to the place, if there is one to go back to", async () => {
  const { way } = firebase.open();
  const url = "https://example.org/contribute/?ask=correct&place=pge:1";
  await way.begin(ADDRESS, ASK_1, url);
  await pass(PAUSE_MS);
  await way.sendMail(url);
  await pass(PAUSE_MS);
  await way.sendMail();
  assert.deepEqual(firebase.buttons, [url, url, undefined]);
});

test("a new address gets an account that waits, one e-mail, and is signed in when it is confirmed", async () => {
  const { way, changes, calls } = firebase.open();
  assert.equal(await way.begin(ADDRESS, ASK_1), true);
  assert.deepEqual([way.isWaiting, way.mail, way.isMailing, firebase.mails], [true, "sent", false, [ADDRESS]]);
  assert.ok(readStored().password.length >= 32);
  await pass(LOOK_EVERY_MS);
  assert.deepEqual([calls.reload, way.isWaiting], [1, true]);

  firebase.confirm();
  await pass(LOOK_EVERY_MS);
  assert.deepEqual(changes, [
    { email: ADDRESS, isWaiting: true, isConfirmed: false },
    { email: ADDRESS, isWaiting: false, isConfirmed: true },
  ]);
  assert.equal((await way.user.getIdTokenResult()).claims.email_verified, true, "the rules read the token");
  assert.deepEqual(readStored(), { ask: ASK_1 }, "the address and the password are forgotten");
  await pass(10 * LOOK_EVERY_MS);
  assert.equal(calls.reload, 2, "nothing is asked any more");
});

test("the page asks only while it is in view, at once when it comes back, and not for ever", async () => {
  const { way, show, calls } = firebase.open();
  await way.begin(ADDRESS);
  show("hidden");
  await pass(2 * LOOK_EVERY_MS);
  assert.equal(calls.reload, 0);
  show("visible");
  await rest();
  assert.equal(calls.reload, 1);
  await pass(2 * LOOK_FOR_MS);
  const { reload } = calls;
  assert.ok(reload > 10 && reload <= 1 + LOOK_FOR_MS / LOOK_EVERY_MS, String(reload));
  firebase.confirm();
  assert.equal(await way.look(), false, "the button works after that");
});

test("a page that is loaded anew goes on with the account, also when the address was confirmed meanwhile", async () => {
  await firebase.open().way.begin(ADDRESS, ASK_1);
  assert.equal(isToResume(), true);
  for (const isVerified of [false, true]) {
    const { way, signIn, changes } = firebase.open();
    signIn(firebase.find(ADDRESS));
    await way.settle();
    firebase.find(ADDRESS).isVerified = isVerified;
    assert.equal(await way.look(), !isVerified);
    assert.deepEqual([changes.at(-1).isConfirmed, readStored().ask], [isVerified, ASK_1]);
  }
  assert.equal(isToResume(), false);
  store({ email: ADDRESS, password: "x", mailed: Date.now() - 25 * 60 * 60 * 1000 });
  assert.equal(isToResume(), false, "a day later only when the person signs in");
});

test("a confirmation without a new token is not one yet", async () => {
  const { way } = firebase.open();
  await way.begin(ADDRESS);
  firebase.confirm();
  firebase.faults.token = "network-request-failed";
  await assert.rejects(way.look(), { code: "auth/network-request-failed" });
  assert.equal(way.isWaiting, true);
  delete firebase.faults.token;
  assert.equal(await way.look(), false);
});

test("an address with an account whose password is not here is left as it is, for the link", async () => {
  await firebase.open().way.begin(ADDRESS);
  stored.clear();
  const { way, changes } = firebase.open();
  assert.equal(await way.begin(ADDRESS.toUpperCase(), ASK_1), false);
  assert.deepEqual([way.isWaiting, changes, readStored(), firebase.mails.length], [false, [], { ask: ASK_1 }, 1]);
});

test("a second try after the page was loaded anew keeps what was pressed, for a new address and for one with an account", async () => {
  firebase.faults.create = "network-request-failed";
  await assert.rejects(firebase.open().way.begin(ADDRESS, ASK_1));
  delete firebase.faults.create;
  const { way } = firebase.open();
  await way.begin(ADDRESS);
  assert.deepEqual(readStored().ask, ASK_1);
  assert.equal(await way.giveUp(), ADDRESS);
  await way.begin("anna@example.com");
  firebase.confirm("anna@example.com");
  await way.look();
  assert.deepEqual(readStored(), { ask: ASK_1 });

  // A link was asked for, and it is too old.
  store({ email: "anna@example.com", ask: ASK_2 });
  assert.equal(await firebase.open().way.begin("anna@example.com"), false);
  assert.deepEqual(readStored(), { email: "anna@example.com", ask: ASK_2 });
});

test("this browser gets back into the account that it has begun, by the same address", async () => {
  const { way, setUser } = firebase.open();
  await way.begin(ADDRESS, ASK_1);
  setUser(null);
  await way.settle();
  assert.equal(await way.begin("Anna@Example.org", ASK_2), true);
  assert.deepEqual([way.isWaiting, firebase.mails.length, firebase.accounts.size], [true, 1, 1], "no second e-mail within the pause");
  assert.deepEqual(readStored().ask, ASK_2);

  setUser(null);
  await way.settle();
  firebase.confirm();
  assert.equal(await way.begin(ADDRESS), true);
  assert.deepEqual([way.isWaiting, readStored()], [false, { ask: ASK_2 }]);
});

test("a lost answer does not lock the person out", async () => {
  const { way } = firebase.open();
  firebase.faults.answer = "network-request-failed";
  await assert.rejects(way.begin(ADDRESS), { code: "auth/network-request-failed" });
  assert.deepEqual([firebase.accounts.size, way.isMailing], [1, false]);
  delete firebase.faults.answer;
  assert.equal(await way.begin(ADDRESS), true);
  assert.deepEqual([way.isWaiting, firebase.mails], [true, [ADDRESS]]);
});

test("a wrong address is given up with its account, also when the sign-in is too old for that", async () => {
  const { way } = firebase.open();
  for (const wait of [0, 2 * FRESH_MS]) {
    await way.begin("ana@example.org");
    await pass(wait);
    assert.equal(await way.giveUp(), "ana@example.org");
    assert.deepEqual([firebase.accounts.size, stored.size, way.user, way.isWaiting], [0, 0, null, false]);
  }
  await way.begin(ADDRESS);
  assert.equal(firebase.mails.at(-1), ADDRESS, "without a pause");

  await pass(2 * FRESH_MS);
  stored.clear();
  await way.giveUp();
  assert.deepEqual([way.user, firebase.accounts.size], [null, 1], "without the password the person only gets out");
});

test("an address that was confirmed meanwhile is not deleted", async () => {
  const { way, changes } = firebase.open();
  await way.begin(ADDRESS);
  firebase.confirm();
  assert.equal(await way.giveUp(), undefined);
  assert.deepEqual([firebase.accounts.size, changes.at(-1).isConfirmed], [1, true]);
});

test("without a network nothing is given up", async () => {
  const { way } = firebase.open();
  await way.begin(ADDRESS);
  firebase.faults.all = "network-request-failed";
  await assert.rejects(way.giveUp(), { code: "auth/network-request-failed" });
  assert.deepEqual([way.isWaiting, firebase.accounts.size, Boolean(readStored().password)], [true, 1, true]);
});

test("one more e-mail is sent after a pause; one that could not be sent needs none", async () => {
  const { way } = firebase.open();
  firebase.faults.mail = "quota-exceeded";
  await assert.rejects(way.begin(ADDRESS), { code: "auth/quota-exceeded" });
  assert.deepEqual([way.isWaiting, way.mail, way.isMailing, isToResume()], [true, "none", false, false]);
  delete firebase.faults.mail;
  assert.equal(await way.sendMail(), 0);
  await pass(20_000);
  assert.equal(await way.sendMail(), PAUSE_MS - 20_000);
  await pass(PAUSE_MS);
  assert.equal(await way.sendMail(), 0);
  assert.equal(firebase.mails.length, 2);
});

test("an e-mail whose answer is lost may have been sent, and the page goes on with it", async () => {
  const { way } = firebase.open();
  firebase.faults.mail = "network-request-failed";
  await assert.rejects(way.begin(ADDRESS), { code: "auth/network-request-failed" });
  assert.deepEqual([way.mail, isToResume()], ["unsure", true]);
  firebase.faults.mail = "too-many-requests";
  await assert.rejects(way.sendMail(), { code: "auth/too-many-requests" });
  assert.equal(way.mail, "unsure");
  delete firebase.faults.mail;
  assert.equal(await way.sendMail(), 0);
  assert.equal(way.mail, "sent");
});

test("an address that is refused leaves nothing behind", async () => {
  const { way } = firebase.open();
  await assert.rejects(way.begin("anna@example"), { code: "auth/invalid-email" });
  assert.deepEqual(readStored(), {});
  store({ email: "old@example.org", ask: ASK_1 });
  firebase.faults.create = "too-many-requests";
  await assert.rejects(way.begin(ADDRESS), { code: "auth/too-many-requests" });
  assert.deepEqual(readStored(), { email: "old@example.org", ask: ASK_1 }, "a link that is on its way still works");
});

test("accounts that came by a link, Google or GitHub do not wait", async () => {
  for (const [provider, isVerified] of [["password", true], ["google.com", true], ["github.com", false]]) {
    const { way, signIn, changes, calls } = firebase.open();
    signIn({ uid: provider, email: ADDRESS, isVerified }, provider);
    await way.settle();
    assert.deepEqual(changes, [{ email: ADDRESS, isWaiting: false, isConfirmed: false }], provider);
    assert.equal(calls.reload, 0);
  }
});

test("an account that is deleted elsewhere signs the page out", async () => {
  const { way, changes } = firebase.open();
  await way.begin(ADDRESS);
  firebase.accounts.clear();
  await assert.rejects(way.look(), { code: "auth/user-token-expired" });
  await way.settle();
  assert.deepEqual([way.isWaiting, changes.at(-1).email], [false, undefined]);
});

test("a browser that stores nothing goes on while the page is open", async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => fail("full"), removeItem() {} };
  const { way, setUser } = firebase.open();
  await way.begin(ADDRESS);
  setUser(null);
  await way.settle();
  assert.equal(await way.begin(ADDRESS), true);
  assert.equal(await way.giveUp(), ADDRESS);
  assert.deepEqual(readStored(), {});
});

test("a link to sign in has the pause of the other e-mails, also after the page was loaded anew and for another address", async () => {
  const url = "https://example.org/?ask=add";
  assert.equal(await firebase.open().way.sendLink(ADDRESS, url), 0);
  assert.deepEqual([linkOnWay(), isToResume(), firebase.links], [ADDRESS, true, [[ADDRESS, url]]]);
  mock.timers.tick(20_000);
  const { way } = firebase.open();
  for (const email of [ADDRESS, ADDRESS.toUpperCase(), "bert@example.org"]) assert.equal(await way.sendLink(email, url), PAUSE_MS - 20_000, email);
  assert.equal(firebase.links.length, 1);
  mock.timers.tick(PAUSE_MS - 20_000);
  assert.equal(await way.sendLink(ADDRESS, url), 0);
  assert.equal(firebase.links.length, 2);
});

test("who takes another way does not wait for the link, and its pause stays", async () => {
  const { way } = firebase.open();
  await way.sendLink(ADDRESS, "x");
  endLink();
  assert.deepEqual([linkOnWay(), isToResume()], ["", false]);
  await way.begin("bert@example.org");
  assert.equal(await way.giveUp(), "bert@example.org");
  assert.equal(await way.sendLink("bert@example.org", "x"), PAUSE_MS);
  assert.equal(linkOnWay(), "", "to this address nothing was sent");
  assert.equal(await way.sendLink(ADDRESS, "x"), PAUSE_MS);
  assert.equal(linkOnWay(), ADDRESS, "the one before is still good");
});

test("a link that was refused starts no pause, and one of yesterday is not awaited", async () => {
  const { way } = firebase.open();
  firebase.faults.link = "quota-exceeded";
  await assert.rejects(way.sendLink(ADDRESS, "x"), { code: "auth/quota-exceeded" });
  assert.equal(linkOnWay(), "");
  delete firebase.faults.link;
  assert.equal(await way.sendLink(ADDRESS, "x"), 0);
  mock.timers.tick(25 * 60 * 60 * 1000);
  assert.deepEqual([linkOnWay(), isToResume()], ["", false]);
});

test("a clock that was ahead at the first e-mail leaves no pause", async () => {
  const { way } = firebase.open();
  mock.timers.setTime(Date.parse("2027-03-02T12:00:00Z"));
  await way.sendLink(ADDRESS, "x");
  await way.begin("bert@example.org");
  mock.timers.setTime(Date.parse("2027-03-01T12:00:00Z"));
  assert.equal(await way.sendMail(), 0);
  assert.equal(await way.sendMail(), PAUSE_MS);
  assert.equal(await way.sendLink(ADDRESS, "x"), 0);
  assert.equal(await way.sendLink(ADDRESS, "x"), PAUSE_MS);
});
