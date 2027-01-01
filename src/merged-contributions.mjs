// Which contributions of each contributor are in the database, read from the history of Git. The pull request of a contribution
// from the queue has a line for it in its commit and in its description:
//
//   Contribution: issue 12, contributor 3, add launch
//
// The line comes into the history with the merge, and what changes the data later does not change it. An issue that somebody has
// opened with their own GitHub account has no number of a contributor, and no line.

import { ACTIONS, KINDS } from "../site/contribute/form.js";

/** The file of the site with them, for the page only: no part of the format. */
export const MERGED_FILE = "contribute/merged.json";
/** What `git log` gets for the messages with such a line, the newest first. */
export const LOG = ["log", "--no-show-signature", "--format=%B", "--basic-regexp", "--grep=^Contribution: issue "];

// GitHub breaks the lines of a squashed commit after 72 letters; this one stays shorter.
export const contributionLine = ({ issue, contributor, action, kind }) => `Contribution: issue ${issue}, contributor ${contributor}, ${action} ${kind}`;
const LINE = new RegExp(`^Contribution: issue ([1-9]\\d*), contributor ([1-9]\\d*), (${Object.keys(ACTIONS).join("|")}) (${Object.keys(KINDS).join("|")})\\s*$`, "gmu");

/**
 * The contributions in the messages of the commits, by the number of the contributor, as `{ issue, action, kind }` with the newest
 * issue first. Each issue counts once. With several lines for one the newest counts, so a later commit can correct it.
 */
export function mergedIn(messages) {
  const issues = new Map();
  for (const [, issue, contributor, action, kind] of messages.matchAll(LINE)) {
    if (!issues.has(issue)) issues.set(issue, { contributor, issue: Number(issue), action, kind });
  }
  const merged = {};
  for (const { contributor, ...rest } of [...issues.values()].sort((a, b) => b.issue - a.issue)) (merged[contributor] ??= []).push(rest);
  return merged;
}
