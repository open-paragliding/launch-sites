// The fields of a contribution. Three places use this file, so they cannot differ: the page, the scripts that read the
// issue (src/contribution.mjs), and, held to it by a test, the issue form .github/ISSUE_TEMPLATE/launch.yml.

import { LANGUAGES } from "./languages.js";
import { POSITION_HINT, readPosition } from "./positions.js";

/** The statements are stored as they are here, in English, also when the page has shown them in another language too. */
export const CONSENT = "I collected this data myself or have the right to share it. I license it under CC BY-SA 4.0 or ODbL 1.0, at the choice of the recipient. The project may also contribute it to OpenStreetMap under its Contributor Terms and release it under other free and open licences.";
export const CONSENT_LABEL = "Licence";
/** The licences that the statement names. A translation names them in the same way. */
export const LICENCES = { "CC BY-SA 4.0": "https://creativecommons.org/licenses/by-sa/4.0/", "ODbL 1.0": "https://opendatacommons.org/licenses/odbl/1-0/" };
/** A text in parts: strings, and `{ text, url }` for the name of a licence. */
export const licenceParts = (text) =>
  text.split(new RegExp(`(${Object.keys(LICENCES).map((name) => name.replaceAll(".", "\\.")).join("|")})`, "u"))
    .map((part) => (Object.hasOwn(LICENCES, part) ? { text: part, url: LICENCES[part] } : part));
/** For the contact of a person, which is published as it is written. */
export const CONTACT_CONSENT = "This is my own contact, or the person has agreed to its publication here.";
/** Enough for a contact with a role of ORGANISATION_ROLES. */
export const ORGANISATION_CONSENT = "The club or organisation itself publishes this contact.";
/** Between the texts of two boxes that are both ticked. */
export const BOX_SEPARATOR = " | ";

/**
 * In the order of the issue form. `id` is also the name of the field in the address that fills the form; a box has its text
 * as value when it is ticked, and only a person can tick it on GitHub.
 */
export const FIELDS = [
  { id: "change-type", label: "What to do", max: 10 },
  { id: "place-kind", label: "Kind of place", max: 10 },
  { id: "place-id", label: "Id", max: 80 },
  { id: "site-name", label: "Name", max: 100 },
  { id: "other-name", label: "Another name", max: 100 },
  { id: "other-name-language", label: "Language of the other name", max: 10 },
  { id: "removed-names", label: "Other names to remove", max: 100 },
  { id: "position", label: "Position", max: 40 },
  { id: "altitude", label: "Altitude in metres", max: 10 },
  { id: "country", label: "Country", max: 2 },
  { id: "sports", label: "Sports", max: 40 },
  { id: "launch-type", label: "Kind of launch", max: 20 },
  { id: "wind-good", label: "Good wind directions", max: 40 },
  { id: "wind-possible", label: "Possible wind directions", max: 40 },
  { id: "wind-bad", label: "Bad wind directions", max: 40 },
  { id: "text-language", label: "Language of the texts", max: 10 },
  { id: "replaced-texts", label: "Published texts to replace", max: 80 },
  { id: "place-description", label: "Description", max: 4000, isLong: true },
  { id: "place-warnings", label: "Warnings", max: 4000, isLong: true },
  { id: "place-access", label: "Access", max: 4000, isLong: true },
  { id: "place-access-by", label: "How to get there", max: 60 },
  { id: "place-parking", label: "Parking", max: 200 },
  { id: "place-landings", label: "Landing places of this launch", max: 400 },
  { id: "place-status", label: "May anyone fly or land here", max: 50 },
  { id: "place-rules", label: "Rules and permission", max: 4000, isLong: true },
  { id: "place-official", label: "Official place", max: 3 },
  { id: "place-surface", label: "Surface", max: 60 },
  { id: "place-amenities", label: "Amenities", max: 60 },
  { id: "place-radio", label: "Radio", max: 100 },
  { id: "pilot-level", label: "Pilot level", max: 120 },
  { id: "place-contact", label: "Whom to ask before flying", max: 200 },
  { id: "contact-note", label: "How to get in touch", max: 200, isLong: true },
  { id: "contact-role", label: "Role of the contact", max: 10 },
  { id: "contact-name", label: "Name of the contact", max: 60 },
  { id: "contact-phone", label: "Phone of the contact", max: 30 },
  { id: "contact-email", label: "E-mail of the contact", max: 80 },
  { id: "contact-url", label: "Link of the contact", max: 120 },
  { id: "contact-consent", label: "Consent for the contact", max: 140, isBox: true },
  { id: "observed", label: "Date of the observation", max: 10 },
  { id: "basis", label: "How do you know it", max: 300, isLong: true },
];
/** The field of the corrected text in TRANSLATION_FIELDS, and the part of the form that asks for it. */
export const TRANSLATION = "translation";
/**
 * The fields of a corrected translation, which has an issue of its own kind. Those with `isShown` are for who reads the issue: the queue
 * fills them in from the data, and what an issue says there is never read.
 */
