// Signs the published data, and checks that a folder with downloaded files is from this project: the signatures of
// index.json and of every manifest.json, then all other files of the sets against the hashes in their manifests.
// docs/v2/format.md says what a signature proves. This file loads nothing but Node itself, because it runs with the
// private key.
//
// Usage: node src/signatures.mjs verify <folder of the site, or of one set>
//        SIGNING_KEY=<private key, PEM> node src/signatures.mjs sign <folder of the site>
//
// The exit code of verify is 0 only when every file is right.

import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const KEYS_DIR = fileURLToPath(new URL("../keys", import.meta.url));
/** A signature by either of them counts. */
const KEY_FILES = ["working.pem", "spare.pem"];
const KEY_TYPE = "ed25519";
const INDEX = "index.json";
const MANIFEST = "manifest.json";
const signatureOf = (file) => `${file}.sig`;
/** The files of a set that its manifest does not list. */
const UNLISTED = [MANIFEST, signatureOf(MANIFEST), "LICENSE.txt", "NOTICE.txt"];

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
  if (!pem) throw new Error("SIGNING_KEY is empty: the environment “signing” has no such secret");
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

/** Checks the files of a set against its manifest. Returns how many are right, and which are missing. */
async function checkFiles(dir, manifest, errors) {
  const listed = new Map();
  for (const { tiles, ...files } of [manifest.launches, manifest.landings]) {
    for (const entry of [...tiles, ...Object.values(files)]) if (entry.sha256) listed.set(entry.path, entry.sha256);
  }
  let right = 0;
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const file = path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    if (UNLISTED.includes(file)) continue;
    const sha256 = listed.get(file);
    listed.delete(file);
    if (!sha256) errors.push(`${file} is not in the manifest, so nothing says where it is from`);
    else if (createHash("sha256").update(await readFile(path.join(dir, file))).digest("hex") !== sha256) errors.push(`${file} does not match its hash in the manifest`);
    else right += 1;
  }
  return { right, missing: [...listed.keys()] };
}

/**
 * Checks a folder with the whole site, where every file must be there, or with one set, of which some files are enough.
 * Returns `{ errors, lines }`.
 */
export async function verifyFolder(dir, publicKeys) {
  const errors = [];
  const lines = [];
  const lineOf = ({ set, generatedAt }, right) => `${set}: the manifest of ${generatedAt} is signed, ${right} files match it`;
  if (!(await readBytes(path.join(dir, INDEX))) && (await readBytes(path.join(dir, MANIFEST)))) {
    const manifest = await readSigned(dir, MANIFEST, publicKeys, errors);
    if (manifest) {
      const { right, missing } = await checkFiles(dir, manifest, errors);
      lines.push(`${lineOf(manifest, right)}, ${missing.length} are not in this folder`);
    }
    return { errors, lines };
  }
  const index = await readSigned(dir, INDEX, publicKeys, errors);
  for (const { id, generatedAt, formats } of index?.sets ?? []) {
    const manifest = await readSigned(dir, formats.v2, publicKeys, errors);
    if (!manifest) continue;
    if (manifest.set !== id) errors.push(`${formats.v2} is the manifest of the set ${manifest.set}, not of ${id}`);
    if (manifest.generatedAt !== generatedAt) errors.push(`${formats.v2} is of ${manifest.generatedAt}, ${INDEX} says ${generatedAt}`);
    const found = [];
    const { right, missing } = await checkFiles(path.join(dir, path.dirname(formats.v2)), manifest, found);
    errors.push(...[...found, ...missing.map((file) => `${file} is missing`)].map((error) => `${id}: ${error}`));
    lines.push(lineOf(manifest, right));
  }
  return { errors, lines };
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
  const { errors, lines } = await verifyFolder(dir, publicKeys);
  for (const line of lines) console.log(line);
  for (const error of errors.slice(0, 50)) console.error(`  - ${error}`);
  if (errors.length > 0) throw new Error(`${dir} has ${errors.length} errors: do not trust these files`);
  console.log("Everything is right. LICENSE.txt, NOTICE.txt and the pages of the site are not signed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
