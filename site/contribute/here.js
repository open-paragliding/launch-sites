// "My position": shows the person on the map. The browser is asked for the position only after a press of the button.

import { t } from "./i18n.js";

/** Up to here a position is good enough to start from. */
const GOOD_METRES = 20;
/** Closer than this the ring is on the person. */
const SAME_METRES = 3;
/** Farther away the person is not at the new place, unless their position is rougher than that. */
const AROUND_METRES = 1000;

/** What the question for a new place says about the person, when the ring is `away` metres from their position. */
export function ringText({ away, accuracy }, distanceText) {
  const distance = distanceText(Math.max(accuracy, 1));
  const isGood = accuracy <= GOOD_METRES;
  const rough = isGood ? "" : t("Your position is only accurate to about {distance}.", { distance });
  const move = t("Move the map until the ring is on the place.");
  if (away >= SAME_METRES) {
    const isAway = away > Math.max(AROUND_METRES, accuracy);
    return [t("The ring is {distance} from your position.", { distance: distanceText(away) }), isAway ? move : rough].filter(Boolean).join(" ");
  }
  if (isGood) return t("The ring is on your position, accurate to about {distance}. Move the map if the place is a few steps away.", { distance });
  return `${rough} ${move}`;
}

/**
 * @param button the button that asks for the position
 * @param colorOf gives the colour of a CSS variable
 * @param minZoom gives the zoom that the map goes to at least
 * @param onArrive is called when the map has gone to the position
 * @param onChange is called when there is something else to say
 */
export function personOnMap({ map, button }, { distanceText, colorOf, minZoom, onArrive, onChange }) {
  const { L } = globalThis;
  /** A dot in the circle of its accuracy. */
  const marks = L.layerGroup().addTo(map);
  let position = null;
  /** What the map says. It goes when the person moves the map. */
  let text = "";
  /** Whether `text` is about the search for the position, not about the position itself. */
  let isSearch = false;
  /** Whether the map goes to the position when it comes: not when the person has gone on meanwhile. */
  let isAwaited = false;
  const goOn = () => (isAwaited = false);

  function say(next, isAboutSearch = false) {
    text = next;
    isSearch = isAboutSearch;
    onChange();
  }

  function show({ latitude, longitude, accuracy }) {
    const place = L.latLng(latitude, longitude);
    const color = colorOf("--here");
    const circle = L.circle(place, { radius: accuracy, weight: 1, color, fillColor: color, fillOpacity: 0.15, interactive: false });
    const dot = L.circleMarker(place, { radius: 6, weight: 2, color: "#fff", fillColor: color, fillOpacity: 1, interactive: false });
    marks.clearLayers().addLayer(circle).addLayer(dot);
    position = { place, accuracy };
    // Near enough for a place, but never so near that the circle does not fit: a computer often knows only the town.
    if (isAwaited) {
      map.setMiddle(place, Math.min(Math.max(map.getZoom(), minZoom()), map.getBoundsZoom(place.toBounds(2 * accuracy))));
      onArrive();
    }
    say(t("Your position, accurate to about {distance}", { distance: distanceText(Math.max(accuracy, 1)) }));
  }

  button.title = button.textContent.trim();
  button.addEventListener("click", () => {
    isAwaited = true;
    say(t("Looking for your position …"), true);
    if (button.classList.contains("busy")) return;
    const end = (next) => (result) => {
      button.classList.remove("busy");
      next(result);
    };
    const fail = ({ code }) => say(code === 1
      ? t("The browser does not give your position to this page. You can allow it in the settings of the browser.")
      : t("Your position could not be found. Try again, or move the map."), true);
    button.classList.add("busy");
    if (navigator.geolocation) navigator.geolocation.getCurrentPosition(end(({ coords }) => show(coords)), end(fail), { enableHighAccuracy: true, timeout: 20_000, maximumAge: 5_000 });
    else end(fail)({});
  });
  map.on("dragstart", () => say(""));
  map.on("movestart", goOn);
  map.getContainer().addEventListener("pointerdown", goOn);

  return {
    text: () => text,
    /** The page shows something else. */
    goOn,
    /** The same for the question about a new place, with the ring at `place`. */
    textAt({ lat, lon }) {
      if (isSearch && text) return text;
      return position ? ringText({ away: map.distance([lat, lon], position.place), accuracy: position.accuracy }, distanceText) : "";
    },
  };
}
