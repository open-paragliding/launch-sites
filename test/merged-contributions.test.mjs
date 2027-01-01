import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { checkContributions, contributionFile, readMerged } from "../src/merged-contributions.mjs";

async function repository(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "launch-sites-merged-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function write(root, files) {
  await mkdir(path.join(root, "contributions"), { recursive: true });
  for (const [file, text] of files) await writeFile(path.join(root, file), text);
}

test("the merged contributions are those with a file, by the number of the contributor", async (t) => {
  const root = await repository(t);
  assert.deepEqual([await readMerged(root), await checkContributions(root)], [{}, []], "before the first one there is no folder");
  await write(root, [
    ...contributionFile({ issue: 9, contributor: 3, action: "add", kind: "launch" }),
    ...contributionFile({ issue: 14, contributor: 3, action: "correct", kind: "landing" }),
    ...contributionFile({ issue: 100, contributor: 20, action: "gone", kind: "launch" }),
  ]);
  assert.deepEqual(await checkContributions(root), []);
  assert.deepEqual(await readMerged(root), {
    3: [{ issue: 14, action: "correct", kind: "landing" }, { issue: 9, action: "add", kind: "launch" }],
    20: [{ issue: 100, action: "gone", kind: "launch" }],
  });
});

test("the check refuses every other file in the folder", async (t) => {
  const errorsOf = async (name, text) => {
    const root = await repository(t);
    await write(root, [[`contributions/${name}`, text]]);
    return (await checkContributions(root)).join();
  };
  const good = '{\n  "contributor": 3,\n  "action": "add",\n  "kind": "launch"\n}\n';
  assert.equal(await errorsOf("12.json", good), "");
  for (const name of ["012.json", "0.json", "12-1.json", "somebody.json", "12.txt"]) assert.equal(await errorsOf(name, good), "entry 1 is no file called <issue>.json");
  for (const [from, to] of [["3", "0"], ["3", '"3"'], ["3", "1.5"], ["add", "move"], ["launch", "hill"], ["launch", 'launch",\n  "name": "Anna']]) {
    assert.match(await errorsOf("12.json", good.replace(from, to)), /^12\.json must have a valid contributor, action, kind/u);
  }
  assert.match(await errorsOf("12.json", "null\n"), /must have/u);
  assert.match(await errorsOf("12.json", "{"), /not valid JSON/u);
  assert.match(await errorsOf("12.json", good.trim()), /canonical formatting/u);
  // Of a field that is there twice only the last one is read.
  assert.match(await errorsOf("12.json", good.replace("{", '{\n  "contributor": 4,')), /canonical formatting/u);

  const root = await repository(t);
  await write(root, [["12.json", good]]);
  await symlink("../12.json", path.join(root, "contributions/12.json"));
  assert.match((await checkContributions(root)).join(), /is no file/u);
});
