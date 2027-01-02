// Makes the pages of the site in the other languages: /de/ beside /, /de/contribute/ beside /contribute/ and so on. The English page is
// the pattern. Without another language it stays as it is.
//
// `languages` are everywhere the ones beside English by their code, as `{ name, texts }`, see page-texts.mjs.

import path from "node:path";

import { translator } from "../site/contribute/i18n.js";

export const SITE_URL = "https://openlaunches.org/";
/** The same files on another host. */
export const SECOND_URL = "https://open-paragliding.github.io/launch-sites/";
/** The pages by their address in English. */
export const LANDING = "";
export const CONTRIBUTE = "contribute/";
export const TRANSLATED = "translations/";
export const PRIVACY = "privacy/";
const PAGES = [LANDING, CONTRIBUTE, TRANSLATED, PRIVACY];
/** What the choice of a language puts into the pages. */
const CHOICE = "Language:";
const STORED = "If you choose a language, this browser keeps your choice.";

const TRANSLATED_META = /\b(?:name="description"|property="og:(?:title|description|image:alt)")/u;
const VOID_TAGS = new Set(["area", "base", "br", "col", "hr", "img", "input", "link", "meta", "source", "wbr"]);
const escapeText = (text) => text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/"/gu, "&quot;");
const readText = (text) => text.replace(/&quot;/gu, '"').replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&amp;/gu, "&");
const attributeOf = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`, "u").exec(tag)?.[1];

/**
 * The page with each text replaced by what `translate` gives for it: the texts between the tags, and those of aria-label, alt,
 * placeholder and the descriptions in the head. An element with translate="no" keeps its own.
 */
export function translatePage(html, translate) {
  const translated = (text) => {
    const [, before, inner, after] = /^(\s*)([^]*?)(\s*)$/u.exec(text);
    return /\p{L}/u.test(inner) ? before + escapeText(translate(readText(inner))) + after : text;
  };
  /** The names of the open elements inside one with translate="no", with it. */
  const kept = [];
  return html.replace(/<!--[^]*?-->|<!DOCTYPE[^>]*>|<\/?([a-z][\w-]*)[^>]*>|[^<]+/giu, (part, name) => {
    if (!part.startsWith("<")) return kept.length > 0 ? part : translated(part);
    if (!name) return part;
    if (part.startsWith("</")) {
      if (kept.length > 0) kept.pop();
      return part;
    }
    const isKept = kept.length > 0 || attributeOf(part, "translate") === "no";
    if (isKept && !VOID_TAGS.has(name) && !part.endsWith("/>")) kept.push(name);
    if (isKept) return part;
    const names = name === "meta" ? (TRANSLATED_META.test(part) ? "content" : undefined) : "aria-label|alt|placeholder";
    return names ? part.replace(new RegExp(`(\\s(?:${names})=")([^"]*)"`, "gu"), (_, start, text) => `${start}${translated(text)}"`) : part;
  });
}

/** The texts of a page that `translatePage` asks for, each once. */
export function textsOfPage(html) {
  const texts = new Set();
  translatePage(html, (text) => (texts.add(text), text));
  return [...texts];
}

/** The texts to translate of the contribution page and of the choice of a language. */
export const keysOfPage = (html) => [...new Set([...textsOfPage(html), CHOICE, STORED])];

const folderOf = (language) => (language === "en" ? "" : `${language}/`);
const addressOf = (page, language) => `${SITE_URL}${folderOf(language)}${page}`;
const alternatesOf = (page, languages) => ["en", ...Object.keys(languages)].map((code) => [code, addressOf(page, code)]);

/**
 * Puts a page, whose texts are in `language` already, at its address: its links lead to the pages in the same language and to
 * the files that all share, and it has the choice of a language, see site/language.js.
 */
export function placePage(html, { page, language, languages }) {
  if (Object.keys(languages).length === 0) return html;
  const { t } = translator(language, languages[language]?.texts);
  const root = "../".repeat(`${folderOf(language)}${page}`.split("/").length - 1);
  const put = (text, mark, added) => {
    if (text.split(mark).length !== 2) throw new Error(`The page /${page} must have ${mark} once`);
    return text.replace(mark, () => added + mark);
  };
  const instead = (text, old, added) => put(text, old, added).replace(added + old, () => added);
  const placed = (address) => {
    const target = path.posix.join(page, address).replace(/^\.\/?/u, "");
    return `${root}${PAGES.includes(target) ? folderOf(language) : ""}${target}` || "./";
  };
  let text = html;
  if (language !== "en") {
    text = text.replace(/(\s(?:href|src|srcset)=")(?![a-z]+:|#)([^"]*)"/gu, (_, start, address) => `${start}${placed(address)}"`);
    text = instead(text, '<html lang="en">', `<html lang="${language}">`);
    text = instead(text, `<link rel="canonical" href="${addressOf(page, "en")}">`, `<link rel="canonical" href="${addressOf(page, language)}">`);
    text = instead(text, `<meta property="og:url" content="${addressOf(page, "en")}">`, `<meta property="og:url" content="${addressOf(page, language)}">`);
  }
  const alternates = [...alternatesOf(page, languages), ["x-default", addressOf(page, "en")]]
    .map(([code, address]) => `<link rel="alternate" hreflang="${code}" href="${address}">\n`).join("");
  const preload = page === CONTRIBUTE && language !== "en" ? `<link rel="modulepreload" href="${root}${CONTRIBUTE}texts/${language}.js">\n` : "";
  const names = Object.entries({ en: { name: "English" }, ...languages }).map(([code, { name }]) => [code, escapeText(name)]);
  const links = names.map(([code, name]) =>
    `<li><a href="${`${root}${folderOf(code)}${page}` || "./"}${code === "en" ? "?language=en" : ""}" hreflang="${code}" lang="${code}" translate="no">${name}</a></li>\n`).join("");
  const choice = `<details id="language">
<summary><span class="hidden-text">${escapeText(t(CHOICE))}</span> <span translate="no">${Object.fromEntries(names)[language]}</span></summary>
<ul>
${links}</ul>
</details>
`;
  // The line at the bottom with the two addresses of the site leads to the same page in the same language.
  text = text.replace(/<footer[^]*<\/footer>/u, (footer) => [SITE_URL, SECOND_URL].reduce((it, site) =>
    it.replaceAll(`href="${site}${page}"`, `href="${site}${folderOf(language)}${page}${language === "en" ? "?language=en" : ""}"`), footer));
  // The script comes first: it leads on before anything is loaded and drawn.
  text = put(text, "<title>", `<script src="${root}language.js" data-languages="${Object.keys(languages).join(" ")}"></script>\n`);
  text = put(put(text, "</head>", alternates + preload), "</header>", choice);
  return page === CONTRIBUTE ? put(text, "</details>\n</section>\n</details>", `<p>${escapeText(t(STORED))}</p>\n`) : text;
}

