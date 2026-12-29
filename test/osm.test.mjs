import { test } from "node:test";
import assert from "node:assert/strict";

import { checkRecord, download, dropReason, fileOf, landingsOf, normalize, parse, position } from "../src/sources/osm.mjs";

const LAUNCH = { sport: "free_flying", "free_flying:site": "takeoff" };

function answer(elements, changes = {}) {
  return JSON.stringify({ osm3s: { timestamp_osm_base: new Date().toISOString() }, elements, ...changes });
}

/** The site of a launch with the given tags. */
function siteOf(tags) {
  const [record] = parse(answer([{ type: "node", id: 1, lat: 47, lon: 11, tags: { ...LAUNCH, ...tags } }]));
  return normalize(record);
}

test("launches are taken with the listed tags, a way at its centre, in the order of the ids", () => {
  const elements = [
    { type: "way", id: 7, center: { lat: 46.5, lon: -7.25 }, tags: { ele: "900", name: "Slope", phone: "+00", ...LAUNCH } },
    { type: "node", id: 12, lat: -0.5, lon: 11, user: "somebody", tags: { "free_flying:takeoff": "yes", note: "x" } },
  ];
  const records = parse(answer(elements));
  assert.deepEqual(records, [
    { id: "n12", lat: -0.5, lon: 11, tags: { "free_flying:takeoff": "yes" } },
    {
      id: "w7",
      lat: 46.5,
      lon: -7.25,
      tags: { name: "Slope", sport: "free_flying", ele: "900", "free_flying:site": "takeoff" },
    },
  ]);
  assert.deepEqual(records.flatMap(checkRecord), []);
  assert.deepEqual(records.map(fileOf), ["s10e010.json", "n40w010.json"]);
  assert.deepEqual(position(records[1]), { latitude: 46.5, longitude: -7.25 });
  assert.equal(JSON.stringify(parse(answer(elements.reverse()))), JSON.stringify(records));
});

test("spellings of a launch count, landings and closed or former launches do not", () => {
  const methodsOf = (tags) => {
    const [record] = parse(answer([{ type: "node", id: 1, lat: 47, lon: 11, tags }]));
    return (record && normalize(record)?.launchBy.join()) ?? null;
  };
  const takeoffs = ["takeoff", "take-off", "take_off", "takoff", "launch", "takeoff;landing", "landing,takeoff"];
  for (const site of takeoffs) assert.equal(methodsOf({ "free_flying:site": site }), "hill", site);
  assert.equal(methodsOf({ "free_flying:site": "towing;takeoff" }), "hill,winch");
  assert.equal(methodsOf({ "free_flying:site": "landing", "free_flying:takeoff": "yes" }), "hill");
  for (const site of ["towing", "trowing"]) assert.equal(methodsOf({ "free_flying:site": site }), "winch", site);
  for (const site of ["landing", "toplanding", "training", "50"]) {
    assert.equal(methodsOf({ "free_flying:site": site }), null, site);
  }
  for (const tags of [
    { "free_flying:takeoff": "no" },
    { status: "inactive" },
    { abandoned: "yes" },
    { "disused:sport": "free_flying" },
  ]) {
    assert.equal(methodsOf({ ...LAUNCH, ...tags }), null, JSON.stringify(tags));
  }
});

