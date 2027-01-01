// Format 2, docs/v2/format.md: the launches and the landing places of a set in the common model, each as tiles with a name index and as whole
// files, with one manifest. The translations are beside the sets: src/formats/translations.mjs.

import { FORMAT, radioText } from "../../site/contribute/form.js";
import { sourceOf } from "../model.mjs";
import { buildNameIndex, NAME_INDEX_PATH } from "../name-index.mjs";
import { formatJson } from "../source.mjs";
import { idInLanguage } from "../text-files.mjs";
import { buildTiles, sha256, TILE_SIZE_DEGREES } from "../tiles.mjs";
import { zipOf } from "../zip.mjs";
import { csvText, tsvText } from "./tables.mjs";
import { buildTranslations, fileText, TRANSLATIONS } from "./translations.mjs";

export const SCHEMA_VERSION = Number(FORMAT.slice(1));
/** The two lists of a set; an app can read one without the other. */
export const KINDS = ["launches", "landings"];
const NAMES_TITLES = { launches: "launch-site-names", landings: "landing-place-names" };
const otherNamesPath = (kind) => `${kind}/other-names.tsv`;
/** The archive of a combined set: all places with the translations into this language in their texts. */
export const ARCHIVE_FILE = "with-english.zip";
export const ARCHIVE_LANGUAGE = "en";
/** The archive of a combined set with everything: all places as they are, and the file of each language. */
const FULL_ARCHIVE_FILE = "with-translations.zip";
const byId = (a, b) => (a.id < b.id ? -1 : 1);

export const namesOf = (licences) => licences.map((licence) => licence.name).join(" or ");

/**
 * The name index for the launches or landing places of the common model. Its first lines name the `sources`
 * and `licences` of the manifest.
 */
export function buildNames(kind, sites, { sources, licences }) {
  const source = { name: sources.map((entry) => entry.name).join(", "), license: namesOf(licences) };
  const features = sites.map(({ id, lat, lon, name, country }) => ({
    id,
    geometry: { coordinates: [lon, lat] },
    properties: { name, countryCode: country },
  }));
  return buildNameIndex(features, source, { title: NAMES_TITLES[kind], path: `${kind}/${NAME_INDEX_PATH}` });
}

