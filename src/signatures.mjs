// Signs the published data, and checks that a folder with downloaded files is from this project: the signatures of
// index.json and of every manifest.json, then all other files of the sets against the hashes in their manifests.
// docs/v2/format.md says what a signature proves. This file loads nothing but Node itself, because it runs with the
// private key.
//
// Usage: node src/signatures.mjs verify <folder of the site, or of one set>
//        SIGNING_KEY=<private key, PEM> node src/signatures.mjs sign <folder of the site>
//
// The exit code of verify is 0 only when every file that should be signed is right. It names those that are not signed.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { realpathSync } from "node:fs";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const KEYS_DIR = fileURLToPath(new URL("../keys", import.meta.url));
/** A signature by either of them counts. */
const KEY_FILES = ["working.pem", "spare.pem"];
const KEY_TYPE = "ed25519";
const INDEX = "index.json";
const MANIFEST = "manifest.json";
const signatureOf = (file) => `${file}.sig`;
const FORMAT = "v2";
const SCHEMA_VERSION = 2;
/** Files of a set, and documents beside the sets, that no signature covers. */
const UNSIGNED = ["LICENSE.txt", "NOTICE.txt"];
const DOCUMENTS = ["format.txt", "caching.txt", "contract.json"].map((file) => `${FORMAT}/${file}`);

/** The key in a PEM text; undefined when there is none. The reason stays untold: it could show a part of the text. */
function keyIn(create, pem) {
  try {
    const key = create(pem);
    return key.asymmetricKeyType === KEY_TYPE ? key : undefined;
  } catch {
    return undefined;
  }
}

/** The public keys of the project. Fails unless both are there. */
export async function readPublicKeys(dir = KEYS_DIR) {
  const keys = [];
  for (const file of KEY_FILES) {
    const pem = await readFile(path.join(dir, file), "utf8");
    // Node would also take a private key here, and it would be public then.
    if (pem.includes("PRIVATE")) throw new Error(`keys/${file} must have a public key, not a private one`);
    const key = keyIn(createPublicKey, pem);
    if (!key) throw new Error(`keys/${file} has no Ed25519 public key`);
    keys.push(key);
  }
  if (keys[0].equals(keys[1])) throw new Error(`${KEY_FILES.join(" and ")} have the same key`);
  return keys;
}

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const manifestsOf = (index) => index.sets.map((entry) => entry.formats.v2);

/** Signs index.json and the manifest of every set. Returns the signed files. */
export async function signSite(dir, pem, publicKeys) {
  if (!pem) {
    throw new Error(
      "SIGNING_KEY is empty. Put the private key into the secret SIGNING_KEY of the environment “signing”, " +
        "or turn signing off in a fork: SIGN_DATA in .github/workflows/publish.yml",
    );
  }
  const key = keyIn(createPrivateKey, pem);
  if (!key) throw new Error("SIGNING_KEY is no Ed25519 private key in PEM without a password");
  if (!publicKeys.some((publicKey) => publicKey.equals(createPublicKey(key)))) {
    throw new Error(`SIGNING_KEY belongs to none of the public keys in keys/: ${KEY_FILES.join(", ")}`);
  }
  const files = [INDEX, ...manifestsOf(await readJson(path.join(dir, INDEX)))];
  for (const file of files) {
    await writeFile(path.join(dir, signatureOf(file)), sign(null, await readFile(path.join(dir, file)), key));
  }
  return files;
}

/** The bytes of a file; undefined when it is missing. */
async function readBytes(file) {
  return readFile(file).catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
}

/** The content of a signed JSON file; undefined, with an error, when its signature is not right. */
async function readSigned(dir, file, publicKeys, errors) {
  const [bytes, signature] = [await readBytes(path.join(dir, file)), await readBytes(path.join(dir, signatureOf(file)))];
  if (!bytes) errors.push(`${file} is missing`);
  else if (!signature) errors.push(`${signatureOf(file)} is missing`);
  else if (!publicKeys.some((key) => verify(null, bytes, key, signature))) errors.push(`${file} is not signed by this project`);
  else return JSON.parse(bytes);
  return undefined;
}

/** The signed manifest of a set; undefined, with an error, when it is not right. */
async function readManifest(dir, file, publicKeys, errors) {
  const manifest = await readSigned(dir, file, publicKeys, errors);
  if (!manifest || manifest.schemaVersion === SCHEMA_VERSION) return manifest;
  errors.push(`${file} has the schemaVersion ${manifest.schemaVersion}, not ${SCHEMA_VERSION}`);
  return undefined;
}

/** The paths of all files in a folder and below it, with "/" between the names. A link counts as a file. */
async function filesIn(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => !entry.isDirectory()).map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
}

