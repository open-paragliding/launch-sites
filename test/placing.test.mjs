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
    // The map gets another size, and the pixels are rounded in the other direction.
    invalidateSize: () => map.panBy(point(1, 1)),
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
  map.fitSize();
  assert.deepEqual(middle(), [47.123956, 11.500987], "also when the map has got another size");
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
      addEventListener: (name, listener) => listeners.push(listener),
      click: () => listeners.forEach((listener) => listener()),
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
  const map = {
    options: {}, doubleClickZoom: { enable() {}, disable() {} }, keyboard: { _setPanDelta() {} },
    on: (name, listener) => listeners.push([name, listener]),
    getContainer: element, getZoom: () => 15, getBoundsZoom: () => 18, distance: () => 0,
    getCenter: () => ({ wrap: () => map.middle }),
    setMiddle(middle) {
      for (const event of ["movestart", "move", "moveend"]) {
        if (event === "move") map.middle = middle;
        for (const [name, listener] of listeners) if (name === event) listener();
      }
    },
  };
  map.middle = { lat: 47, lng: 11 };
  // Loading ends when the test says so.
  const loads = [];
  const added = [];
  const here = element();
  const person = personOnMap({ map, button: here }, { distanceText: metres, colorOf: () => "", minZoom: () => 15, onChange() {} });
  const placing = placer(map, {
    positionText: ({ lat, lon }) => `${lat}, ${lon}`,
    personText: () => "",
    lookAround: () => new Promise((resolve) => loads.push(() => resolve({ content: [], said: "", near: [], isChecked: true }))),
    onMove: () => added.push("moved"),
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

test("a place that starts at one of OpenStreetMap is added only after the person has moved the map, and takes nothing along", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, section, launch, load, loads, added } = fakePage(t, { needsMove: true });
  // The page hides the buttons, and says nothing about what is close.
  assert.equal(section.attributes["data-unmoved"], true);
  assert.equal(loads.length, 0);
  map.setMiddle({ lat: 47, lng: 11 });
  assert.equal(section.attributes["data-unmoved"], true, "the same place is no move");
  map.setMiddle({ lat: 47.001, lng: 11 });
  assert.equal(section.attributes["data-unmoved"], false);
  map.setMiddle({ lat: 47.002, lng: 11 });
  launch.click();
  await load();
  assert.deepEqual(added, ["moved", ["launch", { lat: 47.002, lon: 11 }, NOTHING_ASKED]]);
});
