// Checks the published translations of a built site, docs/v2/format.md: the division into areas, the index and the files of each
// language, that every translation is of a text of its source in its area, and the archive with the translated texts.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { TRANSLATIONS } from "./formats/translations.mjs";
import { ARCHIVE_LANGUAGE, buildGeoJson, KINDS, translatedPlaces } from "./formats/v2.mjs";
import { sourceOf } from "./model.mjs";
import { isMissing } from "./source.mjs";
import { textId } from "./text-files.mjs";
import { sha256 } from "./tiles.mjs";
import { readZip } from "./zip.mjs";

/** The areas are made from about 270 kB of originals; a language can be longer, and the smallest area is not cut any more. */
const MAX_FILE_BYTES = 3_000_000;
/** What the host takes for one file is 25 MiB. */
const MAX_ARCHIVE_BYTES = 20_000_000;

const textsOf = (place) => Object.values(place.texts ?? {}).flat();
const add = (map, key, value) => map.set(key, (map.get(key) ?? new Set()).add(value));

function boundsOf(area) {
  const [south, west, size] = area.split("_").map(Number);
  return { south, west, north: south + size, east: west + size };
}
const isInside = (tile, area) => tile.south >= area.south && tile.west >= area.west && tile.north <= area.north && tile.east <= area.east;
const isTouching = (a, b) => a.south < b.north && b.south < a.north && a.west < b.east && b.west < a.east;

/** Checks the ids of the texts and the areas of the tiles. Returns the ids of the texts by "source area". */
function checkAreas(sets, errors) {
  const words = new Map();
  const areas = new Set();
  const inSource = new Map();
  const inArea = new Map();
  for (const { id: set, tiles } of sets) {
    for (const { tile, places } of tiles) {
      const texts = places.flatMap(textsOf);
      for (const { id, text } of texts) {
        if (id !== textId(text)) errors.push(`${set}: ${tile.path} has a text with a wrong id`);
        if ((words.get(id) ?? text) !== text) errors.push(`${set}: two texts have the id ${id}`);
        words.set(id, text);
      }
      if ((texts.length > 0) !== (tile.area !== undefined)) errors.push(`${set}: ${tile.path} has ${tile.area ? "an area without texts" : "texts without an area"}`);
      if (!tile.area) continue;
      areas.add(tile.area);
      if (!isInside(tile, boundsOf(tile.area))) errors.push(`${set}: ${tile.path} is not inside its area ${tile.area}`);
    }
  }
  const list = [...areas].map((name) => ({ name, bounds: boundsOf(name) }));
  list.forEach((a, index) => {
    for (const b of list.slice(index + 1)) if (isTouching(a.bounds, b.bounds)) errors.push(`The areas ${a.name} and ${b.name} overlap`);
  });
  for (const { id: set, tiles } of sets.filter((it) => it.kind === "source")) {
    for (const { tile, places } of tiles) for (const { id } of places.flatMap(textsOf)) {
      add(inSource, set, id);
      add(inArea, `${set} ${tile.area}`, id);
    }
  }
  // A joined place can be in another area than the record that has the text.
  for (const { tiles } of sets.filter((it) => it.kind === "combined")) {
    for (const { tile, places } of tiles) for (const place of places) for (const { id } of textsOf(place)) {
      for (const source of new Set(place.members.map((member) => sourceOf({ id: member })))) if (inSource.get(source)?.has(id)) add(inArea, `${source} ${tile.area}`, id);
    }
  }
  return inArea;
}

/** Reads a listed file as JSON; undefined, with an error, when it is not as listed. */
async function readListed(dir, file, { bytes, sha256: hash }, errors) {
  const content = await readFile(path.join(dir, file)).catch(() => undefined);
  if (content === undefined) errors.push(`${TRANSLATIONS}/${file} is missing or unreadable`);
  else if (content.length !== bytes || sha256(content) !== hash) errors.push(`${TRANSLATIONS}/${file} has another size or sha256 than its list says`);
  else return JSON.parse(content);
  return undefined;
}

/** Checks one file against its line in the index. Returns `{ source, area, texts, people }`. */
function checkFile({ source, area, path: file, count, bytes }, { lang, content, ids = new Set() }, errors) {
  const { translations: people = {}, machineTranslations: machine = {} } = content;
  const found = [...Object.keys(people), ...Object.keys(machine)];
  const report = (error) => errors.push(`${TRANSLATIONS}/${lang}/${file} ${error}`);
  if (content.lang !== lang) report("names another language");
  if (file !== `${source}/${area}.json`) report("is not at the place of its source and area");
  if (found.length !== count || count === 0) report(`has ${found.length} translations, the index says ${count}`);
  if (new Set(found).size !== found.length) report("has a text both by a person and by a machine");
  if ([content.translations, content.machineTranslations].some((map) => map && Object.keys(map).length === 0)) report("has an empty list");
  if (bytes > MAX_FILE_BYTES) report(`is larger than ${MAX_FILE_BYTES} bytes`);
  const foreign = found.filter((id) => !ids.has(id));
  if (foreign.length > 0) report(`has ${foreign.length} translations of texts that ${source} does not have in this area, such as ${foreign[0]}`);
  return { source, area, texts: { ...machine, ...people }, people };
}