/** Checks the files of a set against its manifest. Returns how many are right, which are missing, and which are not signed. */
async function checkFiles(dir, manifest, errors) {
  const listed = new Map();
  for (const { tiles, ...files } of [manifest.launches, manifest.landings]) {
    for (const entry of [...tiles, ...Object.values(files)]) if (entry.sha256) listed.set(entry.path, entry.sha256);
  }
  let right = 0;
  const files = await filesIn(dir);
  for (const file of files) {
    if ([MANIFEST, signatureOf(MANIFEST), ...UNSIGNED].includes(file)) continue;
    const sha256 = listed.get(file);
    listed.delete(file);
    if (!sha256) errors.push(`${file} is not in the manifest, so nothing says where it is from`);
    else if (createHash("sha256").update(await readFile(path.join(dir, file))).digest("hex") !== sha256) errors.push(`${file} does not match its hash in the manifest`);
    else right += 1;
  }
  return { right, missing: [...listed.keys()], unsigned: files.filter((file) => UNSIGNED.includes(file)) };
}

/**
 * Checks a folder with the whole site, where every file must be there, or with one set, of which some files are enough.
 * Returns `{ errors, lines, unsigned }`; `unsigned` names what is there and has no signature by design.
 */
export async function verifyFolder(dir, publicKeys) {
  const errors = [];
  const lines = [];
  const unsigned = [];
  const lineOf = ({ set, generatedAt }, right) => `${set}: the manifest of ${generatedAt} is signed, ${right} files match it`;
  if (!(await readBytes(path.join(dir, INDEX))) && (await readBytes(path.join(dir, MANIFEST)))) {
    const manifest = await readManifest(dir, MANIFEST, publicKeys, errors);
    if (manifest) {
      const { right, missing, ...rest } = await checkFiles(dir, manifest, errors);
      lines.push(`${lineOf(manifest, right)}, ${missing.length} are not in this folder`);
      unsigned.push(...rest.unsigned);
    }
    return { errors, lines, unsigned };
  }
  const index = await readSigned(dir, INDEX, publicKeys, errors);
  if (!index) return { errors, lines, unsigned };
  for (const { id, generatedAt, formats } of index.sets) {
    const manifest = await readManifest(dir, formats.v2, publicKeys, errors);
    if (!manifest) continue;
    if (manifest.set !== id) errors.push(`${formats.v2} is the manifest of the set ${manifest.set}, not of ${id}`);
    if (manifest.generatedAt !== generatedAt) errors.push(`${formats.v2} is of ${manifest.generatedAt}, ${INDEX} says ${generatedAt}`);
    const found = [];
    const folder = path.posix.dirname(formats.v2);
    const { right, missing, ...rest } = await checkFiles(path.join(dir, folder), manifest, found);
    unsigned.push(...rest.unsigned.map((file) => `${folder}/${file}`));
    errors.push(...[...found, ...missing.map((file) => `${file} is missing`)].map((error) => `${id}: ${error}`));
    lines.push(lineOf(manifest, right));
  }
  // The files of the sets are checked above. No set may stand beside them that the index does not know.
  const folders = index.sets.map((entry) => `${path.posix.dirname(entry.formats.v2)}/`);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name !== FORMAT) {
      if (![INDEX, signatureOf(INDEX)].includes(entry.name)) unsigned.push(entry.isDirectory() ? `${entry.name}/` : entry.name);
      continue;
    }
    for (const file of (await filesIn(path.join(dir, FORMAT))).map((name) => `${FORMAT}/${name}`)) {
      if (DOCUMENTS.includes(file)) unsigned.push(file);
      else if (!folders.some((folder) => file.startsWith(folder))) errors.push(`${file} belongs to no set in ${INDEX}, so nothing says where it is from`);
    }
  }
  return { errors, lines, unsigned };
}

/** Signs a copy of a built site with a key made for this only, and checks it. Returns the errors; the site stays as it is. */
export async function rehearseSigning(dir) {
  const { privateKey, publicKey } = generateKeyPairSync(KEY_TYPE);
  const copy = await mkdtemp(path.join(os.tmpdir(), "launch-sites-signing-"));
  try {
    await cp(dir, copy, { recursive: true });
    await signSite(copy, privateKey.export({ type: "pkcs8", format: "pem" }), [publicKey]);
    return (await verifyFolder(copy, [publicKey])).errors;
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

async function main() {
  const [command, dir] = process.argv.slice(2);
  if (!dir || !["sign", "verify"].includes(command)) throw new Error("Usage: node src/signatures.mjs sign|verify <folder>");
  const publicKeys = await readPublicKeys();
  if (command === "sign") {
    const files = await signSite(dir, process.env.SIGNING_KEY, publicKeys);
    console.log(`Signed ${files.join(", ")}`);
    return;
  }
  const { errors, lines, unsigned } = await verifyFolder(dir, publicKeys);
  for (const line of lines) console.log(line);
  for (const error of errors.slice(0, 50)) console.error(`  - ${error}`);
  if (errors.length > 0) throw new Error(`${dir} has ${errors.length} errors: do not trust these files`);
  console.log("Everything that is signed is right.");
  if (unsigned.length > 0) console.log(`Not signed, so not checked: ${unsigned.sort().join(", ")}`);
}

// Both without links: a check that is started through one must not end in silence, which reads as "right".
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
