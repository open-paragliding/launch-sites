import { test } from "node:test";
import assert from "node:assert/strict";

import { digestOf, isOrganisationIn } from "../src/organisation-contacts.mjs";
import { landingErrors, launchErrors } from "../src/model.mjs";
import { withoutPersonalData, withSourceHint } from "../site/contribute/personal-data.js";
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
  assert.deepEqual(launchErrors(launch), []);
  assert.deepEqual(launch, {
    id: "pge:5",
    name: "Test hill",
    lat: 47,
    lon: 11,
    elevation: 1220,
    country: "AT",
    sports: ["paragliding"],
    flying: ["thermal"],
    wind: { good: ["SE"], possible: ["E"], bad: ["N", "NE", "SW", "W", "NW"] },
    landings: [{ id: "pge:landing-5" }],
    parking: [{ lat: 47.01, lon: 11.01 }],
    texts: { description: [{ source: "pge", lang: "und", text: "Meadow\nbelow the hut" }] },
    links: [{ source: "pge", url: "http://example.org/?site=5" }],
    updated: "2024-05-01",
  });
  const unknown = pge.normalize(site("6", 47, 11, { takeoff_altitude: "-32768", E: "0", SE: "0", countryCode: "c " }));
  for (const field of ["elevation", "wind", "country", "launchBy"]) assert.ok(!Object.hasOwn(unknown, field));
  // The flag for a winch does not say that nobody starts from the slope.
  assert.deepEqual(pge.normalize(site("6", 47, 11, { winch: "1" })).launchBy, ["winch"]);
});

test("ParaglidingEarth: the landing place of a record is an object of its own, with its parking place", () => {
  const record = site("5", 47, 11, {
    landing: { ...LANDING, landing_name: "null", landing_description: "Meadow, tel. 0555 010 012" },
    landing_parking_lat: "47.11",
    landing_parking_lng: "11.11",
  });
  const [landing] = pge.landingsOf(record);
  assert.deepEqual(landingErrors(landing), []);
  assert.deepEqual(landing, {
    id: "pge:landing-5",
    lat: 47.1,
    lon: 11.1,
    elevation: 600,
    country: "AT",
    sports: ["paragliding"],
    parking: [{ lat: 47.11, lon: 11.11 }],
    texts: { description: [{ source: "pge", lang: "und", text: "Meadow, tel. [private phone removed, see the source record]" }] },
    links: [{ source: "pge", url: "http://example.org/?site=5" }],
    updated: "2024-05-01",
  });
  assert.ok(!Object.hasOwn(pge.normalize(record), "parking"));
  // Nobody knows where the landing place of this parking place is.
  const { landings, parking } = pge.normalize({ ...record, landing: undefined });
  assert.deepEqual([landings, parking], [undefined, undefined]);
  assert.deepEqual(pge.landingsOf(site("6", 47, 11)), []);
});

test("ParaglidingEarth: a landing place entered as a launch becomes a landing place", () => {
  const landing = site("7", 47, 11, { name: "Testville - Atterro" });
  assert.equal(pge.normalize(landing), null);
  const [{ id, name, lat, elevation }] = pge.landingsOf(landing);
  assert.deepEqual([id, name, lat, elevation], ["pge:landing-7", "Testville - Atterro", 47, 1220]);
  const windless = { N: "0", NE: "0", E: "0", SE: "0", S: "0", SW: "0", W: "0", NW: "0" };
  assert.equal(pge.normalize(site("8", 47, 11, { ...windless, name: "Testville LZ" })), null);
  assert.notEqual(pge.normalize(site("8", 47, 11, { name: "Testville Landing" })), null);
  for (const name of ["Testville take-off and landing", "Hohenp\u00f6lz"]) {
    assert.notEqual(pge.normalize(site("8", 47, 11, { ...windless, name })), null);
  }
});

