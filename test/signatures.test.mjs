import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { appendFile, copyFile, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildSite, writeSite } from "../src/build-site.mjs";
import { readContract, siteErrors } from "../src/contract.mjs";
import { readPublicKeys, signSite, verifyFolder } from "../src/signatures.mjs";
import { smallSets } from "./small-sets.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readText = (file) => readFile(path.join(ROOT, file), "utf8");

/** Keys that live only as long as the test: the private one as PEM, the public one as a key and as PEM. */
function newPair(type = "ed25519") {
  const { privateKey, publicKey } = generateKeyPairSync(type);
  return { pem: privateKey.export({ type: "pkcs8", format: "pem" }), publicKey, publicPem: publicKey.export({ type: "spki", format: "pem" }) };
}
const [WORKING, SPARE, FOREIGN] = [newPair(), newPair(), newPair()];
const KEYS = [WORKING.publicKey, SPARE.publicKey];

async function temporaryFolder(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-signatures-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A small site with the sets “test” and “all”, signed with the working key. */
async function signedSite(t) {
  const dir = path.join(await temporaryFolder(t), "site");
  await writeSite(dir, buildSite({ sets: smallSets() }));
  await signSite(dir, WORKING.pem, KEYS);
  return dir;
}

test("a signed site is right, with the working key and with the spare one", async (t) => {
  const dir = await signedSite(t);
  const { errors, lines } = await verifyFolder(dir, KEYS);
  assert.deepEqual(errors, []);
  assert.match(lines.join("\n"), /^test: the manifest of 2026-01-02T03:04:05\.678Z is signed, \d+ files match it\nall: /u);
  assert.equal((await readFile(path.join(dir, "v2/test/manifest.json.sig"))).length, 64);
  // The contract names the signatures, so a signed site fits it as well as one that is only built.
  assert.deepEqual(await siteErrors(dir, await readContract()), []);

  await signSite(dir, SPARE.pem, KEYS);
  assert.deepEqual((await verifyFolder(dir, KEYS)).errors, []);
});

test("a changed, foreign, missing or cut file or signature is found", async (t) => {
  const original = await signedSite(t);
  const manifest = "v2/test/manifest.json";
  const cases = {
    "a changed data file": [(at) => appendFile(at("v2/test/launches.csv"), "x"), ["test: launches.csv does not match its hash in the manifest"]],
    "a missing data file": [(at) => rm(at("v2/test/launches.csv")), ["test: launches.csv is missing"]],
    "a file that nobody has listed": [(at) => writeFile(at("v2/test/launches/1.json"), "{}"), ["test: launches/1.json is not in the manifest, so nothing says where it is from"]],
    "a changed manifest": [(at) => appendFile(at(manifest), " "), [`${manifest} is not signed by this project`]],
    "a changed index": [(at) => appendFile(at("index.json"), " "), ["index.json is not signed by this project"]],
    "a foreign key": [(at) => signSite(at("."), FOREIGN.pem, [FOREIGN.publicKey]), ["index.json is not signed by this project"]],
    "a missing signature": [(at) => rm(at(`${manifest}.sig`)), [`${manifest}.sig is missing`]],
    "a cut signature": [async (at) => writeFile(at(`${manifest}.sig`), (await readFile(at(`${manifest}.sig`))).subarray(0, 63)), [`${manifest} is not signed by this project`]],
    "an empty signature": [(at) => writeFile(at(`${manifest}.sig`), ""), [`${manifest} is not signed by this project`]],
  };
  for (const [name, [change, expected]] of Object.entries(cases)) {
    const dir = path.join(path.dirname(original), "changed");
    await rm(dir, { recursive: true, force: true });
    await cp(original, dir, { recursive: true });
    await change((file) => path.join(dir, file));
    assert.deepEqual((await verifyFolder(dir, KEYS)).errors, expected, name);
  }
});

test("the signed manifest of another set or of another time does not pass", async (t) => {
  const dir = await signedSite(t);
  const [set] = smallSets();
  const old = path.join(path.dirname(dir), "old");
  await writeSite(old, buildSite({ sets: [{ ...set, generatedAt: "2025-01-01T00:00:00.000Z" }] }));
  await signSite(old, WORKING.pem, KEYS);
  await cp(path.join(old, "v2/test"), path.join(dir, "v2/test"), { recursive: true });
  assert.deepEqual((await verifyFolder(dir, KEYS)).errors, ["v2/test/manifest.json is of 2025-01-01T00:00:00.000Z, index.json says 2026-01-02T03:04:05.678Z"]);

  for (const file of ["manifest.json", "manifest.json.sig"]) await copyFile(path.join(dir, "v2/all", file), path.join(dir, "v2/test", file));
  assert.ok((await verifyFolder(dir, KEYS)).errors.includes("v2/test/manifest.json is the manifest of the set all, not of test"));
});

test("some files of one set are enough, with their manifest and its signature", async (t) => {
  const dir = await signedSite(t);
  const some = path.join(path.dirname(dir), "some");
  await mkdir(some);
  for (const file of ["manifest.json", "manifest.json.sig", "launches.geojson"]) await copyFile(path.join(dir, "v2/test", file), path.join(some, file));
  const { errors, lines } = await verifyFolder(some, KEYS);
  assert.deepEqual(errors, []);
  assert.match(lines[0], /, 1 files match it, \d+ are not in this folder$/u);
  await appendFile(path.join(some, "launches.geojson"), " ");
  assert.deepEqual((await verifyFolder(some, KEYS)).errors, ["launches.geojson does not match its hash in the manifest"]);
});

test("without the right private key nothing is signed, and the message does not show the key", async (t) => {
  const dir = path.join(await temporaryFolder(t), "site");
  await writeSite(dir, buildSite({ sets: smallSets() }));
  const cut = WORKING.pem.slice(0, 60);
  for (const [pem, message] of [[undefined, /is empty/u], ["", /is empty/u], [cut, /is no Ed25519/u], [newPair("ed448").pem, /is no Ed25519/u], [FOREIGN.pem, /belongs to none/u]]) {
    const error = await signSite(dir, pem, KEYS).catch((reason) => reason);
    assert.match(error.message, message);
    if (pem) assert.ok(!`${error.stack}${error.cause}`.includes(pem.split("\n")[1]));
  }
  await assert.rejects(readFile(path.join(dir, "index.json.sig")), { code: "ENOENT" });
});

test("two different public keys are needed, and a private one is refused", async (t) => {
  const dir = await temporaryFolder(t);
  const read = async (working, spare) => {
    await writeFile(path.join(dir, "working.pem"), working);
    await writeFile(path.join(dir, "spare.pem"), spare);
    return readPublicKeys(dir);
  };
  assert.equal((await read(WORKING.publicPem, SPARE.publicPem)).length, 2);
  await assert.rejects(read(WORKING.publicPem, WORKING.publicPem), /the same key/u);
  await assert.rejects(read(WORKING.publicPem, SPARE.pem), /not a private one/u);
  await assert.rejects(read("none", SPARE.publicPem), /has no Ed25519 public key/u);
});

test("in a copy of the project the spare key takes over, as docs/data.md says", async (t) => {
  const copy = path.join(await temporaryFolder(t), "project");
  const site = path.join(copy, "site");
  const key = (name) => path.join(copy, "keys", name);
  await mkdir(path.join(copy, "keys"), { recursive: true });
  await mkdir(path.join(copy, "src"));
  await copyFile(path.join(ROOT, "src/signatures.mjs"), path.join(copy, "src/signatures.mjs"));
  await writeFile(key("working.pem"), WORKING.publicPem);
  await writeFile(key("spare.pem"), SPARE.publicPem);
  await writeSite(site, buildSite({ sets: smallSets() }));
  const run = (command, pem) => {
    const env = { ...process.env, SIGNING_KEY: pem };
    if (pem === undefined) delete env.SIGNING_KEY;
    return spawnSync(process.execPath, ["src/signatures.mjs", command, "site"], { cwd: copy, env, encoding: "utf8" });
  };
  assert.equal(run("sign").status, 1);
  assert.equal(run("verify").status, 1);
  assert.equal(run("sign", WORKING.pem).status, 0);
  assert.equal(run("verify").status, 0);
  // Steps 1 and 2: only the secret is another one. An app with both keys accepts it.
  assert.equal(run("sign", SPARE.pem).status, 0);
  assert.equal(run("verify").status, 0);
  // Step 4: the spare key is the working one now, there is a new spare, and the old key is worth nothing.
  await rename(key("spare.pem"), key("working.pem"));
  await writeFile(key("spare.pem"), newPair().publicPem);
  assert.equal(run("verify").status, 0);
  assert.deepEqual((await verifyFolder(site, KEYS)).errors, []);
  const refused = run("sign", WORKING.pem);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /belongs to none/u);
});

