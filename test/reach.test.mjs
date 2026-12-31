// Whether the servers of Google can be reached, with a network in memory and a clock of its own. Nothing is asked for.

import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";

import { checkReach, isFault, LIMIT_MS, OWN, RETRY_MS, SERVERS } from "../site/contribute/reach.js";

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());
const settle = async () => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
};
const wait = async (time) => {
  mock.timers.tick(time);
  await settle();
};

/** `net` says for each address `true`, `false` or, when it is missing, that no answer has come; `answer(url, isThere)` gives it later. */
async function look(net, { isOnline = true } = {}) {
  const said = [];
  const asked = [];
  const waiting = [];
  const events = new EventTarget();
  const world = { net, isOnline };
  const fetch = (url, options) => {
    asked.push({ url, ...options });
    return new Promise((resolve, reject) => {
      const answer = (isThere) => (isThere ? resolve({}) : reject(new TypeError("Failed to fetch")));
      if (url in world.net) answer(world.net[url]);
      else waiting.push({ url, answer });
    });
  };
  const end = checkReach((state) => said.push(state), { fetch, isOnline: () => world.isOnline, events });
  await settle();
  const answer = async (url, isThere) => {
    waiting.find((it) => it.url === url).answer(isThere);
    await settle();
  };
  return { said, asked, world, events, end, answer };
}
const [LOGIN, QUEUE] = SERVERS;
const ALL = { [OWN]: true, [LOGIN]: true, [QUEUE]: true };

test("all servers answer; nothing about the person is sent and no document is read", async () => {
  const { said, asked } = await look(ALL);
  assert.deepEqual(said, ["reached"]);
  assert.deepEqual(asked.map(({ url }) => url), [OWN, ...SERVERS]);
  for (const { method, body, cache } of asked) assert.deepEqual([method, body, cache], [undefined, undefined, "no-store"]);
  for (const { mode, credentials } of asked.slice(1)) assert.deepEqual([mode, credentials], ["no-cors", "omit"]);
  assert.ok(SERVERS.every((url) => url.endsWith("/")), "no document");
});

test("the page may ask these addresses", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../site/contribute/index.html", import.meta.url), "utf8");
  const allowed = /connect-src ([^;]+)/u.exec(html)[1].split(" ");
  for (const url of SERVERS) assert.ok(allowed.includes(url), url);
});

test("our own site answers and one server of Google does not", async () => {
  for (const url of SERVERS) assert.deepEqual((await look({ ...ALL, [url]: false })).said, ["blocked"], url);
  const { said, answer } = await look({ [LOGIN]: false, [QUEUE]: true });
  assert.deepEqual(said, [], "the network can be gone too");
  await answer(OWN, true);
  assert.deepEqual(said, ["blocked"]);
});

test("without any answer the device is offline, and it goes on when the connection is back", async () => {
  const { said, world, asked } = await look({ [OWN]: false, [LOGIN]: false, [QUEUE]: false });
  assert.deepEqual(said, ["offline"]);
  await wait(RETRY_MS);
  assert.deepEqual([said.length, asked.length], [1, 6], "it asks again and says nothing new");
  assert.equal(new Set(asked.slice(3).map(({ url }) => url)).size, 3);
  world.net = ALL;
  await wait(RETRY_MS);
  assert.deepEqual(said, ["offline", "reached"]);
});

test("the browser says that it is offline, and then that it is not", async () => {
  // Our own file can still come from a service in between.
  const { said, world, events } = await look({ ...ALL, [LOGIN]: false, [QUEUE]: false }, { isOnline: false });
  assert.deepEqual(said, ["offline"]);
  Object.assign(world, { net: ALL, isOnline: true });
  events.dispatchEvent(new Event("online"));
  await settle();
  assert.deepEqual(said, ["offline", "reached"]);
});

test("a slow network is no blocked one: a late answer takes the message back", async () => {
  const { said, answer } = await look({ [OWN]: true });
  await wait(LIMIT_MS - 1);
  assert.deepEqual(said, []);
  await wait(1);
  assert.deepEqual(said, ["blocked"]);
  await answer(LOGIN, true);
  assert.deepEqual(said, ["blocked"]);
  await answer(QUEUE, true);
  assert.deepEqual(said, ["blocked", "reached"]);
});

test("time alone never says offline, and answers that are always late count", async () => {
  const { said, answer, asked } = await look({});
  await wait(LIMIT_MS);
  assert.deepEqual(said, ["slow"]);
  await wait(RETRY_MS * 4);
  assert.deepEqual([said, asked.length], [["slow"], 3], "it does not begin anew");
  for (const url of [LOGIN, OWN, QUEUE]) await answer(url, true);
  assert.deepEqual(said, ["slow", "blocked", "reached"]);
});

test("after a failure only what has failed is asked again, and what came before stays", async () => {
  const { said, asked, world, answer } = await look({ [OWN]: false, [QUEUE]: false });
  assert.deepEqual(said, ["offline"]);
  await answer(LOGIN, true);
  world.net = ALL;
  await wait(RETRY_MS);
  assert.deepEqual([said, asked.slice(3).map(({ url }) => url)], [["offline", "reached"], [OWN, QUEUE]]);
});

test("an answer within the limit says nothing wrong", async () => {
  const { said, answer } = await look({});
  await wait(LIMIT_MS - 1);
  for (const url of [QUEUE, LOGIN, OWN]) await answer(url, true);
  await wait(LIMIT_MS);
  assert.deepEqual(said, ["reached"]);
});

test("after its end it asks and says nothing more", async () => {
  const { said, asked, end, events } = await look({ [OWN]: false, [LOGIN]: false, [QUEUE]: false });
  end();
  await wait(RETRY_MS * 3);
  events.dispatchEvent(new Event("online"));
  await settle();
  assert.deepEqual([said, asked.length], [["offline"], 3]);
});

test("a fault of a server is told apart from a wrong input, a limit and a script that is blocked", () => {
  for (const code of ["UNAVAILABLE", "INTERNAL", "HTTP_502", "auth/the-service-is-currently-unavailable.", "auth/internal-error-encountered."]) assert.ok(isFault(code), code);
  for (const code of [undefined, "UNREACHABLE", "HTTP_404", "PERMISSION_DENIED", "auth/internal-error", "auth/network-request-failed", "auth/quota-exceeded"]) assert.ok(!isFault(code), code);
});
