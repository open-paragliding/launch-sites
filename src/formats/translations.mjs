// The published translations, docs/v2/format.md: v2/translations/<lang>/<source>/<area>.json, once for all sets, and an index for each
// language. The files of a source have the translations of the texts in its set, so those of a correction are there too. Each text
// has one translation, whatever the source and the area: a reader needs only its id.
//
// The areas are one division of the map, made from the originals of all sources together: every tile is inside one, whatever
// the language, the source and the set.

import { groupTexts, joinedText } from "../merge.mjs";
import { sourceOf } from "../model.mjs";
import { formatJson } from "../source.mjs";
import { idInLanguage } from "../text-files.mjs";
import { sha256, TILE_SIZE_DEGREES, tileIndexOf } from "../tiles.mjs";
import { isTranslated, translationChoice } from "../translations.mjs";

/** The folder beside those of the sets, so no set can have this name. */
export const TRANSLATIONS = "translations";
const LARGEST_AREA_DEGREES = 64;
/** An area is cut in four while the originals in it are longer than this. A translation of all of them is about as long. */
const MAX_AREA_BYTES = 270_000;

const placesOf = (set) => [...set.launches, ...set.landings];
const compare = (a, b) => (a < b ? -1 : Number(a > b));

/**
 * What the sources have: `texts` are the entries of all ids, `cells` the ids in each cell of the size of a tile, by "south
 * west", and `used` the cells of each id for each source.
 */
function collect(sets) {
  const texts = new Map();
  const cells = new Map();
  const cellOf = ({ lat, lon }) => {
    const { latIndex, lonIndex } = tileIndexOf(lat, lon);
    return `${latIndex * TILE_SIZE_DEGREES - 90} ${lonIndex * TILE_SIZE_DEGREES - 180}`;
  };
  const note = (place, { lang, text }) => {
    const id = idInLanguage({ lang, text });
    const known = texts.get(id) ?? { lang, text };
    if (known.lang !== lang || known.text !== text) throw new Error(`Two texts have the id ${id}. The ids need more digits`);
    texts.set(id, known);
    const cell = cellOf(place);
    cells.set(cell, (cells.get(cell) ?? new Set()).add(id));
    return { id, cell };
  };
  const use = (used, { id, cell }) => used.set(id, (used.get(id) ?? new Set()).add(cell));

  const sources = new Map(sets.filter(({ kind }) => kind === "source").map((set) => [set.id, { set, used: new Map() }]));
  for (const { set, used } of sources.values()) {
    for (const place of placesOf(set)) for (const entry of Object.values(place.texts ?? {}).flat()) use(used, note(place, entry));
  }
  // A joined place can be in another cell than its members, and a joined text can be one that no source has: the spelling of one
  // with the language of another. It is in the files of the source that has the spelling.
  for (const place of sets.filter(({ kind }) => kind === "combined").flatMap(placesOf)) {
    const members = [...new Set(place.members.map((id) => sourceOf({ id })))].flatMap((key) => sources.get(key) ?? []);
    for (const group of Object.values(place.texts ?? {}).flatMap(groupTexts)) {
      const noted = note(place, joinedText(group));
      const holders = members.filter(({ used }) => used.has(noted.id));
      const spelled = members.filter(({ used }) => used.has(idInLanguage(group[0])));
      for (const { used } of holders.length > 0 ? holders : spelled.slice(0, 1)) use(used, noted);
    }
  }
  return { texts, cells, sources };
}

/** Divides the map. Returns the name of the area of each cell, `<south>_<west>_<size>` in degrees. */
function divide(cells, texts) {
  const bytes = new Map([...texts].map(([id, { text }]) => [id, Buffer.byteLength(JSON.stringify({ [id]: text })) - 1]));
  const areas = new Map();
  const cut = (south, west, size, inside) => {
    if (inside.length === 0) return;
    const ids = new Set(inside.flatMap(({ ids: list }) => [...list]));
    const total = [...ids].reduce((sum, id) => sum + bytes.get(id), 1);
    if (total <= MAX_AREA_BYTES || size <= TILE_SIZE_DEGREES) {
      for (const { cell } of inside) areas.set(cell, `${south}_${west}_${size}`);
      return;
    }
    const half = size / 2;
    for (const [lat, lon] of [[south, west], [south, west + half], [south + half, west], [south + half, west + half]]) {
      cut(lat, lon, half, inside.filter((it) => it.south >= lat && it.south < lat + half && it.west >= lon && it.west < lon + half));
    }
  };
  const all = [...cells].map(([cell, ids]) => {
    const [south, west] = cell.split(" ").map(Number);
    return { cell, south, west, ids };
  });
  for (let south = -90; south < 90; south += LARGEST_AREA_DEGREES) {
    for (let west = -180; west < 180; west += LARGEST_AREA_DEGREES) {
      cut(south, west, LARGEST_AREA_DEGREES, all.filter((it) => it.south >= south && it.south < south + LARGEST_AREA_DEGREES && it.west >= west && it.west < west + LARGEST_AREA_DEGREES));
    }
  }
  return areas;
}

