import assert from "node:assert/strict";
import test from "node:test";

import { personOnMap, ringText } from "../site/contribute/here.js";
import { keepMiddle, placer } from "../site/contribute/placing.js";

const metres = (value) => `${Math.round(value)} m`;

test("the question for a new place says how good the position of the person is, and how far the ring is from it", () => {
  const text = (away, accuracy) => ringText({ away, accuracy }, metres);
  assert.equal(text(0, 8), "The ring is on your position, accurate to about 8 m. Move the map if the place is a few steps away.");
  assert.equal(text(35, 8), "The ring is 35 m from your position.");
  assert.equal(text(0, 65), "Your position is only accurate to about 65 m. Move the map until the ring is on the place.");
  assert.equal(text(35, 65), "The ring is 35 m from your position. Your position is only accurate to about 65 m.");
  // Farther away the person looks for another place, unless their position is so rough.
  assert.equal(text(1500, 8), "The ring is 1500 m from your position. Move the map until the ring is on the place.");
  assert.match(text(1500, 2000), /only accurate to about 2000 m/u);
});

/** A map on which a degree is 1000 pixels and that, like Leaflet, moves only by whole pixels, cutting off the rest. */
function fakeMap() {
  const point = (x, y) => ({ x, y, distanceTo: (to) => Math.hypot(x - to.x, y - to.y), subtract: (by) => point(x - by.x, y - by.y), round: () => point(Math.round(x), Math.round(y)) });
  const place = (lat, lng) => ({ lat, lng, clone: () => place(lat, lng) });
  const map = {
    scale: 1000,
    seen: place(0, 0),
    getCenter: () => map.seen,
    _onZoomTransitionEnd() {},
    getSize: () => ({ divideBy: () => "middle" }),
    containerPointToLatLng: () => map.seen,
    project: ({ lat, lng }) => point(lng * map.scale, lat * map.scale),
    panBy: ({ x, y }) => (map.seen = place(map.seen.lat + y / 1000, map.seen.lng + x / 1000)),
    setView: ({ lat, lng }) => map.panBy(point(Math.trunc((lng - map.seen.lng) * 1000), Math.trunc((lat - map.seen.lat) * 1000))),
  };
  keepMiddle(map);
  return map;
}

test("the middle of the map is what is seen there, and exact when it was set", () => {
  const map = fakeMap();
  const middle = () => [map.getCenter().lat, map.getCenter().lng];
  map.setMiddle({ lat: 47.123956, lng: 11.500987 }, 15);
  assert.deepEqual(middle(), [47.123956, 11.500987]);
  assert.ok(Math.abs(map.seen.lat - 47.123956) <= 0.00051 && Math.abs(map.seen.lng - 11.500987) <= 0.00051, "and the map is as near as whole pixels allow");
  map.setMiddle({ lat: 47.1238, lng: 11.5011 }, 15);
  assert.deepEqual(middle(), [47.1238, 11.5011], "also when that is the same pixel");
  map.scale = 1;
  map.getCenter();
  map.scale = 1000;
  assert.deepEqual(middle(), [47.1238, 11.5011], "also after zooming out and in");
  map.panBy({ x: 7, y: 0 });
  assert.deepEqual(middle(), [map.seen.lat, map.seen.lng], "moved: what is seen");
  map.scale = 1;
  map.getCenter();
  map.scale = 1000;
  assert.deepEqual(middle(), [map.seen.lat, map.seen.lng], "from far away the two are the same pixel, but the old one does not come back");
  map.panBy({ x: 0.4, y: 0 });
  assert.notDeepEqual(middle(), [map.seen.lat, map.seen.lng], "less than a pixel is no move");
});

const NOTHING_ASKED = { name: "", isLanding: false };

