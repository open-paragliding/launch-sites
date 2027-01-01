import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { appendFile, copyFile, cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildSite, writeSite } from "../src/build-site.mjs";
import { readContract, siteErrors } from "../src/contract.mjs";
import { readPublicKeys, rehearseSigning, signSite, verifyFolder } from "../src/signatures.mjs";
import { idInLanguage } from "../src/text-files.mjs";
import { smallSets } from "./small-sets.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readText = (file) => readFile(path.join(ROOT, file), "utf8");

const WORKFLOW = await readText(".github/workflows/publish.yml");
/** A fork that does not sign takes my keys out of the documentation, so nothing about them can be tested there. */
const PROJECT = "open-paragliding/launch-sites";
const NOT_SIGNED = /^ {2}SIGN_DATA: "?false"?$/mu.test(WORKFLOW) && "signing is turned off";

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

/** Changes a manifest and signs it again with the working key. */
async function signChanged(file, change) {
  const bytes = Buffer.from(JSON.stringify({ ...JSON.parse(await readFile(file, "utf8")), ...change }));
  await writeFile(file, bytes);
  await writeFile(`${file}.sig`, sign(null, bytes, WORKING.pem));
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
    "a set that the index does not know": [(at) => cp(at("v2/test"), at("v2/evil"), { recursive: true }), /^v2\/evil\/\S+ belongs to no set in index\.json/u],
    "a file beside the sets": [(at) => writeFile(at("v2/index.json.sig"), ""), ["v2/index.json.sig belongs to no set in index.json, so nothing says where it is from"]],
    "a signature that nobody expects": [(at) => writeFile(at("v2/test/launches/manifest.json.sig"), ""), ["test: launches/manifest.json.sig is not in the manifest, so nothing says where it is from"]],
    "a signed manifest of another format": [(at) => signChanged(at(manifest), { schemaVersion: 3 }), [`${manifest} has the schemaVersion 3, not 2`]],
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
    const { errors } = await verifyFolder(dir, KEYS);
    if (Array.isArray(expected)) assert.deepEqual(errors, expected, name);
    else assert.ok(errors.length > 0 && errors.every((error) => expected.test(error)), name);
  }
});

test("what is not signed by design is named", async (t) => {
  const dir = await signedSite(t);
  for (const folder of ["v1", "reports"]) await mkdir(path.join(dir, folder), { recursive: true });
  await writeFile(path.join(dir, "v2/format.txt"), "");
  const { errors, unsigned } = await verifyFolder(dir, KEYS);
  assert.deepEqual(errors, []);
  for (const file of ["v1/", "reports/", "llms.txt", "index.html", "v2/format.txt", "v2/test/LICENSE.txt", "v2/all/NOTICE.txt"]) assert.ok(unsigned.includes(file), file);
  assert.ok(!unsigned.some((file) => /index\.json|manifest|launches\.csv/u.test(file)));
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
  await writeFile(path.join(some, "index.json.sig"), "");
  assert.deepEqual((await verifyFolder(some, KEYS)).errors, ["index.json.sig is not in the manifest, so nothing says where it is from"]);
  await rm(path.join(some, "index.json.sig"));
  await appendFile(path.join(some, "launches.geojson"), " ");
  assert.deepEqual((await verifyFolder(some, KEYS)).errors, ["launches.geojson does not match its hash in the manifest"]);
});

/** The small site with translations of its German text; the set “all” has the same texts. */
async function translatedSite(t) {
  const dir = path.join(await temporaryFolder(t), "site");
  const german = idInLanguage({ lang: "de", text: "Nur mit Erlaubnis." });
  const stored = new Map([["en", { machine: new Map(), people: new Map([["test", { [german]: { text: "Only with a permission.", date: "2027-01-15", issue: 7 } }]]) }]]);
  await writeSite(dir, buildSite({ sets: smallSets(), stored }));
  await signSite(dir, WORKING.pem, KEYS);
  return dir;
}
const TRANSLATED = "translations/en/test/38_-52_64.json";