/** Which launch or landing place holds the record with an id. */
export function buildIds(sites) {
  const rows = sites.flatMap((site) => site.members.map((member) => [member, site.id]));
  return tsvText(["member", "id"], rows.sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The other names of joined launches or landing places, one on a line, for the search; names.tsv has one line for an id. */
export function buildOtherNames(sites) {
  const rows = [...sites].sort(byId).flatMap(({ id, otherNames = [] }) => otherNames.map(({ name }) => [id, name]));
  return tsvText(["id", "name"], rows);
}

/** One site on a line, so the file stays readable for line tools. */
export function buildGeoJson(sites) {
  const features = sites.map(({ id, lat, lon, ...properties }) =>
    JSON.stringify({ type: "Feature", id, geometry: { type: "Point", coordinates: [lon, lat] }, properties }),
  );
  return `{"type":"FeatureCollection","features":[\n${features.join(",\n")}\n]}\n`;
}

/** The columns are found by their names. New ones are added at the end. */
export function buildCsv(sites, { kind, withOtherNames }) {
  const isLaunches = kind === "launches";
  const columns = [
    ["id", (site) => site.id],
    ["name", (site) => site.name],
    ...(withOtherNames ? [["other_names", (site) => site.otherNames?.map(({ name }) => name).join(" | ")]] : []),
    ["lat", (site) => site.lat],
    ["lon", (site) => site.lon],
    ["elevation", (site) => site.elevation],
    ...(isLaunches ? [["height_difference", (site) => site.heightDifference]] : []),
    ["country", (site) => site.country],
    isLaunches ? ["launch_by", (site) => site.launchBy?.join(" ")] : ["kind", (site) => site.kind],
    ["sports", (site) => site.sports?.join(" ")],
    ["not_for", (site) => site.notFor?.join(" ")],
    ["level", (site) => site.level?.map(({ system, value, sport }) => [system, value, sport].filter(Boolean).join(" ")).join(" | ")],
    ["wind_good", (site) => site.wind?.good?.join(" ")],
    ["wind_possible", (site) => site.wind?.possible?.join(" ")],
    ["wind_bad", (site) => site.wind?.bad?.join(" ")],
    ["status", (site) => site.status],
    ["official", (site) => site.official],
    ["surface", (site) => site.surface?.join(" ")],
    ...(isLaunches ? [["landings", (site) => site.landings?.map(({ id }) => id).join(" ")]] : []),
    ["access_by", (site) => site.accessBy?.join(" ")],
    ["walk_minutes", (site) => site.walkMinutes],
    ["amenities", (site) => site.amenities?.join(" ")],
    ["radio", (site) => site.radio?.map(radioText).join(" | ")],
    ["sources", (site) => [...new Set((site.members ?? [site.id]).map((id) => sourceOf({ id })))].join(" ")],
    ["link", (site) => site.links?.[0].url],
  ];
  return csvText(columns.map(([name]) => name), sites.map((site) => columns.map(([, valueOf]) => valueOf(site))));
}

function licenceText(set) {
  const lines = set.licences.map((licence) => `${licence.name}, ${licence.url}`);
  return `Launch sites: ${set.title}\nLicence: ${lines.join("\n     or: ")}\nThe sources, their licences and the changes are in NOTICE.txt.\n`;
}

function noticeText(set, languages) {
  const parts = set.sources.map(
    (source) =>
      `${source.attribution}\nSource: ${source.name}, ${source.url}\nLicence: ${source.licences
        .map((licence) => `${licence.name}, ${licence.url}`)
        .join(" or ")}\nDate of the data: ${source.dataDate.slice(0, 10)}\nChanges: ${source.changes}\n`,
  );
  const common = [
    "Changes to all sources: only launches and landing places are kept, and their fields are brought into one form.",
    "Values that stand for unknown, impossible altitudes and notes about an earlier import are left out.",
    "Phone numbers, e-mail addresses and names of persons to contact are removed from",
    "the texts of the sources. A contact that somebody has given to launch-sites for publication is in `contacts`.",
  ];
  if (set.kind === "combined") {
    common.push("Launches and landing places that are in several sources are one here; `members` and `from` name their sources.");
  }
  if (languages.length > 0) {
    common.push(
      `Translations of the texts are in files of their own, in the folder ${TRANSLATIONS} beside this set, by`,
      "launch-sites contributors: https://github.com/open-paragliding/launch-sites/tree/master/translations",
      "They are not from the sources. Those in `machineTranslations` are made by a machine, and no person has checked them.",
    );
    if (set.kind === "combined") common.push(`Those for this set are also in its own folder ${TRANSLATIONS} and its archives, released under the licence of the set.`);
  }
  if (set.corrected > 0) {
    common.push(
      "Some values are corrected, and some launches and landing places that are gone are left out, by",
      "launch-sites contributors: https://github.com/open-paragliding/launch-sites/tree/master/corrections",
      "In this set the corrections are released under the licence of the set.",
    );
  }
  return `${parts.join("\n")}\n${common.join("\n")}\n`;
}

/**
 * The files of the launches or of the landing places and their part of the manifest. `kind` is also the name of the
 * folder and of the list in a tile.
 */
function buildKind(kind, set, areaOf) {
  const objects = set[kind];
  const tiles = buildTiles(objects, {
    positionOf: ({ lat, lon }) => [lon, lat],
    compare: byId,
    textOf: (list) => `${JSON.stringify({ [kind]: list })}\n`,
    folder: kind,
    countName: "count",
    moreOf: (list, corner) => list.some(({ texts }) => texts) && { area: areaOf(corner) },
  });
  const names = buildNames(kind, tiles.sites, set);
  const files = tiles.files;
  const add = (path, text) => {
    files.set(path, text);
    return { path, bytes: Buffer.byteLength(text, "utf8"), sha256: sha256(text) };
  };
  files.set(names.entry.path, names.text);
  const isCombined = set.kind === "combined";
  const entry = {
    datasetId: tiles.datasetId,
    count: objects.length,
    names: names.entry,
    ...(isCombined && {
      otherNames: add(otherNamesPath(kind), buildOtherNames(objects)),
      ids: add(`${kind}/ids.tsv`, buildIds(objects)),
    }),
    geojson: add(`${kind}.geojson`, buildGeoJson(objects)),
    csv: add(`${kind}.csv`, buildCsv(objects, { kind, withOtherNames: isCombined })),
    tiles: tiles.entries,
  };
  return { files, entry };
}

const withTexts = (place, change) =>
  place.texts ? { ...place, texts: Object.fromEntries(Object.entries(place.texts).map(([topic, entries]) => [topic, entries.map(change)])) } : place;

/** The places with the translations into a language in their texts; `translations` are those of the texts by their ids. */
export function translatedPlaces(places, lang, translations) {
  return places.map((place) => withTexts(place, (entry) => {
    const found = translations.get(entry.id);
    return found ? { ...entry, [found.isByPerson ? "translations" : "machineTranslations"]: { [lang]: found.text } } : entry;
  }));
}

/** The translations of all texts of a set into a language, by their ids, as in a file of an area. */
function wholeTranslation(set, lang, translations, former) {
  const ids = new Set(KINDS.flatMap((kind) => set[kind]).flatMap(({ texts = {} }) => Object.values(texts).flat()).map(({ id }) => id));
  const ofSet = (entries) => [...entries].filter(([id]) => ids.has(id));
  return fileText(lang, ofSet(translations), ofSet(former));
}

/**
 * Builds all files of a set. Returns a map from the path of each file to its text, or to the bytes of an archive.
 *
 * @param translations the translations of all sets, as buildTranslations gives them
 */
export function buildFiles(given, { sourceCommit, translations = buildTranslations([given]) } = {}) {
  const set = { ...given, ...Object.fromEntries(KINDS.map((kind) => [kind, given[kind].map((place) => withTexts(place, (entry) => ({ id: idInLanguage(entry), ...entry })))])) };
  const keys = set.sources.map(({ key }) => key);
  const languages = translations.languages.filter(({ sources }) => sources.some((key) => keys.includes(key)));
  const [launches, landings] = KINDS.map((kind) => buildKind(kind, set, translations.areaOf));
  const [licence, notice] = [licenceText(set), noticeText(set, languages)];
  let archive;
  let fullArchive;
  const whole = new Map();
  if (set.kind === "combined") {
    const english = translations.translationsInto(ARCHIVE_LANGUAGE);
    archive = zipOf(new Map([
      ...KINDS.map((kind) => [`${kind}.geojson`, buildGeoJson(translatedPlaces(set[kind], ARCHIVE_LANGUAGE, english))]),
      ["LICENSE.txt", licence],
      ["NOTICE.txt", notice],
    ]));
    for (const { lang } of languages) whole.set(`${TRANSLATIONS}/${lang}.json`, wholeTranslation(set, lang, translations.translationsInto(lang), translations.formerInto(lang, keys)));
    fullArchive = zipOf(new Map([
      ...KINDS.map((kind) => [`${kind}.geojson`, (kind === "launches" ? launches : landings).files.get(`${kind}.geojson`)]),
      ...whole,
      ["LICENSE.txt", licence],
      ["NOTICE.txt", notice],
    ]));
  }
  const listed = (path, content) => ({ path, bytes: Buffer.byteLength(content), sha256: sha256(content) });
  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    set: set.id,
    title: set.title,
    licences: set.licences,
    generatedAt: set.generatedAt,
    sourceCommit,
    tileSizeDegrees: TILE_SIZE_DEGREES,
    sources: set.sources,
    launches: launches.entry,
    landings: landings.entry,
    translations: languages.map(({ lang, index }, at) => ({ lang, index, ...(archive && { file: listed(...[...whole][at]) }) })),
    ...(archive && { archive: listed(ARCHIVE_FILE, archive), fullArchive: listed(FULL_ARCHIVE_FILE, fullArchive) }),
  };
  return new Map([
    ...launches.files,
    ...landings.files,
    ...whole,
    ...(archive ? [[ARCHIVE_FILE, archive], [FULL_ARCHIVE_FILE, fullArchive]] : []),
    ["LICENSE.txt", licence],
    ["NOTICE.txt", notice],
    ["manifest.json", formatJson(manifest)],
  ]);
}
