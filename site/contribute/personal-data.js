// Removes contact data from free texts: phone numbers, e-mail addresses, messenger contacts, and names of persons after
// a title or after "contacter" and "disait". Other names cannot be told from places by a pattern; an adapter lists the
// texts that hold one.

import { fillText, labelOf, plainText, problemOf, readValues, replacedTexts, TEXT_FIELDS, TEXT_TOPICS } from "./form.js";

const NAME_NOTE = "[name removed]";
/** The names of the messengers: what stands behind one is a contact, and goes with its name into the fields of the contact. */
const SERVICES = "QQ|we-?chat|whats\\s?app|telegram|viber|skype|instagram|signal|zap|ват?сап|вотсап|вацап|телеграм\\p{L}*|вайбер|скайп|инстаграм";
/** Addresses in messengers and networks that people write without https. */
const BARE_LINK = "(?:www\\.)?(?:t\\.me|wa\\.me|vk\\.com|m\\.me)\\/";

// The words for a telephone and for calling in the other languages of the page.
const CALLS =
  "telefon\\p{L}*|tel[eé]fono|handy|mobil|(?:ruf|handy|mobil|telefon)?nummer|anruf\\p{L}*|portable|appel\\p{L}+|cellulare|chiam\\p{L}+|m[oó]vil|celular|" +
  "llam\\p{L}+|telem[oó]vel|fone|ligar|тел|телефон\\p{L}*|моб\\p{L}*|номер\\p{L}*|звон\\p{L}+|позвон\\p{L}+";
/** Degrees of a position, not the start of a number such as "347.1234567" or "06.1234". */
const DEGREES = "(?!0\\d)(?:1[0-7]\\d|\\d{1,2})";
/** What is no contact behind such a word or the name of a messenger, which can be an ordinary word: "Signal 143.9875 MHz". */
const NO_CONTACT = `(?!${[
  // A day, or two years.
  "\\d{1,2}\\.\\d{1,2}\\.(?:19|20)\\d{2}(?!\\d)|(?:19|20)\\d{2}(?:-\\d{2}-\\d{2}|\\D{1,3}(?:19|20)\\d{2})(?!\\d)",
  // An altitude.
  "\\d{1,2}[\\s.]?\\d{3}\\s?[mм](?!\\p{L})|\\d{1,3}\\s?[mм](?!\\p{L})",
  // A frequency: with its unit, or of the bands that pilots use.
  "\\d{2,3}[.,]\\d{1,6}\\s?(?:[mk]hz|[мк]гц)(?!\\p{L})|(?:1[1-7]\\d|4[0-7]\\d)[.,]\\d{2,5}(?![\\d-]|\\.\\d|\\s\\d(?!\\d{1,2}[.,]\\d))",
  // A position: a latitude in decimal degrees, a pair of them, or degrees with minutes and seconds before the letter of a direction.
  "[NSEW]?\\s?-?(?!0\\d)\\d{1,2}[.,]\\d{4,6}(?![\\d-]|\\.\\d|\\s\\d(?!\\d{0,2}[.,]\\d))",
  `-?${DEGREES}[.,]\\d{2,7}°?\\s?(?:[NSEW](?!\\p{L})|[,;/\\s]\\s?-?${DEGREES}[.,]\\d{2,7}(?![\\d-]|\\.\\d|\\s\\d))`,
  "\\d{1,3}(?:[\\s.]\\d{1,2}){1,2}(?:[.,]\\d{1,4})?\\s?[NSEW](?!\\p{L})",
].join("|")})`;
const NUMBER_END = "(?!\\s?\\d|[.,]\\d|\\s?[mм](?!\\p{L}))";

