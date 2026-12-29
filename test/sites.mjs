// Made-up sites and a made-up repository for the tests.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { CONSENT, CONSENT_LABEL, CONTACT_CONSENT, FIELDS, ORGANISATION_CONSENT } from "../site/contribute/form.js";
import { formatJson } from "../src/source.mjs";

const PROPERTIES = {
  name: "Test hill",
  place: "paragliding takeoff",
  countryCode: "at",
  takeoff_altitude: "1220",
  takeoff_description: "Meadow\nbelow the hut",
  landing_lat: "",
  landing_lng: "",
  takeoff_parking_lat: "",
  takeoff_parking_lng: "",
  landing_parking_lat: "",
  landing_parking_lng: "",
  N: "0",
  NE: "0",
  E: "1",
  SE: "2",
  S: "",
  SW: "0",
  W: "0",
  NW: "0",
  paragliding: "1",
  hanggliding: "0",
  thermals: "1",
  soaring: "0",
  winch: "0",
  xc: "",
  flatland: "0",
  pge_site_id: "",
  last_edit: "2024-05-01",
  pge_link: "",
  ffvl_site_id: "0",
  flight_rules: null,
  going_there: "",
  comments: "",
  weather: "",
};

export const LANDING = {
  site: "Test hill",
  landing_name: "",
  landing_lat: "47.1",
  landing_lng: "11.1",
  landing_altitude: "600",
  landing_description: "",
};

export const DATASET = {
  name: "Test source",
  url: "https://example.org/",
  license: "CC BY-SA 3.0",
  attribution: "Data by the test source.",
  generatedAt: "2026-01-02T03:04:05.678Z",
};

export function site(id, latitude, longitude, changes = {}) {
  const link = `http://example.org/?site=${id}`;
  return { id, latitude, longitude, ...PROPERTIES, pge_site_id: id, pge_link: link, ...changes };
}

/** A source.json with narrow limits. */
export const SOURCE = {
  key: "pge",
  name: "Test source",
  url: "https://example.org/",
  grants: [{ licence: "CC-BY-SA-3.0", scope: "all" }],
  attribution: "Data by the test source.",
  fetch: { schedule: "weekly", minIntervalDays: 7, attempts: 1, timeoutSeconds: 5 },
  limits: {
    launches: { min: 3, maxRemoved: 1, maxAdded: 1, maxChanged: 2, maxMovedOver1Km: 1 },
    landings: { min: 0, maxRemoved: 1, maxAdded: 1, maxChanged: 1, maxMovedOver1Km: 1 },
    maxOtherChanged: 1,
    staleAfterDays: 20,
  },
};

/** The answer of ParaglidingEarth with the given sites. */
export function geoJson(sites) {
  const features = sites.map(({ id, latitude, longitude, ...properties }) => ({
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: [longitude, latitude] },
    properties,
  }));
  return JSON.stringify({ type: "FeatureCollection", features });
}

const COUNTS = { count: 1, added: 0, changed: 0, removed: 0 };
const FETCHED = { dataDate: "2026-01-02T03:04:05.678Z", recordCount: 1, launches: COUNTS, landings: COUNTS };
const OWN_SOURCE = {
  ...SOURCE,
  key: "own",
  since: "2026-12-28",
  grants: ["CC-BY-SA-4.0", "ODbL-1.0"].map((licence) => ({ licence, scope: "all" })),
  attributionShort: "© own",
  changes: "None.",
  fetch: { ...SOURCE.fetch, schedule: "paused" },
};

/** A repository with ParaglidingEarth and `own`; `files` are further files by their paths. */
export async function repository(t, files = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "launch-sites-own-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const licences = { "CC-BY-SA-3.0": {}, "CC-BY-SA-4.0": {}, "ODbL-1.0": {} };
  for (const id of Object.keys(licences)) licences[id] = { name: id, url: "https://example.org/" };
  const accepts = ["CC-BY-SA-3.0", "CC-BY-SA-4.0"];
  const all = {
    "sets.json": {
      licences,
      sources: [{ key: "pge", minLaunches: 1, minLandings: 0 }, { key: "own", minLaunches: 0, minLandings: 0 }],
      sets: [{ id: "all", title: "All", licence: "CC-BY-SA-4.0", accepts, minLaunches: 0, minLandings: 0 }],
    },
    "matching/decisions.json": [],
    "sources/paraglidingearth/source.json": { ...SOURCE, attributionShort: "© pge", changes: "None." },
    "sources/paraglidingearth/import.json": FETCHED,
    "sources/paraglidingearth/sites/at.json": [site("1", 47, 11)],
    "sources/own/source.json": OWN_SOURCE,
    ...files,
  };
  for (const [name, content] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), formatJson(content));
  }
  return root;
}

const boxesOf = (ticked) =>
  [...new Set([CONTACT_CONSENT, ORGANISATION_CONSENT, ticked ?? CONTACT_CONSENT])].map((text) => `- [${text === ticked ? "X" : " "}] ${text}`).join("\n");

/** The body that GitHub makes from the form. */
export function issueBody(values, consent = `- [X] ${CONSENT}`) {
  const textOf = ({ id, isBox }) => (isBox ? boxesOf(values[id]) : (values[id] ?? "_No response_"));
  const parts = FIELDS.map((field) => `### ${field.label}\n\n${textOf(field)}`);
  return [...parts, `### ${CONSENT_LABEL}\n\n${consent}`].join("\n\n");
}