export const TRANSLATION_FIELDS = [
  ...FIELDS.slice(0, 3),
  { id: "place-link", label: "Place on the map", isShown: true },
  { id: "text-topic", label: "Topic of the text", isShown: true },
  { id: "text-id", label: "Id of the text", max: 16 },
  { id: "translation-language", label: "Language of the translation", max: 35 },
  { id: "replaced-translation", label: "Published translation to replace", max: 8 },
  { id: "original-text", label: "Original", isShown: true },
  { id: "translation-before", label: "Translation before", isShown: true },
  { id: TRANSLATION, label: "Corrected translation", max: 12_000, isLong: true },
];
/** The fields that an entry of the queue and its issue have. */
export const fieldsOf = (action) => (action === "translate" ? TRANSLATION_FIELDS : FIELDS);
/** What a contribution can give in any of them. */
const GIVEN_FIELDS = [...new Set([...FIELDS, ...TRANSLATION_FIELDS])].filter(({ isShown }) => !isShown);
export const fieldOf = (id) => GIVEN_FIELDS.find((field) => field.id === id);
export const labelOf = (id) => fieldOf(id).label;

/** A text with a value for each name in {braces}. */
export const fillText = (text, values) => text.replace(/\{(\w+)\}/gu, (_, name) => values[name]);
/**
 * What is wrong with a field, in sentences: each a text, or `[text, values]`. In all of them {label} is the label of the field.
 * `text` is the whole in English, for the scripts and GitHub; the page translates the sentences.
 */
export function problemOf(field, ...given) {
  const sentences = given.map((sentence) => [sentence].flat()).map(([text, values]) => ({ text, values }));
  return { field, sentences, text: sentences.map(({ text, values }) => fillText(text, { label: labelOf(field), ...values })).join(" ") };
}

/** The topics of `texts` by the fields that ask for them. */
export const TEXT_TOPICS = {
  "place-description": "description", "place-warnings": "warnings", "place-access": "access", "place-rules": "rules",
};
/** The fields with free text, from which contact data is removed. */
export const TEXT_FIELDS = ["site-name", "other-name", ...Object.keys(TEXT_TOPICS), "basis", TRANSLATION];
/** An unknown language, or several in one text. */
export const UNKNOWN_LANGUAGE = "und";
/** The version of the published format: the folder of its files, and its name in index.json. */
export const FORMAT = "v2";

