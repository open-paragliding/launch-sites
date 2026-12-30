// The address of the page: #map=<zoom>/<lat>/<lon>&place=<id>. Both parts can be missing; an address without the place is
// older than the other and stays valid.

import { readId } from "./form.js";

export const MIN_ZOOM = 2;
export const MAX_ZOOM = 19;

/** The part of the map in "14/47.66/11.52" as `{ zoom, centre }`; undefined when it is wrong. */
function readView(text) {
  const [, ...numbers] = /^(\d{1,2}(?:\.\d{1,9})?)\/(-?\d{1,2}(?:\.\d{1,15})?)\/(-?\d{1,3}(?:\.\d{1,15})?)$/u.exec(text) ?? [];
  const [zoom, lat, lon] = numbers.map(Number);
  if (!(zoom >= MIN_ZOOM && zoom <= MAX_ZOOM && Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return undefined;
  return { zoom: Math.round(zoom), centre: [lat, lon] };
}

/** What an address names, as `{ view, id }`. Some programs write the signs in it as %3A and the like. */
export function readAddress(hash) {
  let text = hash.replace(/^#/u, "");
  try {
    text = decodeURIComponent(text);
  } catch {
    // Then it is read as it is.
  }
  const parts = new Map(text.split("&").map((part) => [part.split("=")[0], part.slice(part.indexOf("=") + 1)]));
  return { view: readView(parts.get("map") ?? ""), id: readId(parts.get("place") ?? "") };
}

const degrees = (value) => String(Number(value.toFixed(5)));
export const addressOf = ({ zoom, lat, lon, id }) => `#map=${zoom}/${degrees(lat)}/${degrees(lon)}${id ? `&place=${id}` : ""}`;
