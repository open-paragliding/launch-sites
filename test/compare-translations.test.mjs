// The numbers of the translations against those of their originals.

import assert from "node:assert/strict";
import { test } from "node:test";

import { numberDifferences } from "../src/compare-translations.mjs";
import { idInLanguage } from "../src/text-files.mjs";
import { comparedTranslations } from "../src/update-translations.mjs";
import { repository } from "./sites.mjs";

const isListed = (original, translation) => {
  const { lost, added } = numberDifferences(original, translation);
  return lost.length + added.length > 0;
};

test("numbers with another value, or with the signs of the other language, are found", () => {
  for (const [original, translation] of [
    ["à environ 1,800 kilomètre", "about 1,800 kilometre"],
    ["Ligne 400.000 V", "400.000 V power line"],
    ["Ligne 400.000V", "400.000V power line"],
    ["(~1.950m )", "(~1.950m )"],
    ["500.000 IGN OACI", "500.000 IGN OACI"],
    ["pendant 1,5 km", "for 1,5 km"],
    ["a 1.500 mts", "at 1.500 mts"],
    ["1.200 msnm, 1.300 slm, 1.400 metri, 1.500 metros", "1.200 msnm, 1.300 slm, 1.400 metri, 1.500 metros"],
    ["finesse de 6,5", "glide ratio of 6,5"],
    ["la finesse pour passer\nest de 5,5", "the glide ratio to clear it\nis 5,5"],
    ["à 300 m du déco", "200 m from launch"],
    ["2 voiles, 15 km/h", "15 km/h"],
    ["vent fort", "wind over 25 km/h"],
  ]) assert.ok(isListed(original, translation), translation);
});

test("the same value in English signs is no difference, nor is a number that is no quantity", () => {
  for (const [original, translation] of [
    ["1,800 kilomètre", "1.8 kilometres"],
    ["400.000 V, 1.950 m, 1,5 km, 2.5 km", "400,000 V, 1,950 m, 1.5 km, 2.5 km"],
    ["1 950 m", "1,950 m"],
    ["D 12 500 m", "500 m on the D 12"],
    ["N43°19'27,67\" / E 5°33'31.93\"", "N43°19'27,67\" / E 5°33'31.93\""],
    ["-21.097186, 55.249124", "-21.097186, 55.249124"],
    ["Tél. 03.83.52.64.46 ou 04,71,49,50,09 ou 08 00 24 54 66", "Phone 03.83.52.64.46 or 04,71,49,50,09 or 08 00 24 54 66"],
    ["03.83.52.72.72 h24", "03.83.52.72.72 h24"],
    ["143,9875 MHz, 123,50 Mhz", "143,9875 MHz, 123.50 Mhz"],
    ["du 01/09/2026 au 15.11.2026", "from 01/09/2026 to 15.11.2026"],
    ["carte 1/25.000, 1:50.000", "map 1/25.000, 1:50.000"],
    ["https://example.org/2,5km,140-.html", "https://example.org/2,5km"],
    ["avant 14h30, TMA 2,1", "before 14h30, TMA 2,1"],
  ]) assert.deepEqual(numberDifferences(original, translation), { lost: [], added: [] }, translation);
});

test("the signs in numbers are those of the two languages", () => {
  const intoGerman = (original, translation, from) => numberDifferences(original, translation, { from, into: "de" });
  assert.deepEqual(intoGerman("At 1,800 m, 2.5 km away", "Auf 1.800 m, 2,5 km entfernt", "en"), { lost: [], added: [] });
  assert.deepEqual(intoGerman("à 1,5 km", "1,5 km entfernt", "fr"), { lost: [], added: [] });
  assert.notDeepEqual(intoGerman("At 1,800 m", "Auf 1,8 m", "en"), { lost: [], added: [] });
});

test("the script compares what is stored, or a list that is not added yet", async (t) => {
  const idIn = (text) => idInLanguage({ lang: "fr", text });
  const [far, near, same] = ["à 1,5 km", "à 300 m du déco", "Parking 2,5 km"];
  const texts = { rules: [{ source: "own", lang: "fr", text: far }], access: [near, same].map((text) => ({ source: "own", lang: "fr", text })) };
  const root = await repository(t, {
    "sources/own/sites/12.json": [{ id: "12", place: "launch", lat: 48, lon: 12, observed: "2026-08-15", texts, issue: 12 }],
    "translations/en/own.json": Object.fromEntries([[idIn(far), "1,5 km away"], [idIn(near), "300 m away"], [idIn(same), same]].sort()),
  });
  // The third one came back from the machine as it was, so it is not published.
  assert.deepEqual(await comparedTranslations(root, "en"), [{ id: idIn(far), lost: ["1,5"], added: ["1,5"], original: far, translation: "1,5 km away" }]);
  const list = [{ id: idIn(far), text: "1.5 km away" }, { id: idIn(near), text: "30 m away" }, { id: "0".repeat(16), text: "9" }];
  assert.deepEqual((await comparedTranslations(root, "en", list)).map(({ id }) => id), [idIn(near)]);
});