test("ParaglidingEarth: a launch has no contact data, other numbers stay", () => {
  const text = "Call Mr Example (555) 010-0123, fly@example.org. Gate 0900-1700, GPS N 49 02 42.8, 1400-1500-1800 m, 143.987.5 MHz";
  const { texts } = pge.normalize(site("5", 47, 11, { going_there: text }));
  assert.equal(
    texts.access[0].text,
    "Call [private phone removed, see the source record], [private e-mail removed, see the source record]. Gate 0900-1700, GPS N 49 02 42.8, 1400-1500-1800 m, 143.987.5 MHz",
  );
  const named = pge.normalize(site("14870", 47, 11, { comments: "The owner Jo Example tel: 0555 010 012 MUST be contacted." }));
  assert.equal(named.texts.comments[0].text, "The owner [name removed] tel: [private phone removed, see the source record] MUST be contacted.");
  const owner = pge.normalize(site("15054", 47, 11, { flight_rules: "Call 0555 010 012 to contact Jo.", comments: "With permission of Jo Example of Test School." }));
  assert.equal(owner.texts.rules[0].text, "Call [private phone removed, see the source record] to contact [name removed].");
  assert.equal(owner.texts.comments[0].text, "With permission of [private name removed, see the source record] of Test School.");
  const contacts = pge.normalize(site("9896", 47, 11, { going_there: "Ask Jo before you enter Nepal. Contact Jo Example on 0555 010 012" }));
  assert.equal(contacts.texts.access[0].text, "Ask [name removed] before you enter Nepal. Contact [name removed] on [private phone removed, see the source record]");
  // A name hidden in one text is hidden in the other texts of the record too.
  const repeated = [
    ["9896", "Jo's briefings are short.", "[private name removed, see the source record]'s briefings are short."],
    ["6118", "Site record 92.8km Jo Example May 2001", "Site record 92.8km [private name removed, see the source record] May 2001"],
  ];
  for (const [id, comments, published] of repeated) {
    assert.equal(pge.normalize(site(id, 47, 11, { comments })).texts.comments[0].text, published);
  }
});

test("contact data is found in unusual groupings and right after a word, other numbers stay", () => {
  for (const [text, expected] of [
    ["texting before flying1-555-010-0123. Fees: $10", "texting before flying[phone removed]. Fees: $10"],
    ["office (555.010.0123), Jo at 1 555 0100123", "office ([phone removed]), Jo at [phone removed]"],
    ["Tower (012345678 ext 9), the tower):12345678 to get", "Tower ([phone removed] ext 9), the tower):[phone removed] to get"],
    ["Tel. 01234 / 5678, tel: 12.34.56", "Tel. [phone removed], tel: [phone removed]"],
    ["airfield on 01234 56 78 90, owner 01234 567890", "airfield on [phone removed], owner [phone removed]"],
    ["Jo 07 1234567, AIRPORT 21234 56789 21234 56789", "Jo [phone removed], AIRPORT [phone removed] [phone removed]"],
    ["club 301 1234567, info01234567890", "club [phone removed], info[phone removed]"],
    ["QQ/wechat: 123456789, Instagram:test_pilot", "QQ/wechat: [contact removed], Instagram:[contact removed]"],
    ["join https://chat.whatsapp.com/Ab12?mode=x now", "join [contact removed] now"],
    ["call us on @testschool. Pay to fly@testclub and", "call us on [contact removed]. Pay to [e-mail removed] and"],
  ]) {
    assert.equal(withoutPersonalData(text), expected);
  }
  for (const text of [
    "Launch: 56J 0517723, 6908105; 32T0365288 4847474; 31T 315079 , 4652814; Grid SU 588123; EUREF89: 6632408, 582742",
    "Lat. -30 38 08.2026 Long. 153 00 50.0574, N44 10 47.0 E5 22 35.0, 510m, 45.29.21 07.51.12 E, 39.827322, -123.84567",
    "FFVL 143.9875, frequence FFVL 1439875, 118.3 123.4 125.6 MHz, call the tower on 124.700",
    "0845-1630, 1100-1700, 26/11/2009, 20.09.2010, 2800-4000 msl, 1400-1500-1800 mt, 2,000-3,000ft, 10.000 COP",
    "D208. 10 mn, N334/335, IGN 1/25000 3534 OT, FL195 (5940 m), https://vimeo.com/109279808, W @ 9 knots, map/@36.91,175.06",
    "http://www.flickr.com/photos/64610213@N05/sets/1, http://facebook.com/groups/192564684210676/, Telegram: https://example.org, WhatsApp: ask the club",
  ]) {
    assert.equal(withoutPersonalData(text), text);
  }
});

