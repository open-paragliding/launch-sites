// Name index of the published files: one line per named site with its id and coordinates, so the apps can find a
// launch site by name worldwide without loading every tile.
//
// Format (UTF-8, LF line ends, tab-separated):
//   #launch-site-names<TAB>1
//   #source<TAB>ParaglidingEarth
//   #license<TAB>CC BY-SA 3.0
//   #columns<TAB>id<TAB>latitude<TAB>longitude<TAB>country<TAB>name
//   <id><TAB><latitude><TAB><longitude><TAB><country code or empty><TAB><name>
//
// The source and licence lines repeat the manifest's `source`, so the file keeps its attribution when it is read or
// copied on its own. Rows follow the order of the tiles.

import crypto from "node:crypto";

export const NAME_INDEX_PATH = "names.tsv";

/** Trims and collapses whitespace, so no field can hold a tab or a line break. */
function cleanText(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

/**
 * Builds the name index from the features of all tiles in manifest order. The apps do not show a site without a
 * name, so it gets no row.
 *
 * @param source the manifest's `{ name, license }`
 * @param title the first word of the file
 * @param path where the file is published
 * @returns `{ text, entry }`, where `entry` is the manifest's `nameIndex` value
 */
export function buildNameIndex(features, source, { title = "launch-site-names", path = NAME_INDEX_PATH } = {}) {
  const rows = [];
  for (const { id, geometry, properties } of features) {
    const name = cleanText(properties.name);
    if (name === "") continue;
    const [longitude, latitude] = geometry.coordinates;
    rows.push([id, latitude, longitude, cleanText(properties.countryCode).toLowerCase(), name].join("\t"));
  }
  const header = [
    `#${title}\t1`,
    `#source\t${cleanText(source.name)}`,
    `#license\t${cleanText(source.license)}`,
    "#columns\tid\tlatitude\tlongitude\tcountry\tname",
  ];
  const text = `${[...header, ...rows].join("\n")}\n`;
  const entry = {
    path,
    entryCount: rows.length,
    bytes: Buffer.byteLength(text, "utf8"),
    sha256: crypto.createHash("sha256").update(text, "utf8").digest("hex"),
  };
  return { text, entry };
}
