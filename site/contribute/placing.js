// Where a new place is: a ring stays in the middle of the map, and the person moves the map below it. What counts is always the
// place that is seen below the ring.

import { t } from "./i18n.js";

/** From this zoom on the ring is exact enough: a pixel is 3 m in the Alps. */
export const ADD_ZOOM = 15;
/** Closer than this the ring is on a place: three pixels at that zoom, and as exact as a phone knows it. */
export const ON_METRES = 10;
/** A new size of the map shifts the middle by up to two pixels, and from far away one is already more than that. */
const DRIFT_PIXELS = 3;
/** How far an arrow key moves the map, in pixels: usually, and while the ring sets a place. */
const KEY_STEPS = { usual: 80, exact: 16 };
/** The question looks for what is close to the ring when the map has rested so long. */
const REST_MS = 300;
const DOUBLE_TAP_MS = 300;
/** With a bad connection the form opens after this time without what is close. */
const WAIT_MS = 10_000;

const byId = (id) => document.getElementById(id);
/** A live region speaks only when its text is another one. */
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

/**
 * Makes `map.getCenter` give what is in the middle of the map. Leaflet itself gives an old middle when the map is moved, zoomed
 * and moved back. `map.setMiddle` puts a place there, which stays exact, not rounded to pixels, as long as it is there: Leaflet
 * moves the map only by whole pixels. `pan` are options of Leaflet's `panBy`.
 */
export function keepMiddle(map) {
  let middle = map.getCenter();
  /** The place that is just being put into the middle. */
  let set = null;
  const seenThere = () => map.containerPointToLatLng(map.getSize().divideBy(2));
  map.getCenter = () => {
    const seen = seenThere();
    const isSeen = (place) => map.project(place).distanceTo(map.project(seen)) < 1;
    if (set && isSeen(set)) middle = set;
    else if (!isSeen(middle)) middle = seen;
    return middle;
  };
  map.setMiddle = ({ lat, lng }, zoom, pan) => {
    // It moves in two steps, and whoever hears of the first may want to set a place too.
    if (set) return;
    // The end of a zoom that is still running would move the map away again.
    map._onZoomTransitionEnd();
    set = Object.assign(middle.clone(), { lat, lng });
    map.setView(set, zoom, { animate: false, pan });
    // Leaflet cuts the pixels off instead of rounding them.
    const rest = map.project(set).subtract(map.project(seenThere())).round();
    if (rest.x || rest.y) map.panBy(rest, { ...pan, animate: false });
    middle = set;
    set = null;
  };
  // For two fingers Leaflet takes the middle from whole pixels, and a part of one is many pixels some zooms further in.
  map.getContainer().addEventListener("touchstart", () => (map.touchZoom._startLatLng = map.getCenter()));
}

/**
 * @param positionText gives a position as text
 * @param personText says where the person is, for a place below the ring
 * @param lookAround gives for a place and the kinds a promise of `{ content, said, near, isChecked }`: the elements to show, the
 * same in a sentence, the kinds of which something is close, and whether all could be looked at
 * @param onUnlock is called when the person has chosen a place for a ring that was locked
 * @param onPress is called when the person adds the place, before what is close to it is loaded
 * @param onAdd is called with the kind, the place and what was asked for
 */
