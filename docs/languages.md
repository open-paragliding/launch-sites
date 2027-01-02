# The languages of the site

The site is written in English. Every other language is one file, `src/page-texts/<code>.json`, for example `de.json`:

```json
{
  "name": "Deutsch",
  "texts": {
    "Show all": "Alles zeigen",
    "{count} results": { "one": "{count} Treffer", "other": "{count} Treffer" },
    "Questions and discussion: {group:Telegram group}.": "Fragen und Diskussion: {group:Telegram-Gruppe}."
  }
}
```

- `name` is how the language calls itself in the choice at the top of each page.
- The key is the English text, letter for letter. It can be on the page and in a script: it is translated once.
- A name in braces stands for a value and stays as it is, at any place in the sentence. In `{group:Telegram group}` the words
  behind the colon are a link: translate them, keep `{group:`.
- A text with a number has the forms that the language needs: `one` and `other`, in Russian `one`, `few` and `many`.
- A button that a text names in “…” has the same words there as on the button.
- The names of the licences in the statement, “CC BY-SA 4.0” and “ODbL 1.0”, stay as they are: the page makes links of them.

- The page “Your data” is made from [privacy.md](privacy.md). Each heading, paragraph and item of a list there is one key, in which
  `{strong:…}` stands for bold words, `{em:…}` for slanted ones and `{link:…}` for a link.

To add a language, or to change one, put the file there and run:

```sh
npm run check-texts                # all languages
npm run check-texts -- de.json     # one file, wherever it is
```

It names each text that is missing, not used any more or broken. A file that is there is offered on the site, so the tests and
the build stop at an incomplete one. The build makes the pages `/de/`, `/de/contribute/`, `/de/translations/` and `/de/privacy/` from it, and an English address
leads on to the language of the browser.

When an English text changes, its key changes too, and the check asks for a new translation in every language.
Texts that go to GitHub or into the data stay English, also the statement on the licence: the page shows it in both languages.
