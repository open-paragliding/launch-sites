# Languages and translations of the texts

The texts of the launches and landing places are written in many languages. This page is for who maintains
their languages and translations: the files and repairs by hand. To translate a part with a language model, follow
[its own guide](machine-translation/README.md) instead. The page of the site itself has [another one](languages.md).

## What is where

| File | Content |
|---|---|
| `sources/<source>/sites/` | the originals, as the source has them; nobody changes them here |
| `languages/<source>.json` | the language of a text whose source does not tell it: `"<id>": "de"` |
| `translations/<lang>/<source>.json` | the translation of a text by a machine: `"<id>": "Steep meadow"` |
| `translations/<lang>/people/<source>.json` | that by a person: `"<id>": { "text": "Steep meadow", "date": "2027-01-15", "issue": 123 }`. It is published instead of the one by a machine, which is not wanted then |
| `translations/<lang>/contributed/<part>-<date>-<model>-<hash>.json` | what other people have sent, each file for a part of the ids and the texts of all sources: `{ "lang", "model", "effort", "date", "translations": { "<id>": "Steep meadow" } }` |
| `translations/<lang>/outdated/` | what translations were made from whose text has changed since, see [below](#outdated-translations); the scripts write it, and a corrected translation brings its own in advance |

Of several translations of a text one is published: that by a person, else that in the file of a source, else that in the first contributed file by name. The build reads all of
them, so what is merged is published. To take a contribution out, delete its file or revert its pull request.

The id is made from the published text: in `languages/` from the text as it is, in `translations/` from the language and the words without a look at white space. So when the
source changes a text, its old language and translation end by themselves, and the new text is listed as missing, with the old translation. A translation also ends
when the language is repaired. The same text in many places needs only one entry. Take the ids from the lists of the commands.

Wanted are:

- a language for every text that is still `und`, English ones too;
- a machine translation into English for every text in another known language, when the same source has no English text in that
  topic of the place. OpenStreetMap gets none. For another language in place of English the same rule holds.

People can translate any text, also one that is `und` and one of OpenStreetMap.

## Languages, and repairs by hand

The names of the `.json` files here are examples. Keep them outside the repository.

**To add languages**, list the texts in an unknown one, as `[{ "id", "topic", "country", "text" }]`:

```sh
node src/update-languages.mjs missing ../no-language.json
```

The texts that were judged to have no language, or several, are always in this list too: they have no mark. Find their
languages, write them as `[{ "id": "…", "lang": "de" }]`, and add them:

```sh
node src/update-languages.mjs add ../languages.json
npm run build
```

**A person repairs a single translation** on the [page with the map](https://openlaunches.org/contribute/), with “Correct the translation”. It comes as a
[contribution](contributing-data.md#corrected-translations) and goes into `people/`.

**To repair a published language or a translation by a machine**, `add` the better one with the same id: it replaces the old one. To find the id, search
the file for the words of the translation. In a contributed file you can also
change the entry itself. `add` leaves that file alone and writes into the files of the sources, which count more. To see the originals of a contributed file, take
`review`, see [the guide](machine-translation/README.md#review-a-translation); for the file of a source delete the lines with that id in the files of all sources: `missing` then lists the text again.

```sh
node src/update-translations.mjs missing en ../no-translation.json
node src/update-translations.mjs compare en ../translations.json
node src/update-translations.mjs add en ../translations.json
npm run check
npm test
```

- `missing` writes `[{ "id", "lang", "topic", "text" }]`, for a text that has changed also `was`, see [below](#outdated-translations); `compare` and `add` read `[{ "id": "…", "text": "…" }]` with the translation as `text`.
- `compare` lists each translation whose numbers differ from its original, or keep the signs of the other language. Read them all: a hit can be right.
  Without a file it compares the machine translations that are published, and none by people. It does not compare wind directions: too many hits were
  false, such as the French word “NE”. Look at them yourself; “O” in French is “W” in English.
- `add` refuses markup, contacts that the original does not have, and signs that cannot be shown: write a lost “°” of the original rightly.
- After a new language, `node src/update-translations.mjs unused en` lists machine translations that are not needed any more, and
  `remove-unused en` removes them, also from the contributed files, and deletes such a file when nothing is left. Those by people stay.

Translations follow the [rules](machine-translation/rules.md). Show your person what you propose, and once they have [checked and confirmed it](../CONTRIBUTING.md#pull-requests), open one pull request. It
says which model has made them and with which reasoning effort, a [strong one](machine-translation/README.md#how-the-work-is-split), and how many languages and translations are new. When a person has written them, it says that instead of a model.

## Outdated translations

When an import or a contribution changes a text, its translation is kept together with the old text, and published only [as outdated](v2/format.md#outdated-translations). The pull request says how
many there are, and lists those by people. See them with what the text was and what it is now, the most similar first:

```sh
node src/update-translations.mjs outdated de
```

- **The new text is `und`**, as each changed one of ParaglidingEarth: [add its language](#languages-and-repairs-by-hand) first. That gives it another id.
- **The translation is still right**, as after a repaired typing error: bind one by a person to the new text with the two ids of the list,
  `node src/update-translations.mjs keep de <old id> <new id>`, and `add` one by a machine with the new id. Nothing is bound by itself, not even for a comma.
- **A person renews it:** bind it in the same way, then change `text`, `date` and `issue` in `translations/de/people/`.
- **A machine renews it:** `missing` and `work` give it the old text and translation as `was`. One by a machine is done then. One by a person stays in
  the list: what the machine makes is a machine translation.
- **The text is gone for good:** one by a machine is not listed. For one by a person delete its entry in `translations/de/people/`.

After a change that is neither an import nor a contribution, such as a new rule of cleaning or a correction by hand, record them yourself from a checkout of the commit before it.
`npm run check` asks for that when one by a person is concerned. As long as your change is not merged, that commit is `origin/master`. Else find the one that has changed
the text, here `1a2b3c4`, and take the one before it:

```sh
git log --oneline -- sources corrections languages src
git worktree add --detach ../before 1a2b3c4~1
node src/update-translations.mjs record ../before
```

## Rules for the language

- Read the text and judge it yourself. The country is only a hint: many texts about any country are in English.
- Write a BCP 47 tag: `de`, `nb`, and with a script or region only where it matters, `sr-Latn`, `pt-BR`.
- Bad spelling, missing accents and names of places in another language do not count.
- Give no language to a text without words, such as numbers, links, wind directions or names alone.
- Give none to a text that says things at length in several languages. A few foreign words do not count: take the main one.
- When a short text can be in several languages, take the one that fits the country. If nothing decides it, give none.

## Licence of what you add

Languages have the [same licences](machine-translation/README.md#licence-of-what-you-add) as translations, see [the file](../languages/LICENSE.md) in their folder.
