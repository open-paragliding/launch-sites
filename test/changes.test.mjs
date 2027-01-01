// The form as topics: what is changed one at a time and taken back.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { changedTopics, placeAfter, topicOfEntry, topicOfField, topicsFor, withoutTopic } from "../site/contribute/changes.js";
import { TRANSLATION } from "../site/contribute/form.js";

test("each field of the form belongs to one topic, and each topic has its place in the page", async () => {
  const html = await readFile(new URL("../site/contribute/index.html", import.meta.url), "utf8");
  const inPage = [...html.matchAll(/data-topic="([^"]+)"/gu)].flatMap(([, topics]) => topics.split(" "));
  assert.deepEqual(new Set(inPage), new Set([...topicsFor("launch"), TRANSLATION]));
  const ofAll = ["observed", "basis", "text-language"];
  const fields = html.slice(html.indexOf('<div id="fields"'), html.indexOf('id="empty-said"'));
  for (const [, id] of fields.matchAll(/<(?:input|select|textarea)[^>]* id="([^"]+)"/gu)) assert.ok(topicOfField(id) || ofAll.includes(id), id);
  assert.ok(!topicsFor("landing").includes("wind"));
});

test("an entry of a draft belongs to a topic", () => {
  assert.deepEqual(
    ["text altitude", "box surface grass", "parking 0", "wind N", "landing pge:landing-1", "landing 47.1, 11.2", "language place-description", "text observed"].map(topicOfEntry),
    ["altitude", "place-surface", "place-parking", "wind", "place-landings", "place-landings", "place-description", undefined],
  );
});

test("a topic is taken back without the others and without the date", () => {
  const changes = { "wind N": "good", "wind SW": "bad", "text altitude": "900", "text observed": "2026-05-01", "box amenities toilets": true };
  assert.deepEqual(withoutTopic(changes, "wind"), { "text altitude": "900", "text observed": "2026-05-01", "box amenities toilets": true });
  assert.deepEqual(withoutTopic(changes, "place-radio"), changes);
});

test("the place after a contribution has the new values and keeps what is not touched", () => {
  const site = { id: "a:1", kind: "launch", name: "Hill", lat: 47, lon: 11, altitude: 900, parking: [{ lat: 47, lon: 11 }], wind: { good: ["N"], possible: [], bad: [] } };
  const parking = { added: [{ lat: 47.01, lon: 11 }], removed: [] };
  const after = placeAfter(site, { altitude: 950, position: { lat: 47.2, lon: 11.2 }, parking }, ["a:2"]);
  assert.deepEqual([after.name, after.altitude, after.lat, after.landings, after.wind], ["Hill", 950, 47.2, [{ id: "a:2" }], site.wind]);
  assert.equal(after.parking.length, 2);
  assert.deepEqual(site.parking.length, 1, "the published place stays as it is");
});

test("what is changed the values say: another landing place with the same name is one", () => {
  // Two landing places at Pico da Cruz are called "Beach".
  assert.deepEqual([...changedTopics({ "change-type": "correct", "place-id": "pge:10055", "place-landings": "pge:landing-2", observed: "2026-05-01", basis: "x" })], ["place-landings"]);
  assert.deepEqual([...changedTopics({ "wind-good": "N", "wind-bad": "none", "removed-names": "x", "text-language": "en" })], ["wind", "other-name"]);
});
