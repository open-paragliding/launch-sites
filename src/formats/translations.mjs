// The published translations, docs/v2/format.md: v2/translations/<lang>/<source>/<area>.json, once for all sets, and an index for each
// language. The files of a source have the translations of the texts in its set, so those of a correction are there too.
//
// The areas are one division of the map, made from the originals of all sources together: every tile is inside one, whatever
// the language, the source and the set.

import { groupTexts } from "../merge.mjs";
import { sourceOf } from "../model.mjs";
import { formatJson } from "../source.mjs";
import { textId } from "../text-files.mjs";
import { sha256, TILE_SIZE_DEGREES, tileIndexOf } from "../tiles.mjs";
import { translationsOf } from "../translations.mjs";

/** The folder beside those of the sets, so no set can have this name. */
export const TRANSLATIONS = "translations";
const LARGEST_AREA_DEGREES = 64;
/** An area is cut in four while the originals in it are longer than this. A translation of all of them is about as long. */
const MAX_AREA_BYTES = 270_000;

const placesOf = (set) => [...set.launches, ...set.landings];
const compare = (a, b) => (a < b ? -1 : Number(a > b));

/** What the sources have: `texts` are the words of all ids, `sources` has `{ cells, translations }` of each source. */
function collect(sets, stored) {
  const texts = new Map();
  /** The ids of the texts in each cell of the size of a tile, by "south west". */
  const cells = new Map();
  const cellOf = ({ lat, lon }) => {
    const { latIndex, lonIndex } = tileIndexOf(lat, lon);
    return `${latIndex * TILE_SIZE_DEGREES - 90} ${lonIndex * TILE_SIZE_DEGREES - 180}`;
  };
  const note = (place, text) => {
    const id = textId(text);
    if ((texts.get(id) ?? text) !== text) throw new Error(`Two texts have the id ${id}. The ids need more digits`);
    texts.set(id, text);
    const cell = cellOf(place);
    if (!cells.has(cell)) cells.set(cell, new Set());
    cells.get(cell).add(id);
    return { id, cell };
  };

  const sources = new Map();
  for (const set of sets.filter(({ kind }) => kind === "source")) {
    /** The cells of each text, in the order of the first use. */
    const used = new Map();
    for (const place of placesOf(set)) {
      for (const { text } of Object.values(place.texts ?? {}).flat()) {
        const { id, cell } = note(place, text);
        used.set(id, (used.get(id) ?? new Set()).add(cell));
      }
    }
    sources.set(set.id, { set, used, translations: new Map([...stored].map(([lang, files]) => [lang, translationsOf(set, lang, files)])) });
  }

  // A joined place can be in another cell than its members. Of the same text in several sources it shows one spelling, and that can
  // be another one than has the translation.
  for (const set of sets.filter(({ kind }) => kind === "combined")) {
    for (const place of placesOf(set)) {
      const members = [...new Set(place.members.map((id) => sourceOf({ id })))].flatMap((key) => sources.get(key) ?? []);
      for (const [{ text }, ...others] of Object.values(place.texts ?? {}).flatMap(groupTexts)) {
        const { id, cell } = note(place, text);
        const holders = members.filter(({ used }) => used.has(id));
        for (const { used } of holders) used.get(id).add(cell);
        for (const lang of holders.length > 0 ? stored.keys() : []) {
          if (holders.some(({ translations }) => translations.get(lang).has(id))) continue;
          const same = others.flatMap((entry) => members.map(({ translations }) => translations.get(lang).get(textId(entry.text)))).find(Boolean);
          if (same) holders[0].translations.get(lang).set(id, same);
        }
      }
    }
  }
  return { texts, cells, sources };
}

/** Divides the map. Returns the name of the area of each cell, `<south>_<west>_<size>` in degrees. */
function divide(cells, texts) {
  const bytes = new Map([...texts].map(([id, text]) => [id, Buffer.byteLength(JSON.stringify({ [id]: text })) - 1]));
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
  const { texts, cells, sources } = collect(sets, stored);
  const areas = divide(cells, texts);
  const order = new Map([...new Set(areas.values())].map((area) => [area, area.split("_").map(Number)]).sort(([, a], [, b]) => a[0] - b[0] || a[1] - b[1]).map(([area], index) => [area, index]));
  const files = new Map();
  const languages = [];
  for (const lang of [...stored.keys()].sort(compare)) {
    const listed = [];
    for (const [source, { used, translations }] of sources) {
      const byArea = new Map();
      for (const [id, places] of used) {
        const translation = translations.get(lang).get(id);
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
    // As a reader puts the files together, in the order of the index; what a person has written counts more.
    textsFor: (keys, lang) => {
      const all = keys.flatMap((key) => [...(sources.get(key)?.translations.get(lang) ?? [])]);
      return new Map([...all.filter(([, { isByPerson }]) => !isByPerson), ...all.filter(([, { isByPerson }]) => isByPerson)]);
    },
  };
}
