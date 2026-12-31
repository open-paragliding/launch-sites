import assert from "node:assert/strict";
import test from "node:test";

import { ringText } from "../site/contribute/here.js";
import { keepMiddle } from "../site/contribute/placing.js";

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