const PATTERNS = [
  // Messengers first, for they can hold a number or look like an address: invitations, and a name with @ after the service.
  [/https?:\/\/(?:t\.me|wa\.me|chat\.whatsapp\.com)\/(?:(?!\[[a-z-]+ removed)[^\s"<>)])+/giu, "[contact removed]"],
  [new RegExp(`(?<![\\p{L}\\p{N}/.@-])${BARE_LINK}[\\w.+-]*\\w`, "giu"), "[contact removed]"],
  [
    new RegExp(`(?<=(?<![\\p{L}\\p{N}_.+-])(?:${SERVICES})(?:\\s{1,3}|\\s{0,3}[:(]\\s{0,3}))@[\\p{L}\\p{N}_.-]{2,}[\\p{L}\\p{N}_]`, "giu"),
    "[contact removed]",
  ],
  // It starts only where a word does, else a long word would be read once more from each of its letters.
  [/(?<![\p{L}\p{N}_.+-])[\p{L}\p{N}_.+-]+\s?(?:@|\(at\)|\[at\])\s?[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/giu, "[e-mail removed]"],
  // An address without its ending, not in an address of a page.
  [/(?<![\w./+-])\p{L}[\w.+-]*@\p{L}[\p{L}-]{2,}(?![\w./])/gu, "[e-mail removed]"],
  // A name in a messenger with @ right after the service.
  [new RegExp(`(?<=(?<![\\p{L}\\p{N}_.+-])(?:${SERVICES}))@[\\p{L}\\p{N}_.-]{2,}[\\p{L}\\p{N}_]`, "giu"), "[contact removed]"],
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
  [new RegExp(`(?<=(?<!\\p{L})(?:${SERVICES})\\s{0,3}:\\s{0,3})(?!https?:|www\\.)${NO_CONTACT}(?=[\\w.+-]*[\\d_])[\\w.+-]*\\w{4,}`, "giu"), "[contact removed]"],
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
  // The same in the other languages of the page. Right after the word any grouping counts, else only spaces, "-" and "/".
  [new RegExp(`(?<=(?<!\\p{L})(?:${CALLS}|${SERVICES})[\\s.:]{0,3})${NO_CONTACT}\\(?\\d(?:[\\s()./-]{0,3}\\d){6,11}${NUMBER_END}`, "giu"), "[phone removed]"],
  [new RegExp(`(?<=(?<!\\p{L})(?:${CALLS})[^\\d\\n]{1,25}[\\s(])${NO_CONTACT}\\d(?:[\\s/-]?\\d){6,11}${NUMBER_END}`, "giu"), "[phone removed]"],
  // Mobile numbers without a word: Russia, Brazil, then Germany and Austria.
  [/(?<![\p{L}\p{N}.,=/_+-])8[\s-]?\(?9\d{2}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}(?![\w-])/gu, "[phone removed]"],
  [/(?<![\d.,])\(?[1-9]\d\)?\s9\d{4}[-\s]\d{4}(?!\d)/gu, "[phone removed]"],
  [/(?<![\p{N}.,])0(?:1[5-7]\d|6[5-9]\d)[\s/-]{1,3}\d{3,4}(?:[\s-]?\d){3,4}(?!\d|[.,]\d)/gu, "[phone removed]"],
  // Our Lady is no person to ask.
  [
    /(?<!\p{L}|(?:Nossa|Nuestra|N\.)\s)(?:Herrn?|Frau|Sig\.(?:\s?ra)?|Signor[ae]?|Sra?\.|Señora?|Senhora?|г-(?:на?|ну|жа|жу|жой)|господин\p{Ll}?|госпож\p{Ll})[^\S\r\n]+\p{Lu}\p{Ll}[\p{L}'’-]*(?:[^\S\r\n]+\p{Lu}\p{Ll}[\p{L}'’-]*)?/gu,
    NAME_NOTE,
  ],
];

/** What each note of PATTERNS stands for. */
const KINDS = { "[phone removed]": "phone", "[e-mail removed]": "email", "[contact removed]": "messenger", [NAME_NOTE]: "name" };

/** Private characters that number the contacts in their notes, until the text is finished. */
const FIRST_MARK = 0xe000;
const MARKED_NOTE = /\[[a-z-]+ removed\]?([\uE000-\uF8FF])/gu;
/** Where the text itself has such a character behind a note, all are read as spaces. */
const withoutMarks = (text) => (plainText(text).search(MARKED_NOTE) < 0 ? text : text.replace(/[\uE000-\uF8FF]/gu, " "));

/**
 * Replaces contact data and names by notes, until nothing is left: a note can uncover the next match. A mark for the entry
 * in `pieces` stands for the last character of each note: patterns count characters. `finish` puts something in its place.
 */
function markContacts(text, pieces) {
  const result = PATTERNS.reduce((previous, [pattern, note]) => previous.replace(pattern, (contact) => {
    pieces.push({ text: contact, note });
    return note.slice(0, -1) + String.fromCharCode(FIRST_MARK + pieces.length - 1);
  }), text);
  return result === text ? text : markContacts(result, pieces);
}
const finish = (text, pieces, valueOf) =>
  text.replace(MARKED_NOTE, (marked, mark, at) => {
    const piece = pieces[mark.charCodeAt(0) - FIRST_MARK];
    return piece ? valueOf(piece, at, mark) : marked;
  });

/** For a source: `text` has notes also for the contacts that stay, and `restore` puts these back into the finished text. */
export function hideContacts(given, isPublic = () => false) {
  const pieces = [];
  const text = finish(markContacts(withoutMarks(given), pieces), pieces, ({ text: contact, note }, at, mark) => note + (note !== NAME_NOTE && isPublic(contact) ? mark : ""));
  return { text, restore: (finished) => finish(finished, pieces, (piece) => piece.text) };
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

/** Each line, and `.`, `!` or `?` with a space behind it, ends a sentence, also in "Tel. 123". */
const sentencesOf = (text) =>
  [...text.matchAll(/\S(?:[^\n.!?]|[.!?](?!\s))*[.!?]?/gu)].map(({ index, 0: it }) => ({ start: index, end: index + it.length, text: it.trim() }));

/**
 * What must be the same in a published text for a contact to stay: its kind, and letter for letter the sentences from the last
 * letter before it up to the first one after it. In "Telegram:\n@name" the first line says what the second is, and a number can
 * go on in the next line.
 */
function keyOf({ kind, start, end }, sentences, text) {
  const from = start - /$(?<=(\p{L}?[^\p{L}]*))/u.exec(text.slice(0, start))[1].length;
  const to = end + /^\P{L}*/u.exec(text.slice(end))[0].length;
  return JSON.stringify([kind, text.slice(start, end), ...sentences.filter((it) => it.end > from && it.start < to).map((it) => it.text)]);
}

/**
 * Reads the text as it is written, and then what is left in its plain form: that shows what other characters hide. `text` is
 * the given one, or its plain form when only that shows a contact; `contacts` are `{ kind, note, start, end, text, key }` in it,
 * in the plain form without `key`.
 */
function readContacts(given) {
  const pieces = [];
  const written = markContacts(withoutMarks(given), pieces);
  const { length } = pieces;
  const plain = markContacts(plainText(written), pieces);
  const isPlain = pieces.length > length;
  const sentences = sentencesOf(given);
  const contacts = [];
  let shift = 0;
  const read = finish(isPlain ? plain : written, pieces, ({ text: contact, note }, at) => {
    const start = at + shift;
    const place = { kind: KINDS[note], start, end: start + contact.length };
    shift += contact.length - note.length;
    contacts.push({ ...place, note, text: contact, key: isPlain ? undefined : keyOf(place, sentences, given) });
    return contact;
  });
  return { text: isPlain ? read : given, contacts };
}

const withNotes = (text, contacts) => contacts.reduceRight((result, { start, end, note }) => result.slice(0, start) + note + result.slice(end), text);

/**
 * What is a contact or a name in a text: the one answer for the question of the page and for the removal. Returns
 * `{ text, cleaned, contacts }`: `contacts` as `readContacts` gives them, `cleaned` has notes in their place.
 * `isPublic(contact, key)` says which ones stay, no name and none in a plain form. All go when the cleaned text would lose one.
 */
export function findContacts(given, isPublic = () => false) {
  const { text, contacts } = readContacts(given);
  const privateIn = (read) => read.contacts.filter((it) => it.kind === "name" || !it.key || !isPublic(it.text, it.key));
  const found = privateIn({ text, contacts });
  if (found.length === 0) return { text: given, cleaned: given, contacts: [] };
  const cleaned = withNotes(text, found);
  if (found.length === contacts.length || privateIn(readContacts(cleaned)).length === 0) return { text, cleaned, contacts: found };
  return { text, cleaned: withNotes(text, contacts), contacts };
}
export const withoutHiddenPersonalData = (text, isPublic) => findContacts(text, isPublic).cleaned;

/** The test for the contacts in one of these texts: each stays only where its sentence has not changed. */
export function contactsOf(texts) {
  const known = new Set(texts.flatMap((text) => readContacts(text).contacts.map((it) => it.key)));
  return (contact, key) => known.has(key);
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
  if (kind === "messenger" && new RegExp(`^${BARE_LINK}`, "iu").test(plain)) return ["contact-url", `https://${plain}`];
  // A name in a messenger says nothing without the service.
  const service = kind === "messenger" && new RegExp(`(?<!\\p{L})(${SERVICES})[\\s:(]*$`, "iu").exec(all.slice(0, start))?.[1];
  return ["contact-name", service ? `${service}: ${plain}` : plain];
}

const SEE_CONTACTS = "[see contacts]";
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
  return { values, text: withNotes(text, moved.map((found) => ({ ...found, note: SEE_CONTACTS }))) };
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
export const REMOVED_NOTE = "Contact data or a name was removed from “{label}”.";
export const removedNote = (id) => fillText(REMOVED_NOTE, { label: labelOf(id) });

/** Problems of the fields with short texts of their own form: contact data in them is not removed but refused. */
export function contactProblems({ radio, level }) {
  const entriesOf = (change) => [...(change?.added ?? []), ...(change?.removed ?? [])];
  const texts = [
    ...entriesOf(radio).map(({ channel }) => ({ field: "place-radio", text: channel })),
    ...entriesOf(level).flatMap(({ system, value }) => [system, value].map((text) => ({ field: "pilot-level", text }))),
  ];
  return fieldsWithContact(texts).map((field) => problemOf(field, "“{label}” has contact data or a name. Give a contact in the fields for it."));
}