/** As much of a page as the question for a new place needs. */
function fakePage(t, asked = {}) {
  const element = () => {
    const classes = new Set();
    const listeners = [];
    return {
      textContent: "", children: [],
      classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name), toggle: () => {} },
      attributes: {},
      setAttribute() {}, toggleAttribute(name, isOn) { this.attributes[name] = isOn; }, focus() {},
      replaceChildren(...children) { this.children = children; },
      addEventListener: (name, listener) => listeners.push([name, listener]),
      dispatch: (event, value) => listeners.forEach(([name, listener]) => name === event && listener(value)),
      click() { this.dispatch("click"); },
    };
  };
  const elements = {};
  const fakes = {
    document: { getElementById: (id) => (elements[id] ??= element()), createElement: element, querySelector: element },
    ResizeObserver: class { observe() {} },
    L: { latLng: (lat, lng) => ({ lat, lng, toBounds() {} }), circle() {}, circleMarker() {}, layerGroup: () => ({ addTo() { return this; }, clearLayers() { return this; }, addLayer() { return this; } }) },
    navigator: { geolocation: { getCurrentPosition: (found) => (fakes.answer = (latitude, longitude) => found({ coords: { latitude, longitude, accuracy: 8 } })) } },
  };
  for (const name of ["document", "ResizeObserver", "L", "navigator"]) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value: fakes[name] });
    t.after(() => (before ? Object.defineProperty(globalThis, name, before) : delete globalThis[name]));
  }
  const listeners = [];
  const container = element();
  const map = {
    options: {}, doubleClickZoom: { enable() {}, disable() {} }, keyboard: { _setPanDelta() {} },
    on: (name, listener) => listeners.push([name, listener]),
    fire: (event, value) => listeners.forEach(([name, listener]) => name === event && listener(value)),
    getContainer: () => container, getZoom: () => 15, getBoundsZoom: () => 18, distance: () => 0,
    zoomEnds: 0,
    _onZoomTransitionEnd: () => (map.zoomEnds += 1),
    getCenter() {
      const { middle } = map;
      return { ...middle, wrap: () => middle };
    },
    project: ({ lat, lng }) => ({ lat, lng, distanceTo: (to) => Math.hypot(lat - to.lat, lng - to.lng) * 1e5 }),
    setMiddle(middle) {
      for (const event of ["movestart", "move", "moveend"]) {
        if (event === "move") map.middle = middle;
        map.fire(event);
      }
    },
    panTo: (middle) => map.setMiddle(middle),
  };
  map.middle = { lat: 47, lng: 11 };
  // Loading ends when the test says so.
  const loads = [];
  const added = [];
  const here = element();
  const person = personOnMap({ map, button: here }, { distanceText: metres, colorOf: () => "", minZoom: () => 15, onArrive: () => placing.unlock(), onChange() {} });
  const placing = placer(map, {
    positionText: ({ lat, lon }) => `${lat}, ${lon}`,
    personText: () => "",
    lookAround: () => new Promise((resolve) => loads.push(() => resolve({ content: [], said: "", near: [], isChecked: true }))),
    onUnlock: () => added.push("unlocked"),
    onPress: person.goOn,
    onAdd: (kind, place, given) => { added.push([kind, place, given]); placing.end(); },
  });
  placing.start({ name: "", ...asked });
  const [launch, landing] = elements["placing-actions"].children;
  const load = async () => {
    loads.splice(0).forEach((end) => end());
    await new Promise(setImmediate);
  };
  return { map, section: elements.placing, launch, landing, here, placing, load, loads, added, answer: (...at) => fakes.answer(...at) };
}

test("a press that was given up by moving the map does not add the old place with the next press", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, launch, load, loads, added } = fakePage(t);
  await load();
  launch.click();
  const [first] = loads.splice(0);
  t.mock.timers.tick(6000);
  map.setMiddle({ lat: 48, lng: 12 });
  launch.click();
  first();
  await new Promise(setImmediate);
  // The limit of the first press is over, that of the second is not.
  t.mock.timers.tick(5000);
  await new Promise(setImmediate);
  assert.deepEqual(added, []);
  await load();
  assert.deepEqual(added, [["launch", { lat: 48, lon: 12 }, NOTHING_ASKED]]);
});

test("a position that comes after the press neither moves the map nor gives up the press", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, landing, here, load, added, answer } = fakePage(t);
  here.click();
  landing.click();
  answer(46, 8);
  assert.deepEqual(map.middle, { lat: 47, lng: 11 });
  await load();
  assert.deepEqual(added, [["landing", { lat: 47, lon: 11 }, NOTHING_ASKED]]);
});

