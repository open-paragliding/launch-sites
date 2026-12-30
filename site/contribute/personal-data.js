// Removes contact data from free texts: phone numbers, e-mail addresses, messenger contacts, and names of persons after
// a title or after "contacter" and "disait". Other names cannot be told from places by a pattern; an adapter lists the
// texts that hold one.

import { labelOf, plainText, readValues, replacedTexts, TEXT_FIELDS, TEXT_TOPICS } from "./form.js";

const NAME_NOTE = "[name removed]";
const SERVICES = "QQ|we-?chat|whats\\s?app|telegram|viber|skype|instagram";

const PATTERNS = [
  // Messengers first, for they can hold a number or look like an address: invitations, and a name with @ after the service.
  [/https?:\/\/(?:t\.me|wa\.me|chat\.whatsapp\.com)\/[^\s"<>)[]+/giu, "[contact removed]"],
  [new RegExp(`(?<=(?<!\\p{L})(?:${SERVICES})\\s{0,3}[:(]?\\s{0,3})@[\\w.]{2,}\\w`, "giu"), "[contact removed]"],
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
  // In a messenger without @: a name with a digit or underscore, or a number, after the name of the service.
  [new RegExp(`(?<=(?<!\\p{L})(?:${SERVICES})\\s{0,3}:\\s{0,3})(?!https?:|www\\.)(?=[\\w.+-]*[\\d_])[\\w.+-]*\\w{4,}`, "giu"), "[contact removed]"],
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

/** What each note of PATTERNS stands for. */
const KINDS = { "[phone removed]": "phone", "[e-mail removed]": "email", "[contact removed]": "messenger", [NAME_NOTE]: "name" };

/** Private characters that number the contacts in their notes, until the text is finished. */
const FIRST_MARK = 0xe000;
const MARKED_NOTE = /\[[a-z-]+ removed\]?([\uE000-\uF8FF])/gu;

/**
 * A match, and what is left of it without the short numbers that it takes in from the next sentence, line or part of a list,
 * as in "1234567. 2 km". With only a space between, or with a longer number, it can be another contact.
 */
const partsOf = (contact) => [contact, ...[...contact.matchAll(/(?:[.,;!?]\s|\s*\n)(?![^]*\d{5})/gu)].reverse().map(({ index }) => contact.slice(0, index))];

/**
 * Replaces contact data and names by notes, until nothing is left: a note can uncover the next match. `isPublic` says which
 * contacts stay: they become notes as well, so that nothing beside them is read in another way. A mark for the entry
 * in `pieces` stands for the last character of each note: patterns count characters. `finish` puts something in its place.
 */
function markContacts(text, isPublic, pieces) {
  const result = PATTERNS.reduce((previous, [pattern, note]) => previous.replace(pattern, (contact, at) => {
    const isTouched = /[\p{L}\p{N}]$/u.test(previous.slice(Math.max(0, at - 2), at)) || /^[+\p{L}\p{N}]/u.test(previous.slice(at + contact.length, at + contact.length + 2));
    const part = note === NAME_NOTE || isTouched ? undefined : partsOf(contact).find((it) => isPublic(it));
    pieces.push({ text: part ?? contact, note, isPublic: part !== undefined });
    return note.slice(0, -1) + String.fromCharCode(FIRST_MARK + pieces.length - 1) + (part === undefined ? "" : contact.slice(part.length));
  }), text);
  return result === text ? text : markContacts(result, isPublic, pieces);
}
const finish = (text, pieces, valueOf) =>
  text.replace(MARKED_NOTE, (marked, mark, at) => {
    const piece = pieces[mark.charCodeAt(0) - FIRST_MARK];
    return piece ? valueOf(piece, at, mark) : marked;
  });
const cleanedPiece = (piece) => (piece.isPublic ? piece.text : piece.note);

/** For a source: `text` has notes also for the contacts that stay, and `restore` puts these back into the finished text. */
export function hideContacts(given, isPublic = () => false) {
  const pieces = [];
  const text = finish(markContacts(given, isPublic, pieces), pieces, (piece, at, mark) => piece.note + (piece.isPublic ? mark : ""));
  return { text, restore: (finished) => finish(finished, pieces, cleanedPiece) };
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
export const hasHiddenPersonalData = (text, isPublic) => findContacts(text, isPublic).contacts.length > 0;

/** The fields with contact data in a list of `{ field, text }`, each once. The one check for all that is published. */
export function fieldsWithContact(entries, isPublic) {
  return [...new Set(entries.filter(({ text }) => hasHiddenPersonalData(text, isPublic)).map(({ field }) => field))];
}

/** Reads the text as it is written, and then what is left in its plain form: that shows what other characters hide. */
function readContacts(given, isPublic) {
  const pieces = [];
  const stays = (contact) => isPublic(contact, given);
  const written = markContacts(given, stays, pieces);
  const { length } = pieces;
  const plain = markContacts(plainText(written), stays, pieces);
  const marked = pieces.slice(length).some((piece) => !piece.isPublic) ? plain : written;
  const contacts = [];
  let shift = 0;
  const text = finish(marked, pieces, (piece, at) => {
    const start = at + shift;
    shift += piece.text.length - piece.note.length;
    if (!piece.isPublic) contacts.push({ kind: KINDS[piece.note], start, end: start + piece.text.length, text: piece.text });
    return piece.text;
  });
  return { text, cleaned: finish(marked, pieces, cleanedPiece), contacts };
}

/**
 * What is a contact or a name in a text: the one answer for the question of the page and for the removal. Returns
 * `{ text, cleaned, contacts }`: `contacts` are `{ kind, start, end, text }` in `text`, and `cleaned` has notes in their
 * place. `text` is the given one, or its plain form when only that shows a contact. `isPublic(contact, text)` says which
 * contacts stay; none does when one would be read in another way in the cleaned text.
 */
export function findContacts(text, isPublic) {
  const none = () => false;
  if (!isPublic) return readContacts(text, none);
  const found = readContacts(text, isPublic);
  const isSettled = [found.cleaned, plainText(found.cleaned)].every((it) => readContacts(it, isPublic).contacts.length === 0);
  return isSettled ? found : readContacts(text, none);
}
export const withoutHiddenPersonalData = (text, isPublic) => findContacts(text, isPublic).cleaned;

const servicesIn = (text) => (plainText(text).match(new RegExp(SERVICES, "giu")) ?? []).map((name) => name.toLowerCase().replace(/\P{L}/gu, ""));

/**
 * The test for the contacts that stand in one of these texts, exactly as they are written there or in the plain form of it.
 * None stays in a text that names another messenger: the same name or number can be of somebody else there.
 */
export function contactsOf(texts) {
  const contacts = texts.flatMap((text) => findContacts(text).contacts).filter(({ kind }) => kind !== "name");
  const known = new Set(contacts.flatMap(({ text }) => [text, plainText(text)]));
  const services = texts.flatMap(servicesIn);
  return (contact, text) => known.has(contact) && servicesIn(text).every((name) => services.includes(name));
}

/**
 * The contacts that stay in the new text of a topic: those in the published text that it replaces, which are public. Not
 * those in other texts: they can be of another source. `texts` are those of the published place.
 */
export const publicContactsFor = (topic, { language, replaced }, texts) =>
  contactsOf(replacedTexts(texts?.[topic] ?? [], { lang: language, key: replaced[topic] }).map(({ text }) => text));

/** For the values of a contribution: gives by the id of a field the test for the contacts that stay in it, see `publicContactsFor`. */
export function publicTests(values, published) {
  const contribution = published && readValues(values).contribution;
  return (id) => (contribution && TEXT_TOPICS[id] ? publicContactsFor(TEXT_TOPICS[id], contribution, published) : undefined);
}

/**
 * The free texts of a contribution from which `withoutContacts` removes something, as `{ id, text, cleaned, contacts }`:
 * `cleaned` is the text without the contacts.
 */
export function contactsIn(values, published) {
  const isPublicIn = publicTests(values, published);
  return TEXT_FIELDS.filter((id) => values[id]).flatMap((id) => {
    const found = findContacts(values[id], isPublicIn(id));
    return found.contacts.length > 0 ? [{ id, ...found }] : [];
  });
}

/** What was found, for the fields of the contact, as `[id of the field, value]`. */
function contactValue({ kind, start, text }, all) {
  const plain = plainText(text).replace(/\s+/gu, " ");
  if (kind === "phone") {
    const number = plain.replace(/[^\d+()/.-]+/gu, " ").trim();
    return ["contact-phone", number.length <= 30 ? number : number.replace(/[^\d+]/gu, "")];
  }
  if (kind === "email") return ["contact-email", plain.replace(/\s?(?:@|\(at\)|\[at\])\s?/iu, "@")];
  if (kind === "messenger" && /^https?:/iu.test(plain)) return ["contact-url", plain];
  // A name in a messenger says nothing without the service.
  const service = kind === "messenger" && new RegExp(`(${SERVICES})[\\s:(]*$`, "iu").exec(all.slice(0, start))?.[1];
  return ["contact-name", service ? `${service}: ${plain}` : plain];
}

const SEE_CONTACTS = "[see contacts]";
/** What says nothing by itself between two parts of a contact, such as ", Tel. " or " or ". All other words stay. */
const BETWEEN = /^[\p{P}\s]*(?:(?:or|and|und|oder|et|ou|tel|t[ée]l|phone|mobile|e-?mail|mail)(?!\p{L})[\p{P}\s]*){0,2}$/iu;

/**
 * Moves what `contactsIn` has found in a text to the fields of the contact, as far as it fits. `contact` has the values of
 * these fields by their ids, without the role. Only one contact can be given: when it has something already, only the same
 * is moved once more. Returns `{ values, text }`, the values to fill in and the text with a reference in the place of each
 * contact, or undefined when nothing fits.
 */
export function moveContacts({ text, contacts }, contact) {
  const isEmpty = Object.values(contact).every((value) => !value);
  const values = {};
  const moved = contacts.filter((found) => {
    const [field, value] = contactValue(found, text);
    const isFree = isEmpty && values[field] === undefined;
    const isSame = (isEmpty ? values : contact)[field] === value;
    if (!isFree && !isSame) return false;
    if (readValues({ [field]: value }).problems.some((problem) => problem.field === field)) return false;
    values[field] = value;
    return true;
  });
  if (moved.length === 0) return undefined;
  let result = "";
  let end = 0;
  for (const [index, found] of moved.entries()) {
    const between = text.slice(end, found.start);
    if (index === 0 || !BETWEEN.test(between)) result += between + SEE_CONTACTS;
    end = found.end;
  }
  return { values, text: result + text.slice(end) };
}

/**
 * The values of a contribution without contact data in the free texts: what goes into the queue and to
 * GitHub. `published` are the `texts` of the place to correct, see `publicContactsFor`. Returns `{ values, changed }`;
 * `changed` are the ids of the fields that had some.
 */
export function withoutContacts(values, published) {
  const found = contactsIn(values, published);
  return { values: { ...values, ...Object.fromEntries(found.map(({ id, cleaned }) => [id, cleaned])) }, changed: found.map(({ id }) => id) };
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
