// The published texts of a place. Strangers have written them: everything becomes text or a link made here, never markup.

import { isSameLanguage, UNKNOWN_LANGUAGE } from "./form.js";

const TOPIC_NAMES = {
  warnings: "Warnings", rules: "Rules and permission", description: "Description", access: "How to get there", weather: "Weather", comments: "Comments",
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

/** A text in parts: strings, and `{ text, url }` for the addresses of pages in it. */
export function linkParts(text) {
  const parts = [];
  let end = 0;
  for (const { 0: found, index } of text.matchAll(/\bhttps?:\/\/[^\s<>"“”«»]+/giu)) {
    // What closes the sentence or the bracket around the address is not a part of it.
    let address = found;
    for (;;) {
      const shorter = address.replace(/[.,;:!?'’*]+$/u, "");
      const isOpen = shorter.endsWith(")") && shorter.split(")").length > shorter.split("(").length;
      const next = isOpen || /[\]}]$/u.test(shorter) ? shorter.slice(0, -1) : shorter;
      if (next === address) break;
      address = next;
    }
    if (!URL.canParse(address)) continue;
    parts.push(text.slice(end, index), { text: address, url: new URL(address).href });
    end = index + address.length;
  }
  return [...parts, text.slice(end)].filter((part) => part !== "");
}

/** A published text with its source and language. `languageName` gives the name of a language. */
export function publishedText({ source, lang, text }, languageName) {
  const isKnown = Boolean(lang) && lang !== UNKNOWN_LANGUAGE;
  const original = document.createElement("span");
  original.dir = "auto";
  if (isKnown) original.lang = lang;
  original.append(...linkParts(text).map((part) => {
    if (typeof part === "string") return part;
    const link = Object.assign(document.createElement("a"), { href: part.url, target: "_blank", rel: "noopener nofollow" });
    link.append(part.text);
    return link;
  }));
  const origin = document.createElement("span");
  origin.className = "origin";
  origin.append(`${source}${isKnown ? `, ${languageName(lang)}` : ""}: `);
  const box = document.createElement("div");
  box.className = "published";
  box.append(origin, original);
  return box;
}