test("an international number is found, also with a zero in brackets; ranges of altitudes and times stay", () => {
  const mustRemove = [
    "+49 151 12345678", "0049 151/123-4567", "+43 (0)660 1234567", "+49 (0) 151 12345678", "0049(0)151/123-4567", "+33 ( 0 ) 6.01.02.03.04", "+49-(0)-151-12345678",
    "+354.5551234", "+49.3012345", "+1 555 010 0123",
  ];
  const mustKeep = [
    "+1200–1500 ft", "+1000–1200 metres", "+1200–1500 MSL", "+1200–1500–1800 m", "+1200 (0) – 1500 m", "+850 m", "+100 - 150 m",
    "2026-08-15 – 2026-09-15", "00:00–12:00", "-22.3077, 166.458", "143.9875 – 145.5 MHz (0)",
  ];
  for (const number of mustRemove) {
    assert.equal(withoutPersonalData(`Ask ${number}, please`), "Ask [phone removed], please", number);
    assert.equal(withoutPersonalData(`Tel.${number}`), "Tel.[phone removed]", number);
  }
  for (const text of mustKeep) assert.equal(withoutPersonalData(`Here ${text}, about`), `Here ${text}, about`, text);
});

test("the published notes lead to the source record; a hidden name only without another note, once, never in an address", () => {
  const hint = "removed, see the source record]";
  for (const [text, expected] of [
    ["Ask [name removed], [phone removed]", `Ask [name removed], [private phone ${hint}`],
    ["Join [contact removed]", `Join [private contact ${hint}`],
    ["Ask [name removed]: [phone removed]", `Ask [private phone ${hint}`],
    ["Ask [name removed] first, or [name removed]", `Ask [private name ${hint} first, or [name removed]`],
    ["https://example.org/[name removed]/14", "https://example.org/[name removed]/14"],
  ]) {
    assert.equal(withSourceHint(text), expected);
    assert.equal(withSourceHint(expected), expected);
    assert.equal(withoutPersonalData(expected), expected);
  }
  // FFVL is stored with the short notes, so another wording changes no stored record.
  const [record] = parseTerrains(terrain(1, { description: "Appeler le 06 12 34 56 78" }));
  assert.equal(record.description, "Appeler le [phone removed]");
  assert.equal(ffvl.normalize(record).texts.description[0].text, `Appeler le [private phone ${hint}`);
});

test("a contact on the list of organisations stays; a changed one, one of another field and a private one are hidden", () => {
  const known = new Set([`pge:5 weather ${digestOf("pge:5", "weather", "0555 010 012")}`]);
  const publicIn = (field, text) => withoutPersonalData(text, isOrganisationIn("pge:5", field, known));
  const text = "Tower: 0555 010 012, Mr Example: 0555 010 099";
  assert.equal(publicIn("weather", text), "Tower: 0555 010 012, [name removed]: [phone removed]");
  assert.equal(publicIn("weather", "Tower: 0555-010-012"), "Tower: 0555-010-012");
  assert.equal(publicIn("weather", "Tower: 0555 010 013"), "Tower: [phone removed]");
  assert.equal(publicIn("comments", "Tower: 0555 010 012"), "Tower: [phone removed]");
});

