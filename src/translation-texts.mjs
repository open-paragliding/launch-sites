// What a translation may hold, see src/translations.mjs. The messages do not repeat it: it can hold a contact.

import { contactsOfOriginal, fieldsWithContact } from "../site/contribute/personal-data.js";
import { isPlain } from "./clean.mjs";
import { cleanText } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";

/** Any tag, also those that no source has: "<15 km/h" is none. */
const TAG = /<[a-z/!]/iu;
/** Control characters but the end of a line and the tab, private ones, and the one for a letter that was lost. */
const BAD_SIGN = /(?![\n\t])\p{Cc}|\p{Co}|\uFFFD/u;

/** Checks a translation as the texts of the sources are checked. */
export function translationTextErrors(text) {
  if (typeof text !== "string" || cleanText(text) === undefined) return ["is empty or no text"];
  const errors = [];
  if (cleanText(text) !== text) errors.push("has white space around it or other line ends");
  if (!isPlain(text) || TAG.test(text)) errors.push("has markup");
  if (BAD_SIGN.test(text)) errors.push("has signs that cannot be shown");
  if (fieldsWithContact([{ field: "text", text }], isOfOrganisation).length > 0) errors.push("has contact data");
  return errors;
}

/** Whether a translation has a contact that its original does not have: it would be that of somebody else. */
export const hasOtherContact = (text, original) => fieldsWithContact([{ field: "text", text }], contactsOfOriginal(original)).length > 0;

// The rest is only for the files that other people send, see src/contributed.mjs.

/**
 * Signs that nobody sees, that turn the order of the letters around, or that are half of one. Persian, Indian languages and emoji
 * need the ones that are left out.
 */
const HIDDEN = /(?![\u200C\u200D\uFE0E\uFE0F])\p{Default_Ignorable_Code_Point}|\p{Surrogate}/u;
// The counts have limits, so the time grows only with the length of the text.
const ADDRESS = "[a-zA-Z][a-zA-Z\\d+.-]{0,30}:\\/\\/[^\\s<>\"]+|[wW]{3}\\.[^\\s<>\"]+";
/** A bare host: one or more names with `end` behind them. */
const hostWith = (name, end) => `(?<![\\p{L}\\d-])${name}(?:\\.[\\p{L}\\d-]+){0,8}\\.${end}(?![\\p{L}\\d-])(?:[/:?#][^\\s<>"]*)?`;
const NAME = "[\\p{L}\\d-]";
/** “bzw.nach” only lacks a space. */
const NO_SHORT_WORD = "(?!(?:bzw|etc|evtl|ggf|inkl|usw)\\.\\p{Ll}+(?!\\.?[\\p{L}\\d-]|[/:?#]))";
/** What certainly is a link. The originals often lack the space behind a full stop: “bois.le” is not lost in a translation. */
const SURE = `${ADDRESS}|${hostWith(`${NAME}+`, "(?:com|net|org|info|eu|io|at|be|br|ch|cz|de|es|fr|it|jp|nl|no|pl|pt|si|uk)")}`;
const SURE_LINK = new RegExp(SURE, "gu");
/** What could be one, with any ending. “z.B.”, “ü.NN” and “Mt.Howard” are none. */
const LINK = new RegExp([
  ADDRESS,
  hostWith(`${NO_SHORT_WORD}${NAME}+`, "(?:\\p{Ll}{2,}|[xX][nN]--[a-zA-Z\\d-]+|C[oO][mM]|N[eE][tT]|O[rR][gG]|I[nN][fF][oO])"),
  hostWith(`${NAME}{2,}`, "\\p{Lu}{2,}"),
  hostWith(`${NAME}{4,}`, "\\p{Lu}\\p{Ll}+"),
  SURE,
].join("|"), "gu");
/** The links as a browser reads them: other forms of a letter or of the dot are the same. */
const linksOf = (text, pattern = LINK) =>
  (text.normalize("NFKC").replaceAll("\u3002", ".").match(pattern) ?? []).map((link) => link.replace(/[^\p{L}\d]+$/u, "").toLowerCase());
export const hasSureLink = (text) => linksOf(text, SURE_LINK).length > 0;

/** The links of a text that none of the others has. */
export const newLinks = (text, others) => [...new Set(linksOf(text))].filter((link) => !others.some((other) => linksOf(other).includes(link)));
function hasOtherLinks(text, original) {
  const isWithout = (ones, others) => ones.some((link) => !others.includes(link));
  return isWithout(linksOf(text), linksOf(original)) || isWithout(linksOf(original, SURE_LINK), linksOf(text, SURE_LINK));
}

/** What is wrong with a translation of somebody else. Without the original, whose text can be gone, less can be told. */
export function contributedTextErrors(text, original) {
  if (original !== undefined && text?.length > 3 * original.length + 200) return ["is much longer than its original"];
  const errors = translationTextErrors(text);
  if (typeof text === "string" && HIDDEN.test(text)) errors.push("has hidden signs");
  if (errors.length > 0 || original === undefined) return errors;
  if (hasOtherContact(text, original)) errors.push("has a contact that its original does not have");
  if (hasOtherLinks(text, original)) errors.push("has other links than its original, or no space behind a full stop");
  return errors;
}
