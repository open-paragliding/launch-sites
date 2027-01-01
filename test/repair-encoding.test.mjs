import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { repairText, repairTexts } from "../src/repair-encoding.mjs";
import { readSiteFiles, SOURCES_DIR } from "../src/source.mjs";

const cases = JSON.parse(await readFile(new URL("fixtures/encoding-repair-cases.json", import.meta.url), "utf8"));

for (const { why, texts } of cases.broken) {
  test(`a broken text is repaired: ${why}`, () => {
    for (const { broken, repaired } of texts) assert.equal(repairText(broken), repaired);
  });
}

test("a sound text stays as it is, also what a repair gave", () => {
  const repaired = cases.broken.flatMap(({ texts }) => texts.map((text) => text.repaired));
  for (const text of [...cases.sound, ...repaired]) assert.equal(repairText(text), text);
});

test("a capital before a letter of Windows-1252 stays in every word", () => {
  for (let code = 0xc0; code < 0xe0; code += 1) {
    for (const letter of "ŠŽŒŸšžœƒ") {
      const pair = String.fromCharCode(code) + letter;
      for (const text of [`KA${pair}NA`, `KA${pair}`, `KA${pair} 500 m`]) assert.equal(repairText(text), text);
      // No word begins with "Ã".
      if (pair[0] !== "Ã") assert.equal(repairText(`${pair}NA`), `${pair}NA`);
    }
  }
});

test("the stored names stay as they are, also in capitals", async () => {
  const files = await readSiteFiles(path.join(SOURCES_DIR, "paraglidingearth"));
  const sites = [...files.values()].flatMap((text) => JSON.parse(text));
  for (const { name } of sites) for (const text of [name, name.toUpperCase()]) assert.equal(repairText(text), text);
});

test("only texts change in a nested value", () => {
  const value = { name: "Ã–tz", count: 2, none: null, landing: { list: ["Ã–tz", "Ötz"] } };
  assert.deepEqual(repairTexts(value), { name: "Ötz", count: 2, none: null, landing: { list: ["Ötz", "Ötz"] } });
});
