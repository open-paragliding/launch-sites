// The address of the page: #map=<zoom>/<lat>/<lon>&place=<id>. Both parts can be missing; an address without the place is
// older than the other and stays valid.

import { readId } from "./form.js";

export const MIN_ZOOM = 2;
export const MAX_ZOOM = 19;

/** The place in "47.66/11.52" as `{ lat, lon }`; undefined when it is wrong. */
export function readPlace(text) {
  const [, lat, lon] = (/^(-?\d{1,2}(?:\.\d{1,15})?)\/(-?\d{1,3}(?:\.\d{1,15})?)$/u.exec(text) ?? []).map(Number);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : undefined;
}
/** The part of the map in "14/47.66/11.52" as `{ zoom, lat, lon }`; undefined when it is wrong. */
export function readView(text) {
  const [, number, rest] = /^(\d{1,2}(?:\.\d{1,9})?)\/(.+)$/u.exec(text) ?? [];
  const [zoom, place] = [Number(number), readPlace(rest)];
  return place && zoom >= MIN_ZOOM && zoom <= MAX_ZOOM ? { zoom: Math.round(zoom), ...place } : undefined;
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
  const view = readView(parts.get("map") ?? "");
  return { view: view && { zoom: view.zoom, centre: [view.lat, view.lon] }, id: readId(parts.get("place") ?? "") };
}

/** As `readPlace` reads it; five digits are a metre. */
export const placeText = ({ lat, lon }, digits = 5) => [lat, lon].map((value) => Number(value.toFixed(digits))).join("/");
export const viewText = ({ zoom, ...place }) => `${zoom}/${placeText(place)}`;
export const addressOf = ({ id, ...view }) => `#map=${viewText(view)}${id ? `&place=${id}` : ""}`;
