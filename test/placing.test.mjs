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
    touchZoom: {},
    getContainer: () => ({ addEventListener: (name, listener) => (map.touch = listener) }),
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
  const { panBy } = map;
  map.panBy = (by) => {
    panBy(by);
    map.setMiddle({ lat: 1, lng: 1 }, 15);
  };
  map.setMiddle({ lat: 47.123956, lng: 11.500987 }, 15);
  assert.deepEqual(middle(), [47.123956, 11.500987], "whoever hears of the move does not change it");
  map.panBy = panBy;
  map.setMiddle({ lat: 47.1238, lng: 11.5011 }, 15);
  assert.deepEqual(middle(), [47.1238, 11.5011], "also when that is the same pixel");
  map.touch();
  assert.deepEqual([map.touchZoom._startLatLng.lat, map.touchZoom._startLatLng.lng], middle(), "two fingers zoom around it");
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
    getContainer: () => container, getZoom: () => 15, getBoundsZoom: () => 18, _onZoomTransitionEnd() {},
    dragging: { moving: () => map.isDragged }, isDragged: false,
    distance: (from, to) => Math.hypot(from.lat - to.lat, from.lng - to.lng) * 111_000,
    getCenter() {
      const { middle } = map;
      return { ...middle, wrap: () => middle };
    },
    project: ({ lat, lng }) => ({ lat, lng, distanceTo: (to) => Math.hypot(lat - to.lat, lng - to.lng) * map.scale }),
    /** The pixels of a degree: at first one is about a metre. */
    scale: 111_000,
    setMiddle(middle, zoom, pan) {
      for (const event of ["movestart", "move", "moveend"].slice(pan?.noMoveStart ? 1 : 0)) {
        if (event === "move") map.middle = middle;
        map.fire(event);
      }
    },
    panTo: (middle) => map.setMiddle(middle),
  };
  map.middle = { lat: 47, lng: 11 };
  // Loading ends when the test says so.
  const loads = [];
  /** What is close to the ring. */
  const found = { near: [], isSame: false };
  const added = [];
  const here = element();
  const person = personOnMap({ map, button: here }, { distanceText: metres, colorOf: () => "", minZoom: () => 15, onArrive: () => placing.unlock(), onChange() {} });
  const placing = placer(map, {
    positionText: ({ lat, lon }) => `${lat}, ${lon}`,
    personText: () => "",
    lookAround: () => new Promise((resolve) => loads.push(() => resolve({ content: [], said: "", isChecked: true, ...found }))),
    onUnlock: () => added.push("unlocked"),
    onAdd: (kind, place, given) => { person.goOn(); added.push([kind, place, given]); placing.end(); },
  });
  placing.start({ name: "", ...asked });
  const [launch, landing] = elements["placing-actions"].children;
  const load = async () => {
    loads.splice(0).forEach((end) => end());
    await new Promise(setImmediate);
  };
  return { found, map, section: elements.placing, launch, landing, here, placing, load, loads, added, answer: (...at) => fakes.answer(...at) };
}

test("a press adds the place below the ring at once, and a position that comes later does not move the map", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, landing, here, added, answer } = fakePage(t);
  here.click();
  landing.click();
  assert.deepEqual(added, [["landing", { lat: 47, lon: 11 }, NOTHING_ASKED]]);
  answer(46, 8);
  assert.deepEqual(map.middle, { lat: 47, lng: 11 });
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

const north = (map, metres) => ({ lat: map.middle.lat + metres / 111_000, lng: map.middle.lng });

test("the button takes a landing place that is there already, until the map moves on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { found, map, load, placing } = fakePage(t);
  placing.start({ isLanding: true });
  const [button] = document.getElementById("placing-actions").children;
  const textAt = async (what) => {
    Object.assign(found, what);
    map.setMiddle(north(map, 100));
    assert.equal(button.textContent, "Landing place here", "not known yet");
    t.mock.timers.tick(300);
    await load();
    return button.textContent;
  };
  assert.equal(await textAt({ near: ["landing"] }), "Another landing place here");
  assert.equal(await textAt({ near: ["landing"], isSame: true }), "Choose this landing place");
  assert.equal(await textAt({ near: [], isSame: false }), "Landing place here");
});

test("a locked ring is unlocked where it rests at least ten metres and three pixels away, and stays so", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const isLockedAfter = (metres, scale = 111_000) => {
    const { map, section } = fakePage(t, { isLocked: true });
    map.scale = scale;
    map.setMiddle(north(map, metres));
    assert.equal(section.attributes["data-locked"], true, "not before it rests");
    t.mock.timers.tick(300);
    return section.attributes["data-locked"];
  };
  assert.deepEqual([9.9, 10.1].map((metres) => isLockedAfter(metres)), [true, false]);
  assert.deepEqual([290, 310].map((metres) => isLockedAfter(metres, 1110)), [true, false], "a pixel is a hundred metres");
  const { map, section, added } = fakePage(t, { isLocked: true });
  const start = map.middle;
  map.isDragged = true;
  map.setMiddle(north(map, 50));
  t.mock.timers.tick(1000);
  assert.equal(section.attributes["data-locked"], true, "it is still dragged");
  map.isDragged = false;
  map.fire("moveend");
  t.mock.timers.tick(300);
  map.setMiddle(start);
  t.mock.timers.tick(300);
  assert.deepEqual([section.attributes["data-locked"], added], [false, ["unlocked"]], "moved back");
});

test("what a new size of the map shifts is put back, does not add up and cancels no position that is awaited", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, section, here, answer } = fakePage(t, { isLocked: true });
  assert.deepEqual([map.options.scrollWheelZoom, map.options.touchZoom], ["center", "center"], "zooming keeps the middle");
  const start = map.middle;
  map.scale = 1110;
  here.click();
  let ends = 0;
  map.on("moveend", () => (ends += 1));
  for (const event of ["moveend", "resize", "moveend"]) {
    map.middle = north(map, 200);
    map.fire(event);
    assert.deepEqual([map.middle.lat, map.middle.lng], [start.lat, start.lng], event);
  }
  assert.equal(ends, 5, "each is put back once");
  t.mock.timers.tick(1000);
  assert.equal(section.attributes["data-locked"], true);
  answer(46, 8);
  assert.deepEqual([map.middle.lat, section.attributes["data-locked"]], [46, false]);
});

test("the position of the person unlocks the ring also where it is, and nothing else goes along", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, launch, here, answer, load, loads, added } = fakePage(t, { isLocked: true });
  assert.equal(loads.length, 0);
  here.click();
  answer(47, 11);
  const { lat, lng: lon } = map.middle;
  launch.click();
  await load();
  assert.deepEqual(added, ["unlocked", ["launch", { lat, lon }, NOTHING_ASKED]]);
});

test("a position that comes after the person has gone on does not unlock the ring", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { map, section, here, answer } = fakePage(t, { isLocked: true });
  here.click();
  map.fire("movestart");
  answer(46, 8);
  assert.equal(section.attributes["data-locked"], true);
});
