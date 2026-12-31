// The tiles of two by two degrees, for the published format and for the snapshot of src/build.mjs.

import crypto from "node:crypto";

export const TILE_SIZE_DEGREES = 2;
const DATASET_ID_LENGTH = 32;

export function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/** The indexes of the tile of a position. The north pole and longitude 180 belong to the last tile. */
export function tileIndexOf(latitude, longitude) {
  return {
    latIndex: Math.min(Math.floor((latitude + 90) / TILE_SIZE_DEGREES), 180 / TILE_SIZE_DEGREES - 1),
    lonIndex: Math.min(Math.floor((longitude + 180) / TILE_SIZE_DEGREES), 360 / TILE_SIZE_DEGREES - 1),
  };
}

/**
 * Arranges sites in tiles.
 *
 * @param positionOf returns `[longitude, latitude]` of a site
 * @param compare the order of the sites in a tile
 * @param textOf returns the text of a tile with the given sites
 * @param folder the folder of the tiles
 * @param countName the name of the number of sites in an entry
 * @param moreOf returns further values for the entry of a tile, from its sites and `{ south, west }`
 * @returns `{ entries, files, sites, datasetId }`: the manifest entries, a map from path to text, the sites in the order
 *   of the tiles, and the id of the content
 */
export function buildTiles(sites, { positionOf, compare, textOf, folder = "tiles", countName = "siteCount", moreOf = () => ({}) }) {
  const tilesByKey = new Map();
  for (const site of sites) {
    const [longitude, latitude] = positionOf(site);
    const { latIndex, lonIndex } = tileIndexOf(latitude, longitude);
    const key = `${latIndex}:${lonIndex}`;
    if (!tilesByKey.has(key)) tilesByKey.set(key, { key, latIndex, lonIndex, sites: [] });
    tilesByKey.get(key).sites.push(site);
  }
  const tiles = [...tilesByKey.values()].sort((a, b) => a.latIndex - b.latIndex || a.lonIndex - b.lonIndex);

  const files = new Map();
  const entries = tiles.map((tile) => {
    tile.sites.sort(compare);
    const text = textOf(tile.sites);
    const tilePath = `${folder}/${tile.latIndex}/${tile.lonIndex}.json`;
    files.set(tilePath, text);
    const south = tile.latIndex * TILE_SIZE_DEGREES - 90;
    const west = tile.lonIndex * TILE_SIZE_DEGREES - 180;
    return {
      key: tile.key,
      path: tilePath,
      south,
      west,
      north: south + TILE_SIZE_DEGREES,
      east: west + TILE_SIZE_DEGREES,
      [countName]: tile.sites.length,
      bytes: Buffer.byteLength(text, "utf8"),
      sha256: sha256(text),
      ...moreOf(tile.sites, { south, west }),
    };
  });
  // Names the content of the tiles only, not generatedAt.
  const datasetId = sha256([...files.values()].join("\n")).slice(0, DATASET_ID_LENGTH);
  return { entries, files, sites: tiles.flatMap((tile) => tile.sites), datasetId };
}
