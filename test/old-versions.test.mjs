import assert from "node:assert/strict";
import test from "node:test";

import { oldVersions } from "../src/old-versions.mjs";

/** Cloudflare with 30 versions, v0 is live; `deleted` gets the ids that are deleted. */
function cloudflare({ live = { id: "v0", url: "https://v0.example.org" }, shown = "a", failing = {}, ids = Array.from({ length: 30 }, (_, index) => `v${index}`) } = {}) {
  const deleted = [];
  const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const fetch = async (address, { method = "GET" } = {}) => {
    const url = new URL(address);
    if (url.hostname === "v0.example.org") return answer({ sourceCommit: "a" });
    if (url.hostname === "openlaunches.org") return answer({ sourceCommit: shown });
    if (method === "DELETE") {
      const id = url.pathname.split("/").at(-1);
      if (failing[id]) return answer({}, failing[id]);
      deleted.push(id);
      return answer({});
    }
    if (!url.pathname.endsWith("/deployments")) return answer({ result: { canonical_deployment: live } });
    const page = Number(url.searchParams.get("page"));
    const size = Number(url.searchParams.get("per_page"));
    return answer({ result: ids.slice((page - 1) * size, page * size).map((id) => ({ id })), result_info: { total_pages: Math.ceil(ids.length / size) } });
  };
  return { deleted, run: (isDeleting) => oldVersions({ account: "x", token: "y", isDeleting, fetch }) };
}

test("counts the earlier versions on all pages and deletes none without being told to", async () => {
  const { deleted, run } = cloudflare();
  assert.deepEqual(await run(false), { old: 29, deleted: 0, failed: 0 });
  assert.deepEqual(deleted, []);
});

test("deletes all versions but the live one, and goes on after one that stays", async () => {
  const { deleted, run } = cloudflare({ failing: { v3: 400 } });
  assert.deepEqual(await run(true), { old: 29, deleted: 28, failed: 1 });
  assert.equal(deleted.includes("v0"), false);
});

test("deletes nothing when it is not certain which version is live", async () => {
  for (const state of [{ live: null }, { shown: "b" }, { ids: ["v1", "v2"] }]) {
    const { deleted, run } = cloudflare(state);
    await assert.rejects(run(true));
    assert.deepEqual(deleted, []);
  }
});

test("stops at a token without the right to delete", async () => {
  const { deleted, run } = cloudflare({ failing: { v1: 403 } });
  await assert.rejects(run(true), /403/);
  assert.deepEqual(deleted, []);
});
