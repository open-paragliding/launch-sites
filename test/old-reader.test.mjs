// An app that was written for format 2 at its beginning, only from docs/v2/format.md and docs/v2/caching.md. It stands for
// the apps out there, which nobody can change.
//
// DO NOT ADAPT THE READER TO A CHANGE OF THE FORMAT. When it fails, the change breaks installed apps.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildSite, writeSite } from "../src/build-site.mjs";
import { smallSets } from "./small-sets.mjs";

// The reader. `load` gives the bytes of an address of the site.

async function readArea(load, setId, area) {
  const json = async (address) => JSON.parse(await load(address));
  const entry = (await json("index.json")).sets.find((set) => set.id === setId);
  const manifest = await json(entry.formats.v2);
  const folder = entry.formats.v2.slice(0, entry.formats.v2.lastIndexOf("/") + 1);
  const places = { credits: entry.attribution, launches: [], landings: [] };
  for (const kind of ["launches", "landings"]) {
    const isInView = (tile) => tile.south < area.north && tile.north > area.south && tile.west < area.east && tile.east > area.west;
    for (const tile of manifest[kind].tiles.filter(isInView)) {
      const bytes = await load(folder + tile.path);
      if (createHash("sha256").update(bytes).digest("hex") !== tile.sha256) throw new Error(`${tile.path} does not match its hash`);
      places[kind].push(...JSON.parse(bytes)[kind].map(readPlace));
    }
  }
  return places;
}

const SPORT_WORDS = { paragliding: "Paragliding", hanggliding: "Hang gliding", rigid: "Rigid wings" };
const STATUS_WORDS = { open: "Open", restricted: "Check before you go", closed: "Closed" };
const TOPICS = ["warnings", "rules", "description", "access", "weather", "comments"];

function readPlace({ id, name, lat, lon, wind = {}, status, sports = [], texts = {} }) {
  const windOf = (direction) => ["good", "possible", "bad"].find((list) => wind[list]?.includes(direction)) ?? "unknown";
  return {
    id,
    name: name ?? id,
    position: [lat, lon],
    wind: Object.fromEntries(["N", "NE", "E", "SE", "S", "SW", "W", "NW"].map((direction) => [direction, windOf(direction)])),
    status: status === undefined ? "Not known" : STATUS_WORDS[status],
    sports: sports.filter((sport) => sport in SPORT_WORDS).map((sport) => SPORT_WORDS[sport]),
    texts: TOPICS.flatMap((topic) => (texts[topic] ?? []).map(({ lang, text }) => `${topic} (${lang}): ${text}`)),
  };
}

// Its tests.

const AREA = { south: 46, north: 47, west: 7, east: 8.5 };
const HILL = {
  id: "test:1",
  name: 'Hill, "north"',
  position: [46.7, 7.75],
  wind: { N: "good", NE: "unknown", E: "unknown", SE: "unknown", S: "bad", SW: "unknown", W: "unknown", NW: "unknown" },
  status: "Check before you go",
  sports: ["Paragliding"],
  texts: ["warnings (und): <b>Lift</b>", "rules (de): Nur mit Erlaubnis.", "rules (en): Ask first."],
};

async function published(t, sets) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-reader-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeSite(dir, buildSite({ sets }));
  return { dir, load: (address) => readFile(path.join(dir, address)) };
}

test("an old reader finds a set, checks its tiles and reads the places of an area", async (t) => {
  const { dir, load } = await published(t, smallSets());
  for (const set of ["test", "all"]) {
    const { credits, launches, landings } = await readArea(load, set, AREA);
    assert.equal(credits, "Data of Test.");
    assert.deepEqual(launches, [HILL]);
    assert.deepEqual(landings.map(({ id, status, wind }) => [id, status, wind.N]), [["test:landing-1", "Not known", "unknown"]]);
  }
  await writeFile(path.join(dir, "v2/all/launches/68/93.json"), '{"launches":[]}');
  await assert.rejects(readArea(load, "all", AREA), /does not match its hash/u);
});

test("an old reader survives new fields, new values of open lists and new topics", async (t) => {
  const sets = smallSets();
  for (const set of sets) {
    set.news = "new";
    const [hill] = set.launches;
    Object.assign(hill, { slope: { degrees: 30 }, sports: [...hill.sports, "speedflying"], surface: ["moss"] });
    hill.texts.history = [{ source: "test", lang: "en", text: "First flown in 1986.", mood: "proud" }];
    hill.texts.rules[0].sources = ["test", "other"];
    hill.texts.rules[0].machineTranslations = { en: "Only with a permission." };
    set.landings[0].kind = "water";
  }
  const { load } = await published(t, sets);
  const { launches, landings } = await readArea(load, "all", AREA);
  assert.deepEqual(launches, [HILL]);
  assert.equal(landings.length, 1);
});