/** The text of a file; of the two maps one without an entry is left out. */
function fileText(lang, entries) {
  const mapOf = (isWanted) => {
    const chosen = entries.filter(([, { isByPerson }]) => isByPerson === isWanted);
    return chosen.length > 0 ? Object.fromEntries(chosen.map(([id, { text }]) => [id, text])) : undefined;
  };
  return `${JSON.stringify({ lang, translations: mapOf(true), machineTranslations: mapOf(false) })}\n`;
}

const listedFile = (path, text) => ({ path, bytes: Buffer.byteLength(text), sha256: sha256(text) });

function licenceText(sources) {
  const parts = sources.map(({ set: { sources: [source] } }) =>
    `${source.key}/: translations of texts of ${source.name}, ${source.url}\n${source.attribution}\nLicence of the texts: ${source.licences.map(({ name, url }) => `${name}, ${url}`).join(" or ")}\n`);
  return [
    "Translations of the texts of launches and landing places, by launch-sites contributors:",
    "https://github.com/CloudbasePredictor/launch-sites/tree/master/translations",
    "They are not from the sources, and the sources have not checked them. Those in `machineTranslations` are made by a machine, and no person has checked them.",
    "",
    "As far as the contributors have rights in them, you can choose the licence: CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/,",
    "ODbL 1.0, https://opendatacommons.org/licenses/odbl/1-0/, or the licence of the source whose texts they translate.",
    "",
    "What they translate stays under the licence of its source, so name the source. The folders of each language have one source each:",
    "",
    parts.join("\n"),
  ].join("\n");
}

/**
 * The files of the translations and what the sets have to say about them.
 *
 * @param sets the sets of makeSets, before joinTexts
 * @param stored the translations of readTranslations
 * @returns `{ files, areaOf, languages, textsFor }`: the files by their path in the folder; the area of the tile that begins at
 *   `south` and `west`; `{ lang, sources, index }` of each language; the translations into a language for the texts of some sources
 */
export function buildTranslations(sets = [], stored = new Map()) {
  if (sets.some(({ id }) => id === TRANSLATIONS)) throw new Error(`No set can be called ${TRANSLATIONS}: the translations are in the folder of that name`);
  const { texts, cells, sources } = collect(sets);
  const areas = divide(cells, texts);
  const order = new Map([...new Set(areas.values())].map((area) => [area, area.split("_").map(Number)]).sort(([, a], [, b]) => a[0] - b[0] || a[1] - b[1]).map(([area], index) => [area, index]));
  const files = new Map();
  const languages = [];
  /** The translations by the ids of the texts, by language and source. */
  const chosen = new Map();
  for (const lang of [...stored.keys()].sort(compare)) {
    const choose = translationChoice([...sources.values()].map(({ set }) => set), lang, stored.get(lang));
    const all = new Map([...texts].map(([id, entry]) => [id, choose(entry)]).filter(([, translation]) => translation));
    const listed = [];
    for (const [source, { used }] of sources) {
      const translations = new Map([...used.keys()].filter((id) => all.has(id) && isTranslated(source, all.get(id))).map((id) => [id, all.get(id)]));
      chosen.set(`${lang} ${source}`, translations);
      const byArea = new Map();
      for (const [id, places] of used) {
        const translation = translations.get(id);
        if (!translation) continue;
        for (const area of new Set([...places].map((cell) => areas.get(cell)))) byArea.set(area, [...(byArea.get(area) ?? []), [id, translation]]);
      }
      for (const [area, entries] of [...byArea].sort(([a], [b]) => order.get(a) - order.get(b))) {
        const text = fileText(lang, entries);
        const { path, ...rest } = listedFile(`${source}/${area}.json`, text);
        files.set(`${lang}/${path}`, text);
        listed.push({ source, area, path, count: entries.length, ...rest });
      }
    }
    if (listed.length === 0) continue;
    const index = formatJson({ lang, files: listed });
    files.set(`${lang}/index.json`, index);
    languages.push({ lang, sources: [...new Set(listed.map(({ source }) => source))], index: listedFile(`../${TRANSLATIONS}/${lang}/index.json`, index) });
  }
  const published = [...sources].filter(([key]) => languages.some((language) => language.sources.includes(key))).map(([, source]) => source);
  if (published.length > 0) files.set("LICENSE.txt", licenceText(published));
  return {
    files,
    areaOf: ({ south, west }) => areas.get(`${south} ${west}`),
    languages,
    textsFor: (keys, lang) => new Map(keys.flatMap((key) => [...(chosen.get(`${lang} ${key}`) ?? [])])),
  };
}
