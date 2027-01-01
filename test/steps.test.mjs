// The way of a contribution through the pages of the form.

import assert from "node:assert/strict";
import { test } from "node:test";

import { askOfLink, BASICS, checkOf, firstPart, isForAnother, isPlacedIn, LINK_NAMES, linkOf, nextPart, partToRestore, readCheck, readPressed, RING, sendState, stepsOf, topicsIn, wayBack } from "../site/contribute/steps.js";

/** The parts that a person sees who only presses the main button. */
function wayOf(action, kind) {
  const parts = [firstPart(action)];
  for (let isFirst = action === "add"; parts.length < 9; ) {
    const next = nextPart({ part: parts.at(-1), isFirst }, kind);
    if (!next) break;
    isFirst &&= next !== "list";
    parts.push(next);
  }
  return parts;
}

test("each action has its way to the end", () => {
  assert.deepEqual(wayOf("add", "launch"), [BASICS, "wind", "place-landings", "list", "check"]);
  assert.deepEqual(wayOf("add", "landing"), [BASICS, "list", "check"]);
  assert.deepEqual(wayOf("correct", "launch"), ["list", "check"]);
  assert.deepEqual(wayOf("gone", "launch"), ["check"]);
});

test("a topic opened from the list leads back to it", () => {
  assert.equal(nextPart({ part: "wind", isFirst: false }, "launch"), undefined);
  assert.deepEqual(topicsIn("wind"), ["wind"]);
  assert.deepEqual(topicsIn("check"), []);
  assert.equal(nextPart({ part: "place-landings", isFirst: false }, "launch"), undefined);
  assert.deepEqual(topicsIn(RING), [], "the ring is left by Back, and takes back nothing");
});

test("the steps show what is done, also when a topic is open", () => {
  const states = (...args) => stepsOf(...args).map(([name, state]) => `${name} ${state}`);
  assert.deepEqual(states("correct", "wind"), ["change now", "check later"]);
  assert.deepEqual(states("correct", "check"), ["change done", "check now"]);
  assert.deepEqual(states("gone", "check"), ["check now"]);
});

test("sending asks for one thing at a time", () => {
  assert.equal(sendState({ isLoading: true }), "wait");
  assert.equal(sendState({}), "choose");
  assert.equal(sendState({ isWaiting: true, isSignedIn: true }), "mail", "an address that is not confirmed cannot send");
  assert.equal(sendState({ hasLink: true }), "link");
  assert.equal(sendState({ isSignedIn: true, hasLink: true }), "agree");
  assert.equal(sendState({ isSignedIn: true, hasAgreed: true }), "ready");
  assert.equal(sendState({ hasAgreed: true }), "choose", "also who has agreed signs in");
  assert.equal(sendState({ isSending: true, isSignedIn: true, hasAgreed: true }), "sending");
  assert.equal(sendState({ isSent: true }), "sent", "also after signing out");
});

test("who has to sign in does it first, and the number of steps stays up to the end", () => {
  const names = (...args) => stepsOf(...args).map(([name, state]) => `${name} ${state}`);
  const hasSignIn = true;
  assert.deepEqual(names("correct", "sign-in", { hasSignIn }), ["sign-in now", "change later", "check later"]);
  assert.deepEqual(names("add", BASICS, { hasSignIn }), ["sign-in done", "change now", "check later"]);
  assert.deepEqual(names("gone", "check", { hasSignIn }), ["sign-in done", "check now"]);
  for (const part of ["list", "wind", "check"]) assert.equal(stepsOf("correct", part, { hasSignIn }).length, 3, part);
  assert.equal(stepsOf("correct", "list").length, 2, "who is signed in does not see it");
});