function sitemap(languages) {
  const hasOthers = Object.keys(languages).length > 0;
  const urls = PAGES.flatMap((page) => {
    const pages = alternatesOf(page, languages);
    const alternates = pages.map(([code, address]) => `\n    <xhtml:link rel="alternate" hreflang="${code}" href="${address}"/>`).join("");
    return pages.map(([, address]) => `  <url><loc>${address}</loc>${hasOthers ? `${alternates}\n  ` : ""}</url>\n`);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${hasOthers ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : ""}>
${urls.join("")}</urlset>
`;
}

/**
 * The contribution page in all languages with the texts of its scripts, by their path in the site, and the list of all pages for
 * search engines.
 *
 * @param html the page site/contribute/index.html
 * @param scriptKeys the texts that its scripts show
 */
export function contributePages(html, { languages, scriptKeys }) {
  const files = new Map([["sitemap.xml", sitemap(languages)]]);
  for (const language of ["en", ...Object.keys(languages)]) {
    const { texts } = languages[language] ?? {};
    const page = texts ? translatePage(html, translator(language, texts).t) : html;
    files.set(`${folderOf(language)}${CONTRIBUTE}index.html`, placePage(page, { page: CONTRIBUTE, language, languages }));
    if (texts) {
      const own = Object.fromEntries(scriptKeys.filter((key) => Object.hasOwn(texts, key)).map((key) => [key, texts[key]]));
      files.set(`${CONTRIBUTE}texts/${language}.js`, `export default ${JSON.stringify(own, null, 1)};\n`);
    }
  }
  return files;
}

/** Checks the pages of a built site. `read` gives the text of a file by its path, undefined when it is missing. */
export async function pageErrors(read, codes) {
  const errors = [];
  const all = ["en", ...codes];
  for (const [page, code] of PAGES.flatMap((it) => all.map((language) => [it, language]))) {
    const folder = `${folderOf(code)}${page}`;
    const html = await read(`${folder}index.html`);
    if (html === undefined) {
      errors.push(`${folder}index.html is missing`);
      continue;
    }
    const wrong = (text) => errors.push(`${folder}index.html ${text}`);
    if (!html.includes(`<html lang="${code}">`)) wrong(`is not marked as ${code}`);
    if (!html.includes(`<link rel="canonical" href="${addressOf(page, code)}">`)) wrong("does not name its own address");
    if (codes.length > 0) {
      for (const other of all) if (!html.includes(`hreflang="${other}" href="${addressOf(page, other)}"`)) wrong(`does not name the page in ${other}`);
    }
    for (const [, address] of html.matchAll(/\s(?:href|src|srcset)="(?![a-z]+:|#)([^"?#]*)[^"]*"/gu)) {
      const file = path.posix.join(folder, address);
      if ((await read(/(?:^\.|\/)$/u.test(file) ? path.posix.join(file, "index.html") : file)) === undefined) wrong(`leads to ${address}, which is missing`);
    }
  }
  return errors;
}