export const KINDS = { launch: "launch", landing: "landing place" };
export const ACTIONS = {
  add: (kind) => ({ launch: "Add a launch", landing: "Add a landing place" })[kind],
  correct: (kind) => ({ launch: "Correct a launch", landing: "Correct a landing place" })[kind],
  gone: (kind) => ({ launch: "Report that a launch is gone", landing: "Report that a landing place is gone" })[kind],
  translate: () => "Correct a translation",
};
/** The values of `launchBy` in the common model. */
export const LAUNCH_METHODS = { hill: "From a hill", winch: "By winch or tow" };
/** The words of the form for `official`. */
export const OFFICIAL = { yes: true, no: false };
/** The values of `accessBy`, of `surface`, of `amenities`, of `role` in `contacts` and of `use` in `radio` in the common model. */
export const ACCESS_WAYS = {
  car: "Car", "4wd": "Only a four-wheel drive", foot: "On foot", publicTransport: "Public transport", shuttle: "Shuttle", cableCar: "Cable car or other lift",
};
export const SURFACES = {
  grass: "Grass", mat: "Mat or artificial grass", earth: "Earth", stones: "Stones", sand: "Sand", snow: "Snow", paved: "Paved", ramp: "Wooden or metal ramp",
};
export const AMENITIES = {
  water: "Water", drinkingWater: "Drinking water", toilet: "Toilet", shelter: "Shelter", food: "Café or food",
  windsock: "Windsock",
};
export const CONTACT_ROLES = {
  club: "Club", owner: "Owner", caretaker: "Caretaker", school: "School", airfield: "Airfield", authority: "Authority",
};
const ORGANISATION_ROLES = ["club", "school", "airfield", "authority"];
export const consentFor = (role) => (ORGANISATION_ROLES.includes(role) ? ORGANISATION_CONSENT : CONTACT_CONSENT);
export const RADIO_USES = { club: "Club", air: "Pilots in the air", rescue: "Rescue" };
/** Scales of pilot levels with their values; other scales are possible. */
export const LEVELS = { ippi: ["1", "2", "3", "4", "5"], parapro: ["PP1", "PP2", "PP3", "PP4", "PP5"] };
/** Less than the limit of src/pipeline.mjs: the records of a joined place are apart, and the map measures a little differently. */
export const MAX_LANDING_METRES = 20_000;
/** Closer to a landing place than this a new one is the same: `touching` in LANDING_LIMITS of src/match.mjs. */
export const SAME_LANDING_METRES = 50;
export const FAR_LANDING_PROBLEM = problemOf(
  "place-landings",
  ["A landing place can be at most {kilometres} km from its launch.", { kilometres: MAX_LANDING_METRES / 1000 }],
);
/** The values of `status` in the common model. */
export const STATUSES = { open: "Yes, freely", restricted: "Only with permission or under conditions", closed: "Closed" };
/** Whoever needs a permission has to read which one: in this contribution, or already published at the place. */
export const lacksRules = ({ status, rules }, place) => status === "restricted" && !rules && !place?.texts?.rules;
export const RULES_PROBLEM = problemOf("place-rules", "Write under “{label}” what to do before flying, or which club or organisation to ask.");
/** Whether an id is that of a landing place, such as pge:landing-123. */
export const isLandingId = (id) => /^[a-z][a-z0-9]*:landing-/u.test(id);
export const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** `rigid` is hang gliding with a rigid wing. The page does not ask for it, but keeps it. */
export const SPORTS = ["paragliding", "hanggliding", "rigid"];
/** The codes of ISO 3166-1, and XK, which is in use for Kosovo. */
export const COUNTRIES = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD " +
  "CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF " +
  "GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN " +
  "KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA " +
  "NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI " +
  "SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI " +
  "VN VU WF WS XK YE YT ZA ZM ZW"
).split(" ");

/** The value of a field as it is checked and sent: without what is not visible. */
function cleanValue({ id, isLong }, values) {
  const text = typedText(String(values[id] ?? ""));
  return (isLong ? text : text.replace(/\s+/gu, " ")).trim();
}
export const cleanValues = (values) => Object.fromEntries(GIVEN_FIELDS.map((field) => [field.id, cleanValue(field, values)]).filter(([, text]) => text !== ""));

/** Whether a text is only the word "null": some program has written it for "no text". */
export const isNullText = (text) => /^\s*null\s*$/iu.test(text);

/** Stands in a correction for an empty list of wind directions, which clears the wind when all three are empty, ways to get there, surfaces or amenities, and removes all contacts of the place. */
export const NONE = "none";
/** A text may be this much longer than its field once it is written with plain letters. */
const PLAIN_FACTOR = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_DAY = "1970-01-01";
/** Control characters without the line feed, and all that are not visible: they hide something or turn the direction. */
const INVISIBLE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\ufff9-\ufffb\p{Default_Ignorable_Code_Point}]/gu;
export const withoutInvisible = (text) => text.replace(INVISIBLE, "");
/** The value of a digit of any script. Unicode has the ten digits of each script in a row, and rows follow each other whole. */
function digitValue(digit) {
  const code = digit.codePointAt(0);
  let first = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first -= 1;
  return String((code - first) % 10);
}
/**
 * The text as it looks: without invisible characters, with plain letters for full-width and similar ones, and with 0 to 9
 * for the digits of all scripts. For all checks of what people send.
 */
export const plainText = (text) => withoutInvisible(text).normalize("NFKC").replace(/(?![0-9])\p{Nd}/gu, digitValue);
/** A letter of a script such as Arabic or Devanagari, which is spelled with the joiners U+200C and U+200D. */
const JOINED_LETTER = /(?![\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])[\p{L}\p{M}]/u;
/** A text as a person sees it: like `withoutInvisible`, but the joiners between such letters stay. */
export const visibleText = (text) =>
  text.replace(INVISIBLE, (char, at) =>
    /[\u200c\u200d]/u.test(char) && [text[at - 1], text[at + 1]].every((next) => JOINED_LETTER.test(next ?? "")) ? char : "",
  );

