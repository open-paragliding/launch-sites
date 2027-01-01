// A corrected translation of a contribution: what it changes in translations/<lang>/people/. The original never changes. The person sends the
// id of the original, the language, a key of the translation that they have seen, and their own text; all else comes from the data here.

import { ANSWERS } from "../site/contribute/answers.js";
import { addressOf } from "../site/contribute/address.js";
import { cleanValues, PLAIN_TEXT_PROBLEM, TRANSLATION, translationKey } from "../site/contribute/form.js";
import { contactsOfOriginal, removedNote, withoutHiddenPersonalData } from "../site/contribute/personal-data.js";
import { numberDifferences } from "./compare-translations.mjs";
import { cleanText } from "./model.mjs";
import { isOfOrganisation } from "./organisation-contacts.mjs";
import { SITE_URL } from "./site-pages.mjs";
import { entriesText, idInLanguage, textFile } from "./text-files.mjs";
import { newLinks, translationTextErrors } from "./translation-texts.mjs";
import { chooseTranslations, outdatedFiles, peopleFiles } from "./translations.mjs";

const PAGE_ZOOM = 15;
const pageOf = ({ id, lat, lon }) => `${SITE_URL}contribute/${addressOf({ id, lat, lon, zoom: PAGE_ZOOM })}`;

/**
 * The published translation that a contribution corrects, as `{ topic, original, before }`: `original` is the entry of the text, `before`
 * what is published now; or `{ problem }`. `place` is the published place, undefined when it is gone.
 */
export function correctedTranslation({ textId, lang }, { place, sets, translations }) {
  const texts = Object.entries(place?.texts ?? {}).flatMap(([topic, entries]) => entries.map((entry) => ({ topic, original: entry })));
  const found = texts.find(({ original }) => idInLanguage(original) === textId);
  if (!found) return { problem: ANSWERS.textGone };
  const stored = translations.get(lang);
  const before = stored && chooseTranslations(sets, lang, stored).choose(found.original);
  return before ? { ...found, before } : { problem: ANSWERS.noTranslation };
}

/** The values for who reads the issue, see TRANSLATION_FIELDS; none when the translation is not there. */
export function shownValues(contribution, about) {
  const { topic, original, before } = correctedTranslation(contribution, about);
  if (!original) return {};
  return { "place-link": pageOf(about.place), "text-topic": topic, "original-text": original.text, "translation-before": before.text };
}

/** As the plan of any other contribution, see planContribution. `now` is the day of the translation. */
export function planTranslation({ contribution, issue, place, sets, sources, translations, now = new Date() }) {
  const { textId, lang, key } = contribution;
  const { topic, original, before, problem } = correctedTranslation(contribution, { place, sets, translations });
  if (problem) return { problems: [problem] };
  // A stored text can have only the contacts of organisations, also where its original has others with a consent.
  const isInOriginal = contactsOfOriginal(original.text);
  const cleaned = withoutHiddenPersonalData(contribution.text, (contact) => isInOriginal(contact) && isOfOrganisation(contact));
  const text = cleanText(cleaned);
  if (text === undefined || translationTextErrors(text).length > 0) return { problems: [PLAIN_TEXT_PROBLEM.text] };
  if (text === cleanValues({ [TRANSLATION]: before.text })[TRANSLATION]) return { problems: [ANSWERS.sameTranslation] };

  const places = sources.map((source) => ({
    key: source.key,
    topics: [...source.launches, ...source.landings].flatMap(({ id, texts = {} }) => Object.keys(texts).filter((name) => texts[name].some((it) => idInLanguage(it) === textId)).map((name) => `${id} ${name}`)),
  }));
  const topics = places.flatMap((source) => source.topics);
  // Every source that has the text, and every file that has an older one: of several the build takes the latest, and a day can have two.
  const { people } = translations.get(lang);
  const entry = { text, date: now.toISOString().slice(0, 10), issue };
  const files = new Map(places.filter((source) => source.topics.length > 0 || people.get(source.key)?.[textId]).map((source) =>
    [textFile(peopleFiles(lang), source.key), entriesText({ ...people.get(source.key), [textId]: entry })]));
  // While the pull request waits, an import can change the text. The record of its original then keeps the translation for a repair, see
  // src/outdated.mjs. It is not published: nobody has looked here whether something was only taken out of the text.
  const record = withoutHiddenPersonalData(original.text, isOfOrganisation);
  if (topics.length > 0) files.set(textFile(outdatedFiles(lang), issue), entriesText({
    [textId]: { lang: original.lang, text: record, places: topics, by: "person", isInAdvance: true, ...(record !== original.text && { isPrivate: true }) },
  }));

  const { lost, added } = numberDifferences(original.text, text, { from: original.lang, into: lang });
  const links = newLinks(text, [original.text, before.text]);
  const isOtherNumber = lost.length + added.length > 0;
  return {
    files,
    title: `Correct a translation into ${lang} from issue ${issue}`,
    page: `[${place.id} on the map of the site](${pageOf(place)})`,
    places: [["Position", place]],
    lines: [
      `${place.id}: ${place.name ?? "-"}`,
      `topic: ${topic}`,
      `text ${textId}, in ${topics.length} records`,
      "", `original (${original.lang}): ${original.text}`,
      "", `before (${lang}, by a ${before.isByPerson ? "person" : "machine"}): ${before.text}`,
      "", `after (${lang}): ${text}`,
      ...(isOtherNumber ? ["", `numbers only in the original: ${lost.join(" | ") || "-"}`, `numbers only in the translation: ${added.join(" | ") || "-"}`] : []),
      ...(links.length > 0 ? ["", `new links: ${links.join(" | ")}`] : []),
    ],
    notes: [
      ...(cleaned === contribution.text ? [] : [removedNote(TRANSLATION)]),
      ...(isOtherNumber ? ["The numbers in the original and in the corrected translation differ. Compare them; a difference can be right."] : []),
      ...(links.length > 0 ? ["The corrected translation has a link that neither the original nor the translation before has. Look where it leads."] : []),
      ...(key === translationKey(before.text) ? [] : ["The published translation has changed since the person opened the page. This one replaces the present one: compare both."]),
    ],
  };
}
