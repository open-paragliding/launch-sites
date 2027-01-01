// The page translations/ of the published site: the archive of each language with how much is translated, and how a program or a
// translator goes on. The languages and numbers come from the built files, the form of the page is that of the landing page.

import { FORMAT } from "../site/contribute/form.js";
import { TRANSLATIONS } from "./formats/translations.mjs";
import { DOCS_URL, foot, head, html, languageName, linkTo, REPOSITORY_URL, sayIn, sizeText, strong, themeButton, TITLE } from "./landing-page.mjs";
import { TRANSLATED } from "./site-pages.mjs";

const GUIDE_URL = `${REPOSITORY_URL}/blob/master/docs/machine-translation/README.md`;

/** The name of a language as a title: many languages write it with a small letter. */
const titleOf = (name, language) => name.replace(/^./u, (first) => first.toLocaleUpperCase(language));

function languageCard(say, { lang, address, bytes, percent }) {
  const { parts, language } = say;
  const name = titleOf(languageName(say, lang), language);
  return html`<li class="source">
    <h3>${name}</h3>
    <p class="source-count">${parts("{percent} of the texts are translated", { percent: strong((percent / 100).toLocaleString(language, { style: "percent" })) })}</p>
    <p class="downloads"><a href="../${address}" aria-label="${name}, ZIP">ZIP <span>${sizeText(say, bytes)}</span></a></p>
  </li>`;
}

/**
 * The page.
 *
 * @param archives those of the combined database, see buildSite
 * @param language the language of the page
 * @param texts its translations by the English texts
 */
export function translationsPage({ archives, language = "en", texts }) {
  const say = sayIn(language, texts);
  const { t, parts } = say;
  const description = t("The texts about the launches and landing places, such as rules and warnings, in other languages.");
  const indexes = archives.filter(({ hasFiles }) => hasFiles).map(({ lang }) => `${FORMAT}/${TRANSLATIONS}/${lang}/index.json`);
  const page = html`${head(say, { page: TRANSLATED, title: `${t("Translations")} – ${TITLE}`, description })}
<body>
<header class="top">
  ${themeButton(say)}
  <p class="label"><a href="../" translate="no">${TITLE}</a></p>
  <h1>${t("Translations")}</h1>
  <p class="lead">${description}</p>
</header>
<main class="translations">

<section class="band" aria-labelledby="files-title">
  <h2 id="files-title">${t("Download the files")}</h2>
  <p class="intro">${t("Each ZIP has all launches and landing places of the combined database in GeoJSON, with the translations beside the original texts.")}
    ${t("The percentage counts the texts that are known to be in another language.")}</p>
  <ul class="sources">
    ${archives.map((archive) => languageCard(say, archive))}
  </ul>
</section>

<section class="band notes">
  <div>
    <h2>${t("Show the original too")}</h2>
    <p>${t("A machine has made the translations, except where a person has translated a text. A machine can be wrong, and pilots decide by these texts: show the original with the translation.")}</p>
  </div>
  <div>
    <h2>${t("For programs")}</h2>
    <p>${parts("Each language is also in small files, by source and area of the map. The {id} of a text leads to its translation: {format:how to read the files}.", { id: html`<code>id</code>`, format: linkTo(`${DOCS_URL}/format.md#translations`) })}</p>
    <ul>
      ${indexes.map((file) => html`<li><a href="../${file}"><code>${file}</code></a></li>`)}
    </ul>
  </div>
  <div>
    <h2>${t("Help to translate")}</h2>
    <p>${parts("Your AI agent can translate a part of the texts, into these languages or a new one. {guide:The guide} says how.", { guide: linkTo(GUIDE_URL) })}</p>
  </div>
</section>

</main>
${foot(say, TRANSLATED)}
</body>
</html>
`;
  return page.text;
}