/** A tab stands between words: without a space they would be glued. */
export const withoutTabs = (text) => text.replace(/\t/gu, " ");
/** A text with the signs that the form lets through. A published one has to be read like this before it is compared with one from the form. */
export const typedText = (text) => visibleText(withoutTabs(text.toWellFormed().replace(/\r\n?/gu, "\n")));

/** Entries of `allowed` from a text such as "S, SW", in the order of `allowed`; undefined when another one is in it. */
function readList(text, allowed) {
  if (text === NONE) return [];
  const entries = text.split(/[\s,;]+/u).filter(Boolean);
  return entries.every((entry) => allowed.includes(entry)) ? allowed.filter((entry) => entries.includes(entry)) : undefined;
}

const LANGUAGE_HINT = "Use the code of a language, for example: en";
const KEYS_HINT = "Leave it as the page has filled it in, or empty.";
const ENTRIES_HINT = "Put a semicolon between two entries, and “remove” before one that is to be taken away.";

/**
 * The changes of a list from a text such as "47.1, 11.1; remove 47.2, 11.2" as `{ added, removed }`; undefined when
 * `reader` cannot read an entry.
 */
function readEntries(text, reader) {
  const entries = text.split(";").map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const value = entry.replace(/^remove\s+/iu, "");
    const isRemoved = value !== entry;
    return { isRemoved, value: reader(value, isRemoved) };
  });
  if (entries.length === 0 || entries.some(({ value }) => value === undefined)) return undefined;
  const unique = (list) => [...new Map(list.map(({ value }) => [JSON.stringify(value), value])).values()];
  return { added: unique(entries.filter((entry) => !entry.isRemoved)), removed: unique(entries.filter((entry) => entry.isRemoved)) };
}

/**
 * Whether a text can be a radio channel, such as "143.9875 MHz" or "UHF CB 20". Between two words is one number or a few
 * digits, so it is no phone number: that would need a consent.
 */
export function isChannel(text) {
  const plain = plainText(text);
  return (
    /^[\p{L}\p{N} .,/+-]{1,40}$/u.test(text) && /\d/u.test(plain) &&
    plain.match(/\d\P{L}*/gu).every((part) => /^\d{1,3}(?:[.,]\d{1,5})?[^\d]*$/u.test(part) || part.replace(/\D/gu, "").length <= 4)
  );
}

/** A channel from a text such as "143.9875 MHz (club)", as `radioText` writes it. */
function readRadio(text) {
  const [, channel, use] = /^([^()]+?)\s*(?:\((\w+)\))?$/u.exec(text) ?? [];
  if (!channel || !isChannel(channel) || (use && !Object.hasOwn(RADIO_USES, use))) return undefined;
  return use ? { channel, use } : { channel };
}
export const radioText = ({ channel, use }) => (use ? `${channel} (${use})` : channel);

/** A scale and a value of it: at most four digits, such as "P3 + 100 h", so it is no phone number. */
export const isLevelSystem = (text) => /^\p{Ll}[\p{Ll}\d-]{1,14}$/u.test(text) && !/\d{2}/u.test(text);
export const isLevelValue = (text) => text.length <= 40 && /^[\p{L}\p{N}](?: ?[\p{L}\p{N}+.,/-])*$/u.test(text) && !/(?:\d\D*){5}/u.test(plainText(text));

/**
 * A level from a text such as "ippi 4" or "bhpa CP + 10 h (hanggliding)", as `levelText` writes it. A published one can
 * be a whole expression of a known scale too, and is removed as it is.
 */
function readLevel(text, isRemoved) {
  const [, name, rest, sport] = /^(\S+) ([^()]+?)\s*(?:\((\w+)\))?$/u.exec(text) ?? [];
  const system = name?.toLowerCase();
  if (!system || !isLevelSystem(system) || (sport && !SPORTS.includes(sport))) return undefined;
  const value = system === "parapro" && !isRemoved ? rest.toUpperCase().replace(/^(?=\d$)/u, "PP") : rest;
  const isValid = Object.hasOwn(LEVELS, system) && !isRemoved ? LEVELS[system].includes(value) : isLevelValue(value);
  if (!isValid) return undefined;
  return sport ? { system, value, sport } : { system, value };
}
/** Tells the levels of a place apart, however a person writes the letters. */
export const levelKey = (level) => levelText(level).toLowerCase();
export const levelText = ({ system, value, sport }) => `${system} ${value}${sport ? ` (${sport})` : ""}`;

