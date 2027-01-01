// The published texts of a place. Strangers have written them: everything becomes text or a link made here, never markup.

import { isSameLanguage, replacedTexts, UNKNOWN_LANGUAGE } from "./form.js";
import { t } from "./i18n.js";

const TOPIC_NAMES = {
  warnings: t("Warnings"), rules: t("Rules and permission"), description: t("Description"), access: t("How to get there"), weather: t("Weather"), comments: t("Comments"),
};
/** The name of a topic; one that this page does not know yet is named by its key, such as "Night flying" for nightFlying. */
export function topicName(topic) {
  if (Object.hasOwn(TOPIC_NAMES, topic)) return TOPIC_NAMES[topic];
  const words = topic.replace(/([a-z\d])([A-Z])/gu, "$1 $2").replace(/[_-]+/gu, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The texts of a place by topics as `[warnings, others]`, each a list of `[topic, texts]` in the order of TOPIC_NAMES, with the
 * unknown topics at the end. In a topic the texts in the language of the page come first.
 */
export function topicsOf(texts = {}, language) {
  const names = Object.keys(TOPIC_NAMES);
  const place = (topic) => (names.includes(topic) ? names.indexOf(topic) : names.length);
  const isForeign = ({ lang }) => Number(!lang || !isSameLanguage(lang, language));
  const topics = Object.entries(texts)
    .filter(([, entries]) => Array.isArray(entries) && entries.length > 0)
    .sort(([a], [b]) => place(a) - place(b))
    .map(([topic, entries]) => [topic, [...entries].sort((a, b) => isForeign(a) - isForeign(b))]);
  return [topics.filter(([topic]) => topic === "warnings"), topics.filter(([topic]) => topic !== "warnings")];
}

/**
 * The other texts of a topic while one of them is edited: the same fact can have made them outdated too. None for a text that is
 * added. The second argument is that of `replacedTexts`.
 */
export function textsBesideEdited(texts, edited) {
  const replaced = replacedTexts(texts, edited);
  return replaced.length > 0 ? texts.filter((entry) => !replaced.includes(entry)) : [];
}

/** A text in parts: strings, and `{ text, url }` for the addresses of pages in it. */
export function linkParts(text) {
  const parts = [];
  let end = 0;
  for (const { 0: found, index } of text.matchAll(/\bhttps?:\/\/[^\s<>"“”«»]+/giu)) {
    // What closes the sentence or the bracket around the address is not a part of it.
    let length = found.length;
    let surplus = found.split(")").length - found.split("(").length;
    for (; length > 0; length -= 1) {
      const last = found[length - 1];
      if (last === ")" && surplus > 0) surplus -= 1;
      else if (!".,;:!?'’*]}".includes(last)) break;
    }
    const address = found.slice(0, length);
    if (!URL.canParse(address)) continue;
    parts.push(text.slice(end, index), { text: address, url: new URL(address).href });
    end = index + address.length;
  }
  return [...parts, text.slice(end)].filter((part) => part !== "");
}

/**
 * Whether somebody reads a text in `lang` rather than its translation into `into`: when the browser names that language, and not
 * after the other one.
 */
export function readsOriginal(lang, into, languages) {
  const place = (tag) => languages.findIndex((it) => isSameLanguage(it, tag));
  return place(lang) >= 0 && (place(into) < 0 || place(lang) < place(into));
}

/** A text as nodes, with its addresses of pages as links. */
export const linkedText = (text) =>
  linkParts(text).map((part) => {
    if (typeof part === "string") return part;
    const link = Object.assign(document.createElement("a"), { href: part.url, target: "_blank", rel: "noopener nofollow" });
    link.append(part.text);
    return link;
  });

/** A published text with its sources and language. `languageName` gives the name of a language. */
export function publishedText({ source, sources = [source], lang, text }, languageName) {
  const isKnown = Boolean(lang) && lang !== UNKNOWN_LANGUAGE;
  const original = document.createElement("span");
  original.dir = "auto";
  if (isKnown) original.lang = lang;
  original.append(...linkedText(text));
  const origin = document.createElement("span");
  origin.className = "origin";
  origin.append(`${sources.join(", ")}${isKnown ? `, ${languageName(lang)}` : ""}: `);
  const box = document.createElement("div");
  box.className = "published";
  box.append(origin, original);
  return box;
}

/**
 * The translation of a text to show, as `{ lang, text, isByPerson }`; undefined without one, and for a text in the language of the
 * page: that is read as it is, whatever the dictionaries have. `dictionaries` are the lists of ./translations.js in the order in
 * which they count: the language of the page, then English. A person counts more than a machine.
 */
export function translationOf({ id, lang }, dictionaries, language) {
  if (isSameLanguage(lang, language)) return undefined;
  for (const { lang: into, translations, machineTranslations } of dictionaries) {
    const text = translations[id] ?? machineTranslations[id];
    if (text !== undefined) return { lang: into, text, isByPerson: Object.hasOwn(translations, id) };
  }
  return undefined;
}

/**
 * A published text for reading: its translation is shown and the original is one tap away, or the other way round for those who
 * read the original. That of a machine is marked. `button` stands below the translation, wherever that is. The form about a place shows and
 * takes only originals, `publishedText`.
 */
export function translatedText(entry, { lang: into, text, isByPerson }, { languages, languageName, button }) {
  const mark = isByPerson ? [] : [Object.assign(document.createElement("p"), { className: "machine", textContent: t("Machine translation, can be wrong") })];
  const original = [publishedText(entry, languageName)];
  const translation = [...mark, publishedText({ source: entry.source, sources: entry.sources, lang: into, text }, languageName), ...(button ? [button] : [])];
  const isOriginalFirst = readsOriginal(entry.lang, into, languages);
  const summary = document.createElement("summary");
  summary.append(isOriginalFirst ? t("Translation: {language}", { language: languageName(into) }) : t("Original: {language}", { language: languageName(entry.lang) }));
  const other = document.createElement("details");
  other.append(summary, ...(isOriginalFirst ? translation : original));
  const box = document.createElement("div");
  box.className = "translated";
  box.append(...(isOriginalFirst ? original : translation), other);
  return box;
}
