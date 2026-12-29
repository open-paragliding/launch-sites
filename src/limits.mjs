// Compares imported launches and landing places with the stored ones and says whether the difference is a usual one.

import { compareIds } from "./source.mjs";

const EARTH_RADIUS_KM = 6371;
/** A place that moved further may be another one: the source has given its number away again. */
const MAX_MOVE_KM = 5;
/** The two kinds as they are named in `limits` of source.json, and in texts for people. */
export const KINDS = { launches: "launches", landings: "landing places" };

export function distanceKm(a, b) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudes = Math.sin(radians(b.lat - a.lat) / 2) ** 2;
  const longitudes = Math.sin(radians(b.lon - a.lon) / 2) ** 2;
  const h = latitudes + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * longitudes;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** What the records of a source are, as in the published files. Several records can give the same landing place. */
export function objectsOf(records, adapter) {
  const landings = new Map(records.flatMap(adapter.landingsOf).map((landing) => [landing.id, landing]));
  return { launches: records.map(adapter.normalize).filter(Boolean), landings: [...landings.values()] };
}

/** The ids of the launches or landing places that differ. A moved one is also a changed one, and in both lists of moves. */
export function compareObjects(stored, imported) {
  const byId = (objects) => new Map(objects.map((object) => [object.id, object]));
  const before = byId(stored);
  const after = byId(imported);
  const ids = [...after.keys()].sort(compareIds);
  const changed = ids.filter((id) => before.has(id) && JSON.stringify(before.get(id)) !== JSON.stringify(after.get(id)));
  const movedOver = (km) => changed.filter((id) => distanceKm(before.get(id), after.get(id)) > km);
  return {
    count: imported.length,
    added: ids.filter((id) => !before.has(id)),
    removed: [...before.keys()].filter((id) => !after.has(id)).sort(compareIds),
    changed,
    movedOver1Km: movedOver(1),
    movedOver5Km: movedOver(MAX_MOVE_KM),
  };
}

/**
 * The ids of the records whose difference changes no launch or landing place, such as training slopes and values that
 * only the snapshot of src/build.mjs shows.
 */
export function otherChanges(stored, imported, adapter) {
  const contentOf = (record) => JSON.stringify(record && [adapter.normalize(record), adapter.landingsOf(record)]);
  const before = new Map(stored.map((record) => [record.id, record]));
  const after = new Map(imported.map((record) => [record.id, record]));
  const nothing = JSON.stringify([null, []]);
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((id) => JSON.stringify(before.get(id)) !== JSON.stringify(after.get(id)))
    .filter((id) => (contentOf(before.get(id)) ?? nothing) === (contentOf(after.get(id)) ?? nothing))
    .sort(compareIds);
}

/** Why a person has to look at the other changes: the snapshot of src/build.mjs has whole records, so they are not harmless. */
export function otherReasons(others, { maxOtherChanged }) {
  return others.length > maxOtherChanged ? [`${others.length} records with other changes, the limit is ${maxOtherChanged}`] : [];
}

/** Why a person has to look at the launches or landing places; an empty list within their limits in source.json. */
export function limitReasons(kind, { count, added, removed, changed, movedOver1Km, movedOver5Km }, limits) {
  const what = KINDS[kind];
  const reasons = [];
  const atMost = (ids, limit, change) => {
    if (ids.length > limit) reasons.push(`${ids.length} ${what} ${change}, the limit is ${limit}`);
  };
  if (count < limits.min) reasons.push(`${count} ${what}, the minimum is ${limits.min}`);
  atMost(removed, limits.maxRemoved, "removed");
  atMost(added, limits.maxAdded, "added");
  atMost(changed, limits.maxChanged, "changed");
  atMost(movedOver1Km, limits.maxMovedOver1Km, "moved more than 1 km");
  if (movedOver5Km.length > 0) {
    reasons.push(`${movedOver5Km.length} ${what} moved more than ${MAX_MOVE_KM} km: the source may have reused a number`);
  }
  return reasons;
}
