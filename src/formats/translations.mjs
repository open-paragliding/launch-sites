// The published translations, docs/v2/format.md: v2/translations/<lang>/<source>/<area>.json, once for all sets, and an index for each
// language. The files of a source have the translations of the texts in its set, so those of a correction are there too. Each text
// has one translation, whatever the source and the area: a reader needs only its id. The outdated ones are of their source alone.
//
// The areas are one division of the map, made from the originals of all sources together: every tile is inside one, whatever
// the language, the source and the set.

import { joinTexts } from "../merge.mjs";
import { sourceOf, wordsOf } from "../model.mjs";
import { formerTranslations } from "../outdated.mjs";
import { formatJson } from "../source.mjs";
import { idInLanguage } from "../text-files.mjs";
import { sha256, TILE_SIZE_DEGREES, tileIndexOf } from "../tiles.mjs";
import { chooseTranslations } from "../translations.mjs";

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
  const sources = new Map(sets.filter(({ kind }) => kind === "source").map((set) => [set.id, { set, used: new Map() }]));
  /** Notes the texts of a place for those of some sources that `has` accepts. */
  const note = (place, keys, has) => {
    const cell = cellOf(place);
    for (const entry of Object.values(place.texts ?? {}).flat()) {
      const id = idInLanguage(entry);
      const known = texts.get(id) ?? entry;
      if (known.lang !== entry.lang || wordsOf(known.text) !== wordsOf(entry.text)) throw new Error(`Two texts have the id ${id}. The ids need more digits`);
      texts.set(id, known);
      cells.set(cell, (cells.get(cell) ?? new Set()).add(id));
      for (const { used } of keys.flatMap((key) => sources.get(key) ?? [])) if (has(used, id)) used.set(id, (used.get(id) ?? new Set()).add(cell));
    }
  };
  for (const { set } of sources.values()) for (const place of placesOf(set)) note(place, [set.id], () => true);
  // A joined place can be in another cell than the member that has the text.
  for (const place of sets.filter(({ kind }) => kind === "combined").flatMap((set) => placesOf(joinTexts(set)))) {
    note(place, [...new Set(place.members.map((id) => sourceOf({ id })))], (used, id) => used.has(id));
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

/**
 * The text of a file; a map without an entry is left out. `outdated` are entries of formerTranslations. With them alone
 * `machineTranslations` is there and empty: Cloudbase Predictor to 1.13.0 refuses a file with neither of the other two lists.
 */
export function fileText(lang, entries, outdated = []) {
  const mapOf = (isWanted) => {
    const chosen = entries.filter(([, { isByPerson }]) => isByPerson === isWanted);
    return chosen.length > 0 ? Object.fromEntries(chosen.map(([id, { text }]) => [id, text])) : undefined;
  };
  return `${JSON.stringify({ lang, translations: mapOf(true), machineTranslations: entries.length > 0 ? mapOf(false) : {}, outdatedTranslations: outdated.length > 0 ? Object.fromEntries(outdated) : undefined })}\n`;
}

const listedFile = (path, text) => ({ path, bytes: Buffer.byteLength(text), sha256: sha256(text) });

function licenceText(sources) {
  const parts = sources.map(({ set: { sources: [source] } }) =>
    `${source.key}/: translations of texts of ${source.name}, ${source.url}\n${source.attribution}\nLicence of the texts and of their translations: ${source.licences.map(({ name, url }) => `${name}, ${url}`).join(" or ")}\n`);
  return [
    "Translations of the texts of launches and landing places, by launch-sites contributors:",
    "https://github.com/open-paragliding/launch-sites/tree/master/translations",
    "They are not from the sources, and the sources have not checked them. Those in `machineTranslations` are made by a machine, and no person has checked them.",
    "",
    "A translation has the licence of the text that it translates, so name the source. Where that is CC BY-SA 3.0, you can also take the",
    "translation under CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/. The folders of each language have one source each:",
    "",
    parts.join("\n"),
  ].join("\n");
}

/**
 * The files of the translations and what the sets have to say about them.
 *
 * @param sets the sets of makeSets, before joinTexts
 * @param stored the translations of readTranslations
 * @returns `{ files, areaOf, languages, translationsInto, formerInto, percentOf }`: the files by their path in the folder; the area of the tile
 *   that begins at `south` and `west`; `{ lang, sources, index }` of each language; the translations into a language by the ids of the
 *   texts; the outdated ones for some sources, in the same way; how much of a set is translated into a language, of the texts that need it, in whole percent: 100 only when nothing is missing
 */
export function buildTranslations(sets = [], stored = new Map()) {
  if (sets.some(({ id }) => id === TRANSLATIONS)) throw new Error(`No set can be called ${TRANSLATIONS}: the translations are in the folder of that name`);
  const { texts, cells, sources } = collect(sets);
  const areas = divide(cells, texts);
  const order = new Map([...new Set(areas.values())].map((area) => [area, area.split("_").map(Number)]).sort(([, a], [, b]) => a[0] - b[0] || a[1] - b[1]).map(([area], index) => [area, index]));
  const files = new Map();
  const languages = [];
  /** The translations of all texts by their ids, by language. */
  const chosen = new Map();
  const choices = new Map();
  const formers = new Map();
  for (const lang of [...stored.keys()].sort(compare)) {
    const choice = chooseTranslations(sets, lang, stored.get(lang));
    const { choose } = choice;
    choices.set(lang, choose);
    const former = formerTranslations(sets, lang, stored.get(lang), choice);
    formers.set(lang, former);
    // A machine gives back what was in the language already.
    const isNew = ([id, translation]) => translation && (translation.isByPerson || wordsOf(translation.text) !== wordsOf(texts.get(id).text));
    const translations = new Map([...texts].map(([id, entry]) => [id, choose(entry)]).filter(isNew));
    chosen.set(lang, translations);
    const listed = [];
    for (const [source, { used }] of sources) {
      const byArea = new Map();
      for (const [id, places] of used) {
        const [translation, outdated] = [translations.get(id), former.get(source)?.get(id)];
        if (!translation && !outdated) continue;
        for (const area of new Set([...places].map((cell) => areas.get(cell)))) {
          if (!byArea.has(area)) byArea.set(area, { entries: [], outdated: [] });
          if (translation) byArea.get(area).entries.push([id, translation]);
          else byArea.get(area).outdated.push([id, outdated]);
        }
      }
      for (const [area, { entries, outdated }] of [...byArea].sort(([a], [b]) => order.get(a) - order.get(b))) {
        const text = fileText(lang, entries, outdated);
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
    translationsInto: (lang) => chosen.get(lang) ?? new Map(),
    formerInto: (lang, keys) => {
      const found = keys.flatMap((key) => [...(formers.get(lang)?.get(key) ?? [])]);
      // The first source counts, but a person before a machine: the last entry for an id stays in a Map.
      return new Map(["machine", "person"].flatMap((by) => found.filter(([, entry]) => entry.by === by).reverse()));
    },
    percentOf: (set, lang) => {
      const { wanted } = chooseTranslations([set], lang, { machine: new Map(), people: new Map() });
      const ready = wanted.filter((text) => choices.get(lang)?.(text));
      return wanted.length === 0 ? 100 : Math.floor((100 * ready.length) / wanted.length);
    },
  };
}
