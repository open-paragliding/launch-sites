import assert from "node:assert/strict";
import test from "node:test";

import { ringText } from "../site/contribute/here.js";
import { keepMiddle } from "../site/contribute/placing.js";

const metres = (value) => `${Math.round(value)} m`;

test("the question for a new place says how good the position of the person is, and how far the ring is from it", () => {
  const text = (away, accuracy) => ringText({ away, accuracy }, metres);
  assert.equal(text(0, 8), "The ring is on your position, accurate to about 8 m. Move the map if the place is some steps away.");
  assert.equal(text(35, 8), "The ring is 35 m from your position.");
  assert.equal(text(0, 65), "Your position is only accurate to about 65 m. Move the map until the ring is on the place.");
  assert.equal(text(35, 65), "The ring is 35 m from your position. Your position is only accurate to about 65 m.");
  // Far from the person their position says nothing about the place, unless it can be there.
  assert.equal(text(1500, 8), "");
  assert.match(text(1500, 2000), /only accurate to about 2000 m/u);
});

/** A map on which a degree is `scale` pixels: `kept` is what Leaflet remembers as its middle, `seen` what is there. */
function fakeMap(scale) {
  const place = (lat, lng) => ({ lat, lng, equals: (other) => other.lat === lat && other.lng === lng });
  const map = {
    kept: place(0, 0), seen: place(0, 0), scale,
    getCenter: () => map.kept,
    getSize: () => ({ divideBy: () => "middle" }),
    containerPointToLatLng: () => map.seen,
    project: ({ lat, lng }) => ({ x: lng * map.scale, y: lat * map.scale, distanceTo({ x, y }) { return Math.hypot(this.x - x, this.y - y); } }),
  };
  return { map, place };
}

test("the middle of the map is what is seen there, and exact when it was set", () => {
  const { map, place } = fakeMap(1000);
  keepMiddle(map);
  const middle = () => [map.getCenter().lat, map.getCenter().lng];
  map.kept = place(47.123456, 11.5);
  map.seen = place(47.1231, 11.5002);
  assert.deepEqual(middle(), [47.123456, 11.5], "set, and rounded to a pixel by the map");
  map.kept = map.seen;
  assert.deepEqual(middle(), [47.123456, 11.5], "still there when the map has only changed its size");
  map.seen = place(47.13, 11.5);
  assert.deepEqual(middle(), [47.13, 11.5], "moved by seven pixels, while Leaflet has the old middle");
  map.kept = place(47.123456, 11.5);
  assert.deepEqual(middle(), [47.13, 11.5]);
});
