import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { buildSite } from "../src/build-site.mjs";
import { launchMap, MAP_VIEW, mapDots, project } from "../src/landing-map.mjs";

/** Launches of the data whose places are known, far apart on the globe. */
const KNOWN = [
  { name: "Playa Larga, Tierra del Fuego", lat: -54.8026, lon: -68.2221 },
  { name: "Interlaken", lat: 46.7, lon: 7.85 },
  { name: "Harstad", lat: 68.8, lon: 16.54 },
  { name: "Coronet Peak, New Zealand", lat: -44.92, lon: 168.74 },
  { name: "Governador Valadares, Brazil", lat: -18.89, lon: -41.92 },
  { name: "Asagiri, Japan", lat: 35.37, lon: 138.6 },
];

/** The place of a point of the picture, as the script of the page works it out: Miller's projection backwards. */
function placeOf(x, y, { width, height, top, bottom }) {
  const miller = top - (y / height) * (top - bottom);
  return {
    lat: ((2.5 * Math.atan(Math.exp(0.8 * miller)) - 0.625 * Math.PI) * 180) / Math.PI,
    lon: (x / width) * 360 - 180,
  };
}

function isInside([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[xi, yi], [xj, yj]] = [ring[i], ring[j]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The rings of the land as the picture draws them. */
function landRings(svg) {
  const path = svg.match(/<path class="land"[^>]* d="([^"]+)"/u)[1];
  return path.split("Z").filter(Boolean).map((ring) => ring.slice(1).split("L").map((point) => point.split(" ").map(Number)));
}

test("a dot of the map lies at the place of its launch, on the land, and a click there gives the place back", () => {
  const svg = launchMap(KNOWN);
  const rings = landRings(svg);
  const dots = [...svg.matchAll(/M([\d.]+) ([\d.]+)h0/gu)].map(([, x, y]) => [Number(x), Number(y)]);
  assert.equal(dots.length, KNOWN.length);
  for (const { name, lat, lon } of KNOWN) {
    const [x, y] = project(lat, lon);
    const dot = dots.find(([dotX, dotY]) => Math.abs(dotX - x) <= 1 && Math.abs(dotY - y) <= 1);
    assert.ok(dot, `${name} has a dot`);
    assert.ok(rings.filter((ring) => isInside(dot, ring)).length % 2 === 1, `${name} lies on the land`);
    const place = placeOf(...dot, MAP_VIEW);
    assert.ok(Math.abs(place.lat - lat) < 0.2 && Math.abs(place.lon - lon) < 0.2, `${name} is found again: ${place.lat}, ${place.lon}`);
  }
});

test("launches at one place are one dot, and the picture holds no country borders, labels or addresses of other servers", () => {
  const close = Array.from({ length: 5 }, (_, index) => ({ lat: 46.7 + index / 10000, lon: 7.85 }));
  assert.deepEqual(mapDots([...close, { lat: -44.92, lon: 168.74 }]).map((dot) => dot.launches).sort(), [1, 5]);
  const svg = launchMap(close);
  assert.doesNotMatch(svg, /<text|href|url\(/u);
  assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ""), /https?:/u);
});

test("the site gets the map of the combined set only, and the page gives the script what a click needs", async () => {
  const site = (id, lat, lon) => ({ id, kind: "takeoff", lat, lon });
  const set = (id, kind, sites) => ({
    id,
    kind,
    title: id,
    licences: [{ id: "CC0-1.0", name: "CC0 1.0", url: "https://example.org/cc0" }],
    sources: [{ key: "in", name: "In", url: "https://example.org", licences: [], attribution: "In", attributionShort: "In", changes: "None.", dataDate: "2026-01-01T00:00:00.000Z" }],
    generatedAt: "2026-01-01T00:00:00.000Z",
    launches: sites,
    landings: [{ id: `${id}:landing-1`, lat: 0, lon: 0, ...(kind === "combined" && { members: ["in:landing-1"] }) }],
  });
  const inside = [site("in:1", 46.7, 7.85)];
  const outside = [site("out:1", -44.92, 168.74)];
  const sets = [set("in", "source", inside), set("out", "source", outside), set("all", "combined", inside.map((entry) => ({ ...entry, members: [entry.id] })))];
  const { pages } = buildSite({ sets });

  assert.equal(pages.get("launches.svg"), launchMap(inside));
  assert.ok(!JSON.parse(pages.get("index.json")).sets.some((entry) => JSON.stringify(entry).includes("launches.svg")));
  const link = pages.get("index.html").match(/<a class="map-link" href="contribute\/"[^>]*>/u)[0];
  assert.equal(Number(link.match(/data-top="([^"]+)"/u)[1]), MAP_VIEW.top);
  assert.equal(Number(link.match(/data-bottom="([^"]+)"/u)[1]), MAP_VIEW.bottom);
  // The script and this test use the same way back from the picture to the place.
  const script = await readFile(new URL("../site/landing.js", import.meta.url), "utf8");
  assert.ok(script.includes("2.5 * Math.atan(Math.exp(0.8 * height)) - 0.625 * Math.PI"));
  assert.ok(!buildSite({ sets: sets.slice(0, 2) }).pages.has("launches.svg"));
  assert.ok(!buildSite({ sets: sets.slice(0, 2) }).pages.get("index.html").includes("map-link"));
});
