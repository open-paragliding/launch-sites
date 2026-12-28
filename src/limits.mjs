// Compares imported sites with the stored ones and says whether the difference is a usual one.

import { compareIds } from "./source.mjs";

const EARTH_RADIUS_KM = 6371;
/** A site that moved further may be another place: the source has given its number away again. */
const MAX_MOVE_KM = 5;

export function distanceKm(a, b) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudes = Math.sin(radians(b.latitude - a.latitude) / 2) ** 2;
  const longitudes = Math.sin(radians(b.longitude - a.longitude) / 2) ** 2;
  const h = latitudes + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * longitudes;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The ids of the sites that differ. A moved site is also a changed one, and one moved over 5 km is in all lists. */
export function compareRecords(stored, imported, position) {
  const byId = (records) => new Map(records.map((record) => [record.id, record]));
  const before = byId(stored);
  const after = byId(imported);
  const ids = [...after.keys()].sort(compareIds);
  const changed = ids.filter((id) => before.has(id) && JSON.stringify(before.get(id)) !== JSON.stringify(after.get(id)));
  const movedOver = (km) => changed.filter((id) => distanceKm(position(before.get(id)), position(after.get(id))) > km);
  return {
    added: ids.filter((id) => !before.has(id)),
    removed: [...before.keys()].filter((id) => !after.has(id)).sort(compareIds),
    changed,
    movedOver1Km: movedOver(1),
    movedOver5Km: movedOver(MAX_MOVE_KM),
  };
}

/** Why a person has to look at the import; an empty list when it is within the limits of source.json. */
export function limitReasons({ added, removed, changed, movedOver1Km, movedOver5Km }, siteCount, limits) {
  const reasons = [];
  const atMost = (ids, limit, what) => {
    if (ids.length > limit) reasons.push(`${ids.length} sites ${what}, the limit is ${limit}`);
  };
  if (siteCount < limits.minSites) reasons.push(`${siteCount} sites, the minimum is ${limits.minSites}`);
  atMost(removed, limits.maxRemoved, "removed");
  atMost(added, limits.maxAdded, "added");
  atMost(changed, limits.maxChanged, "changed");
  atMost(movedOver1Km, limits.maxMovedOver1Km, "moved more than 1 km");
  if (movedOver5Km.length > 0) {
    reasons.push(`${movedOver5Km.length} sites moved more than ${MAX_MOVE_KM} km: the source may have reused a number`);
  }
  return reasons;
}
