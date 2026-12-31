// Two databases for the tests of the queue: one in memory, and the emulator of Firestore when EMULATOR_JAR names its file.

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

import { openQueue } from "../site/contribute/queue.js";

export const JAR = process.env.EMULATOR_JAR;

/** The part of openQueue that the worker uses, in memory. Dates come back as texts, as from Firestore. */
export function memoryQueue() {
  const documents = new Map();
  let version = 0;
  const fail = (code) => {
    throw Object.assign(new Error(`Firestore commit: ${code}`), { code });
  };
  const copy = (path) => ({ path, ...structuredClone(documents.get(path)) });
  return {
    async list(collection, { where, orderBy, limit }) {
      const plain = (value) => (value instanceof Date ? value.toISOString() : value);
      const matches = {
        EQUAL: (a, b) => a === b,
        LESS_THAN: (a, b) => a < b,
      };
      const found = [...documents.keys()]
        .filter((path) => path.startsWith(`${collection}/`))
        .map((path) => ({ path, ...documents.get(path) }))
        .filter(({ data }) => !where || (data[where[0]] !== undefined && matches[where[1]](data[where[0]], plain(where[2]))))
        .filter(({ data }) => !orderBy || data[orderBy] !== undefined);
      if (orderBy) found.sort((a, b) => (a.data[orderBy] < b.data[orderBy] ? -1 : 1));
      return { documents: found.slice(0, limit).map(({ path }) => copy(path)), time: new Date() };
    },
    async read(path) {
      return documents.has(path) ? copy(path) : null;
    },
    async commit(writes) {
      for (const { path, condition } of writes) {
        const stored = documents.get(path);
        if (condition?.exists === true && !stored) fail("NOT_FOUND");
        if (condition?.exists === false && stored) fail("ALREADY_EXISTS");
        if (condition?.updateTime && stored?.updateTime !== condition.updateTime) fail("FAILED_PRECONDITION");
      }
      const times = [];
      for (const { path, data, now } of writes) {
        if (!data) documents.delete(path);
        else {
          version += 1;
          const stored = JSON.parse(JSON.stringify({ ...data, ...(now && { [now]: new Date() }) }));
          documents.set(path, { data: stored, updateTime: String(version) });
        }
        times.push(data && String(version));
      }
      return times;
    },
  };
}

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A token as Firebase gives it, without a signature: the emulator reads only its content. */
export function tokenFor(projectId, uid, { provider = "google.com", ...claims } = {}) {
  const seconds = Math.floor(Date.now() / 1000);
  const payload = {
    iss: `https://securetoken.google.com/${projectId}`, aud: projectId, sub: uid, user_id: uid, auth_time: seconds,
    iat: seconds, exp: seconds + 3600, firebase: { sign_in_provider: provider, identities: {} }, ...claims,
  };
  return `${base64url({ alg: "none", typ: "JWT" })}.${base64url(payload)}.`;
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Starts the emulator with firestore.rules. `queueOf(token)` opens the queue; without a token with the rights of the key. */
export async function startEmulator() {
  const projectId = "demo-launches";
  const origin = `http://127.0.0.1:${await freePort()}`;
  const process_ = spawn(process.env.EMULATOR_JAVA ?? "java", ["-jar", JAR, "--host", "127.0.0.1", "--port", new URL(origin).port], { stdio: "ignore" });
  const ended = new Promise((resolve) => process_.once("exit", resolve));
  for (let attempt = 0; ; attempt += 1) {
    if (await fetch(origin).catch(() => null)) break;
    if (attempt === 120 || process_.exitCode !== null) throw new Error("The emulator did not start");
    await sleep(500);
  }
  const content = await readFile(new URL("../firestore.rules", import.meta.url), "utf8");
  const answer = await fetch(`${origin}/emulator/v1/projects/${projectId}:securityRules`, {
    method: "PUT",
    body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content }] } }),
  });
  if (!answer.ok) throw new Error(`The rules are not valid: ${await answer.text()}`);
  return {
    projectId,
    origin,
    queueOf: (token = "owner") => openQueue({ projectId, origin, token: () => token }),
    clear: () => fetch(`${origin}/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: "DELETE" }),
    async stop() {
      process_.kill();
      await ended;
    },
  };
}