test("what was pressed comes back from the storage or an address as it was", () => {
  const read = (value) => {
    const pressed = readPressed(JSON.parse(JSON.stringify(value)));
    return pressed && JSON.parse(JSON.stringify(pressed));
  };
  const place = { lat: 47, lon: 11, name: "", isLanding: false };
  const view = { zoom: 15, lat: 47, lon: 11 };
  const all = [
    { action: "correct", kind: "launch", id: "pge:1", ...place },
    { action: "correct", kind: "launch", id: "pge:1", ...place, part: "wind" },
    { action: "gone", kind: "landing", id: "pge:landing-1", ...place },
    { action: "correct", kind: "launch", id: "pge:1", ...place, part: "check", draftId: "x" },
    { action: "add", kind: "launch", ...place, name: "Hill" },
    { action: "translate", kind: "launch", id: "pge:1", ...place, text: "0123456789abcdef", into: "en" },
    { action: "add", isRing: true, view, name: "Hill", isLanding: true, isAnew: false },
    { action: "add", isRing: true, lat: 47, lon: 11, view, name: "", isLanding: false, isAnew: true },
  ];
  for (const value of all) assert.deepEqual(read(value), value);
  for (const wrong of [{}, { text: "x", into: "en" }, { text: "0123456789abcdef", into: "../en" }]) assert.equal(read({ action: "translate", kind: "launch", id: "pge:1", ...place, ...wrong }), undefined);
});

test("a link says the action and the id of the place, or where a new one is", () => {
  const view = { zoom: 5, lat: 48, lon: 9 };
  const read = (link) => askOfLink(new URLSearchParams(link), view);
  const place = { lat: 47.123, lon: 11.456, name: "Secret", isLanding: false };
  const links = [
    [{ action: "correct", kind: "launch", id: "pge:1", ...place }, "ask=correct&place=pge%3A1"],
    [{ action: "correct", kind: "launch", id: "pge:1", ...place, part: "wind" }, "ask=wind&place=pge%3A1"],
    [{ action: "correct", kind: "launch", id: "pge:1", ...place, part: "check", draftId: "x" }, "ask=correct&place=pge%3A1"],
    [{ action: "gone", kind: "landing", id: "pge:landing-1", ...place }, "ask=gone&place=pge%3Alanding-1"],
    [{ action: "translate", kind: "launch", id: "pge:1", ...place, text: "0123456789abcdef", into: "pt-BR" }, "ask=translate&place=pge%3A1&text=0123456789abcdef&into=pt-BR"],
    [{ action: "add", isRing: true, name: "Secret", view: { zoom: 15, lat: 47.123456789, lon: -11.4 } }, "ask=add&map=15%2F47.12346%2F-11.4"],
    [{ action: "add", isRing: true, ...place, view: { zoom: 15, lat: 47, lon: 11 } }, "ask=add&map=15%2F47%2F11&at=47.123%2F11.456"],
    [{ action: "add", isRing: true, ...place, isAnew: true, view: { zoom: 15, lat: 47, lon: 11 } }, "ask=add&map=15%2F47%2F11&from=47.123%2F11.456"],
    [{ action: "add", kind: "landing", ...place, draftId: "x" }, "ask=add&kind=landing&at=47.123%2F11.456"],
  ];
  for (const [ask, link] of links) {
    assert.equal(linkOf(ask), link);
    assert.equal(linkOf(read(link)), link, "it is read as it was written");
    assert.equal(read(link).name, "");
  }
  assert.deepEqual(read("ask=add&map=15/47/11&from=47.1/11.1"), { action: "add", isRing: true, lat: 47.1, lon: 11.1, view: { zoom: 15, lat: 47, lon: 11 }, name: "", isLanding: false, isAnew: true });
  assert.deepEqual([read("ask=wind&place=pge:1").part, read("ask=gone&place=pge:landing-1").kind, read("ask=add").view], ["wind", "landing", view]);
});

test("what is wrong in the link for a new place is left out", () => {
  const view = { zoom: 5, lat: 48, lon: 9 };
  const ring = { action: "add", isRing: true, lat: undefined, lon: undefined, view, name: "", isLanding: false, isAnew: false };
  for (const link of ["map=15", "map=99/47/11", "map=15/91/11", "map=x/47/11", "at=47", "at=47/181&kind=launch", "from=a/b", "kind=launch"]) {
    assert.deepEqual(askOfLink(new URLSearchParams(`ask=add&${link}`), view), ring, link);
  }
  for (const kind of ["hut", "constructor", ""]) assert.deepEqual(askOfLink(new URLSearchParams(`ask=add&at=47/11&kind=${kind}`), view), { ...ring, lat: 47, lon: 11 });
});