test("a second press of the button for the position counts while the first is still looking", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, here, answer } = fakePage(t);
  here.click();
  map.setMiddle({ lat: 48, lng: 12 });
  here.click();
  answer(46, 8);
  assert.equal(map.middle.lat, 46);
});

/** What a person does with the map, as Leaflet tells it, and the zooming that is no choice of a place. */
const move = (map) => map.setMiddle({ lat: map.middle.lat + 0.001, lng: map.middle.lng });
const key = (map, changes) => map.fire("keydown", { originalEvent: { key: "ArrowUp", target: map.getContainer(), ...changes } });

test("a locked ring is not unlocked by zooming, whatever that does to the middle", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, section, loads, added } = fakePage(t, { isLocked: true });
  assert.deepEqual([map.options.scrollWheelZoom, map.options.touchZoom], ["center", "center"], "zooming keeps the middle");
  // The wheel, the buttons and two fingers.
  map.fire("zoomstart");
  move(map);
  map.fire("zoomend");
  // The second finger comes a little later than the first.
  map.fire("dragstart");
  move(map);
  map.getContainer().dispatch("touchstart", { touches: [1, 2] });
  map.fire("dragend");
  map.fire("zoomstart");
  move(map);
  map.fire("zoomend");
  for (const changes of [{ key: "+" }, { key: "Enter" }, { target: {} }, { ctrlKey: true }]) key(map, changes);
  t.mock.timers.tick(1000);
  assert.deepEqual([section.attributes["data-locked"], loads.length, added], [true, 0, []]);
});

test("a locked ring is unlocked by a drag, a tap, an arrow key and the position of the person, which take nothing else along", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ways = {
    drag({ map }) {
      map.fire("dragstart");
      move(map);
      map.fire("dragend");
    },
    tap: ({ placing }) => placing.tap({ lat: 47.1, lng: 11 }, { detail: 1, timeStamp: 5 }),
    key({ map }) {
      key(map);
      move(map);
    },
    here({ here, answer }) {
      here.click();
      answer(46, 8);
    },
  };
  for (const [name, choose] of Object.entries(ways)) {
    const page = fakePage(t, { isLocked: true });
    choose(page);
    t.mock.timers.tick(300);
    assert.equal(page.section.attributes["data-locked"], false, name);
    const { lat, lng: lon } = page.map.middle;
    page.launch.click();
    await page.load();
    assert.deepEqual(page.added, ["unlocked", ["launch", { lat, lon }, NOTHING_ASKED]], name);
  }
});

test("a move that a running zoom undoes does not unlock the ring, the next one does", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, section, placing } = fakePage(t, { isLocked: true });
  const start = map.middle;
  placing.tap({ lat: 47.1, lng: 11 }, { detail: 1, timeStamp: 1000 });
  t.mock.timers.tick(200);
  map.fire("movestart");
  t.mock.timers.tick(250);
  map.setMiddle(start);
  t.mock.timers.tick(300);
  assert.equal(section.attributes["data-locked"], true, "tap");
  // The wheel zooms while the map is dragged, and the person holds it.
  map.fire("dragstart");
  move(map);
  t.mock.timers.tick(1000);
  assert.equal(section.attributes["data-locked"], true, "not before the drag has ended");
  map.setMiddle(start);
  map.fire("dragend");
  map.fire("moveend");
  t.mock.timers.tick(300);
  assert.equal(section.attributes["data-locked"], true, "drag");
  map.getContainer().dispatch("pointerdown");
  key(map);
  assert.equal(map.zoomEnds, 2, "a press and an arrow key end the zoom that runs");
  move(map);
  t.mock.timers.tick(300);
  assert.equal(section.attributes["data-locked"], false);
});

test("a position that comes after the person has gone on does not unlock the ring", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, section, here, answer } = fakePage(t, { isLocked: true });
  here.click();
  map.fire("movestart");
  answer(46, 8);
  assert.equal(section.attributes["data-locked"], true);
});
