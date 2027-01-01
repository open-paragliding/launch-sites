// Who has agreed to the licence, with a storage of the browser in memory.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

/** The page opened anew: only what the browser has stored is left. */
let pages = 0;
const openPage = () => import(`../site/contribute/agreement.js?page=${(pages += 1)}`);

let stored;
beforeEach(() => {
  stored = new Map();
  globalThis.localStorage = {
    getItem: (name) => stored.get(name) ?? null,
    setItem: (name, value) => stored.set(name, value),
    removeItem: (name) => stored.delete(name),
  };
});

test("the licence is asked once for each account, and anew when its text has changed", async () => {
  const before = await openPage();
  assert.equal(before.hasAgreed("a", "text"), false);
  before.agree("a", "text");
  const { agree, hasAgreed } = await openPage();
  assert.equal(hasAgreed("a", "text"), true);
  assert.equal(hasAgreed("b", "text"), false);
  assert.equal(hasAgreed("a", "new text"), false);
  agree("b", "text");
  assert.equal(hasAgreed("a", "text"), true, "the other account stays");
});

test("the agreement goes with the account", async () => {
  const { agree, forgetAgreement, hasAgreed } = await openPage();
  agree("a", "text");
  agree("b", "text");
  forgetAgreement("a");
  assert.deepEqual([hasAgreed("a", "text"), hasAgreed("b", "text")], [false, true]);
  forgetAgreement("b");
  assert.equal(stored.size, 0);
});

test("without the storage of the browser it holds for the open page", async () => {
  const fail = () => {
    throw new Error("No storage");
  };
  globalThis.localStorage = { getItem: fail, setItem: fail, removeItem: fail };
  const { agree, forgetAgreement, hasAgreed } = await openPage();
  assert.equal(hasAgreed("a", "text"), false);
  agree("a", "text");
  assert.equal(hasAgreed("a", "text"), true);
  forgetAgreement("a");
  assert.equal(hasAgreed("a", "text"), false);
  assert.equal((await openPage()).hasAgreed("a", "text"), false);
});

test("what is stored in another form is no agreement", async () => {
  for (const value of ["null", "1", '"text"', "[]", "{", '{"a":true}']) {
    stored.set("launch-sites-agreed", value);
    assert.equal((await openPage()).hasAgreed("a", "text"), false, value);
  }
});
