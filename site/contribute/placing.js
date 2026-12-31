// Where a new place is: a ring stays in the middle of the map, and the person moves the map below it. What counts is always the
// place that is seen below the ring.

import { t } from "./i18n.js";

/** From this zoom on the ring is exact enough: a pixel is 3 m in the Alps. */
export const ADD_ZOOM = 15;
/** How far an arrow key moves the map, in pixels: usually, and while the ring sets a place. */
const KEY_STEPS = { usual: 80, exact: 16 };
/** The question looks for what is close to the ring when the map has rested so long. */
const REST_MS = 300;

const byId = (id) => document.getElementById(id);
/** A live region speaks only when its text is another one. */
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

/**
 * Makes `map.getCenter` give what is in the middle of the map. Leaflet itself gives an old middle when the map is moved, zoomed
 * and moved back. A middle that was set stays exact, not rounded to pixels, as long as it is there.
 */
export function keepMiddle(map) {
  const { getCenter } = map;
  let middle = getCenter.call(map);
  map.getCenter = () => {
    const seen = map.containerPointToLatLng(map.getSize().divideBy(2));
    const isSeen = (place) => map.project(place).distanceTo(map.project(seen)) < 1;
    const given = getCenter.call(map);
    if (!given.equals(seen, 0) && isSeen(given)) middle = given;
    else if (!isSeen(middle)) middle = seen;
    return middle;
  };
}

/**
 * @param positionText gives a position as text
 * @param personText says where the person is, for a place below the ring
 * @param lookAround gives for a place and the kinds a promise of `{ content, said, near, isChecked }`: the elements to show, the
 * same in a sentence, the kinds of which something is close, and whether all could be looked at
 * @param onAdd is called with the kind, the place and what was asked for
 */
export function placer(map, { positionText, personText, lookAround, onAdd }) {
  /** What the person adds: `{ name, isLanding, kinds, buttons }`; null while they do not. */
  let asked = null;
  /** The position for which the question shows what is close. */
  let lookedAt = "";
  let timer;

  const isClose = () => map.getZoom() >= ADD_ZOOM;
  const place = () => {
    const { lat, lng: lon } = map.getCenter().wrap();
    return { lat, lon };
  };

  /** While the ring is close enough, zooming keeps the place below it; from far away it goes where the person points. */
  function aim() {
    const isExact = Boolean(asked) && isClose();
    for (const name of ["scrollWheelZoom", "touchZoom", "doubleClickZoom"]) map.options[name] = isExact ? "center" : true;
    map.keyboard._setPanDelta(isExact ? KEY_STEPS.exact : KEY_STEPS.usual);
    // The button that zooms goes away, and the next press of the key must not add the place.
    if (isExact && document.activeElement?.classList.contains("zoom")) byId("placing-title").focus({ preventScroll: true });
    byId("placing").toggleAttribute("data-far", !isExact);
  }

  function showButtons(near = []) {
    for (const [kind, button] of Object.entries(asked.buttons)) {
      const isNear = near.includes(kind);
      setText(button, {
        launch: isNear ? t("Another launch here") : t("Launch here"),
        landing: isNear ? t("Another landing place here") : t("Landing place here"),
      }[kind]);
      button.classList.toggle("primary", kind === asked.kinds[0] && !isNear);
    }
  }

  function tellPerson() {
    if (asked) setText(byId("placing-me"), personText(place()));
  }

  async function look() {
    clearTimeout(timer);
    if (!asked) return;
    tellPerson();
    const about = asked;
    const looked = place();
    const text = positionText(looked);
    if (!isClose() || text === lookedAt) return;
    const { content, said, near, isChecked } = await lookAround(looked, about.kinds);
    if (asked !== about || positionText(place()) !== text) return;
    lookedAt = isChecked ? text : "";
    byId("placing-near").replaceChildren(...content);
    setText(byId("placing-said"), said);
    showButtons(near);
  }

  map.on("move", () => {
    if (asked) byId("placing-position").textContent = positionText(place());
  });
  map.on("zoomend", aim);
  map.on("moveend", () => {
    clearTimeout(timer);
    if (asked) timer = setTimeout(look, REST_MS);
  });
  // The map also changes its size when only the page around it changes.
  new ResizeObserver(() => map.invalidateSize({ debounceMoveend: true })).observe(map.getContainer());

  function buttonFor(properties, onClick) {
    const button = Object.assign(document.createElement("button"), { type: "button", ...properties });
    button.addEventListener("click", onClick);
    return button;
  }

  return {
    isOn: () => asked !== null,
    tellPerson,
    /** What the map says. */
    hint: () => (isClose() ? t("Move the map until the ring is on the place") : t("Zoom in to the new place")),
    start({ name, isLanding = false }) {
      const kinds = isLanding ? ["landing"] : ["launch", "landing"];
      const buttons = Object.fromEntries(kinds.map((kind) => [kind, buttonFor({ className: "add" }, () => onAdd(kind, place(), { name, isLanding }))]));
      const zoom = buttonFor({ className: "zoom primary" }, () => map.setZoom(Math.min(map.getZoom() + 3, ADD_ZOOM)));
      zoom.textContent = t("Zoom in");
      asked = { kinds, buttons };
      lookedAt = "";
      byId("placing-title").textContent = isLanding ? t("Where is the landing place?") : name ? t("Where is “{name}”?", { name }) : t("Where is the new place?");
      byId("placing-position").textContent = positionText(place());
      byId("placing-near").replaceChildren(t("Looking for launches and landing places close to it …"));
      byId("placing-said").textContent = "";
      byId("placing-actions").replaceChildren(...Object.values(buttons), zoom);
      byId("ring").classList.toggle("landing", isLanding);
      byId("ring").hidden = false;
      document.querySelector("main").classList.add("placing");
      showButtons();
      aim();
      look();
    },
    end() {
      if (!asked) return;
      asked = null;
      clearTimeout(timer);
      byId("ring").hidden = true;
      document.querySelector("main").classList.remove("placing");
      aim();
    },
    /** A tap brings the spot below the ring, from far away also closer. */
    tap(latlng) {
      if (isClose()) map.panTo(latlng);
      else map.setView(latlng, Math.min(map.getZoom() + 3, ADD_ZOOM));
    },
  };
}