const readPhone = (text) => (/^\+?[\d\s()/.-]{3,}$/u.test(text) && /\d{2}/u.test(text) ? text : undefined);
const readEmail = (text) => (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(text) ? text : undefined);
/** An address of a page, also without its beginning. */
function readUrl(text) {
  const url = /^https?:\/\//iu.test(text) ? text : `https://${text}`;
  return /^https?:\/\/[\p{L}\p{N}.-]+\.\p{L}{2,}(?:[:/?#][^\s<>"]*)?$/iu.test(url) ? url : undefined;
}

/**
 * Names a published entry in a contribution without repeating it: a hash (FNV-1a) of what is in it. It only has to tell
 * the entries of one place apart.
 */
function keyOf(...values) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(JSON.stringify(values.map((value) => value ?? "")))) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
export const contactKey = ({ role, name, phone, email, url, note }) => keyOf(role, name, phone, email, url, note);
export const otherNameKey = ({ name, lang }) => keyOf(name, lang);
export const textKey = ({ source, lang, text }) => keyOf(source, lang, text);
/** Names the published translation that a person has seen. */
export const translationKey = (text) => keyOf(text);
/** The text that a draft names by its key, also when its language was unknown then, or another of its sources was the only one. */
export function textOfKey(texts, key) {
  const keysOf = ({ source, sources = [source], lang, text }) =>
    sources.flatMap((it) => [lang, UNKNOWN_LANGUAGE].map((language) => textKey({ source: it, lang: language, text })));
  return texts.find((entry) => textKey(entry) === key) ?? texts.find((entry) => keysOf(entry).includes(key));
}

/** The id of a text in the published files. */
export const readTextId = (text) => (/^[0-9a-f]{16}$/u.test(text) ? text : undefined);
/** A tag such as de or pt-BR. */
export const readTag = (text) => (/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/u.test(text) ? text : undefined);
/** The key of a translation, see translationKey. */
export const readTranslationKey = (text) => (/^[0-9a-f]{8}$/u.test(text) ? text : undefined);
const readLanguage = (text) => LANGUAGES.find((code) => code === text.toLowerCase());
/** The keys of the texts that a person has edited, by their topics, from a text such as "description 1a2b3c4d; rules 5e6f7a8b". */
function readTextKeys(text) {
  const entries = text.split(";").map((entry) => /^\s*([a-z]+) ([0-9a-f]{8})\s*$/u.exec(entry)?.slice(1));
  return entries.every((entry) => entry && Object.values(TEXT_TOPICS).includes(entry[0])) ? Object.fromEntries(entries) : undefined;
}
export const textKeysText = (keys) => Object.entries(keys).map(([topic, key]) => `${topic} ${key}`).join("; ");

/** Whether two tags are of one language: "pt" and "pt-BR" are. */
export const isSameLanguage = (a, b) => a.split("-")[0] === b.split("-")[0];
/**
 * The published texts of a topic that a new one in the language `lang` replaces: only the one that the person has edited,
 * named by its `key`. One without a known language can be edited into any; one in another language is translated, and stays.
 * Without a `key`, or when that text is not there any more, nothing is replaced: the new text comes beside the others.
 */
export const replacedTexts = (texts, { lang, key }) =>
  texts.filter((entry) => key && textKey(entry) === key && (!lang || entry.lang === UNKNOWN_LANGUAGE || isSameLanguage(entry.lang, lang)));

const readRemovedKeys = (text) =>
  /^remove [0-9a-f]{8}(?:\s*;\s*remove [0-9a-f]{8})*$/iu.test(text) ? text.toLowerCase().match(/\b[0-9a-f]{8}\b/gu) : undefined;

export const readId = (text) => (/^[a-z][a-z0-9]{0,15}:[\w.-]{1,60}$/u.test(text) ? text : undefined);

/** The changes of the landing places as `{ added, removed, points }`: ids, and the positions of new landing places. */
function readLandings(text) {
  const entries = readEntries(text, (entry, isRemoved) => (isLandingId(entry) ? readId(entry) : isRemoved ? undefined : readPosition(entry)));
  const isId = (entry) => typeof entry === "string";
  return entries && { added: entries.added.filter(isId), removed: entries.removed, points: entries.added.filter((entry) => !isId(entry)) };
}

function readAltitude(text) {
  const metres = /^-?\d{1,4}$/u.test(text) ? Number(text) + 0 : NaN;
  return metres >= -430 && metres <= 8900 ? metres : undefined;
}

/** A day that exists and is not in the future; one day more for the time zones. */
function readDay(text, now) {
  const time = /^\d{4}-\d{2}-\d{2}$/u.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN;
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== text) return undefined;
  return text >= FIRST_DAY && time <= now.getTime() + DAY_MS ? text : undefined;
}