test("the documentation has the public keys of the repository, once to read and once in the example", async () => {
  const format = await readText("docs/v2/format.md");
  await readPublicKeys();
  for (const file of ["keys/working.pem", "keys/spare.pem"]) {
    const pem = await readText(file);
    assert.ok(format.includes(`[\`${file}\`](../../${file}):\n\n\`\`\`text\n${pem}\`\`\``), file);
    assert.ok(format.includes(`"${pem.split("\n")[1]}",\n`), file);
  }
  assert.equal(format.match(/MCowBQYDK2Vw/gu).length, 4);
});

const OPENSSL = spawnSync("openssl", ["version"], { encoding: "utf8" }).stdout ?? "";

test("the check with OpenSSL in the documentation works", { skip: !OPENSSL.startsWith("OpenSSL 3") && "needs OpenSSL 3" }, async (t) => {
  const [, commands] = (await readText("docs/v2/format.md")).match(/```sh\n(openssl [^`]*)```/u);
  const [signature, hash] = commands.trim().split("\n");
  const dir = path.join(await signedSite(t), "v2/test");
  await mkdir(path.join(dir, "keys"));
  await writeFile(path.join(dir, "keys/working.pem"), WORKING.publicPem);
  const run = (command) => execFileSync("sh", ["-c", command], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  assert.match(run(signature), /Signature Verified Successfully/u);
  assert.match(run(hash), /"path": "launches\.geojson"/u);
  await appendFile(path.join(dir, "launches.geojson"), " ");
  assert.throws(() => run(hash));
  await appendFile(path.join(dir, "manifest.json"), " ");
  assert.throws(() => run(signature));
});

test("only the step that signs gets the private key, and only signed files are published", async () => {
  const workflow = await readText(".github/workflows/publish.yml");
  const jobs = new Map(workflow.split("\njobs:\n")[1].split(/^ {2}(?=[\w-]+:$)/mu).slice(1).map((text) => [text.slice(0, text.indexOf(":")), text]));
  assert.equal(workflow.match(/secrets\.SIGNING_KEY/gu).length, 1);
  assert.doesNotMatch(workflow, /secrets: inherit|toJSON\(secrets\)/u);
  const steps = jobs.get("sign").split(/^ {6}- /mu);
  assert.match(steps[0], /\n {4}environment: signing\n/u);
  assert.equal(
    steps.find((step) => step.includes("secrets.")),
    'name: Sign\n        env:\n          SIGNING_KEY: ${{ secrets.SIGNING_KEY }}\n        run: node src/signatures.mjs sign "$RUNNER_TEMP/site"\n',
  );
  const names = steps.map((step) => step.match(/^name: (.*)$/mu)?.[1]);
  assert.deepEqual(names.slice(-3), ["Sign", "Check the signatures", "Upload the signed site"]);
  for (const job of ["deploy", "cloudflare"]) {
    assert.match(jobs.get(job), /\n {4}needs: sign\n/u);
    assert.match(jobs.get(job), /needs\.sign\.outputs\.artifact/u);
    assert.doesNotMatch(jobs.get(job), /needs\.build/u);
  }
});