test("the link of an e-mail has a check value of its address, and not the address", async () => {
  const check = await checkOf("anna@example.org");
  assert.match(check, /^[0-9a-f]{6}$/u);
  assert.equal(await checkOf("Anna@Example.ORG"), check);
  const ask = { action: "correct", kind: "launch", id: "pge:1", lat: 47, lon: 11 };
  const query = new URLSearchParams(linkOf(ask, check));
  assert.equal(query.toString(), `ask=correct&place=pge%3A1&for=${check}`);
  assert.equal(linkOf(undefined, check), `for=${check}`, "nothing was pressed");
  assert.equal(readCheck(query), check);
  assert.equal(linkOf(askOfLink(query, { zoom: 5, lat: 48, lon: 9 })), linkOf(ask), "what was pressed is read as without it");
  for (const name of query.keys()) assert.ok(LINK_NAMES.includes(name), `${name} disappears from the address`);
});

test("a check value that is wrong or missing counts as none", () => {
  for (const value of ["", "abcde", "abcdef0", "ABCDEF", "abcdeg", " abcdef", "abcdef\n", "<b>abc", "anna@example.org"]) {
    assert.equal(readCheck(new URLSearchParams({ for: value })), "", JSON.stringify(value));
  }
  assert.equal(readCheck(new URLSearchParams("ask=correct&place=pge:1")), "");
});

test("only a link that is surely for another address asks who goes on", async () => {
  const check = await checkOf("anna@example.org");
  assert.equal(await isForAnother(check, "ben@example.org"), true);
  assert.equal(await isForAnother(check, "ANNA@example.org"), false);
  for (const address of [null, undefined, ""]) assert.equal(await isForAnother(check, address), false, "an account without an address");
  assert.equal(await isForAnother("", "ben@example.org"), false, "an old link");
  for (const other of [{ isSignedIn: true, hasAgreed: true }, { isSignedIn: true, isWaiting: true }]) assert.equal(sendState({ ...other, isOther: true }), "other");
});

test("a link with anything else opens nothing", () => {
  const view = { zoom: 5, lat: 48, lon: 9 };
  for (const link of ["", "place=pge:1", "ask=correct", "ask=x&place=pge:1", "ask=constructor&place=pge:1", "ask=correct&place=<b>", 'ask={"action":"add","name":"Call me"}']) {
    assert.equal(askOfLink(new URLSearchParams(link), view), undefined, link);
  }
  assert.equal(askOfLink(new URLSearchParams("ask=correct&place=pge:1&name=Your account is locked"), view).name, "");
});

test("what nobody could have pressed is not opened", () => {
  const good = { action: "correct", kind: "launch", id: "pge:1", lat: 47, lon: 11 };
  const wrong = [
    null, "x", 5, {}, { ...good, action: "constructor" }, { ...good, kind: "hut" }, { ...good, id: undefined }, { ...good, id: "<b>" }, { ...good, id: "pge:landing-1" },
    { ...good, lat: 91 }, { ...good, lon: "x" }, { ...good, name: {} }, { ...good, action: "add" }, { action: "add", isRing: true }, { action: "correct", isRing: true, view: { zoom: 3, lat: 1, lon: 1 } },
  ];
  for (const value of wrong) assert.equal(readPressed(value), undefined, JSON.stringify(value));
  assert.equal(readPressed({ ...good, part: "constructor" }).part, undefined);
  assert.equal(readPressed({ ...good, kind: "landing", id: "pge:landing-1", part: "wind" }).part, undefined, "a landing place has no wind");
});

test("what an older page remembers of its step to send opens the check", () => {
  assert.deepEqual(["send", "check", "wind"].map(partToRestore), ["check", "check", "wind"]);
  assert.equal(readPressed({ action: "gone", kind: "launch", id: "pge:1", lat: 47, lon: 11, part: "send" }).part, "check");
});

test("Back keeps a form open that would lose something", () => {
  assert.equal(wayBack(0, () => true), "stay");
  assert.equal(wayBack(0, () => false), "leave");
  assert.equal(wayBack(2, () => true), "part", "the part before is in the form");
  assert.equal(wayBack(), "leave", "from the sign-in");
});

test("a marker moves only in the part that asks for its place, not while the form is checked and sent", () => {
  for (const part of ["list", "check", "wind", BASICS]) assert.ok(!isPlacedIn("position", part) && !isPlacedIn("place-parking", part), part);
  assert.ok(isPlacedIn("position", "position") && isPlacedIn("place-parking", "place-parking"));
});
