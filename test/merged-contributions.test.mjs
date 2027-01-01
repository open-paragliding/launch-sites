import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { mergedContributions } from "../src/build-site.mjs";
import { contributionLine, mergedIn } from "../src/merged-contributions.mjs";

const lineOf = (issue, contributor, action = "add", kind = "launch") => contributionLine({ issue, contributor, action, kind });

test("the merged contributions are those in the history of the branch, however they were merged", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "launch-sites-merged-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(mergedContributions(dir), undefined, "without a repository nobody knows");
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgSign=false", ...args], { cwd: dir, stdio: "ignore" });
  const commit = (...texts) => git("commit", "--allow-empty", ...texts.flatMap((text) => ["-m", text]));
  git("init", "--initial-branch=master");
  commit("Start");
  assert.deepEqual(mergedContributions(dir), {});

  // A merge commit, with the message of GitHub.
  git("switch", "--create", "contribution/12");
  commit("Add a launch from issue 12", lineOf(12, 3));
  git("switch", "master");
  git("merge", "--no-ff", "-m", "Merge pull request #13 from contribution/12", "contribution/12");
  // A squash with another title, and one of several commits.
  commit("A fine new hill (#15)", lineOf(14, 3, "correct", "landing"));
  commit("Remove a launch (#17)", `* Remove a launch that is gone, from issue 16\n\n${lineOf(16, 20, "gone")}\n\n* Correct the date`);
  // From the form on GitHub, and a later correction of the same place.
  commit("Add a launch from issue 18 (#19)");
  commit("Correct a launch from issue 21 (#22)", lineOf(21, 4, "correct"));
  // Still open, or closed without a merge.
  git("switch", "--create", "contribution/30");
  commit("Add a launch from issue 30", lineOf(30, 3));
  git("switch", "master");

  assert.deepEqual(mergedContributions(dir), {
    3: [{ issue: 14, action: "correct", kind: "landing" }, { issue: 12, action: "add", kind: "launch" }],
    4: [{ issue: 21, action: "correct", kind: "launch" }],
    20: [{ issue: 16, action: "gone", kind: "launch" }],
  });

  git("clone", "--depth", "1", `file://${dir}`, path.join(dir, "shallow"));
  assert.equal(mergedContributions(path.join(dir, "shallow")), undefined, "a part of the history is no answer");
});

test("an issue counts once, with its newest line, and only a whole line counts", () => {
  assert.deepEqual(mergedIn([lineOf(12, 5), lineOf(12, 3)].join("\n\n")), { 5: [{ issue: 12, action: "add", kind: "launch" }] });
  assert.deepEqual(mergedIn(`${lineOf(12, 3)}\r\n`), { 3: [{ issue: 12, action: "add", kind: "launch" }] });
  for (const text of [`See ${lineOf(12, 3)}`, `${lineOf(12, 3)} again`, lineOf(12, 0), lineOf(12, 3, "move")]) assert.deepEqual(mergedIn(text), {});
  assert.ok(lineOf(1_000_000, 1_000_000, "correct", "landing").length <= 72);
});
