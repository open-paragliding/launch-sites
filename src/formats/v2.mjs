// Format 2: the launches of a set in the common model, as tiles with a manifest and a name index, and as whole files.

import { buildNameIndex, NAME_INDEX_PATH } from "../name-index.mjs";
import { formatJson } from "../source.mjs";
import { buildTiles, TILE_SIZE_DEGREES } from "../tiles.mjs";
import { csvText, tsvText } from "./tables.mjs";

export const SCHEMA_VERSION = 2;
const byId = (a, b) => (a.id < b.id ? -1 : 1);

export const namesOf = (licences) => licences.map((licence) => licence.name).join(" or ");

/** The name index of format 1, for sites of the common model. */
export function buildSiteNames(sites, source) {
  const features = sites.map(({ id, lat, lon, name, country }) => ({
    id,
    geometry: { coordinates: [lon, lat] },
    properties: { name, countryCode: country },
  }));
  return buildNameIndex(features, source);
}

/** Which launch holds the record with an id. */
export function buildIds(sites) {
  const rows = sites.flatMap((site) => site.members.map((member) => [member, site.id]));
  return tsvText(["member", "id"], rows.sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** One site on a line, so the file stays readable for line tools. */
export function buildGeoJson(sites) {
  const features = sites.map(({ id, lat, lon, ...properties }) =>
    JSON.stringify({ type: "Feature", id, geometry: { type: "Point", coordinates: [lon, lat] }, properties }),
  );
  return `{"type":"FeatureCollection","features":[\n${features.join(",\n")}\n]}\n`;
}

export function buildCsv(sites) {
  const columns = ["id", "name", "lat", "lon", "elevation", "country", "wind_good", "wind_possible", "sports", "sources", "link"];
  const rows = sites.map((site) => [
    site.id,
    site.name,
    site.lat,
    site.lon,
    site.elevation,
    site.country,
    site.wind?.good?.join(" "),
    site.wind?.possible?.join(" "),
    site.sports?.join(" "),
    [...new Set((site.members ?? [site.id]).map((id) => id.split(":")[0]))].join(" "),
    site.links?.[0].url,
  ]);
  return csvText(columns, rows);
}

function licenceText(set) {
  const lines = set.licences.map((licence) => `${licence.name}, ${licence.url}`);
  return `Launch sites: ${set.title}\nLicence: ${lines.join("\n     or: ")}\nThe sources, their licences and our changes are in NOTICE.txt.\n`;
}

function noticeText(set) {
  const parts = set.sources.map(
    (source) =>
      `${source.attribution}\nSource: ${source.name}, ${source.url}\nLicence: ${source.licences
        .map((licence) => `${licence.name}, ${licence.url}`)
        .join(" or ")}\nDate of the data: ${source.dataDate.slice(0, 10)}\nChanges: ${source.changes}\n`,
  );
  const common = [
    "Changes to all sources: only launches are kept, and their fields are brought into one form. Values that stand for",
    "unknown are left out. Phone numbers, e-mail addresses and names of persons to contact are removed from the texts.",
  ];
  if (set.kind === "combined") {
    common.push("Launches that are in several sources are one here; `members` and `from` name the sources of each launch.");
  }
  if (set.corrected > 0) {
    common.push(
      "Some values are corrected and some launches that are gone are left out, by CloudbasePredictor launch-sites",
      "contributors: https://github.com/CloudbasePredictor/launch-sites/tree/master/corrections",
      "In this set the corrections are released under the licence of the set.",
    );
  }
  return `${parts.join("\n")}\n${common.join("\n")}\n`;
}

/** Builds all files of a set. Returns a map from the path of each file to its text. */
export function buildFiles(set, { sourceCommit } = {}) {
  const tiles = buildTiles(set.sites, {
    positionOf: (site) => [site.lon, site.lat],
    compare: byId,
    textOf: (sites) => `${JSON.stringify({ sites })}\n`,
  });
  const source = { name: set.sources.map((entry) => entry.name).join(", "), license: namesOf(set.licences) };
  const nameIndex = buildSiteNames(tiles.sites, source);
  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    set: set.id,
    title: set.title,
    licences: set.licences,
    datasetId: tiles.datasetId,
    generatedAt: set.generatedAt,
    sourceCommit,
    siteCount: set.sites.length,
    tileSizeDegrees: TILE_SIZE_DEGREES,
    source,
    sources: set.sources,
    tiles: tiles.entries,
    nameIndex: nameIndex.entry,
  };
  const files = tiles.files;
  files.set(NAME_INDEX_PATH, nameIndex.text);
  if (set.kind === "combined") files.set("ids.tsv", buildIds(set.sites));
  files.set("sites.geojson", buildGeoJson(set.sites));
  files.set("sites.csv", buildCsv(set.sites));
  files.set("LICENSE.txt", licenceText(set));
  files.set("NOTICE.txt", noticeText(set));
  files.set("manifest.json", formatJson(manifest));
  return files;
}