/** Opens the values for these fields: `given` are those that are there and not too long, `read` reads one of them and notes what is wrong in `problems`. */
function openValues(fields, values) {
  const problems = [];
  const problem = (...given) => {
    problems.push(problemOf(...given));
  };
  const given = new Map();
  for (const field of fields) {
    const { id, max, isLong } = field;
    const text = cleanValue(field, values);
    if (text.length > max) problem(id, ["“{label}” is too long: {count} characters, at most {max} are possible.", { count: text.length, max }]);
    // A sign such as ㌖ stands for a whole word, and the search for contact data spells it out.
    else if (text.normalize("NFKC").length > PLAIN_FACTOR * max) problem(id, "“{label}” is too long when its signs are spelled out.");
    else if (text !== "" && !(isLong && isNullText(text))) given.set(id, text);
  }
  const read = (id, reader, ...hints) => {
    if (!given.has(id)) return undefined;
    const value = reader(given.get(id));
    if (value === undefined) problem(id, "“{label}” cannot be read.", ...hints);
    return value;
  };
  return {
    given, problems, problem, read,
    readText: (id) => read(id, (text) => (/[\p{L}\p{N}]/u.test(text) ? text : undefined), "Write it with letters or digits."),
    readKind: () => read("place-kind", (text) => (Object.hasOwn(KINDS, text) ? text : undefined), "Use launch or landing."),
    readPlaceId: () => read("place-id", readId, "Use an id such as pge:11216 or pge:landing-11216."),
  };
}