test("the translations are checked from the manifest through the index to the file", async (t) => {
  const original = await translatedSite(t);
  const { errors, lines, unsigned } = await verifyFolder(original, KEYS);
  assert.deepEqual(errors, []);
  assert.ok(lines.includes("translations: 2 files match, into en"));
  assert.ok(unsigned.includes("v2/translations/LICENSE.txt"));
  const cases = {
    "a changed file": [(at) => appendFile(at(TRANSLATED), " "), [`${TRANSLATED} does not match its hash in the index of the language`]],
    "a changed index": [(at) => appendFile(at("translations/en/index.json"), " "), ["translations/en/index.json does not match its hash in the manifest", `${TRANSLATED} is in no index that a manifest names, so nothing says where it is from`]],
    "a missing file": [(at) => rm(at(TRANSLATED)), [`${TRANSLATED} is missing`]],
    "a file that nobody has listed": [(at) => writeFile(at("translations/en/test/new.json"), "{}"), ["translations/en/test/new.json is in no index that a manifest names, so nothing says where it is from"]],
    "no folder": [(at) => rm(at("translations"), { recursive: true }), ["v2/translations/ is missing"]],
    "a changed archive": [(at) => appendFile(at("all/with-english.zip"), " "), ["all: with-english.zip does not match its hash in the manifest"]],
    "a changed archive with everything": [(at) => appendFile(at("all/with-translations.zip"), " "), ["all: with-translations.zip does not match its hash in the manifest"]],
    "a changed file for the whole world": [(at) => appendFile(at("all/translations/en.json"), " "), ["all: translations/en.json does not match its hash in the manifest"]],
  };
  for (const [name, [change, expected]] of Object.entries(cases)) {
    const dir = path.join(path.dirname(original), "changed");
    await rm(dir, { recursive: true, force: true });
    await cp(original, dir, { recursive: true });
    await change((file) => path.join(dir, "v2", file));
    assert.deepEqual((await verifyFolder(dir, KEYS)).errors, expected, name);
  }
});

test("a downloaded set is checked with the translations beside it, and the check says when they are missing", async (t) => {
  const site = await translatedSite(t);
  const [folder, translations] = ["test", "translations"].map((name) => path.join(path.dirname(site), "download", name));
  await cp(path.join(site, "v2/test"), folder, { recursive: true });
  const without = await verifyFolder(folder, KEYS);
  assert.deepEqual(without.errors, []);
  assert.equal(without.lines.at(-1), `The translations (en) are not checked: the folder ${translations} is missing`);

  await cp(path.join(site, "v2/translations"), translations, { recursive: true });
  await mkdir(path.join(translations, "de"));
  await writeFile(path.join(translations, "de/index.json"), "{}");
  const beside = await verifyFolder(folder, KEYS);
  assert.deepEqual(beside.errors, []);
  assert.match(beside.lines.at(-1), /^2 files of the translations match, 0 are not in /u);
  assert.ok(beside.unsigned.includes("../translations/de/index.json"), "a language that the manifest does not name is told");

  await rm(path.join(folder, "..", TRANSLATED));
  assert.match((await verifyFolder(folder, KEYS)).lines.at(-1), /^1 files of the translations match, 1 are not in /u);
  await writeFile(path.join(folder, "..", TRANSLATED), "{}");
  assert.deepEqual((await verifyFolder(folder, KEYS)).errors, [`${TRANSLATED} does not match its hash in the index of the language`]);
});

