// The words of the page in its language, which is that of <html lang>. The English text is the key of its translation, so
// English needs no file, and what has no translation is shown in English. The translations of what the scripts show are in
// texts/<language>.js, those of the HTML in src/page-texts/.
//
// A text is written whole at the place where it is used: t("Show all"). test/texts.test.mjs finds it there. Two texts with two
// meanings need different English words. A name in {braces} stands for a value.

const RECOMMENDED = "en";
export const LANGUAGE = globalThis.document?.documentElement.lang || RECOMMENDED;

/**
 * The functions for a language. `texts` has the translations by the English texts; one with a number is an object of the forms
 * that Intl.PluralRules names, such as `{ one, few, many }`.
 */
export function translator(language, texts = {}) {
  const forms = new Intl.PluralRules(language);
  const find = (text) => (Object.hasOwn(texts, text) ? texts[text] : text);
  /** The text as a list, in which the values keep what they are: a link or another element stays one. */
  const fill = (text, values) =>
    text.split(/\{(\w+)\}/u).flatMap((part, index) => (index % 2 === 0 ? part : values[part])).filter((part) => part !== "");
  const parts = (text, values = {}) => fill(find(text), values);
  return {
    parts,
    t: (text, values) => parts(text, values).join(""),
    /** The text for a number, which it has as {count}: `one` is English for 1, `many` for all others and the key. */
    plural(count, one, many, values) {
      const found = find(many);
      const text = found === many ? (count === 1 ? one : many) : (found[forms.select(count)] ?? found.other);
      return fill(text, { count, ...values }).join("");
    },
  };
}

// A page whose file does not load speaks English where a script writes.
const texts = LANGUAGE === RECOMMENDED ? {} : await import(`./texts/${LANGUAGE}.js`).then((file) => file.default, () => ({}));
export const { t, parts, plural } = translator(LANGUAGE, texts);
