// Tokens of a Google service account from its key, for the scope of Firestore only.

import { createSign } from "node:crypto";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/datastore";
const HOUR_SECONDS = 3600;

const base64url = (value) => Buffer.from(value).toString("base64url");

/** Reads the JSON file of a key. No error repeats any of it. */
export function readKey(text) {
  let key;
  try {
    key = JSON.parse(text);
  } catch {
    throw new Error("The key is not JSON");
  }
  if (["project_id", "client_email", "private_key", "private_key_id"].some((name) => typeof key?.[name] !== "string")) {
    throw new Error("The key is not that of a service account");
  }
  return key;
}

export function signedRequest({ client_email: email, private_key: privateKey, private_key_id: id }, now) {
  const issuedAt = Math.floor(now.getTime() / 1000);
  const claims = { iss: email, scope: SCOPE, aud: TOKEN_URL, iat: issuedAt, exp: issuedAt + HOUR_SECONDS };
  const text = `${base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: id }))}.${base64url(JSON.stringify(claims))}`;
  try {
    return `${text}.${createSign("RSA-SHA256").update(text).sign(privateKey, "base64url")}`;
  } catch {
    throw new Error("The private key of the service account cannot be used");
  }
}

/** Returns a function that gives a token; it is asked for once, a run of the worker is shorter than its hour. */
export function tokenOf(key, { fetch = globalThis.fetch, now = new Date() } = {}) {
  let token;
  const ask = async () => {
    const assertion = signedRequest(key, now);
    const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion });
    const response = await fetch(TOKEN_URL, { method: "POST", body, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`The service account got no token: HTTP ${response.status}`);
    return (await response.json()).access_token;
  };
  return () => (token ??= ask());
}