test("without the right private key nothing is signed, and the message does not show the key", async (t) => {
  const dir = path.join(await temporaryFolder(t), "site");
  await writeSite(dir, buildSite({ sets: smallSets() }));
  const cut = WORKING.pem.slice(0, 60);
  for (const [pem, message] of [[undefined, /is empty.*environment “signing”.*SIGN_DATA/u], ["", /is empty/u], [cut, /is no Ed25519/u], [newPair("ed448").pem, /is no Ed25519/u], [FOREIGN.pem, /belongs to none/u]]) {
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

test("the documentation has the public keys of the repository, once to read and once in the example", { skip: NOT_SIGNED }, async () => {
  const format = await readText("docs/v2/format.md");
  await readPublicKeys();
  for (const file of ["keys/working.pem", "keys/spare.pem"]) {
    const pem = await readText(file);
    assert.ok(format.includes(`[\`${file}\`](../../${file}):\n\n\`\`\`text\n${pem}\`\`\``), file);
    assert.ok(format.includes(`"${pem.split("\n")[1]}",\n`), file);
  }
  assert.equal(format.match(/MCowBQYDK2Vw/gu).length, 4);
});

test("a check that is started through a link is not silent", async (t) => {
  const link = path.join(await temporaryFolder(t), "link");
  await symlink(ROOT, link);
  const run = (...options) => spawnSync(process.execPath, [...options, path.join(link, "src/signatures.mjs"), "verify", path.join(link, "test")], { encoding: "utf8" });
  for (const { status, stderr } of [run(), run("--preserve-symlinks-main")]) {
    assert.equal(status, 1);
    assert.match(stderr, /index\.json is missing/u);
  }
});

test("the example in the documentation takes only the right manifest", { skip: NOT_SIGNED }, async (t) => {
  const dir = await signedSite(t);
  const [, example] = (await readText("docs/v2/format.md")).match(/```js\n(const SITE[^]*?)```/u);
  const lineOf = ({ publicPem }) => publicPem.split("\n")[1];
  const keys = [WORKING, SPARE].map(lineOf);
  const code = example.replace(/"MCow[^"]*"/gu, () => JSON.stringify(keys.shift()));
  const { loadManifest } = await import(`data:text/javascript,${encodeURIComponent(`${code}export { loadManifest };`)}`);
  t.mock.method(globalThis, "fetch", async (address) => {
    const bytes = await readFile(path.join(dir, address.replace("https://openlaunches.org/", ""))).catch(() => undefined);
    return new Response(bytes ?? "Not found", { status: bytes ? 200 : 404 });
  });
  const file = path.join(dir, "v2/test/manifest.json");
  const old = { generatedAt: "2025-01-01T00:00:00.000Z" };
  const newer = { generatedAt: "2027-01-01T00:00:00.000Z" };
  assert.equal((await loadManifest("test")).set, "test");
  assert.equal((await loadManifest("test", old)).set, "test");
  assert.equal(await loadManifest("test", newer), newer);
  await assert.rejects(loadManifest("nothing", old), /404/u);
  for (const change of [{ schemaVersion: 3 }, { schemaVersion: 2, set: "all" }]) {
    await signChanged(file, change);
    assert.equal(await loadManifest("test", old), old);
  }
  await signChanged(file, { set: "test" });
  assert.equal((await loadManifest("test", old)).set, "test");
  await appendFile(file, " ");
  assert.equal(await loadManifest("test", old), old);
  await rm(`${file}.sig`);
  await assert.rejects(loadManifest("test", old), /manifest\.json\.sig: 404/u);
});

const OPENSSL = spawnSync("openssl", ["version"], { encoding: "utf8" }).stdout ?? "";

test("the check with OpenSSL in the documentation works", { skip: NOT_SIGNED || (!OPENSSL.startsWith("OpenSSL 3") && "needs OpenSSL 3") }, async (t) => {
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

test("the rehearsal finds a file that nobody signs, and leaves the built site as it was", async (t) => {
  const dir = path.join(await temporaryFolder(t), "site");
  await writeSite(dir, buildSite({ sets: smallSets() }));
  const before = await readdir(dir, { recursive: true });
  assert.deepEqual(await rehearseSigning(dir), []);
  assert.deepEqual(await readdir(dir, { recursive: true }), before);
  await writeFile(path.join(dir, "v2/new.json"), "{}");
  assert.deepEqual(await rehearseSigning(dir), ["v2/new.json belongs to no set in index.json, so nothing says where it is from"]);
  // Every pull request has it, without a secret.
  const check = await readText(".github/workflows/check.yml");
  assert.match(check, /^ {8}run: npm run check-build$/mu);
  assert.doesNotMatch(check, /secrets/u);
  assert.match(await readText("src/check-build.mjs"), /await rehearseSigning\(dir\)/u);
});

const JOBS = new Map(WORKFLOW.split("\njobs:\n")[1].split(/^ {2}(?=[\w-]+:$)/mu).slice(1).map((text) => [text.slice(0, text.indexOf(":")), text]));
const [SIGN_HEAD, ...SIGN_STEPS] = JOBS.get("sign").split(/^ {6}- /mu).map((step) => step.replace(/^ *#.*\n/gmu, ""));
const stepOf = (name) => SIGN_STEPS.find((step) => step.startsWith(`name: ${name}\n`));
const IF_ON = "        if: steps.signing.outputs.off != 'true'\n";

test("only the step that signs gets the private key", () => {
  assert.equal(WORKFLOW.match(/secrets\.SIGNING_KEY/gu).length, 1);
  assert.doesNotMatch(WORKFLOW, /secrets: inherit|toJSON\(secrets\)/u);
  assert.match(SIGN_HEAD, /\n {4}environment: signing\n/u);
  assert.equal(
    stepOf("Sign"),
    `name: Sign\n${IF_ON}        env:\n          SIGNING_KEY: \${{ secrets.SIGNING_KEY }}\n        run: node src/signatures.mjs sign "$RUNNER_TEMP/site"\n`,
  );
});

test("nothing is published when the signing or its check fails", () => {
  assert.doesNotMatch(WORKFLOW, /continue-on-error|always\(\)|failure\(\)|cancelled\(\)/u);
  assert.equal(stepOf("Check the signatures"), `name: Check the signatures\n${IF_ON}        run: node src/signatures.mjs verify "$RUNNER_TEMP/site"\n`);
  const names = SIGN_STEPS.map((step) => step.match(/^name: (.*)$/mu)[1]);
  assert.deepEqual(names.slice(-4), ["See whether to sign", "Sign", "Check the signatures", "Upload the site to publish"]);
  // No other step and no job after the build has a condition of its own.
  assert.deepEqual(SIGN_STEPS.filter((step) => /^ *if:/mu.test(step)), [stepOf("Sign"), stepOf("Check the signatures")]);
  assert.doesNotMatch(SIGN_HEAD, /^ *if:/mu);
  assert.match(SIGN_HEAD, /\n {4}needs: build\n/u);
  for (const job of ["deploy", "cloudflare"]) {
    assert.match(JOBS.get(job), /\n {4}needs: sign\n/u);
    assert.match(JOBS.get(job), /needs\.sign\.outputs\.artifact/u);
    assert.doesNotMatch(JOBS.get(job), /needs\.build|^ *if:/mu);
  }
});

test("only the exact value false turns signing off, and the log says so", async (t) => {
  assert.equal(WORKFLOW.match(/SIGN_DATA: /gu).length, 1);
  assert.match(WORKFLOW, /\nenv:\n {2}SIGN_DATA: /u);
  const script = stepOf("See whether to sign").split("run: |\n")[1];
  const output = path.join(await temporaryFolder(t), "output");
  const run = async (value, repository = "someone/launch-sites") => {
    await writeFile(output, "");
    const env = { PATH: process.env.PATH, GITHUB_OUTPUT: output, GITHUB_REPOSITORY: repository, ...(value !== undefined && { SIGN_DATA: value }) };
    const log = execFileSync("bash", ["-e", "-c", script], { env, encoding: "utf8" });
    return [await readFile(output, "utf8"), log];
  };
  assert.deepEqual(await run("false"), ["off=true\n", "::warning::SIGN_DATA is false: the files are published without signatures.\n"]);
  for (const value of ["true", "", undefined, "False", "FALSE", "flase", " false", "0", "no"]) assert.deepEqual(await run(value), ["", ""], String(value));
  await assert.rejects(run("false", PROJECT), /this project publishes nothing without signatures/u);
  assert.deepEqual(await run("true", PROJECT), ["", ""]);
});

// GitHub names the repository that a pull request is for, also when it comes from a fork.
test("this project signs", { skip: process.env.GITHUB_REPOSITORY !== PROJECT && "only in its checks on GitHub" }, () => {
  assert.match(WORKFLOW, /^ {2}SIGN_DATA: "true"$/mu);
});
