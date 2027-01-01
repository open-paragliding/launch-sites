// The way of a contribution through the pages of the form.

import assert from "node:assert/strict";
import { test } from "node:test";

import { askOfLink, BASICS, firstPart, isPlacedIn, linkOf, nextPart, partToRestore, readPressed, RING, sendState, stepsOf, topicsIn, wayBack } from "../site/contribute/steps.js";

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
  assert.deepEqual(wayOf("add", "launch"), [BASICS, "wind", "place-landings", "list", "check", "send"]);
  assert.deepEqual(wayOf("add", "landing"), [BASICS, "list", "check", "send"]);
  assert.deepEqual(wayOf("correct", "launch"), ["list", "check", "send"]);
  assert.deepEqual(wayOf("gone", "launch"), ["check", "send"]);
});

test("a topic opened from the list leads back to it", () => {
  assert.equal(nextPart({ part: "wind", isFirst: false }, "launch"), undefined);
  assert.deepEqual(topicsIn("wind"), ["wind"]);
  assert.deepEqual(topicsIn("check"), []);
  assert.equal(nextPart({ part: "place-landings", isFirst: false }, "launch"), undefined);
  assert.deepEqual(topicsIn(RING), [], "the ring is left by Back, and takes back nothing");
});

test("the steps show what is done, also when a topic is open and when it is sent", () => {
  const states = (...args) => stepsOf(...args).map(([name, state]) => `${name} ${state}`);
  assert.deepEqual(states("correct", "wind"), ["change now", "check later", "send later"]);
  assert.deepEqual(states("correct", "send"), ["change done", "check done", "send now"]);
  assert.deepEqual(states("gone", "check"), ["check now", "send later"]);
  assert.deepEqual(states("add", "send", { isSent: true }), ["change done", "check done", "send done"]);
});

test("the last step asks for one thing at a time", () => {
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
  assert.deepEqual(names("correct", "sign-in", { hasSignIn }), ["sign-in now", "change later", "check later", "send later"]);
  assert.deepEqual(names("add", BASICS, { hasSignIn }), ["sign-in done", "change now", "check later", "send later"]);
  assert.deepEqual(names("gone", "check", { hasSignIn }), ["sign-in done", "check now", "send later"]);
  for (const part of ["list", "wind", "check", "send"]) assert.equal(stepsOf("correct", part, { hasSignIn }).length, 4, part);
  assert.equal(stepsOf("correct", "send", { hasSignIn, isSent: true }).length, 4);
  assert.equal(stepsOf("correct", "list").length, 3, "who is signed in does not see it");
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
    { action: "correct", kind: "launch", id: "pge:1", ...place, part: "send", draftId: "x" },
    { action: "add", kind: "launch", ...place, name: "Hill" },
    { action: "add", isRing: true, view, name: "Hill", isLanding: true, isAnew: false },
    { action: "add", isRing: true, lat: 47, lon: 11, view, name: "", isLanding: false, isAnew: true },
  ];
  for (const value of all) assert.deepEqual(read(value), value);
});

test("a link says only the action and the id of the place", () => {
  const view = { zoom: 5, lat: 48, lon: 9 };
  const read = (link) => askOfLink(new URLSearchParams(link), view);
  const place = { lat: 47.123, lon: 11.456, name: "Secret", isLanding: false };
  const links = [
    [{ action: "correct", kind: "launch", id: "pge:1", ...place }, "ask=correct&place=pge%3A1"],
    [{ action: "correct", kind: "launch", id: "pge:1", ...place, part: "wind" }, "ask=wind&place=pge%3A1"],
    [{ action: "correct", kind: "launch", id: "pge:1", ...place, part: "send", draftId: "x" }, "ask=correct&place=pge%3A1"],
    [{ action: "gone", kind: "landing", id: "pge:landing-1", ...place }, "ask=gone&place=pge%3Alanding-1"],
    [{ action: "add", isRing: true, ...place, view: { zoom: 15, lat: 47.123, lon: 11.456 } }, "ask=add"],
    [{ action: "add", kind: "launch", ...place, draftId: "x" }, "ask=add"],
  ];
  for (const [ask, link] of links) {
    assert.equal(linkOf(ask), link);
    assert.equal(linkOf(read(link)), link, "it is read as it was written");
    assert.equal(read(link).name, "");
  }
  assert.deepEqual([read("ask=wind&place=pge:1").part, read("ask=gone&place=pge:landing-1").kind, read("ask=add").view], ["wind", "landing", view]);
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

test("a form that lost its contact does not come back in the step that sends it", () => {
  assert.equal(partToRestore("send", true), "check");
  assert.deepEqual(["send", "check", "wind"].map((part) => partToRestore(part, false)), ["send", "check", "wind"]);
  assert.equal(partToRestore("wind", true), "wind");
});

test("Back keeps a form open that would lose something", () => {
  assert.equal(wayBack(0, () => true), "stay");
  assert.equal(wayBack(0, () => false), "leave");
  assert.equal(wayBack(2, () => true), "part", "the part before is in the form");
  assert.equal(wayBack(), "leave", "from the sign-in");
});

test("a marker moves only in the part that asks for its place, not while the form is checked and sent", () => {
  for (const part of ["list", "check", "send", "wind", BASICS]) assert.ok(!isPlacedIn("position", part) && !isPlacedIn("place-parking", part), part);
  assert.ok(isPlacedIn("position", "position") && isPlacedIn("place-parking", "place-parking"));
});
