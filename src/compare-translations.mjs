// Finds translations whose numbers differ from the original: one is lost, added or changed, or keeps the signs of the
// other language. "1,800 km" is 1.8 km in most of Europe and 1800 km in English, and "400.000 V" is the other way round. It is
// a list for people to read: a hit can be right.
//
// Wind directions are not compared: in the French texts nearly all hits were false, such as the word "NE" or the map "3330 O".

import { isSameLanguage } from "../site/contribute/form.js";

/** Links, and coordinates with their degrees: their signs are no signs of a number. */
const SKIPPED = /https?:\S+|www\.\S+|\S+\.html?\b|\d+\s*°\s*\d+[\d\s.,'’′"”″\\]*/giu;
/** Also numbers in groups such as "1 950" and "1,950,000", and names such as "D2.1". */
const NUMBER = /(?<!\d[.,]?)\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?![\d.,]*\d)|\d+(?:[.,]\d+)*/gu;
const PLAIN_NUMBER = /\d+(?:[.,]\d+)*/gu;
/** What makes a number with a sign a quantity. Without it "2,1" can be two numbers and "143,9875" a frequency. */
const UNIT = /^\s?(?:k?ms?|mts?|msnm|slm|kilom[eè]tres?|m[eè]tres?|metros|metri|k?v|volts?|ha|kg|km\/h|h|ft|feet|nm|%|€)(?![\p{L}\d])/iu;
/** More than one sign, but for thousands: a telephone number, a list or a version. */
const SIMPLE = /^\d+(?:[.,]\d+)?$|^\d{1,3}(?:[., \u00A0\u202F]\d{3})+(?:[.,]\d+)?$/u;
const RATIO = /(?:ratio|finesse)[^\d.;]{0,60}$/iu;

/** The value of a number, by the signs of English or of the other languages. Undefined when it is not written that way. */
function valueOf(number, isEnglish) {
  const [thousands, decimal] = isEnglish ? [",", "."] : [".", ","];
  const digits = number.replace(/[ \u00A0\u202F]/gu, "");
  if (new RegExp(`^\\d{1,3}(?:[${thousands}]\\d{3})+(?:[${decimal}]\\d+)?$`, "u").test(digits)) return Number(digits.replaceAll(thousands, "").replace(decimal, "."));
  // A decimal point is common in the other languages too, a decimal comma is wrong in English.
  if (/^\d+(?:\.\d+)?$/u.test(digits) || (!isEnglish && /^\d+,\d+$/u.test(digits))) return Number(digits.replace(",", "."));
  return undefined;
}

/** The numbers of a text as `{ number, value, isQuantity }`. */
function numbersOf(text, isEnglish, pattern) {
  const plain = text.replace(SKIPPED, (skipped) => " ".repeat(skipped.length));
  return [...plain.matchAll(pattern)].map(({ 0: number, index }) => {
    const [before, after] = [plain.slice(Math.max(0, index - 80), index), plain.slice(index + number.length, index + number.length + 20)];
    // Nobody writes three zeros behind a decimal sign; "1/25.000" is the scale of a map.
    const isRound = /^\d{1,3}(?:[.,]000)+$/u.test(number) && !/1\s?[/:]\s?$/u.test(before);
    return { number, value: valueOf(number, isEnglish), isQuantity: SIMPLE.test(number) && (UNIT.test(after) || RATIO.test(before) || isRound) };
  });
}

/** The numbers of `ones` that have no partner in `others`. */
function withoutPartner(ones, others) {
  const rest = [...others];
  return ones.filter((one) => {
    const index = rest.findIndex((other) => (one.value !== undefined && one.value === other.value) || (one.number === other.number && !one.isQuantity && !other.isQuantity));
    if (index >= 0) rest.splice(index, 1);
    return index < 0;
  });
}

/**
 * The numbers of an original and its translation that do not fit, as `{ lost, added }`; empty lists when all is right. `from` and
 * `into` are their languages: only whether one is English counts.
 */
export function numberDifferences(original, translation, { from = "und", into = "en" } = {}) {
  const [isFromEnglish, isIntoEnglish] = [from, into].map((lang) => isSameLanguage(lang, "en"));
  // "D 12 500 m" has two numbers and "1 950 m" one: either reading may fit.
  const [grouped, single] = [NUMBER, PLAIN_NUMBER].map((pattern) => {
    const [before, after] = [numbersOf(original, isFromEnglish, pattern), numbersOf(translation, isIntoEnglish, pattern)];
    return { lost: withoutPartner(before, after).map(({ number }) => number), added: withoutPartner(after, before).map(({ number }) => number) };
  });
  const count = ({ lost, added }) => lost.length + added.length;
  return count(single) < count(grouped) ? single : grouped;
}
