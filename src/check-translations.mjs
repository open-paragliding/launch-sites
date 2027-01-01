// Checks the published translations of a built site, docs/v2/format.md: the division into areas, the index and the files of each
// language, that every translation is of a text of its source in its area, the texts of the GeoJSON files, and the archive with the
// translated texts, the files for the whole world and the archive with them. All are compared with the published files, not made
// again as the build makes them.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { isSameLanguage } from "../site/contribute/form.js";
import { fieldsWithContact } from "../site/contribute/personal-data.js";
import { TRANSLATIONS } from "./formats/translations.mjs";
import { ARCHIVE_LANGUAGE, KINDS } from "./formats/v2.mjs";
import { sourceOf, wordsOf } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";
import { isMissing } from "./source.mjs";
import { idInLanguage } from "./text-files.mjs";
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

/** Checks the ids of the texts and the areas of the tiles. Returns the ids of the texts by "source area", and all texts by their ids. */
function checkAreas(sets, errors) {
  const words = new Map();
  const areas = new Set();
  const inSource = new Map();
  const inArea = new Map();
  for (const { id: set, tiles } of sets) {
    for (const { tile, places } of tiles) {
      const texts = places.flatMap(textsOf);
      for (const { id, lang, text } of texts) {
        if (id !== idInLanguage({ lang, text })) errors.push(`${set}: ${tile.path} has a text with a wrong id`);
        const known = words.get(id) ?? { lang, text };
        if (known.lang !== lang || wordsOf(known.text) !== wordsOf(text)) errors.push(`${set}: two texts have the id ${id}`);
        words.set(id, known);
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
  // A joined place can be in another area than the member that has the text.
  for (const { id: set, tiles } of sets.filter((it) => it.kind === "combined")) {
    for (const { tile, places } of tiles) for (const place of places) for (const { id } of textsOf(place)) {
      const holders = [...new Set(place.members.map((member) => sourceOf({ id: member })))].filter((source) => inSource.get(source)?.has(id));
      if (holders.length === 0) errors.push(`${set}: ${place.id} has the text ${id}, which none of its sources has`);
      for (const source of holders) add(inArea, `${source} ${tile.area}`, id);
    }
  }
  return { inArea, words };
}

/** Reads a listed file as JSON; undefined, with an error, when it is not as listed. */
async function readListed(dir, file, { bytes, sha256: hash }, errors) {
  const content = await readFile(path.join(dir, file)).catch(() => undefined);
  if (content === undefined) errors.push(`${TRANSLATIONS}/${file} is missing or unreadable`);
  else if (content.length !== bytes || sha256(content) !== hash) errors.push(`${TRANSLATIONS}/${file} has another size or sha256 than its list says`);
  else return JSON.parse(content);
  return undefined;
}

/** Checks one file against its line in the index. Returns `{ source, area, machine, people, outdated }`. */
function checkFile({ source, area, path: file, count, bytes }, { lang, content, words, ids = new Set() }, errors) {
  const { translations: people = {}, machineTranslations: machine = {}, outdatedTranslations: outdated = {} } = content;
  const translated = [...Object.keys(people), ...Object.keys(machine)];
  const found = [...translated, ...Object.keys(outdated)];
  const report = (error) => errors.push(`${TRANSLATIONS}/${lang}/${file} ${error}`);
  if (content.lang !== lang) report("names another language");
  if (file !== `${source}/${area}.json`) report("is not at the place of its source and area");
  if (translated.length !== count || found.length === 0) report(`has ${translated.length} translations, the index says ${count}`);
  if (new Set(found).size !== found.length) report("has a text in two of its lists: both by a person and by a machine, or also as outdated");
  const hasOnlyOutdated = translated.length === 0;
  if (hasOnlyOutdated && !content.machineTranslations) report("has neither translations nor machineTranslations");
  if ([content.translations, !hasOnlyOutdated && content.machineTranslations, content.outdatedTranslations].some((map) => map && Object.keys(map).length === 0)) report("has an empty list");
  if (bytes > MAX_FILE_BYTES) report(`is larger than ${MAX_FILE_BYTES} bytes`);
  const foreign = found.filter((id) => !ids.has(id));
  if (foreign.length > 0) report(`has ${foreign.length} translations of texts that ${source} does not have in this area, such as ${foreign[0]}`);
  if (found.some((id) => words.has(id) && isSameLanguage(words.get(id).lang, lang))) report("has a translation of a text in this language");
  const contacts = fieldsWithContact(Object.entries(outdated).flatMap(([id, { text, original }]) => [{ field: id, text }, { field: id, text: original }]), isOfOrganisation);
  if (contacts.length > 0) report(`has contact data in the outdated translation for ${contacts.join(", ")}`);
  return { source, area, machine, people, outdated };
}

/** The translations of a text in some files, as they are for an entry: `{ translations }` or `{ machineTranslations }`. */
function additionsOf(id, files, lang) {
  const [byPeople, byMachine] = ["people", "machine"].map((name) => files.map((file) => file[name][id]).find((text) => text !== undefined));
  if (byPeople !== undefined) return { translations: { [lang]: byPeople } };
  return byMachine === undefined ? {} : { machineTranslations: { [lang]: byMachine } };
}

/** Every text has one translation, and it is in the file of each source and area with the text: a reader may take one area or all. */
function checkEverywhere(lang, files, inArea, errors) {
  const known = new Map();
  const entriesOf = ({ machine, people }) => [...Object.entries(machine), ...Object.entries(people).map(([id, text]) => [id, `by a person: ${text}`])];
  for (const [id, text] of files.flatMap(entriesOf)) {
    if ((known.get(id) ?? text) !== text) errors.push(`${TRANSLATIONS}/${lang}: ${id} has two translations`);
    known.set(id, text);
  }
  const byName = new Map(files.map((file) => [`${file.source} ${file.area}`, new Set(entriesOf(file).map(([id]) => id))]));
  for (const [name, ids] of inArea) {
    const lost = [...ids].filter((id) => known.has(id) && !byName.get(name)?.has(id));
    if (lost.length > 0) errors.push(`${TRANSLATIONS}/${lang}: ${name} lacks ${lost.length} translations that other files have, such as ${lost[0]}`);
  }
}

/** The GeoJSON file of a set has the texts of its tiles, with the same ids. */
async function checkGeoJson({ id: set, folder, manifest, tiles }, errors) {
  for (const kind of KINDS) {
    const file = manifest[kind].geojson.path;
    const { features } = JSON.parse(await readFile(path.join(folder, file), "utf8"));
    const byId = new Map(features.map((feature) => [feature.id, feature]));
    const places = tiles.filter((it) => it.kind === kind).flatMap((it) => it.places);
    if (byId.size !== features.length) errors.push(`${set}: ${file} has two features with one id`);
    if (features.length !== places.length) errors.push(`${set}: ${file} has other ${kind} than the tiles`);
    for (const { properties } of features) for (const entry of textsOf(properties)) if (entry.id !== idInLanguage(entry)) errors.push(`${set}: ${file} has a text with a wrong id`);
    if (places.some(({ id }) => !byId.has(id))) errors.push(`${set}: ${file} lacks ${kind} of the tiles`);
    for (const { id, texts } of places) if (!isDeepStrictEqual(byId.get(id)?.properties.texts, texts)) errors.push(`${set}: ${file} has other texts of ${id} than its tile`);
  }
}

/** The archive has the published GeoJSON files with the translations of the files in the texts, and the licence. */
async function checkArchive({ folder, manifest, sources }, files, errors) {
  const report = (error) => errors.push(`${manifest.set}: ${manifest.archive.path} ${error}`);
  try {
    if (manifest.archive.bytes > MAX_ARCHIVE_BYTES) report(`is larger than ${MAX_ARCHIVE_BYTES} bytes`);
    const archive = readZip(await readFile(path.join(folder, manifest.archive.path)));
    const own = files.filter(({ source }) => sources.includes(source));
    for (const kind of KINDS) {
      const published = JSON.parse(await readFile(path.join(folder, manifest[kind].geojson.path), "utf8"));
      for (const entry of published.features.flatMap(({ properties }) => textsOf(properties))) Object.assign(entry, additionsOf(entry.id, own, ARCHIVE_LANGUAGE));
      if (!isDeepStrictEqual(JSON.parse(archive.get(`${kind}.geojson`)), published)) report(`has other ${kind} or translations than the files`);
    }
    for (const file of ["LICENSE.txt", "NOTICE.txt"]) if (archive.get(file) !== (await readFile(path.join(folder, file), "utf8"))) report(`has another ${file} than the set`);
  } catch (error) {
    report(error.message);
  }
}

/** The file of each language of a combined set has the translations of its texts in the files by area, and the archive with everything has the published files. */
async function checkWhole({ folder, manifest, sources, tiles }, byLanguage, errors) {
  const report = (file, error) => errors.push(`${manifest.set}: ${file} ${error}`);
  const { path: archiveFile, bytes } = manifest.fullArchive;
  const ids = new Set(tiles.flatMap(({ places }) => places.flatMap(textsOf)).map(({ id }) => id));
  for (const { lang, file } of manifest.translations) {
    if (!file) {
      report("manifest.json", `has no file for ${lang}`);
      continue;
    }
    const own = (byLanguage.get(lang) ?? []).filter(({ source }) => sources.includes(source));
    const mapOf = (name) => {
      const entries = own.flatMap((it) => Object.entries(it[name])).filter(([id]) => ids.has(id));
      return entries.length > 0 ? { [name === "people" ? "translations" : "machineTranslations"]: Object.fromEntries(entries) } : {};
    };
    const content = JSON.parse(await readFile(path.join(folder, file.path), "utf8"));
    // Of the outdated ones that by a person counts, then that of the first source.
    const outdated = ["machine", "person"].flatMap((by) => own.flatMap((it) => Object.entries(it.outdated)).filter(([id, entry]) => ids.has(id) && entry.by === by).reverse());
    const translated = { ...mapOf("people"), ...mapOf("machine") };
    const expected = { lang, ...(Object.keys(translated).length > 0 ? translated : { machineTranslations: {} }), ...(outdated.length > 0 && { outdatedTranslations: Object.fromEntries(outdated) }) };
    if (!isDeepStrictEqual(content, expected)) report(file.path, "has other translations than the files by area");
  }
  try {
    if (bytes > MAX_ARCHIVE_BYTES) report(archiveFile, `is larger than ${MAX_ARCHIVE_BYTES} bytes`);
    const archive = readZip(await readFile(path.join(folder, archiveFile)));
    const expected = [...KINDS.map((kind) => manifest[kind].geojson.path), ...manifest.translations.flatMap(({ file }) => file?.path ?? []), "LICENSE.txt", "NOTICE.txt"];
    if (!isDeepStrictEqual([...archive.keys()].sort(), [...expected].sort())) report(archiveFile, "has other files than the set");
    for (const name of expected) if (archive.get(name) !== (await readFile(path.join(folder, name), "utf8"))) report(archiveFile, `has another ${name} than the set`);
  } catch (error) {
    report(archiveFile, error.message);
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
  const { inArea, words } = checkAreas(sets, errors);
  for (const set of sets) await checkGeoJson(set, errors);
  const folder = path.join(dir, TRANSLATIONS);
  const indexes = new Map();
  for (const { id, manifest } of sets) {
    for (const { lang, index } of manifest.translations) {
      if (index.path !== `../${TRANSLATIONS}/${lang}/index.json`) errors.push(`${id}: the index of ${lang} is not at its place`);
      const other = indexes.get(lang) ?? index;
      if (other.sha256 !== index.sha256 || other.bytes !== index.bytes) errors.push(`${id}: another size or hash of the index of ${lang} than in the other manifests`);
      indexes.set(lang, index);
    }
  }
  const listed = new Set(["LICENSE.txt"]);
  const byLanguage = new Map();
  for (const [lang, entry] of indexes) {
    listed.add(`${lang}/index.json`);
    const index = await readListed(folder, `${lang}/index.json`, entry, errors);
    if (!index) continue;
    if (index.lang !== lang) errors.push(`${TRANSLATIONS}/${lang}/index.json names another language`);
    const files = [];
    for (const line of index.files) {
      listed.add(`${lang}/${line.path}`);
      const content = await readListed(folder, `${lang}/${line.path}`, line, errors);
      if (content) files.push(checkFile(line, { lang, content, words, ids: inArea.get(`${line.source} ${line.area}`) }, errors));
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
  const names = written.filter((it) => it.isFile()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  if (indexes.size > 0 && !names.includes("LICENSE.txt")) errors.push(`${TRANSLATIONS}/LICENSE.txt is missing`);
  for (const file of names) {
    if (!listed.has(file)) errors.push(`${TRANSLATIONS}/${file} is in no index`);
  }
  for (const set of sets.filter(({ manifest }) => manifest.archive)) await checkArchive(set, byLanguage.get(ARCHIVE_LANGUAGE) ?? [], errors);
  for (const set of sets.filter(({ manifest }) => manifest.fullArchive)) await checkWhole(set, byLanguage, errors);
  const areas = new Set(sets.flatMap(({ tiles }) => tiles.map(({ tile }) => tile.area)).filter(Boolean));
  lines.push(`The map has ${areas.size} areas`);
  return { errors, lines };
}
