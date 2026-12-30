// Removes contact data from free texts: phone numbers, e-mail addresses, messenger contacts, and names of persons after
// a title or after "contacter" and "disait". Other names cannot be told from places by a pattern; an adapter lists the
// texts that hold one.

import { labelOf, plainText, TEXT_FIELDS } from "./form.js";

const NAME_NOTE = "[name removed]";

const PATTERNS = [
  // It starts only where a word does, else a long word would be read once more from each of its letters.
  [/(?<![\p{L}\p{N}_.+-])[\p{L}\p{N}_.+-]+\s?(?:@|\(at\)|\[at\])\s?[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/giu, "[e-mail removed]"],
  // An address without its ending, not in an address of a page.
  [/(?<![\w./+-])\p{L}[\w.+-]*@\p{L}[\p{L}-]{2,}(?![\w./])/gu, "[e-mail removed]"],
  // An international number, a national one of ten digits, and a short one after the word for telephone.
  // The international one can have the zero of the national one in brackets, and stand right after "Tel.".
  [/(?<![\p{L}\p{N},]|(?<!\p{L})\.)(?:\+|00)\s?[1-9]\d{0,2}[\s.\-/)]{0,3}\(\s?0\s?\)(?:[\s.,\-/()]{0,3}\d){6,11}(?!\d)/gu, "[phone removed]"],
  [/(?<![\p{L}\p{N},]|(?<!\p{L})\.)(?:\+|00)\s?[1-9]\d{0,2}(?:[\s.,\-/()]{0,3}\d){6,11}(?!\d)/gu, "[phone removed]"],
  [/(?<!\d|\d[.,])0[\s.]?[1-9](?:[\s.,\-/]{0,2}\d){8}(?!\d)/gu, "[phone removed]"],
  [
    /(?<=(?<!\p{L})(?:t[ée]l(?:[ée]phone)?|tlf|phone|number|mobile|cell?|call|ring|contact\w*)(?:[\s.:(]{1,3}|[^\d\n]{1,25}\s))\d(?:[\s-]?\d){6,11}(?!\s?\d|[.,]\d|\s?m)/giu,
    "[phone removed]",
  ],
  // Right after the word for telephone any grouping counts; after a control tower or "number:" a number without a space.
  [
    /(?<=(?<!\p{L})(?:t[ée]l(?:[ée]phone)?|phone|fax|mobile)[\s.:(]{1,3})\d(?:[\s./-]{0,3}\d){5,11}(?!\d)/giu,
    "[phone removed]",
  ],
  [/(?<=(?:number|tower|tour de contr[ôo]le)[^\d\n]{0,14}[:(]\s?)\d{6,9}(?![\d.,])/giu, "[phone removed]"],
  // An area code of five digits; New Zealand, Greece and Colombia; Iran; nine digits in brackets.
  [/(?<![\p{N}.,])0\d{4}\s\d{2}\s?\d{2}\s?\d{2}(?!\s?\d|[.,]\d)/gu, "[phone removed]"],
  [/(?<![\p{N}.,])(?:0[2-9]\s\d{7}|2\d{4}\s\d{5}|3\d{2}\s\d{7})(?!\d|[.,]\d|\s?m)/gu, "[phone removed]"],
  [/(?<![\p{N}.,=/_-])0\d{10}(?!\d)/gu, "[phone removed]"],
  [/(?<=\()0\d{8}(?=[\s)])/gu, "[phone removed]"],
  // North America, also right after a word or with dots; then numbers without a space, not those in an address of a page;
  // then groups after a colon or bracket.
  [/(?<![\w.+-])(?:1[\s-])?\(?[2-9]\d{2}\)?[\s-]\d{3}[\s-]\d{4}(?![\w-])/gu, "[phone removed]"],
  [/(?<=\p{L})(?:1-)?[2-9]\d{2}-\d{3}-\d{4}(?![\w-])/gu, "[phone removed]"],
  [/(?<![\w.,+-])(?:[2-9]\d{2}\.\d{3}\.\d{4}|1\s[2-9]\d{2}\s\d{7})(?!\d|\.\d)/gu, "[phone removed]"],
  [/(?<=[\s:(]|^)\d{10,11}(?![\w/])/gu, "[phone removed]"],
  [/(?<=[:(]\s?|\p{L} - )(?:\d{2,3}(?:\s\d{2,3}){3,4}|\d{3}\s\d{3}\s\d{3})(?!\s?[\d°'NSEWm]|[.,]\d)/gu, "[phone removed]"],
  // Messengers: invitations, and a name with a digit or underscore, or a number, after the name of the service.
  [/https?:\/\/(?:t\.me|wa\.me|chat\.whatsapp\.com)\/[^\s"<>)]+/giu, "[contact removed]"],
  [
    /(?<=(?<!\p{L})(?:QQ|we-?chat|whats\s?app|telegram|viber|skype|instagram)\s?:\s?)(?!https?:|www\.)(?=[\w.+-]*[\d_])[\w.+-]*\w{4,}/giu,
    "[contact removed]",
  ],
  [/(?<=(?:call|contact|message)\s(?:us|me)\s(?:on|at|via)\s)@[\w.]*\w/giu, "[contact removed]"],
  [
    /(?<![\p{L}\p{N}.])(?:M\.|(?<=\p{Ll}\s)M|(?:[Mm]r|MR|[Mm]rs|[Mm]me|MME|[Mm]lle|MLLE|[Mm]onsieur|MONSIEUR|[Mm]adame|MADAME))\.?[^\S\r\n]+\p{Lu}[\p{L}'’-]+(?:[^\S\r\n]+\p{Lu}[\p{L}'’-]+)?/gu,
    NAME_NOTE,
  ],
  [/(?<=\bdisait\s)\p{Lu}[\p{Ll}-]+(?:\s\p{Lu}[\p{L}-]+)?/gu, NAME_NOTE],
  // A first name and a surname in capitals, or both in capitals.
  [
    /(?<=\b(?:[Cc]ontacte|CONTACTE)[rzRZ]\s)(?!(?:LA|LE|LES|UN|UNE)\s)\p{Lu}(?:[\p{Ll}-]+|[\p{Lu}-]+)\s\p{Lu}{2}[\p{Lu}'’-]*(?!\p{Ll})/gu,
    NAME_NOTE,
  ],
];

/** Private characters that number the contacts to keep behind their notes, until the text is finished. */
const FIRST_MARK = 0xe000;
const KEPT_NOTE = /\[[a-z-]+ removed\]([\uE000-\uF8FF])/gu;

/**
 * Replaces contact data and names by notes. `isPublic` says which contacts stay: they become notes as well, so that
 * nothing beside them is read in another way, and `restore` puts them back into the finished text.
 */
export function hideContacts(text, isPublic = () => false) {
  const kept = [];
  const replaceAll = (current) => {
    const result = PATTERNS.reduce(
      (previous, [pattern, note]) =>
        previous.replace(pattern, (contact) => {
          if (note === NAME_NOTE || !isPublic(contact)) return note;
          return note + String.fromCharCode(FIRST_MARK + kept.push(contact) - 1);
        }),
      current,
    );
    // Until nothing is left: a replacement can uncover the next match.
    return result === current ? current : replaceAll(result);
  };
  return {
    text: replaceAll(text),
    restore: (finished) => finished.replace(KEPT_NOTE, (note, mark) => kept[mark.charCodeAt(0) - FIRST_MARK] ?? note),
  };
}

export function withoutPersonalData(text, isPublic) {
  const hidden = hideContacts(text, isPublic);
  return hidden.restore(hidden.text);
}

/**
 * For the published texts of a source: the notes say that the contact is private and where to look. They do not say that
 * the source shows it. A name right before such a note needs none of its own. Where only names are hidden, the first
 * one gets the longer note, but not in an address of a page.
 */
export function withSourceHint(text) {
  const hint = "removed, see the source record]";
  const hinted = text.replace(/\[(phone|e-mail|contact) removed\]/gu, `[private $1 ${hint}`).replace(/\[name removed\]:?\s+(?=\[private )/gu, "");
  return hinted.includes(hint) ? hinted : hinted.replace(/(?<!\/)\[name removed\]/u, `[private name ${hint}`);
}

export function hasPersonalData(text, isPublic) {
  return withoutPersonalData(text, isPublic) !== text;
}

/** Finds contact data also when it is written with other characters, to hide it or in another script. */
export function hasHiddenPersonalData(text, isPublic) {
  return hasPersonalData(text, isPublic) || hasPersonalData(plainText(text), isPublic);
}

/** The fields with contact data in a list of `{ field, text }`, each once. The one check for all that is published. */
export function fieldsWithContact(entries, isPublic) {
  return [...new Set(entries.filter(({ text }) => hasHiddenPersonalData(text, isPublic)).map(({ field }) => field))];
}

export function withoutHiddenPersonalData(text) {
  const result = withoutPersonalData(text);
  return hasHiddenPersonalData(result) ? withoutPersonalData(plainText(result)) : result;
}

/**
 * The values of a contribution without contact data in the free texts: what the page shows before sending, and what goes
 * into the queue and to GitHub. Returns `{ values, changed }`; `changed` are the ids of the fields that had some.
 */
export function withoutContacts(values) {
  const cleaned = Object.fromEntries(TEXT_FIELDS.filter((id) => values[id]).map((id) => [id, withoutHiddenPersonalData(values[id])]));
  return { values: { ...values, ...cleaned }, changed: Object.keys(cleaned).filter((id) => cleaned[id] !== values[id]) };
}
export const removedNote = (id) => `Contact data or a name was removed from “${labelOf(id)}”.`;

/** Problems of the fields with short texts of their own form: contact data in them is not removed but refused. */
export function contactProblems({ radio, level }) {
  const entriesOf = (change) => [...(change?.added ?? []), ...(change?.removed ?? [])];
  const texts = [
    ...entriesOf(radio).map(({ channel }) => ({ field: "place-radio", text: channel })),
    ...entriesOf(level).flatMap(({ system, value }) => [system, value].map((text) => ({ field: "pilot-level", text }))),
  ];
  return fieldsWithContact(texts).map((field) => ({ field, text: `“${labelOf(field)}” has contact data or a name. Give a contact in the fields for it.` }));
}
