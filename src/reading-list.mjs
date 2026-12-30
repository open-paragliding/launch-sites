// What a person should read after an import, for the description of its pull request: new and changed names and texts with
// words such as "closed", and the corrections that ended because the text they were read in has changed. It only points
// there: the words set no `status`, and the list holds nothing up.

import { withoutHiddenPersonalData } from "../site/contribute/personal-data.js";
import { TEXT_NAMES } from "./model.mjs";

const MAX_LISTED = 50;
/** Signs of the text on each side of the word. */
const CONTEXT = 60;

/** The begin of the words, so that their other forms are found too; "ferme" without an accent is a farm. */
const WORDS = [
  ...["closed", "closure", "forbidden", "prohibit", "(?:no longer|not) (?:allowed|permitted)", "fermé", "interdit"],
  ...["gesperrt", "geschlossen", "verboten", "chius[oaie]", "vietat", "cerrad[oa]", "prohibid", "fechad[oa]", "proibid"],
];
const WORD = new RegExp(String.raw`(?<!\p{L})(?:${WORDS.join("|")})`, "iu");

/** The name and the texts as `[field, text]`. */
const textsOf = (site) => [
  ...(site?.name === undefined ? [] : [["name", site.name]]),
  ...TEXT_NAMES.flatMap((name) => (site?.texts?.[name] ?? []).map(({ text }) => [name, text])),
];

/** A short piece of the text around the first of the words, on one line and without contacts; undefined without a word. */
function pieceOf(text) {
  // In this order: joined white space can make a contact visible, and one that is cut is not found.
  const plain = withoutHiddenPersonalData(text.normalize("NFC").replace(/\s+/gu, " ")).replaceAll("`", "'");
  const found = WORD.exec(plain);
  if (!found) return undefined;
  const [start, end] = [Math.max(0, found.index - CONTEXT), found.index + found[0].length + CONTEXT];
  return `${start > 0 ? "…" : ""}${plain.slice(start, end)}${end < plain.length ? "…" : ""}`;
}

/** An address with other signs could end the link and mention somebody, so it is left out. src/check-data.mjs checks the ids. */
const PLAIN_ADDRESS = /^https?:\/\/[\w.-]+(?:[/?#][\w./?=&#%+~:-]*)?$/u;

function linkOf({ id, links }) {
  const url = links?.[0]?.url ?? "";
  return PLAIN_ADDRESS.test(url) ? `[${id}](${url})` : id;
}

function section(title, lines) {
  if (lines.length === 0) return "";
  const more = lines.length > MAX_LISTED ? [`- and ${lines.length - MAX_LISTED} more`] : [];
  return `\n**${title}**\n\n${[...lines.slice(0, MAX_LISTED), ...more].join("\n")}\n`;
}

/** Markdown; empty when there is nothing to read. `before` and `after` are `{ launches, landings }`, `fallen` corrections. */
export function readingList(before, after, fallen) {
  const mapOf = ({ launches, landings }) => new Map([...launches, ...landings].map((site) => [site.id, site]));
  const [old, current] = [mapOf(before), mapOf(after)];
  const lines = [...current.values()].flatMap((site) => {
    const known = textsOf(old.get(site.id)).map(String);
    const pieces = textsOf(site).filter((entry) => !known.includes(String(entry))).map(([field, text]) => [field, pieceOf(text)]);
    return pieces.filter(([, piece]) => piece).map(([field, piece]) => `- ${linkOf(site)} ${field}: \`${piece}\``);
  });
  const marks = fallen.map(({ id, field, value }) => `- ${linkOf(current.get(id))} ${field}: ${[value].flat().join(", ")}`);
  return (
    section("New or changed texts that may say that a place is closed. Read them:", lines) +
    section("Marks that no longer count, because the text they were read in has changed. Read it again:", marks)
  );
}
