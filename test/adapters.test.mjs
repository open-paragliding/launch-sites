import { test } from "node:test";
import assert from "node:assert/strict";

import { siteErrors } from "../src/model.mjs";
import * as ffvl from "../src/sources/ffvl.mjs";
import * as hpgt from "../src/sources/hpgt.mjs";
import * as pge from "../src/sources/pge.mjs";
import { LANDING, site } from "./sites.mjs";

const terrain = (suid, changes = {}) => ({
  suid,
  toponym: "TESTVILLE - LE PRE",
  possible_usages_text: "parapente;delta",
  flying_functions_text: "décollage",
  latitude: 45.1,
  longitude: 6.1,
  altitude: 1200,
  status: "actif",
  terrain_coordonnes_referent: "Somebody 06 00 00 00 00",
  ...changes,
});
const parseTerrains = (...terrains) => ffvl.parse(JSON.stringify(terrains));

test("ParaglidingEarth: a record becomes a launch, values that mean unknown are left out", () => {
  const launch = pge.normalize(
    site("5", 47, 11, { landing: LANDING, takeoff_parking_lat: "47.01", takeoff_parking_lng: "11.01", landing_parking_lat: "0", landing_parking_lng: "83570100" }),
  );
  assert.deepEqual(siteErrors(launch), []);
  assert.deepEqual(launch, {
    id: "pge:5",
    kind: "takeoff",
    name: "Test hill",
    lat: 47,
    lon: 11,
    elevation: 1220,
    country: "AT",
    sports: ["paragliding"],
    flying: ["thermal"],
    wind: { good: ["SE"], possible: ["E"], bad: ["N", "NE", "SW", "W", "NW"] },
    landings: [{ lat: 47.1, lon: 11.1, elevation: 600 }],
    parking: [{ lat: 47.01, lon: 11.01, for: "takeoff" }],
    texts: { description: [{ source: "pge", lang: "und", text: "Meadow\nbelow the hut" }] },
    links: [{ source: "pge", url: "http://example.org/?site=5" }],
    updated: "2024-05-01",
  });
  const unknown = pge.normalize(site("6", 47, 11, { takeoff_altitude: "-32768", E: "0", SE: "0", countryCode: "c " }));
  for (const field of ["elevation", "wind", "country"]) assert.ok(!Object.hasOwn(unknown, field));
});

test("ParaglidingEarth: a landing place entered as a launch is dropped with a reason", () => {
  const landing = site("7", 47, 11, { name: "Testville - Atterro" });
  assert.equal(pge.normalize(landing), null);
  assert.equal(pge.dropReason(landing), "landing place by its name");
  const windless = { N: "0", NE: "0", E: "0", SE: "0", S: "0", SW: "0", W: "0", NW: "0" };
  assert.equal(pge.normalize(site("8", 47, 11, { ...windless, name: "Testville LZ" })), null);
  assert.notEqual(pge.normalize(site("8", 47, 11, { name: "Testville Landing" })), null);
  for (const name of ["Testville take-off and landing", "Hohenp\u00f6lz"]) {
    assert.notEqual(pge.normalize(site("8", 47, 11, { ...windless, name })), null);
  }
});

test("ParaglidingEarth: a launch has no contact data, other numbers stay", () => {
  const text = "Call Mr Example (555) 010-0123, fly@example.org. Gate 0900-1700, GPS N 49 02 42.8, 1400-1500-1800 m, 143.987.5 MHz";
  const { texts, landings } = pge.normalize(
    site("5", 47, 11, { going_there: text, landing: { ...LANDING, landing_description: "tel. 0555 010 012" } }),
  );
  assert.equal(
    texts.access[0].text,
    "Call [name removed] [phone removed], [e-mail removed]. Gate 0900-1700, GPS N 49 02 42.8, 1400-1500-1800 m, 143.987.5 MHz",
  );
  assert.equal(landings[0].description, "tel. [phone removed]");
});

test("FFVL: no contact person, phone number, e-mail address or titled name is stored", () => {
  const [record] = parseTerrains(
    terrain(1, {
      description: "Appeler M. Dupont au 06.12.34.56.78 ou +33 (0)6 12 34 56 78, a.b@example.org. Altitude 1200 m, fréquence 143.9875.",
      warnings: "CONTACTER Jean EXEMPLE avant le vol",
      restrictions: "MR DUPONT +33 6 12 34 56 78 ou tel 06,12,34,56,78",
      tourist_info: "Hôtel",
    }),
  );
  assert.equal(
    record.description,
    "Appeler [name removed] au [phone removed] ou [phone removed], [e-mail removed]. Altitude 1200 m, fréquence 143.9875.",
  );
  assert.equal(record.warnings, "CONTACTER [name removed] avant le vol");
  assert.equal(record.restrictions, "[name removed] [phone removed] ou tel [phone removed]");
  assert.ok(!Object.hasOwn(record, "terrain_coordonnes_referent") && !Object.hasOwn(record, "tourist_info"));
  assert.deepEqual(ffvl.checkRecord(record), []);
  assert.equal(ffvl.checkRecord({ ...record, description: "06 12 34 56 78" }).length, 1);
  assert.deepEqual(ffvl.checkRecord({ ...record, tourist_info: "" }), ["has unknown fields: tourist_info"]);
});

