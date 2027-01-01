// The page translations/ of the published site: the archive with everything, the file of each language with how much is
// translated, and how an app or a translator goes on. The languages and numbers come from the built files, the form of the page is
// that of the landing page.

import { archiveLink, DOCS_URL, foot, head, html, languageName, linkTo, REPOSITORY_URL, sayIn, sizeText, strong, themeButton, TITLE } from "./landing-page.mjs";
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
    <p class="downloads"><a href="../${address}" aria-label="${name}, JSON">JSON <span>${sizeText(say, bytes)}</span></a></p>
  </li>`;
}

/**
 * The page.
 *
 * @param translated what there is with translations, see offerOf in build-site.mjs
 * @param language the language of the page
 * @param texts its translations by the English texts
 */
export function translationsPage({ translated, language = "en", texts }) {
  const say = sayIn(language, texts);
  const { t, parts } = say;
  const description = t("The texts about the launches and landing places, such as rules and warnings, in other languages.");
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
  <p class="intro">${parts("One ZIP has all launches and landing places of the combined database in GeoJSON, and a file of translations for each language. The {id} of a text in the GeoJSON leads to its translation.", { id: html`<code>id</code>` })}</p>
  ${archiveLink(say, translated.archive, "../")}
</section>

<section class="band" aria-labelledby="languages-title">
  <h2 id="languages-title">${t("Translations by language")}</h2>
  <p class="intro">${t("Each language is also a file of its own.")}
    ${t("The percentage counts the texts that are known to be in another language.")}</p>
  <ul class="sources">
    ${translated.languages.map((file) => languageCard(say, file))}
  </ul>
</section>

<section class="band notes">
  <div>
    <h2>${t("Show the original too")}</h2>
    <p>${t("A machine has made the translations, except where a person has translated a text. A machine can be wrong, and pilots decide by these texts: show the original with the translation.")}</p>
  </div>
  <div>
    <h2>${t("For apps")}</h2>
    <p>${parts("An app can also load the translations in small files, by source and area of the map: {format:how to read them}.", { format: linkTo(`${DOCS_URL}/format.md#translations`) })}</p>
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