export const PLAIN_TEXT_PROBLEM = problemOf(TRANSLATION, "“{label}” has markup or signs that cannot be shown. Write plain text.");
/** What nobody writes in a plain text. src/translation-contribution.mjs checks the rest. */
const MARKUP = /<[a-z/!]|&(?:#x?[\da-f]+|lt|gt|amp|quot|apos|nbsp);|[\p{Co}\uFFFD]/iu;

/** Reads a corrected translation: `textId` names its text, `lang` the language of the translation, `key` the one that the person has seen. */
function readTranslation(values) {
  const { given, problems, problem, read, readText, readKind, readPlaceId } = openValues(TRANSLATION_FIELDS.filter(({ isShown }) => !isShown), values);
  const contribution = {
    action: "translate",
    kind: readKind(),
    id: readPlaceId(),
    textId: read("text-id", readTextId, KEYS_HINT),
    lang: read("translation-language", readTag, LANGUAGE_HINT),
    key: read("replaced-translation", readTranslationKey, KEYS_HINT),
    text: readText(TRANSLATION),
    fields: {},
  };
  for (const { id, isShown } of TRANSLATION_FIELDS) {
    if (!isShown && !given.has(id) && !problems.some(({ field }) => field === id)) problem(id, "“{label}” is missing.");
  }
  if (contribution.text && MARKUP.test(contribution.text)) problems.push(PLAIN_TEXT_PROBLEM);
  const { kind, id } = contribution;
  if (kind && id && isLandingId(id) !== (kind === "landing")) problem("place-kind", "“Kind of place” and “Id” do not fit together.");
  return { contribution, problems };
}

/**
 * Reads the values of a contribution: texts by the ids of the fields, a missing or empty one is not given, nor a long
 * text that is only "null". `published` is the place to correct: what its lists have can be kept, also a value that a page
 * loaded some time ago does not know yet.
 *
 * @returns `{ contribution, problems }`. A problem is as `problemOf` gives it; its text never repeats a value.
 */
export function readValues(values, now = new Date(), published = {}) {
  if (cleanValue(FIELDS[0], values) === "translate") return readTranslation(values);
  const { given, problems, problem, read, readText, readKind, readPlaceId } = openValues(FIELDS, values);
  const readWords = (id, name, words) => read(id, (text) => readList(text, [...new Set([...words, ...(published[name] ?? [])])]), ["Use {words}.", { words: words.join(", ") }]);
  const directions = ["Use {words}, for example: S, SW", { words: DIRECTIONS.join(", ") }];

  const action = read("change-type", (text) => (Object.hasOwn(ACTIONS, text) ? text : undefined), "Use add, correct or gone.");
  const kind = readKind();
  const id = readPlaceId();
  const good = read("wind-good", (text) => readList(text, DIRECTIONS), directions);
  const possible = read("wind-possible", (text) => readList(text, DIRECTIONS), directions);
  const bad = read("wind-bad", (text) => readList(text, DIRECTIONS), directions);
  if (good?.some((direction) => possible?.includes(direction))) problem("wind-possible", "A wind direction is both good and possible.");
  if (bad?.some((direction) => [good, possible].some((list) => list?.includes(direction)))) {
    problem("wind-bad", "A wind direction is both bad and good or possible.");
  }
  const isWindCleared = [good, possible, bad].every((list) => list?.length === 0);
  if ((good || possible) && ![good, possible, bad].some((list) => list?.length > 0) && !isWindCleared) {
    problem("wind-good", ["Choose at least one wind direction, or write {none} in all three fields for the wind to clear it.", { none: NONE }]);
  }
  const fields = {
    name: readText("site-name"),
    position: read("position", readPosition, POSITION_HINT),
    elevation: read("altitude", readAltitude, "Write whole metres above sea level, for example: 1250"),
    country: read("country", (text) => COUNTRIES.find((code) => code === text), "Use the code of two letters, for example: AT"),
    sports: read("sports", (text) => (text === NONE ? undefined : readList(text, SPORTS)), ["Use {words}.", { words: SPORTS.join(", ") }]),
    launchBy: read("launch-type", (text) => (text === NONE ? undefined : readList(text, Object.keys(LAUNCH_METHODS))), "Use hill, winch or both."),
    otherNames: readOtherNames(),
    // Of these lists only those that are given. The first two belong together: before there was a third one, they were all.
    wind: good || possible || bad ? { ...((good || possible) && { good: good ?? [], possible: possible ?? [] }), ...(bad && { bad }) } : undefined,
    description: readText("place-description"),
    warnings: readText("place-warnings"),
    access: readText("place-access"),
    parking: read("place-parking", (text) => readEntries(text, readPosition), `${POSITION_HINT}.`, ENTRIES_HINT),
    landings: read(
      "place-landings",
      readLandings,
      "Use ids of landing places, or the positions of new ones, for example: pge:landing-11216; 47.12345, 11.12345",
      ENTRIES_HINT,
    ),
    status: read("place-status", (text) => (Object.hasOwn(STATUSES, text) ? text : undefined), "Use open, restricted or closed."),
    rules: readText("place-rules"),
    official: read("place-official", (text) => (Object.hasOwn(OFFICIAL, text) ? OFFICIAL[text] : undefined), "Use yes or no."),
    accessBy: readWords("place-access-by", "accessBy", Object.keys(ACCESS_WAYS)),
    surface: readWords("place-surface", "surface", Object.keys(SURFACES)),
    amenities: readWords("place-amenities", "amenities", Object.keys(AMENITIES)),
    radio: read("place-radio", (text) => readEntries(text, readRadio), "Write it like this: 143.9875 MHz (club).", ENTRIES_HINT),
    level: read("pilot-level", (text) => readEntries(text, readLevel), "Write the scale and the value, for example: ippi 4, or parapro PP3.", ENTRIES_HINT),
    contacts: readContacts(),
  };
  /** The changes of the other names as `{ added, removed }`: at most one is added; `removed` are keys. */
  function readOtherNames() {
    const name = readText("other-name");
    const lang = read("other-name-language", readLanguage, LANGUAGE_HINT);
    const removed = read("removed-names", readRemovedKeys, KEYS_HINT) ?? [];
    if (name !== undefined && name === given.get("site-name")) problem("other-name", "“Another name” is the same as “Name”.");
    if (name !== undefined && lang === undefined && !given.has("other-name-language")) {
      problem("other-name-language", "Choose the language of the other name.");
    }
    if (action === "add" && removed.length > 0) problem("removed-names", "Leave “{label}” empty for a new place.");
    const added = name === undefined ? [] : [{ name, lang }];
    return added.length + removed.length > 0 ? { added, removed } : undefined;
  }
  /** The changes of the contacts as `{ added, removed }`: at most one is added; `removed` are keys, or NONE for all of them. */
  function readContacts() {
    const line = given.get("place-contact") ?? "";
    const isNone = line.toLowerCase() === NONE;
    const removed = isNone ? NONE : (readRemovedKeys(line) ?? []);
    const contact = {
      role: read("contact-role", (text) => (Object.hasOwn(CONTACT_ROLES, text) ? text : undefined), ["Use {words}.", { words: Object.keys(CONTACT_ROLES).join(", ") }]),
      name: readText("contact-name"),
      phone: read("contact-phone", readPhone, "Write digits, for example: +43 660 1234567"),
      email: read("contact-email", readEmail, "Write an address, for example: club@example.org"),
      url: read("contact-url", readUrl, "Write an address, for example: https://example.org/"),
      // In the words of the person. The form on GitHub asks for it in the field that the page has for what is removed.
      note: readText("contact-note") ?? (removed.length > 0 ? undefined : readText("place-contact")),
    };
    const consents = read(
      "contact-consent",
      (text) => (text.split(BOX_SEPARATOR).every((it) => [CONTACT_CONSENT, ORGANISATION_CONSENT].includes(it)) ? text.split(BOX_SEPARATOR) : undefined),
      "Leave its text as it is.",
    );
    const filled = Object.entries(contact).filter(([, value]) => value !== undefined);
    if (filled.length === 1 && contact.role) problem("contact-note", "Write how to get in touch, or give a phone number, an e-mail address, a link or a name.");
    const added = filled.length > 0 ? [Object.fromEntries(filled)] : [];
    if (added.length > 0 && ![CONTACT_CONSENT, consentFor(contact.role)].some((text) => consents?.includes(text))) {
      problem("contact-consent", "Tick the box for the contact, or delete the contact. It is published only with this consent.");
    }
    if (action === "add" && removed.length > 0 && !isNone) problem("place-contact", "Nothing can be removed from “{label}” of a new place.");
    // On a new place “none” says that there is no contact.
    return added.length > 0 || (removed.length > 0 && action === "correct") ? { added, removed } : undefined;
  }
  const contribution = {
    action,
    kind,
    id,
    fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
    /** The language of all texts, and which published ones they replace; see `replacedTexts`. */
    language: read("text-language", readLanguage, LANGUAGE_HINT),
    replaced: read("replaced-texts", readTextKeys, KEYS_HINT) ?? {},
    observed: read("observed", (text) => readDay(text, now), "Write a day that is not in the future, for example: 2026-08-15"),
    basis: readText("basis"),
  };

  const wasGiven = (id) => given.has(id) || problems.some((entry) => entry.field === id);
  // Most landing places have no name.
  const forNew = kind === "landing" ? ["position"] : ["site-name", "position"];
  const required = { add: forNew, correct: ["place-id"], gone: ["place-id"] }[action] ?? [];
  // Whoever adds a place has most often been there; what changes published data needs a reason.
  const reason = action === "correct" || action === "gone" ? ["basis"] : [];
  for (const field of ["change-type", "place-kind", ...required, "observed", ...reason]) {
    if (!wasGiven(field)) problem(field, "“{label}” is missing.");
  }
  for (const [name, field] of [["parking", "place-parking"], ["landings", "place-landings"], ["radio", "place-radio"], ["level", "pilot-level"]]) {
    if (action === "add" && fields[name]?.removed.length > 0) problem(field, "Nothing can be removed from “{label}” of a new place.");
  }
  if (action === "add" && lacksRules(fields)) problems.push(RULES_PROBLEM);
  if (action === "add" && given.has("place-id")) problem("place-id", "Leave “{label}” empty for a place that is missing.");
  else if (kind && id && isLandingId(id) !== (kind === "landing")) problem("place-kind", "“Kind of place” and “Id” do not fit together.");
  if (kind === "landing") {
    for (const field of ["launch-type", "wind-good", "wind-possible", "wind-bad", "place-landings"]) {
      if (given.has(field)) problem(field, "Leave “{label}” empty for a landing place.");
    }
  }
  // What says nothing by itself.
  const ACCOMPANYING = ["change-type", "place-kind", "place-id", "other-name-language", "text-language", "replaced-texts", "contact-consent", "observed", "basis"];
  const isOther = ({ id: field }) => !ACCOMPANYING.includes(field) && given.has(field);
  if (action === "correct" && !FIELDS.some(isOther) && problems.length === 0) problem("site-name", "Nothing is changed yet.");
  if (action === "gone") {
    for (const field of FIELDS.filter(isOther)) problem(field.id, "Leave “{label}” empty for a place that is gone.");
  }
  return { contribution, problems };
}
