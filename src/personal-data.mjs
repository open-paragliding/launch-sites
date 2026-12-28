// Removes contact data from free texts: phone numbers, e-mail addresses, and names of persons after a title or after
// "contacter" and "disait". Other names cannot be told from places by a pattern; an adapter lists the texts that hold one.

const PATTERNS = [
  [/[\p{L}\p{N}_.+-]+\s?(?:@|\(at\)|\[at\])\s?[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/giu, "[e-mail removed]"],
  // An international number, a national one of ten digits, and a short one after the word for telephone.
  [/(?<![\p{L}\p{N}.,])(?:\+|00)\s?[1-9]\d{0,2}(?:[\s.,\-/()]{0,3}\d){6,11}(?!\d)/gu, "[phone removed]"],
  [/(?<!\d|\d[.,])0[\s.]?[1-9](?:[\s.,\-/]{0,2}\d){8}(?!\d)/gu, "[phone removed]"],
  [
    /(?<=(?<!\p{L})(?:t[ée]l(?:[ée]phone)?|tlf|phone|number|mobile|cell?|call|ring|contact\w*)(?:[\s.:(]{1,3}|[^\d\n]{1,25}\s))\d(?:[\s-]?\d){6,11}(?!\s?\d|[.,]\d|\s?m)/giu,
    "[phone removed]",
  ],
  // North America; then numbers without a space, not those in an address of a page; then groups after a colon or bracket.
  [/(?<![\w.+-])(?:1[\s-])?\(?[2-9]\d{2}\)?[\s-]\d{3}[\s-]\d{4}(?![\w-])/gu, "[phone removed]"],
  [/(?<=[\s:(]|^)\d{10,11}(?![\w/])/gu, "[phone removed]"],
  [/(?<=[:(]\s?|\p{L} - )(?:\d{2,3}(?:\s\d{2,3}){3,4}|\d{3}\s\d{3}\s\d{3})(?!\s?[\d°'NSEWm]|[.,]\d)/gu, "[phone removed]"],
  [
    /(?<![\p{L}\p{N}.])(?:M\.|(?<=\p{Ll}\s)M|(?:[Mm]r|MR|[Mm]rs|[Mm]me|MME|[Mm]lle|MLLE|[Mm]onsieur|MONSIEUR|[Mm]adame|MADAME))\.?[^\S\r\n]+\p{Lu}[\p{L}'’-]+(?:[^\S\r\n]+\p{Lu}[\p{L}'’-]+)?/gu,
    "[name removed]",
  ],
  [/(?<=\bdisait\s)\p{Lu}[\p{Ll}-]+(?:\s\p{Lu}[\p{L}-]+)?/gu, "[name removed]"],
  // A first name and a surname in capitals, or both in capitals.
  [
    /(?<=\b(?:[Cc]ontacte|CONTACTE)[rzRZ]\s)(?!(?:LA|LE|LES|UN|UNE)\s)\p{Lu}(?:[\p{Ll}-]+|[\p{Lu}-]+)\s\p{Lu}{2}[\p{Lu}'’-]*(?!\p{Ll})/gu,
    "[name removed]",
  ],
];

/** Replaces until nothing is left: a replacement can uncover the next match. */
export function withoutPersonalData(text) {
  const result = PATTERNS.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), text);
  return result === text ? text : withoutPersonalData(result);
}

export function hasPersonalData(text) {
  return withoutPersonalData(text) !== text;
}