test("landing places are taken in their spellings, an object that is also a launch gives both", () => {
  const idsOf = (tags) => {
    const [record] = parse(answer([{ type: "way", id: 1, center: { lat: 47, lon: 11 }, tags }]));
    return record ? [normalize(record), ...landingsOf(record)].filter(Boolean).map(({ id }) => id) : [];
  };
  for (const site of ["landing", "Landing", "toplanding", "landing;training"]) {
    assert.deepEqual(idsOf({ "free_flying:site": site }), ["osm:landing-w1"], site);
  }
  assert.deepEqual(idsOf({ "free_flying:landing": "yes" }), ["osm:landing-w1"]);
  assert.deepEqual(idsOf({ "free_flying:site": "takeoff;landing" }), ["osm:w1", "osm:landing-w1"]);
  const both = { id: "w1", lat: 47, lon: 11, tags: { "free_flying:site": "takeoff;landing" } };
  assert.deepEqual(normalize(both).landings, [{ id: "osm:landing-w1" }]);
  const kindOf = (site) => landingsOf({ id: "w1", lat: 47, lon: 11, tags: { "free_flying:site": site } })[0].kind;
  assert.deepEqual(["toplanding", "takeoff;toplanding", "landing", "landing;toplanding"].map(kindOf), ["top", "top", undefined, undefined]);
  assert.deepEqual(idsOf({ "free_flying:site": "landing", "free_flying:landing": "no" }), []);
  assert.deepEqual(idsOf({ "free_flying:site": "landing", abandoned: "yes" }), []);
  const [landing] = landingsOf({ id: "w1", lat: 47, lon: 11, tags: { name: "Meadow", "free_flying:landing": "discouraged" } });
  assert.deepEqual([landing.name, landing.status], ["Meadow", "restricted"]);
});

test("a site has only what the tags tell", () => {
  assert.deepEqual(siteOf({}), {
    id: "osm:n1",
    launchBy: ["hill"],
    lat: 47,
    lon: 11,
    links: [{ source: "osm", url: "https://www.openstreetmap.org/node/1" }],
  });
  const full = siteOf({
    name: "Hill",
    ele: "1250 m",
    direction: "SE-SW",
    "direction:ideal": "S",
    "free_flying:paragliding": "yes",
    "free_flying:hanggliding": "no",
    "free_flying:official": "yes",
  });
  assert.equal(full.elevation, 1250);
  assert.deepEqual(full.wind, { good: ["S"], possible: ["SE", "SW"] });
  assert.deepEqual([full.sports, full.notFor], [["paragliding"], ["hanggliding"]]);
  const rigid = siteOf({ "free_flying:rigid": "yes", "free_flying:hanggliding": "no" });
  assert.deepEqual([rigid.sports, rigid.notFor], [["rigid"], ["hanggliding"]]);
  assert.deepEqual(siteOf({ "free_flying:rigid": "no" }).notFor, ["rigid"]);
  const official = ["yes", "no", "discouraged", undefined].map((value) => siteOf({ "free_flying:official": value }).official);
  assert.deepEqual(official, [true, false, undefined, undefined]);
  const surfaceOf = (surface, tags) => siteOf({ surface, ...tags }).surface;
  assert.deepEqual(surfaceOf("gravel; Grass;artificial_turf"), ["grass", "mat", "stones"]);
  for (const unknown of ["unpaved", "mud", "wood", undefined]) assert.equal(surfaceOf(unknown), undefined);
  assert.deepEqual(surfaceOf("wood", { "free_flying:site": "takeoff;ramp" }), ["ramp"]);
  assert.equal(full.status, undefined);
});

test("a status is told only for a restricted or closed launch", () => {
  assert.equal(siteOf({ access: "no" }).status, "closed");
  assert.equal(siteOf({ access: "private", "free_flying:official": "yes" }).status, "restricted");
  assert.equal(siteOf({ "free_flying:takeoff": "discouraged" }).status, "restricted");
  assert.equal(siteOf({ "free_flying:no-flight-time": "01.04-30.09" }).status, "restricted");
  assert.equal(siteOf({ "free_flying:no-flight-time": "no", access: "yes", status: "active" }).status, undefined);
});

test("altitudes are read in metres and feet, and nonsense and 0 are left out", () => {
  const elevations = { 1237.81: 1238, "1360m": 1360, "1000 ft": 305 };
  for (const [ele, metres] of Object.entries(elevations)) assert.equal(siteOf({ ele }).elevation, metres, ele);
  for (const ele of ["0", "-3492", "336'AMSL", "1.250", "1,250 m"]) assert.equal(siteOf({ ele }).elevation, undefined, ele);
  assert.equal(siteOf({ ele: "0", "free_flying:altitude": "840m" }).elevation, 840);
});

