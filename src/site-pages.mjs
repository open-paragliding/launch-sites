// Makes the pages of site/ in the other languages: /de/contribute/ beside /contribute/. The page in English is the pattern, and
// its texts are the keys of the translations. Without another language it stays as it is.

import path from "node:path";

export const SITE_URL = "https://openlaunches.org/";
const PAGE = "contribute/";
const ENGLISH = { en: "English" };

const TRANSLATED_META = /\b(?:name="description"|property="og:(?:title|description|image:alt)")/u;
const VOID_TAGS = new Set(["area", "base", "br", "col", "hr", "img", "input", "link", "meta", "source", "wbr"]);
const escapeText = (text) => text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/"/gu, "&quot;");
const readText = (text) => text.replace(/&quot;/gu, '"').replace(/&lt;/gu, "<").replace(/&amp;/gu, "&");
const attributeOf = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`, "u").exec(tag)?.[1];

/**
 * The page with each text replaced by what `translate` gives for it: the texts between the tags, and those of aria-label,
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
    const names = name === "meta" ? (TRANSLATED_META.test(part) ? "content" : undefined) : "aria-label|placeholder";
    return names ? part.replace(new RegExp(`(\\s(?:${names})=")([^"]*)"`, "gu"), (_, start, text) => `${start}${translated(text)}"`) : part;
  });
}

/** The texts of a page that `translatePage` asks for, each once. */
export function textsOfPage(html) {
  const texts = new Set();
  translatePage(html, (text) => (texts.add(text), text));
  return [...texts];
}

const addressOf = (language) => `${SITE_URL}${language === "en" ? "" : `${language}/`}${PAGE}`;

/** Puts what belongs to the choice of a language into the English page: see site/language.js. */
function withLanguages(html, languages) {
  const all = Object.entries({ ...ENGLISH, ...languages });
  const put = (text, mark, added) => {
    if (text.split(mark).length !== 2) throw new Error(`The page must have ${mark} once`);
    return text.replace(mark, () => added + mark);
  };
  const alternates = [...all.map(([code]) => [code, code]), ["x-default", "en"]]
    .map(([name, code]) => `<link rel="alternate" hreflang="${name}" href="${addressOf(code)}">\n`).join("");
  const script = `<script src="../language.js" data-languages="${Object.keys(languages).join(" ")}"></script>\n`;
  const links = all.map(([code, name]) =>
    `<li><a href="../${code === "en" ? `${PAGE}?language=en` : `${code}/${PAGE}`}" hreflang="${code}" lang="${code}" translate="no">${name}</a></li>\n`).join("");
  const choice = `<details id="language">\n<summary><span class="hidden-text">Language:</span> <span id="language-name" translate="no">English</span></summary>\n<ul>\n${links}</ul>\n</details>\n`;
  const stored = "<p>If you choose a language, this browser keeps your choice.</p>\n";
  // The script comes first: it leads on before anything is loaded and drawn.
  return put(put(put(put(html, "<title>", script), "</head>", alternates), "</header>", choice), "<p>“Delete my account”", stored);
}

/** The English page for the folder of another language, with its texts, its addresses and its name. */
function pageIn(html, { language, name, texts }) {
  const missing = [];
  const page = translatePage(html, (text) => {
    if (Object.hasOwn(texts, text)) return texts[text];
    missing.push(text);
    return text;
  });
  if (missing.length > 0) throw new Error(`The page has no text in ${language} for: ${missing.join(" | ")}`);
  return page
    .replace('<html lang="en">', `<html lang="${language}">`)
    .replace(/(\s(?:href|src)=")(?![a-z]+:|#)([^"]*)"/gu, (_, start, address) => `${start}../../${path.posix.join(PAGE, address).replace(/^\.\//u, "")}"`)
    .replace(`<link rel="canonical" href="${addressOf("en")}">`, `<link rel="canonical" href="${addressOf(language)}">\n<link rel="modulepreload" href="../../${PAGE}texts/${language}.js">`)
    .replace(`<meta property="og:url" content="${addressOf("en")}">`, `<meta property="og:url" content="${addressOf(language)}">`)
    .replace('<span id="language-name" translate="no">English</span>', `<span id="language-name" translate="no">${name}</span>`);
}

function sitemap(languages) {
  const codes = ["en", ...Object.keys(languages)];
  const alternates = codes.length === 1 ? "" : codes.map((code) => `\n    <xhtml:link rel="alternate" hreflang="${code}" href="${addressOf(code)}"/>`).join("");
  const urls = [`<loc>${SITE_URL}</loc>`, ...codes.map((code) => `<loc>${addressOf(code)}</loc>${alternates}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${alternates && ' xmlns:xhtml="http://www.w3.org/1999/xhtml"'}>
${urls.map((url) => `  <url>${url}${url.includes("\n") ? "\n  " : ""}</url>\n`).join("")}</urlset>
`;
}

/**
 * The files of the page in all languages, by their path in the site, and the list of the pages for search engines.
 *
 * @param html the page site/contribute/index.html
 * @param languages the names by code, as PAGE_LANGUAGES
 * @param texts the translations of the page by code
 */
export function sitePages(html, { languages, texts }) {
  const pages = new Map([["sitemap.xml", sitemap(languages)]]);
  if (Object.keys(languages).length === 0) return pages;
  const page = withLanguages(html, languages);
  pages.set(`${PAGE}index.html`, page);
  for (const [language, name] of Object.entries(languages)) pages.set(`${language}/${PAGE}index.html`, pageIn(page, { language, name, texts: texts[language] }));
  return pages;
}

/** The texts of the page with the choice of a language: the keys that a translation of the page has. */
export const keysOfPage = (html) => textsOfPage(withLanguages(html, { xx: "xx" }));

/** Checks the pages of a built site. `read` gives the text of a file by its path, undefined when it is missing. */
export async function pageErrors(read, languages) {
  const errors = [];
  const codes = Object.keys(languages);
  for (const code of ["en", ...codes]) {
    const folder = `${code === "en" ? "" : `${code}/`}${PAGE}`;
    const html = await read(`${folder}index.html`);
    if (html === undefined) {
      errors.push(`${folder}index.html is missing`);
      continue;
    }
    const wrong = (text) => errors.push(`${folder}index.html ${text}`);
    if (!html.includes(`<html lang="${code}">`)) wrong(`is not marked as ${code}`);
    if (!html.includes(`<link rel="canonical" href="${addressOf(code)}">`)) wrong("does not name its own address");
    if (code !== "en" && (await read(`${PAGE}texts/${code}.js`)) === undefined) wrong("has no texts for its scripts");
    if (codes.length > 0) {
      for (const other of ["en", ...codes]) if (!html.includes(`hreflang="${other}" href="${addressOf(other)}"`)) wrong(`does not name the page in ${other}`);
    }
    for (const [, address] of html.matchAll(/\s(?:href|src)="(?![a-z]+:|#)([^"?#]*)[^"]*"/gu)) {
      const file = path.posix.join(folder, address);
      if ((await read(/(?:^\.|\/)$/u.test(file) ? path.posix.join(file, "index.html") : file)) === undefined) wrong(`leads to ${address}, which is missing`);
    }
  }
  return errors;
}
