// firestore.rules in the emulator of Firestore: EMULATOR_JAR=<file> node --test test/rules.test.mjs. The emulator needs
// Java 25 or later (EMULATOR_JAVA names another one), no account and no network. .github/workflows/rules.yml fetches it.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";

import { isBanned, leaveQueue, openQueue, PER_DAY, readEntries, sendEntry, withdrawEntry } from "../site/contribute/queue.js";
import { JAR, startEmulator, tokenFor } from "./queue-store.mjs";

const skip = JAR ? false : "EMULATOR_JAR is not set";
const TODAY = Math.floor(Date.now() / 86_400_000);
let emulator;
let admin;
const as = (uid, claims) => emulator.queueOf(tokenFor(emulator.projectId, uid, claims));

before(async () => {
  if (skip) return;
  emulator = await startEmulator();
  admin = emulator.queueOf();
});
after(() => emulator?.stop());
beforeEach(() => emulator?.clear());

const denied = (promise) => assert.rejects(promise, { code: "PERMISSION_DENIED" });
const entry = (uid, changes = {}) => ({
  uid, day: TODAY, slot: 1, state: "waiting", key: randomUUID(), label: "Add a launch: Example", consent: "yes", content: "{}", ...changes,
});
/** Writes an entry as somebody would who does not use the page. */
function create(queue, data, { id = `${data.uid}-${data.day}-${data.slot}`, now = "sent" } = {}) {
  return queue.commit([{ path: `queue/${id}`, data, now }]);
}
const send = (queue, uid, key = randomUUID()) => sendEntry(queue, { uid, key, label: "Label", consent: "yes", values: { a: "b" } });

test("the number of entries a day is the same in the page and in the rules", async () => {
  const rules = await readFile(new URL("../firestore.rules", import.meta.url), "utf8");
  assert.deepEqual([...rules.matchAll(/slot <= (\d+)/gu)].map(([, number]) => Number(number)), [PER_DAY]);
});

test("a signed-in person sends five entries a day, sees and withdraws them, and gets no slot back", { skip }, async () => {
  const anna = as("anna");
  const key = randomUUID();
  assert.equal(await send(anna, "anna", key), "sent");
  assert.equal(await send(anna, "anna", key), "sent");
  assert.equal((await readEntries(anna, "anna")).length, 1);
  for (let count = 2; count <= PER_DAY; count += 1) assert.equal(await send(anna, "anna"), "sent");
  assert.equal(await send(anna, "anna"), "limit");
  const [last] = await readEntries(anna, "anna");
  await withdrawEntry(anna, last);
  assert.deepEqual(Object.keys((await admin.read(`queue/anna-${TODAY}-${PER_DAY}`)).data).sort(), ["day", "finished", "slot", "state", "uid"]);
  assert.equal(await send(anna, "anna"), "limit");
  await denied(anna.commit([{ path: `queue/anna-${TODAY}-${PER_DAY}` }]));
  await denied(create(anna, entry("anna", { slot: PER_DAY })));
  await denied(create(anna, entry("anna", { slot: PER_DAY + 1 })));
  assert.equal(await send(as("bert"), "bert"), "sent");
});

test("two tabs that send at the same time make two entries of two contributions", { skip }, async () => {
  assert.deepEqual(await Promise.all([send(as("anna"), "anna"), send(as("anna"), "anna")]), ["sent", "sent"]);
  assert.deepEqual((await readEntries(as("anna"), "anna")).map(({ slot }) => slot), [2, 1]);
});

test("an entry has exactly the shape, size, id, day and time that the rules name", { skip }, async () => {
  const anna = as("anna");
  const wrong = [
    [entry("anna", { more: "x" })],
    [entry("anna", { state: "taken" })],
    [entry("anna", { state: "refused" })],
    [entry("anna", { slot: 0 })],
    [entry("anna", { slot: "1" }), { id: `anna-${TODAY}-1` }],
    [entry("anna", { day: TODAY - 1 })],
    [entry("anna", { day: TODAY + 1 })],
    [entry("anna", { day: String(TODAY) })],
    [entry("anna", { key: "short" })],
    [entry("anna", { label: "x".repeat(201) })],
    [entry("anna", { consent: "x".repeat(1001) })],
    [entry("anna", { consent: true })],
    [entry("anna", { content: "x".repeat(40_001) })],
    [entry("anna", { content: ["x"] })],
    [entry("anna"), { id: `anna-${TODAY}-2` }],
    [entry("anna"), { id: "other" }],
    [entry("bert")],
    [entry("bert"), { id: `anna-${TODAY}-1` }],
    [{ ...entry("anna"), sent: new Date(Date.now() - 60_000) }, { now: null }],
    [entry("anna"), { now: null }],
    [entry("anna"), { now: "finished" }],
  ];
  for (const [data, options] of wrong) await denied(create(anna, data, options));
  for (const name of ["uid", "day", "slot", "state", "key", "label", "consent", "content"]) {
    const { [name]: dropped, ...data } = entry("anna");
    await denied(create(anna, data, { id: `anna-${TODAY}-1` }));
  }
  await create(anna, entry("anna", { content: "x".repeat(40_000) }));
});