test("orientations are read in all their forms, and unclear ones are left out", () => {
  const orientations = {
    "S;SW;": "S SW",
    "n, nw / ne": "N NE NW",
    south: "S",
    "South-West": "SW",
    "south west; north": "N SW",
    "22.5-67.5": "NE",
    "22,5-67,5": "NE",
    "180.225": "S SW",
    "0.0-360.0": "N NE E SE S SW W NW",
    "160-190": "S",
    "NW-NE": "N NE NW",
    "E-SE-S": "E SE S",
    "315-45": "N NE NW",
    "0-360": "N NE E SE S SW W NW",
    "O;SO;W": "E SE W", // German: Ost
    "O,SO,S,SE": "SE S SW W", // French: ouest
    "O;NO": null,
    "S-E": null,
    "W;J": null,
    400: null,
    ";": null,
  };
  for (const [text, points] of Object.entries(orientations)) {
    assert.equal(siteOf({ "free_flying:site_orientation": text }).wind?.good.join(" ") ?? null, points, text);
  }
  // A direction is good only when its very bearing is in the range; the others that it touches are possible.
  for (const [text, good, possible] of [
    ["140-185", "S", "SE"],
    ["WNW", undefined, "W NW"],
    ["WNW-N", "N NW", "W"],
    ["E-SE", "E SE", undefined],
    ["310-350", "NW", "N"],
    ["100-120", undefined, "E SE"],
    ["155-160", undefined, "SE S"],
    ["210", undefined, "SW"],
    ["SSE;S", "S", "SE"],
  ]) {
    const { wind } = siteOf({ direction: text });
    assert.deepEqual([wind.good?.join(" "), wind.possible?.join(" ")], [good, possible], text);
  }
  assert.deepEqual(siteOf({ direction: "W-NW", "direction:ideal": "WNW" }).wind, { possible: ["W", "NW"] });
  assert.deepEqual(siteOf({ "free_flying:site_orientation": "NO", direction: "NE" }).wind.good, ["NE"]);
  assert.deepEqual(siteOf({ "free_flying:site_orientation": "S", direction: "NE" }).wind.good, ["NE"]);
});

test("an object without a position is left out, and a record without a use has a reason", () => {
  assert.deepEqual(parse(answer([{ type: "relation", id: 3, tags: LAUNCH }])), []);
  assert.equal(dropReason({ tags: LAUNCH }), null);
  assert.equal(normalize({ id: "n1", lat: 47, lon: 11, tags: {} }), null);
  assert.equal(dropReason({ tags: {} }), "not tagged as a launch or landing place");
});

test("a wrong record is named", () => {
  const record = { id: "n1", lat: 47, lon: 11, tags: LAUNCH };
  assert.deepEqual(checkRecord({ ...record, tags: { ...LAUNCH, phone: "1" } }), ["has unknown tags: phone"]);
  assert.deepEqual(checkRecord({ ...record, id: "1", lat: 91 }), ['has an invalid id: "1"', "has an invalid lat: 91"]);
  assert.equal(checkRecord({ ...record, user: "somebody" }).length, 1);
});

test("a failed query and old data are no answer", async () => {
  const get = (raw, status = 200) =>
    download({ fetch: async () => new Response(raw, { status }), userAgent: "test", timeoutMs: 1000 });
  const good = answer([]);
  assert.equal(await get(good), good);
  await assert.rejects(get("busy", 504), /HTTP 504/u);
  await assert.rejects(get(answer([], { remark: "runtime error: Query timed out" })), /timed out/u);
  await assert.rejects(get(answer([], { osm3s: { timestamp_osm_base: "2020-01-01T00:00:00Z" } })), /old data/u);
});
