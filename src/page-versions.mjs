// Gives the scripts and styles of the built pages an address that changes with their content: `form.js?v=0a1b2c3d4e`. Browsers and
// Cloudflare keep each file for hours by itself, so after a change a page could get an old script beside a new one that it does not
// fit. All files have the same version: one that is as before still imports others.

import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** Folders of other projects have their version in the name, such as `leaflet-1.9.4`. */
const isOwn = (file) => !/(?:^|["/\\])[a-z]+-\d+\.\d+\.\d+[/\\]/u.test(file);
/** `from "./form.js"`, `import("./account.js")` and the import of texts/<language>.js; the names of other files stay. */
const IMPORTS = /((?:\bfrom |\bimport |\bimport\()(["`])\.{1,2}\/[^"`]+\.js)(?=\2)/gu;
const LINKS = /(\s(?:src|href)="(?![a-z]+:|\/\/)[^"?#]+\.(?:js|css))(?=")/gu;

/** The text of a script or page with the version in the addresses of our own scripts and styles. */
export const withVersion = (text, version, isPage) =>
  text.replace(isPage ? LINKS : IMPORTS, (address) => (isOwn(address) ? `${address}?v=${version}` : address));

/** Writes the version into all scripts and pages of a folder with a new build. */
export async function writeVersions(folder) {
  const names = (await readdir(folder, { recursive: true })).filter(isOwn).sort();
  const read = async (ending) => Promise.all(names.filter((name) => ending.test(name)).map(async (name) => [name, await readFile(path.join(folder, name), "utf8")]));
  const [files, pages] = await Promise.all([read(/\.(?:js|css)$/u), read(/\.html$/u)]);
  const version = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 10);
  await Promise.all([...files, ...pages].filter(([name]) => !name.endsWith(".css")).map(([name, text]) =>
    writeFile(path.join(folder, name), withVersion(text, version, name.endsWith(".html")))));
  return version;
}