export function placer(map, { positionText, personText, lookAround, onUnlock, onPress, onAdd }) {
  /**
   * What the person adds: `{ kinds, buttons, lockedAt }`; null while they do not. A locked ring is where the page has put it, and
   * nothing can be added until the person has moved it away from there or gives a position.
   */
  let asked = null;
  /** The position for which the question shows what is close; empty while it is looked for. */
  let lookedAt = "";
  /** Whether all of that could be loaded; otherwise the next look tries it again. */
  let isComplete = false;
  /** The kinds of which something is close, as far as that is shown. */
  let nearKinds = [];
  /** The last press of a button that adds, `{ button }`, while what is close to the place is loaded: the form takes the country from there. */
  let waitsFor = null;
  /** The last tap: `{ latlng, time }`. */
  let tapped = null;
  let timer;

  const isClose = () => map.getZoom() >= ADD_ZOOM;
  const place = () => {
    const { lat, lng: lon } = map.getCenter().wrap();
    return { lat, lon };
  };

  /** While the ring is close enough or locked, zooming keeps the place below it; otherwise it goes where the person points. */
  function aim() {
    const isExact = Boolean(asked) && isClose();
    for (const name of ["scrollWheelZoom", "touchZoom"]) map.options[name] = isExact || asked?.lockedAt ? "center" : true;
    // The first of two taps moves the map already, see `tap`.
    map.doubleClickZoom[asked ? "disable" : "enable"]();
    map.keyboard._setPanDelta(isExact ? KEY_STEPS.exact : KEY_STEPS.usual);
    // The button that zooms goes away, and the next press of the key must not add the place.
    if (isExact && document.activeElement?.classList.contains("zoom")) byId("placing-title").focus({ preventScroll: true });
    byId("placing").toggleAttribute("data-far", !isExact);
    byId("placing").toggleAttribute("data-locked", Boolean(asked?.lockedAt));
  }

  function showButtons() {
    for (const [kind, button] of Object.entries(asked.buttons)) {
      button.setAttribute("aria-disabled", String(waitsFor !== null));
      if (button === waitsFor?.button) {
        setText(button, t("Loading …"));
        continue;
      }
      const isNear = nearKinds.includes(kind);
      setText(button, {
        launch: isNear ? t("Another launch here") : t("Launch here"),
        landing: isNear ? t("Another landing place here") : t("Landing place here"),
      }[kind]);
      button.classList.toggle("primary", kind === asked.kinds[0] && !isNear);
    }
  }

  /** The person has chosen a place. */
  function unlock() {
    if (!asked?.lockedAt) return;
    asked.lockedAt = null;
    aim();
    onUnlock();
  }

  /** How far a locked ring is from its place, in pixels. */
  const pixelsOff = () => map.project(asked.lockedAt).distanceTo(map.project(map.getCenter()));

  /** What the page has shifted is put back at once, or it would add up. That is no move of the person: `movestart` would end what waits. */
  function putBack() {
    if (asked?.lockedAt && pixelsOff() > 0 && pixelsOff() < DRIFT_PIXELS) map.setMiddle(asked.lockedAt, map.getZoom(), { noMoveStart: true });
  }

  function rest() {
    if (asked.lockedAt && !map.dragging.moving() && pixelsOff() >= DRIFT_PIXELS && map.distance(asked.lockedAt, map.getCenter()) >= ON_METRES) unlock();
    look();
  }

  function tellPerson() {
    if (asked) setText(byId("placing-me"), personText(place()));
  }

  /** What is known about another place is not shown for this one. */
  function forget() {
    lookedAt = "";
    nearKinds = [];
    byId("placing-near").replaceChildren(t("Looking for launches and landing places close to it …"));
    byId("placing-said").textContent = "";
    showButtons();
  }

  async function look() {
    clearTimeout(timer);
    if (!asked) return;
    tellPerson();
    const about = asked;
    const looked = place();
    const text = positionText(looked);
    if (!isClose() || asked.lockedAt || (text === lookedAt && isComplete)) return;
    const { content, said, near, isChecked } = await lookAround(looked, about.kinds);
    if (asked !== about || positionText(place()) !== text) return;
    lookedAt = text;
    isComplete = isChecked;
    nearKinds = near;
    byId("placing-near").replaceChildren(...content);
    setText(byId("placing-said"), said);
    showButtons();
  }

  /** The person adds the place that is below the ring now, also when the map still moves. */
  async function add(kind, details) {
    if (waitsFor) return;
    const chosen = place();
    // Each press has its own: an earlier one that was given up does not go on with a later one.
    const own = (waitsFor = { button: asked.buttons[kind] });
    onPress();
    showButtons();
    await Promise.race([lookAround(chosen, asked.kinds), new Promise((resolve) => setTimeout(resolve, WAIT_MS))]);
    if (waitsFor === own) onAdd(kind, chosen, details);
  }

  /** The person has moved the map or does something else. */
  function giveUp() {
    if (!waitsFor) return;
    waitsFor = null;
    showButtons();
  }

  map.on("movestart", () => {
    clearTimeout(timer);
    giveUp();
  });
  // Leaflet does not drag a map that zooms, and the end of the zoom would undo a tap.
  map.getContainer().addEventListener("pointerdown", () => {
    if (asked) map._onZoomTransitionEnd();
  }, { capture: true });
  map.on("resize", putBack);
  map.on("moveend", putBack);
  // A set place that is less than a pixel away does not move the map.
  for (const event of ["move", "moveend"]) {
    map.on(event, () => {
      if (!asked) return;
      const text = positionText(place());
      setText(byId("placing-position"), text);
      if (lookedAt && lookedAt !== text) forget();
    });
  }
  map.on("dblclick", () => {
    if (asked && tapped && isClose()) map.setView(tapped.latlng, map.getZoom() + 1);
  });
  map.on("zoomend", aim);
  map.on("moveend", () => {
    clearTimeout(timer);
    if (asked) timer = setTimeout(rest, REST_MS);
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
    giveUp,
    unlock,
    tellPerson,
    /** What the map says. */
    hint: () => (isClose() ? t("Move the map until the ring is on the place") : t("Zoom in to the new place")),
    start({ name, isLanding = false, isLocked = false }) {
      const kinds = isLanding ? ["landing"] : ["launch", "landing"];
      const buttons = Object.fromEntries(kinds.map((kind) => [kind, buttonFor({ className: "add" }, () => add(kind, { name, isLanding }))]));
      const zoom = buttonFor({ className: "zoom primary" }, () => map.setZoom(Math.min(map.getZoom() + 3, ADD_ZOOM)));
      zoom.textContent = t("Zoom in");
      asked = { kinds, buttons, lockedAt: isLocked ? map.getCenter() : null };
      tapped = null;
      byId("placing-title").textContent = isLanding ? t("Where is the landing place?") : name ? t("Where is “{name}”?", { name }) : t("Where is the new place?");
      byId("placing-position").textContent = positionText(place());
      byId("placing-actions").replaceChildren(...Object.values(buttons), zoom);
      byId("ring").classList.toggle("landing", isLanding);
      byId("ring").hidden = false;
      document.querySelector("main").classList.add("placing");
      forget();
      aim();
      look();
    },
    end() {
      if (!asked) return;
      asked = null;
      waitsFor = null;
      clearTimeout(timer);
      byId("ring").hidden = true;
      document.querySelector("main").classList.remove("placing");
      aim();
    },
    /** A tap brings the spot below the ring, from far away also closer; the second of two hits another spot of the moving map. */
    tap(latlng, { detail, timeStamp }) {
      // Not every browser counts the taps of a finger.
      if (detail > 1 || timeStamp - tapped?.time < DOUBLE_TAP_MS) return;
      tapped = { latlng, time: timeStamp };
      if (isClose()) map.panTo(latlng);
      else map.setView(latlng, Math.min(map.getZoom() + 3, ADD_ZOOM));
    },
  };
}