test("FFVL: a listed text with a name of another form is not stored", () => {
  assert.equal(parseTerrains(terrain(1419, { toponym: "MARNAVES JEAN EXEMPLE" }))[0].toponym, "MARNAVES");
  const [record] = parseTerrains(terrain(13670, { description: "Entretenu par Jean Exemple", warnings: "Arbres" }));
  assert.ok(!Object.hasOwn(record, "description"));
  assert.equal(record.warnings, "Arbres");
});

test("FFVL: kite sites and records of other databases are not stored, landing places are no launches", () => {
  const records = parseTerrains(
    terrain(1),
    terrain(2, { possible_usages_text: "kite eau" }),
    terrain(3, { description: "{CREDITS} => données initalement issues de DHV" }),
    terrain(4, { flying_functions_text: "atterrissage" }),
    terrain(5, { flying_functions_text: "treuil", latitude: -21.1, longitude: 55.3 }),
  );
  assert.deepEqual(records.map((record) => record.id), ["1", "4", "5"]);
  assert.deepEqual(records.map((record) => ffvl.normalize(record)?.kind), ["takeoff", undefined, "winch"]);
  assert.deepEqual(records.map(ffvl.fileOf), ["fr.json", "fr.json", "re.json"]);
});

test("FFVL: French directions and the status are translated", () => {
  const [record] = parseTerrains(
    terrain(1, { status: "interdit", wind_orientations_ok: "O;NO;S;", wind_orientations_nok: "E;S", warnings: "RAS", restrictions: "Accord du club" }),
  );
  const launch = ffvl.normalize(record);
  assert.deepEqual(siteErrors(launch), []);
  assert.deepEqual(launch.wind, { good: ["W", "NW"], bad: ["E", "S"] });
  assert.equal(launch.status, "closed");
  const windOf = (ok, nok) => ffvl.normalize(parseTerrains(terrain(1, { wind_orientations_ok: ok, wind_orientations_nok: nok }))[0]).wind;
  assert.equal(windOf("NO", "O;NO"), undefined);
  assert.deepEqual(windOf("", "O"), { bad: ["W"] });
  assert.deepEqual(launch.texts, { rules: [{ source: "ffvl", lang: "fr", text: "Accord du club" }] });
});

test("HPGT: launches of the club with the places of their site, without those taken from flightlog", () => {
  const feature = (kind, longitude, properties) => ({
    geometry: { type: "Point", coordinates: [longitude, 68] },
    properties: { site_id: "testfjell", site_name: "Testfjell", site_url: "https://example.org/testfjell/", kind, name: kind, source: "manual", ...properties },
  });
  const groups = [{ categories: ["PG"], directions: ["W", "N"] }, { categories: ["SPG"], directions: ["S"] }];
  const records = hpgt.parse(
    JSON.stringify({
      features: [
        feature("launch", 16, { main: true, categories: ["PG"], directions_primary: ["W"], directions_possible: ["N", "S"], elevation_m: 400, launch_groups: groups }),
        feature("launch", 16.1, { main: false, categories: ["PG"], directions: ["SE", "E"], source: "flightlog" }),
        feature("launch", 16.2, { main: false, categories: ["PG"], directions: ["E", "SE"] }),
        feature("launch", 16.3, { main: false, categories: ["SPG"], directions: ["S"] }),
        feature("landing", 16.4, { primary: false, name: "Second" }),
        feature("landing", 16.5, { primary: true, name: "First" }),
        feature("landing", 16.6, { primary: false, source: "flightlog" }),
        feature("route", 16.7, { source: null }),
      ],
    }),
  );
  assert.deepEqual(records.map((record) => record.id), ["testfjell", "testfjell-68.000-16.200", "testfjell-68.000-16.300"]);
  for (const record of records) assert.deepEqual(hpgt.checkRecord(record), []);
  const [main, second, speedflying] = records.map(hpgt.normalize);
  assert.deepEqual(siteErrors(main), []);
  assert.deepEqual(main.wind, { good: ["W"], possible: ["N"] });
  assert.deepEqual(main.landings.map((place) => place.name), ["First", "Second"]);
  assert.deepEqual(second.wind, { good: ["E", "SE"] });
  assert.equal(speedflying, null);
});
