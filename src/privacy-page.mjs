// The page privacy/ of the published site, made from docs/privacy.md. The document uses a small part of Markdown: one title, headings,
// paragraphs and lists, in them bold and slanted words and links. Each of these is one text to translate, see docs/languages.md.

import { readFileSync } from "node:fs";

import { foot, head, html, sayIn, themeButton, TITLE } from "./landing-page.mjs";
import { PRIVACY, SITE_URL } from "./site-pages.mjs";

const KINDS = { "# ": "title", "## ": "heading", "- ": "item", "": "paragraph" };

/**
 * The document as `[{ kind, text, link }]`, `kind` being one of KINDS. In `text` bold words are `{strong:words}`, slanted ones
 * `{em:words}` and a link is `{link:words}`, as i18n.js takes them; `link` is its address.
 */
export function blocksOf(markdown) {
  return markdown.trim().split(/\n{2,}|\n(?=- )/u).map((block) => {
    const [, mark, source] = /^(# |## |- |)([^]*)$/u.exec(block.replace(/\n\s*/gu, " "));
    const links = [];
    const text = source
      .replace(/\*\*([^*]+)\*\*/gu, "{strong:$1}")
      .replace(/\*([^*]+)\*/gu, "{em:$1}")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/gu, (_, words, address) => (links.push(address), `{link:${words}}`));
    if (links.length > 1 || text.split("{strong:").length > 2 || text.split("{em:").length > 2 || /[*`#[\]<>|]/u.test(text)) throw new Error(`docs/privacy.md has more Markdown than the page can show: ${block}`);
    return { kind: KINDS[mark], text, link: links[0] };
  });
}

const BLOCKS = blocksOf(readFileSync(new URL("../docs/privacy.md", import.meta.url), "utf8"));
/** The texts of the page to translate. */
export const PRIVACY_TEXTS = BLOCKS.map(({ text }) => text);

/** The page in a language; `texts` are its translations by the English texts. */
export function privacyPage({ language = "en", texts }) {
  const say = sayIn(language, texts);
  const [title, lead, ...blocks] = BLOCKS;
  const show = ({ text, link }) => say.parts(text, {
    strong: (words) => html`<strong>${words}</strong>`,
    em: (words) => html`<em>${words}</em>`,
    // A link to this site stays on the host and in the language of the page.
    link: (words) => html`<a href="${link?.replace(SITE_URL, "../")}">${words}</a>`,
  });
  const body = blocks.map((block, index) => {
    if (block.kind === "heading") return html`<h2>${show(block)}</h2>\n`;
    if (block.kind === "paragraph") return html`<p>${show(block)}</p>\n`;
    return html`${blocks[index - 1]?.kind !== "item" && html`<ul>\n`}<li>${show(block)}</li>\n${blocks[index + 1]?.kind !== "item" && html`</ul>\n`}`;
  });
  const page = html`${head(say, { page: PRIVACY, title: `${say.t(title.text)} – ${TITLE}`, description: say.t(lead.text) })}
<body>
<header class="top">
  ${themeButton(say)}
  <p class="label"><a href="../" translate="no">${TITLE}</a></p>
  <h1>${show(title)}</h1>
  <p class="lead">${show(lead)}</p>
</header>
<main class="band document">
${body}</main>
${foot(say, PRIVACY)}
</body>
</html>
`;
  return page.text;
}
