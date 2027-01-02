// Deletes the earlier versions of the site on Cloudflare Pages. Each publication stays there under an address of its own.
//
// Usage: node src/old-versions.mjs [delete]     without "delete" it only counts them
// The account and the token are in CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.

import process from "node:process";
import { pathToFileURL } from "node:url";

const PROJECT_URL = (account) => `https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/openlaunches`;
const SITE = "https://openlaunches.org";
/** Names the commit that a version is built from. */
const MANIFEST = "/v2/combined-by-sa/manifest.json";
const PAGE_SIZE = 25;
const TIMEOUT_MS = 30_000;

/**
 * Returns the number of earlier versions, and how many of them were deleted and could not be. Deletes nothing when it is not certain
 * which version the site shows.
 */
export async function oldVersions({ account, token, isDeleting = false, fetch = globalThis.fetch }) {
  const get = async (url, options) => {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw Object.assign(new Error(`${options?.method ?? "GET"}: HTTP ${response.status}`), { status: response.status });
    return response;
  };
  const api = async (path, method = "GET") =>
    (await get(PROJECT_URL(account) + path, { method, headers: { Authorization: `Bearer ${token}` } })).json();
  const commitOf = async (address) => (await (await get(address + MANIFEST, { cache: "no-store" })).json()).sourceCommit;

  const live = (await api("")).result.canonical_deployment;
  if (!live?.id || !live.url) throw new Error("Cloudflare does not say which version is live");
  const [own, shown] = await Promise.all([commitOf(live.url), commitOf(SITE)]);
  if (!own || own !== shown) throw new Error("The site does not show the version that Cloudflare calls live");

  // The whole list first: each deletion moves the pages.
  const ids = new Set();
  for (let page = 1, pages = 1; page <= pages; page += 1) {
    const { result, result_info: info } = await api(`/deployments?page=${page}&per_page=${PAGE_SIZE}`);
    for (const { id } of result) ids.add(id);
    if (!Number.isInteger(info?.total_pages)) throw new Error("Cloudflare does not say how long the list is");
    pages = info.total_pages;
  }
  if (!ids.delete(live.id)) throw new Error("The live version is not in the list");

  const counts = { old: ids.size, deleted: 0, failed: 0 };
  for (const id of isDeleting ? ids : []) {
    try {
      await api(`/deployments/${id}?force=true`, "DELETE");
      counts.deleted += 1;
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
      counts.failed += 1;
    }
  }
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
  const { old, deleted, failed } = await oldVersions({ account, token, isDeleting: process.argv[2] === "delete" });
  console.log(`${old} earlier versions, ${deleted} deleted, ${failed} could not be deleted`);
  if (failed > 0) process.exitCode = 1;
}