test("only sign-ins that prove something count", { skip }, async () => {
  const refused = [{ provider: "anonymous" }, { provider: "custom" }, { provider: "password" }, { provider: "password", email_verified: false }];
  for (const claims of refused) await denied(create(as("anna", claims), entry("anna")));
  await assert.rejects(create(openQueue({ ...emulator, token: () => "" }), entry("anna")));
  await create(as("anna", { provider: "password", email_verified: true }), entry("anna"));
  await create(as("bert", { provider: "github.com", email_verified: false }), entry("bert"));
});

test("nobody reaches the entries, the number or the wish of somebody else", { skip }, async () => {
  await send(as("anna"), "anna");
  await admin.commit([{ path: "people/anna", data: { number: 7, count: 1 } }, { path: "state/numbers", data: { last: 7 } }]);
  const bert = as("bert");
  await denied(bert.read(`queue/anna-${TODAY}-1`));
  await denied(readEntries(bert, "anna"));
  await denied(bert.list("queue", { limit: 10 }));
  await denied(bert.list("people", { limit: 10 }));
  await denied(bert.read("people/anna"));
  await denied(bert.read("state/numbers"));
  await denied(bert.commit([{ path: "leaving/anna", data: {}, now: "at" }]));
  await denied(withdrawEntry(bert, entry("anna")));
  await denied(bert.commit([{ path: "other/bert", data: { a: "b" } }]));
  assert.equal((await as("anna").read("people/anna")).data.number, 7);
});

test("only the key changes numbers, bans and what became of an entry", { skip }, async () => {
  const anna = as("anna");
  for (const path of ["people/anna", "state/numbers", "bans/anna"]) await denied(anna.commit([{ path, data: { number: 1, banned: false } }]));
  await send(anna, "anna");
  const path = `queue/anna-${TODAY}-1`;
  const data = { uid: "anna", day: TODAY, slot: 1 };
  await denied(anna.commit([{ path, data: { ...data, state: "pull", pull: 3 }, now: "finished" }]));
  await denied(anna.commit([{ path, data: { ...data, state: "withdrawn", content: "x" }, now: "finished" }]));
  await denied(anna.commit([{ path, data: { ...data, uid: "bert", state: "withdrawn" }, now: "finished" }]));
  await admin.commit([{ path, data: { ...data, state: "taken", taken: new Date() } }]);
  await denied(withdrawEntry(anna, data));
});

test("a banned account sends nothing; it sees the ban", { skip }, async () => {
  const anna = as("anna");
  await admin.commit([{ path: "people/anna", data: { number: 7, count: 1, banned: true } }]);
  await denied(send(anna, "anna"));
  assert.equal(await isBanned(anna, "anna"), true);
  await admin.commit([{ path: "people/anna", data: { number: 7, count: 1, banned: false } }]);
  assert.equal(await send(anna, "anna"), "sent");
  assert.equal(await isBanned(as("bert"), "bert"), false);
});

test("who leaves has nothing waiting any more and cannot send", { skip }, async () => {
  const anna = as("anna");
  await send(anna, "anna");
  await leaveQueue(anna, "anna");
  assert.deepEqual(await readEntries(anna, "anna"), []);
  assert.equal((await admin.read(`queue/anna-${TODAY}-1`)).data.content, undefined);
  await denied(send(anna, "anna"));
  await denied(anna.commit([{ path: "leaving/anna" }]));
  await leaveQueue(anna, "anna");
  // It is written once, and only by who could have sent something.
  await denied(anna.commit([{ path: "leaving/anna", data: {}, now: "at" }]));
  await denied(as("carl", { provider: "password", email_verified: false }).commit([{ path: "leaving/carl", data: {}, now: "at" }]));
});
