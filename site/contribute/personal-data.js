// Removes contact data from free texts: phone numbers, e-mail addresses, messenger contacts, and names of persons after
// a title or after "contacter" and "disait". Other names cannot be told from places by a pattern; an adapter lists the
// texts that hold one.

import { labelOf, plainText, readValues, replacedTexts, TEXT_FIELDS, TEXT_TOPICS } from "./form.js";

const NAME_NOTE = "[name removed]";
const SERVICES = "QQ|we-?chat|whats\\s?app|telegram|viber|skype|instagram";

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
  // Messengers: invitations, and after the name of the service a name with @, one with a digit or underscore, or a number.
  [/https?:\/\/(?:t\.me|wa\.me|chat\.whatsapp\.com)\/[^\s"<>)]+/giu, "[contact removed]"],
  [new RegExp(`(?<=(?<!\\p{L})(?:${SERVICES})\\s?:?\\s?)@[\\w.]{2,}\\w`, "giu"), "[contact removed]"],
  [new RegExp(`(?<=(?<!\\p{L})(?:${SERVICES})\\s?:\\s?)(?!https?:|www\\.)(?=[\\w.+-]*[\\d_])[\\w.+-]*\\w{4,}`, "giu"), "[contact removed]"],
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

/**
 * Puts what `replacementOf(contact, note)` gives in the place of each match, until nothing is left: a replacement can
 * uncover the next match. `onPass` gets the matches of each pattern as `{ at, contact, note }` and the text that it has read.
 */
function replaceContacts(text, replacementOf, onPass) {
  const result = PATTERNS.reduce((previous, [pattern, note]) => {
    const matches = [];
    const next = previous.replace(pattern, (contact, at) => {
      matches.push({ at, contact, note });
      return replacementOf(contact, note);
    });
    if (matches.length > 0) onPass?.(matches, previous);
    return next;
  }, text);
  return result === text ? text : replaceContacts(result, replacementOf, onPass);
}

/** Private characters that number the contacts to keep behind their notes, until the text is finished. */
const FIRST_MARK = 0xe000;
const KEPT_NOTE = /\[[a-z-]+ removed\]([\uE000-\uF8FF])/gu;

/**
 * Replaces contact data and names by notes. `isPublic` says which contacts stay: they become notes as well, so that
 * nothing beside them is read in another way, and `restore` puts them back into the finished text.
 */
export function hideContacts(text, isPublic = () => false) {
  const kept = [];
  const replacementOf = (contact, note) => {
    if (note === NAME_NOTE || !isPublic(contact)) return note;
    return note + String.fromCharCode(FIRST_MARK + kept.push(contact) - 1);
  };
  return {
    text: replaceContacts(text, replacementOf),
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
export const hasHiddenPersonalData = (text, isPublic) => findContacts(text, isPublic).length > 0;

/** The fields with contact data in a list of `{ field, text }`, each once. The one check for all that is published. */
export function fieldsWithContact(entries, isPublic) {
  return [...new Set(entries.filter(({ text }) => hasHiddenPersonalData(text, isPublic)).map(({ field }) => field))];
}

/** The text with notes in the place of what `findContacts` gives, and nothing else changed. */
export const withoutHiddenPersonalData = (text, isPublic) => withNotes(text, findContacts(text, isPublic));

function withNotes(text, found) {
  let result = "";
  let done = 0;
  for (const { start, end, note } of found) {
    result += text.slice(done, start) + note;
    done = end;
  }
  return result + text.slice(done);
}

// A reading is a text in another form, as `{ text, origins }`: for each of its characters where it comes from in the given text.

/** The text as it looks. A mark belongs to the letter before it; where that is not enough, whole words count. */
function plainReading({ text, origins }) {
  const plain = plainText(text);
  const ways = [/\P{M}\p{M}*|\p{M}+/gu, /\s+|\S+/gu].map((pattern) => (text.match(pattern) ?? []).map((part) => ({ part, plain: plainText(part) })));
  const parts = ways.find((way) => way.map((it) => it.plain).join("") === plain) ?? [{ part: text, plain }];
  let at = 0;
  return {
    text: plain,
    origins: parts.flatMap(({ part, plain: { length } }) => {
      const range = { start: origins[at]?.start, end: origins[at + part.length - 1]?.end };
      at += part.length;
      return Array(length).fill(range);
    }),
  };
}

/** Where after a number a sentence, a line or a part of a list begins with a short number of its own, such as "2 km". */
const NEW_START = /(?=\d{1,4}(?:[.,:-]\d+)*\s?\p{L})(?<=\d(?:[.,;!?)]{1,3}\s{1,4}|\s{0,3}\n\s{0,3}))/gu;
/** Stands there in a reading: no contact has this character, so no number goes on behind it. */
const STOP = "\uf8ff";
function dividedReading({ text, origins }) {
  const divided = [...origins];
  for (const { index } of [...text.matchAll(NEW_START)].reverse()) {
    const { end } = origins[index - 1];
    divided.splice(index, 0, { start: end, end });
  }
  return { text: text.replace(NEW_START, STOP), origins: divided };
}

/** In this order; what one has found is a note for the next. The last one is the text as it is written. */
const READINGS = [(given) => dividedReading(plainReading(given)), plainReading, (given) => given];

/** The service named right before a contact of a messenger, such as "Telegram". */
const SERVICE_BEFORE = new RegExp(`(?<!\\p{L})(${SERVICES})\\s?:?\\s?$`, "iu");

/**
 * What is a contact or a name in a text, as `{ kind, service, note, start, end, text }` in the order of the text. The one
 * answer for the question of the page and for the removal. `kind` is phone, email, messenger or name; `text` is what stands
 * from `start` to `end`, `note` what the removal puts there. `isPublic(contact, { kind, service })` says which ones stay.
 */
export function findContacts(text, isPublic = () => false) {
  // Most texts have none, in no reading: that is told without the origins.
  const plain = plainText(text);
  const texts = new Set([plain.replace(NEW_START, STOP), plain, text]);
  if (![...texts].some((it) => PATTERNS.some(([pattern]) => it.search(pattern) >= 0))) return [];
  // Also those that stay, so that nothing beside them is read in another way.
  let hits = [];
  const masked = () => {
    const origins = [];
    let done = 0;
    for (const { start, end, note } of hits) {
      for (; done < start; done += 1) origins.push({ start: done, end: done + 1 });
      origins.push(...Array(note.length).fill({ start, end }));
      done = end;
    }
    for (; done < text.length; done += 1) origins.push({ start: done, end: done + 1 });
    return { text: withNotes(text, hits), origins };
  };
  const read = (reading) => {
    let { origins } = reading;
    replaceContacts(reading.text, (contact, note) => note, (matches, current) => {
      isChanged = true;
      const next = [];
      let done = 0;
      for (const { at, contact, note } of matches) {
        const range = { start: origins[at].start, end: origins[at + contact.length - 1].end };
        const kind = KINDS[note];
        const service = SERVICE_BEFORE.exec(current.slice(0, at))?.[1];
        const isKept = kind !== "name" && isPublic(contact, { kind, service });
        // A match can take in the note of an earlier one.
        hits = [...hits.filter(({ start, end }) => end <= range.start || start >= range.end), { kind, service, note, isKept, ...range }];
        next.push(origins.slice(done, at), Array(note.length).fill(range));
        done = at + contact.length;
      }
      origins = [...next, origins.slice(done)].flat();
    });
    hits.sort((a, b) => a.start - b.start);
  };
  let isChanged;
  do {
    isChanged = false;
    for (const readingOf of READINGS) read(readingOf(masked()));
  } while (isChanged);
  return hits.filter(({ isKept }) => !isKept).map(({ isKept, ...hit }) => ({ ...hit, text: text.slice(hit.start, hit.end) }));
}

/**
 * What tells a contact from others: its kind, the messenger service that is named with it, and what is written: a number
 * without its signs, all others without spaces and in small letters.
 */
function contactSign(contact, { kind, service = "" }) {
  const plain = plainText(contact).toLowerCase().replace(/\s|^@/gu, "");
  return [kind, service.toLowerCase().replace(/\P{L}/gu, ""), kind === "phone" ? plain.replace(/\D/gu, "") : plain].join(" ");
}

/** The test for the contacts that stand in one of these texts. */
export function contactsOf(texts) {
  const known = new Set(texts.flatMap((text) => findContacts(text)).filter(({ kind }) => kind !== "name").map((it) => contactSign(it.text, it)));
  return (contact, about) => known.has(contactSign(contact, about));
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
    const text = values[id];
    const contacts = findContacts(text, isPublicIn(id));
    return contacts.length > 0 ? [{ id, text, cleaned: withNotes(text, contacts), contacts }] : [];
  });
}

/** What was found, for the fields of the contact, as `[id of the field, value]`. */
function contactValue({ kind, service, text }) {
  const plain = plainText(text).replace(/\s+/gu, " ");
  if (kind === "phone") {
    const number = plain.replace(/[^\d+()/.-]+/gu, " ").trim();
    return ["contact-phone", number.length <= 30 ? number : number.replace(/[^\d+]/gu, "")];
  }
  if (kind === "email") return ["contact-email", plain.replace(/\s?(?:@|\(at\)|\[at\])\s?/iu, "@")];
  if (kind === "messenger" && /^https?:/iu.test(plain)) return ["contact-url", plain];
  // A name in a messenger says nothing without the service.
  return ["contact-name", kind === "messenger" && service ? `${service}: ${plain}` : plain];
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
    const [field, value] = contactValue(found);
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