/** A text that is translated in one area is so in every area where its source has it: else it depends on the way of reading. */
function checkEverywhere(lang, files, inArea, errors) {
  const known = new Map();
  for (const { source, texts } of files) for (const [id, text] of Object.entries(texts)) {
    const key = `${source} ${id}`;
    if ((known.get(key) ?? text) !== text) errors.push(`${TRANSLATIONS}/${lang}: ${key} has two translations`);
    known.set(key, text);
  }
  const textsAt = new Map(files.map(({ source, area, texts }) => [`${source} ${area}`, texts]));
  for (const [key, ids] of inArea) {
    const [source] = key.split(" ");
    const lost = [...ids].filter((id) => known.has(`${source} ${id}`) && !Object.hasOwn(textsAt.get(key) ?? {}, id));
    if (lost.length > 0) errors.push(`${TRANSLATIONS}/${lang}: ${key} is without ${lost.length} translations that another area has, such as ${lost[0]}`);
  }
}

/** The archive has the places of the tiles with the translations of the files in their texts, and the licence. */
async function checkArchive(folder, { manifest, tiles, sources }, files, errors) {
  const report = (error) => errors.push(`${manifest.set}: ${manifest.archive.path} ${error}`);
  try {
    if (manifest.archive.bytes > MAX_ARCHIVE_BYTES) report(`is larger than ${MAX_ARCHIVE_BYTES} bytes`);
    const archive = readZip(await readFile(path.join(folder, manifest.archive.path)));
    // In the order of the index, as a reader puts them together.
    const own = files.filter(({ source }) => sources.includes(source));
    const translations = new Map([
      ...own.flatMap(({ texts }) => Object.entries(texts).map(([id, text]) => [id, { text, isByPerson: false }])),
      ...own.flatMap(({ people }) => Object.entries(people).map(([id, text]) => [id, { text, isByPerson: true }])),
    ]);
    for (const kind of KINDS) {
      const places = tiles.filter((it) => it.kind === kind).flatMap((it) => it.places).sort((a, b) => (a.id < b.id ? -1 : 1));
      if (archive.get(`${kind}.geojson`) !== buildGeoJson(translatedPlaces(places, ARCHIVE_LANGUAGE, translations))) report(`has other ${kind} or translations than the files`);
    }
    for (const file of ["LICENSE.txt", "NOTICE.txt"]) if (archive.get(file) !== (await readFile(path.join(folder, file), "utf8"))) report(`has another ${file} than the set`);
  } catch (error) {
    report(error.message);
  }
}

/**
 * Checks the translations of a site.
 *
 * @param dir the folder of the format, which has the sets and the translations
 * @param sets the checked sets as `{ id, kind, folder, manifest, sources, tiles }`: `tiles` is a list of `{ kind, tile, places }`
 * @returns `{ errors, lines }`
 */
export async function checkPublishedTranslations(dir, sets) {
  const errors = [];
  const lines = [];
  const inArea = checkAreas(sets, errors);
  const folder = path.join(dir, TRANSLATIONS);
  const indexes = new Map();
  for (const { id, manifest } of sets) {
    for (const { lang, index } of manifest.translations) {
      if (index.path !== `../${TRANSLATIONS}/${lang}/index.json`) errors.push(`${id}: the index of ${lang} is not at its place`);
      if ((indexes.get(lang) ?? index).sha256 !== index.sha256) errors.push(`${id}: another hash of the index of ${lang} than in the other manifests`);
      indexes.set(lang, index);
    }
  }
  const listed = new Set(["LICENSE.txt"]);
  const byLanguage = new Map();
  for (const [lang, entry] of indexes) {
    listed.add(`${lang}/index.json`);
    const index = await readListed(folder, `${lang}/index.json`, entry, errors);
    if (!index) continue;
    const files = [];
    for (const line of index.files) {
      listed.add(`${lang}/${line.path}`);
      const content = await readListed(folder, `${lang}/${line.path}`, line, errors);
      if (content) files.push(checkFile(line, { lang, content, ids: inArea.get(`${line.source} ${line.area}`) }, errors));
    }
    byLanguage.set(lang, files);
    checkEverywhere(lang, files, inArea, errors);
    for (const { id, sources, manifest } of sets) {
      const hasTexts = index.files.some(({ source }) => sources.includes(source));
      if (hasTexts !== manifest.translations.some((it) => it.lang === lang)) errors.push(`${id}: the manifest ${hasTexts ? "does not name" : "names"} the translations into ${lang}`);
    }
    lines.push(`${TRANSLATIONS}/${lang}: ${index.files.reduce((sum, { count }) => sum + count, 0)} in ${index.files.length} files`);
  }
  const written = await readdir(folder, { recursive: true, withFileTypes: true }).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  for (const entry of written.filter((it) => it.isFile())) {
    const file = path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    if (!listed.has(file)) errors.push(`${TRANSLATIONS}/${file} is in no index`);
  }
  for (const set of sets.filter(({ manifest }) => manifest.archive)) await checkArchive(set.folder, set, byLanguage.get(ARCHIVE_LANGUAGE) ?? [], errors);
  const areas = new Set(sets.flatMap(({ tiles }) => tiles.map(({ tile }) => tile.area)).filter(Boolean));
  lines.push(`The map has ${areas.size} areas`);
  return { errors, lines };
}