test("both adapters publish the listed contacts only", () => {
  const launchText = (id, text) => pge.normalize(site(id, 47, 11, { takeoff_description: text })).texts.description[0].text;
  const guide = "See the site guide @ www.centeroflift.org or ask jo@example.org";
  assert.equal(launchText("16152", guide), "See the site guide @ www.centeroflift.org or ask [private e-mail removed, see the source record]");
  assert.equal(launchText("16153", guide), "See the site [private e-mail removed, see the source record] or ask [private e-mail removed, see the source record]");

  const [record] = parseTerrains(terrain(1285, { restrictions: "Mairie sport@ville-cilaos.fr, Jo 06 12 34 56 78" }));
  assert.equal(record.restrictions, "Mairie sport@ville-cilaos.fr, Jo [phone removed]");
  assert.deepEqual(ffvl.checkRecord(record), []);
  assert.equal(ffvl.checkRecord({ ...record, restrictions: "Mairie sports@ville-cilaos.fr" }).length, 1);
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
  const address = "https://example.org/track/informations/";
  for (const name of ["jo-example", "[name removed]"]) {
    const [linked] = parseTerrains(terrain(677, { description: `${address}${name}/14` }));
    assert.equal(linked.description, `${address}[name removed]/14`);
  }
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

test("FFVL: kite sites and records of other databases are not stored, a record gives a launch, a landing place or both", () => {
  const records = parseTerrains(
    terrain(1),
    terrain(2, { possible_usages_text: "kite eau" }),
    terrain(3, { description: "{CREDITS} => données initalement issues de DHV" }),
    terrain(4, { flying_functions_text: "atterrissage" }),
    terrain(5, { flying_functions_text: "treuil", latitude: -21.1, longitude: 55.3 }),
    terrain(6, { flying_functions_text: "décollage;atterrissage", warnings: "Arbres" }),
    terrain(7, { flying_functions_text: "pente-école" }),
    terrain(8, { flying_functions_text: "décollage;treuil" }),
  );
  assert.deepEqual(records.map((record) => record.id), ["1", "4", "5", "6", "7", "8"]);
  assert.deepEqual(records.map((record) => ffvl.normalize(record)?.launchBy), [["hill"], undefined, ["winch"], ["hill"], undefined, ["hill", "winch"]]);
  const landings = records.flatMap(ffvl.landingsOf);
  assert.deepEqual(landings.map(({ id }) => id), ["ffvl:landing-4", "ffvl:landing-6"]);
  assert.deepEqual(landings.flatMap(landingErrors), []);
  assert.deepEqual(landings[1].texts, ffvl.normalize(records[3]).texts);
  assert.deepEqual(ffvl.normalize(records[3]).landings, [{ id: "ffvl:landing-6" }]);
  assert.deepEqual(records.map(ffvl.dropReason), [null, null, null, null, "training slope", null]);
  assert.deepEqual(records.map(ffvl.fileOf), ["fr.json", "fr.json", "re.json", "fr.json", "fr.json", "fr.json"]);
});

test("FFVL: French directions and the status are translated", () => {
  const [record] = parseTerrains(
    terrain(1, { status: "interdit", wind_orientations_ok: "O;NO;S;", wind_orientations_nok: "E;S", warnings: "RAS", restrictions: "Accord du club" }),
  );
  const launch = ffvl.normalize(record);
  assert.deepEqual(launchErrors(launch), []);
  assert.deepEqual(launch.wind, { good: ["W", "NW"], bad: ["E", "S"] });
  assert.equal(launch.status, "closed");
  const windOf = (ok, nok) => ffvl.normalize(parseTerrains(terrain(1, { wind_orientations_ok: ok, wind_orientations_nok: nok }))[0]).wind;
  assert.equal(windOf("NO", "O;NO"), undefined);
  assert.deepEqual(windOf("", "O"), { bad: ["W"] });
  assert.deepEqual(launch.texts, { rules: [{ source: "ffvl", lang: "fr", text: "Accord du club" }] });
});

test("FFVL: level, walk and date are taken only where the source says something", () => {
  const launchOf = (changes) => ffvl.normalize(parseTerrains(terrain(1, changes))[0]);
  const full = launchOf({
    terrain_experience_conseillee: "ippi4",
    walking_time_from_parking_minutes: 15,
    last_modification_datetime: "2026-12-10T10:00:00+01:00",
  });
  assert.deepEqual(launchErrors(full), []);
  const factsOf = ({ level, walkMinutes, updated }) => [level, walkMinutes, updated];
  assert.deepEqual(factsOf(full), [[{ system: "ippi", value: "4" }], 15, "2026-12-10"]);
  // A room, a changing room and a place to rinse the glider have no value.
  assert.deepEqual(launchOf({ available_equipments_text: "wc;douches;rinçage;vestiaire;local" }).amenities, ["water", "toilet"]);
  assert.equal(launchOf({ available_equipments_text: "accueil;local" }).amenities, undefined);
  // 0 stands for an unknown time as well, and on 20 October the whole database was changed.
  const empty = launchOf({ walking_time_from_parking_minutes: 0, last_modification_datetime: "2026-10-20T18:01:56+02:00" });
  assert.deepEqual(factsOf(empty), [undefined, undefined, undefined]);
});

test("FFVL: the text about nature goes into the rules, only its empty lines and the charter with yes or no go", () => {
  const recordOf = (text) => parseTerrains(terrain(1, { restrictions: "Accord du club", environmental_description: text }))[0];
  const rulesOf = (text) => ffvl.normalize(recordOf(text)).texts.rules[0].text;
  const rest = "Organisme(s) : Parc Exemple\nhttps://example.org/parc\nSurvol interdit du 15 février au 15 juin, tel. ";
  assert.equal(rulesOf(`Charte : oui\r\n${rest}06 12 34 56 78\r\n`), `Accord du club\n\n${rest}[private phone removed, see the source record]`);
  const kept = [
    "Charte : VOL PROHIBÉ EN ÉTÉ", "Charte : non, vol interdit", "Charte signée", "Organisme(s) : autorisation obligatoire", "Organisme(s) : Club Exemple",
  ];
  for (const text of kept) assert.equal(rulesOf(text), `Accord du club\n\n${text}`);
  // The same paragraph in several fields is there once.
  assert.equal(rulesOf("Fermé en été\n\nAccord  du club\n\nFermé en été"), "Fermé en été\n\nAccord  du club");
  for (const text of ["Charte : oui\r\nOrganisme(s) :\r\n", "Charte : NON", "Charte :"]) {
    assert.ok(!Object.hasOwn(recordOf(text), "environmental_description"));
    assert.equal(rulesOf(text), "Accord du club");
  }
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
        feature("launch", 16, { main: true, level: "PP2", categories: ["PG"], directions_primary: ["W"], directions_possible: ["N", "S"], elevation_m: 400, height_difference_m: 310.4, launch_groups: groups }),
        feature("launch", 16.1, { main: false, categories: ["PG"], directions: ["SE", "E"], source: "flightlog" }),
        feature("launch", 16.2, { main: false, level: null, categories: ["PG", "WINCH"], directions: ["E", "SE"] }),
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
  assert.deepEqual(launchErrors(main), []);
  assert.deepEqual(main.wind, { good: ["W"], possible: ["N"] });
  assert.deepEqual([main.launchBy, second.launchBy], [["hill"], ["hill", "winch"]]);
  assert.deepEqual([main.level, second.level], [[{ system: "parapro", value: "PP2" }], undefined]);
  assert.deepEqual([main.heightDifference, second.heightDifference], [310, undefined]);
  assert.deepEqual(main.landings, [{ id: "hpgt:landing-testfjell-68.000-16.500", main: true }, { id: "hpgt:landing-testfjell-68.000-16.400" }]);
  assert.deepEqual(second.landings, main.landings);
  assert.deepEqual(hpgt.landingsOf(records[1]), hpgt.landingsOf(records[0]));
  assert.deepEqual(hpgt.landingsOf(records[0]).map(({ id, name }) => [id, name]), [
    [main.landings[0].id, "First"],
    [main.landings[1].id, "Second"],
  ]);
  assert.deepEqual(second.wind, { good: ["E", "SE"] });
  assert.equal(speedflying, null);
});
