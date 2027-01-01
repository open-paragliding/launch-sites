# How the data is made

[`src/pipeline.mjs`](../src/pipeline.mjs) shows the whole way from the stored records to the sets; read it first.

| Step | What happens | File |
|---|---|---|
| Import | once a week the records of a source are fetched and stored in `sources/<source>/sites/` | [`src/import.mjs`](../src/import.mjs) |
| 1 Read | the stored records and their date are read | [`src/pipeline.mjs`](../src/pipeline.mjs) |
| 2 Normalise | the adapter of the source turns its notation into the common fields and removes contact data of persons | [`src/sources/`](../src/sources/) |
| 3 Clean | rules for all sources remove junk: HTML tags, texts that say nothing such as “n/a” or “null”, notes about an old import, impossible altitudes | [`src/clean.mjs`](../src/clean.mjs) |
| 4 Correct | corrections of people are applied; they come after the rules and win | [`src/corrections.mjs`](../src/corrections.mjs) |
| 5 Check, mark and link | a contact left in a text stops the build; texts in an unknown language get the one that a machine has found, see [below](#languages-of-texts); launches are linked with their landing places | [`src/pipeline.mjs`](../src/pipeline.mjs), [`src/languages.mjs`](../src/languages.mjs) |
| 6 Deduplicate | records of the same place are grouped | [`src/match.mjs`](../src/match.mjs) |
| 7 Merge | each group becomes one launch or landing place | [`src/merge.mjs`](../src/merge.mjs) |
| 8 Translate | the translations of the texts are put into files of their own, see [below](#translations) | [`src/translations.mjs`](../src/translations.mjs), [`src/formats/translations.mjs`](../src/formats/translations.mjs) |
| 9 Write | the same text of several sources is joined, the files of the sets and the reports are written | [`src/build-site.mjs`](../src/build-site.mjs), [`src/formats/`](../src/formats/) |

The page for people at the root of the site is filled from the built sets by
[`src/landing-page.mjs`](../src/landing-page.mjs), its map is drawn from the combined set by
[`src/landing-map.mjs`](../src/landing-map.mjs).

| Source | Download code | Address |
|---|---|---|
| ParaglidingEarth | [`src/sources/pge.mjs`](../src/sources/pge.mjs), its step 2 is in [`src/model/pge.mjs`](../src/model/pge.mjs) | <https://www.paragliding.earth/api/geojson/getBoundingBoxSites.php> |
| FFVL | [`src/sources/ffvl.mjs`](../src/sources/ffvl.mjs) | <https://www.data.gouv.fr/api/1/datasets/r/4375c95d-cf26-4e71-b72d-2e09be5a0e36> |
| HPGT flysteder | [`src/sources/hpgt.mjs`](../src/sources/hpgt.mjs) | <https://flysteder.hpgt.com/flysteder.geojson> |
| OpenStreetMap | [`src/sources/osm.mjs`](../src/sources/osm.mjs) | <https://overpass.private.coffee/api/interpreter> |
| Contributed here | none, people write the records: [`src/sources/own.mjs`](../src/sources/own.mjs) | |

A cleaning rule only removes a value, it never guesses a better one. What the rules have changed is published in
`/reports/cleaning/changes.tsv`. A new rule is a function in `src/clean.mjs` with cases in
[`test/fixtures/cleaning-cases.json`](../test/fixtures/cleaning-cases.json).

## How launches are matched

[`src/match.mjs`](../src/match.mjs) compares launches of different sources by distance, name, wind and altitude:

- up to 25 m: the winds agree, or they are unknown and the altitudes fit;
- up to 50 m: the names are related or one is missing, or winds and altitudes agree;
- up to 150 m: the names are related and the altitudes fit, or one name contains the other and the winds agree;
- up to 300 m: one name contains the other and the altitudes fit;
- up to 600 m: name, wind and altitude all agree.

Opposed winds and other directions or numbers in the names (north and south, 1 and 2) always prevent it. Launches of
one source are never merged by the rules. [`matching/cases.json`](../matching/cases.json) has examples for programs
that use the same rules: pairs with their verdict, and groups.

[`src/merge.mjs`](../src/merge.mjs) makes one launch of a group. It has the id of the source that comes first in
`sets.json`; new sources are added at the end, so ids stay. Each value comes from one source, nothing is averaged:
position, name and altitude from the first source, the wind from the national database, the strictest `status`, and
all texts, links, landing places, contacts and radio channels. The same text of several sources is there once, with all of
them in `sources`; the build joins these last, when the texts have their languages. Put together are `launchBy`, `flying`, `level`,
`accessBy`, `surface`, `amenities` and `notFor`, without what is in `sports`, and `bad` of the wind: a direction that
another source calls bad is added unless the source of the wind calls it good or possible.

Landing places have rules of their own, without wind. Their names are compared, and those of the launches that lead
there:

- up to 10 m: always;
- up to 50 m: the altitudes fit or the names are related;
- up to 150 m: the names are related and the altitudes fit, unless both have names of their own that differ.

Of one source only landing places that launches name are joined, up to 50 m; the launches then lead to the joined one.
A record that is a launch and a landing place does not count as named.
Examples are in [`matching/landing-cases.json`](../matching/landing-cases.json).

People decide the rest in [`matching/decisions.json`](../matching/decisions.json), and their word counts more than the
rules, also for landing places with their ids:

```json
[
  { "same": ["pge:1", "ffvl:2"], "date": "2027-02-01", "note": "one launch, the names differ" },
  { "same": ["pge:5", "ffvl:6"], "position": "ffvl:6", "date": "2027-02-01", "note": "equal name and wind" },
  { "different": ["pge:3", "ffvl:4"], "date": "2027-02-01", "note": "north and south launch" }
]
```

`position` names the record whose position and altitude count for the joined launch, instead of those of the first
source. They are read at every build, so they follow the source. When it has no altitude, the launch has none: that of
another spot would mislead. When the record is missing, the usual order applies; when two decisions of one group name
different records, the first member counts. The check, the build and `positions.tsv` in the reports say so.

The open cases are published in `/reports/combined-by-sa/`, in `launches/` and `landings/`: `candidates.tsv` (perhaps
the same place) and `conflicts.tsv` (values that differ a lot). `landings/unlinked.tsv` has the landing places that
are too far from their launch, `dropped.tsv` has the records that are neither.

## Languages of texts

ParaglidingEarth does not say in which language a text is, so the source gives it as `und`. `languages/<source>.json` has
the languages that a machine has found, by the ids of the texts; they can be wrong. Such a mark only takes the place of
`und`: a language that the source or a person tells wins, and `npm run check` names the marks that do nothing for this
reason. English texts are marked too. A text without words or in several languages has no mark and stays `und`.

When a source takes over a text of a [correction](contributing-data.md#corrections) without its language, the import adds
the language that the person has told.

The marks are put on after the corrections, as the id is made from the published text. They stay out of
`corrections/`: to correct a wrong one, `add` the right language. [Languages and translations](translating.md#rules-for-the-language) has the rules.

```sh
node src/update-languages.mjs missing <file>   # writes the texts in an unknown language: [{ id, topic, country, text }]
node src/update-languages.mjs add <file>       # takes languages, also better ones: [{ id, lang }]
node src/update-languages.mjs unused           # lists those whose text is gone; remove-unused removes them
```

Add the languages first, then the translations: a text in an unknown language gets none by a machine.

The two folders have different ids. In `languages/` it is the start of the SHA-256 of the text alone, as it is written: the
file tells its language. In `translations/` and in the published files it is that of the language, a line feed and the words with single spaces: “NO” in French is
another text than “NO” in English, and other white space makes no other text.

## Translations

`translations/<lang>/<source>.json` has the machine translations of the texts of a source into a language, by the ids of the published
files: `"<id>": "Steep meadow"`. A text in a known other language gets one when the same source has no text in that language in that topic
of the place, in all sets but `osm`. Today there are English ones. Language models make them.

`translations/<lang>/people/<source>.json` has those by people: `"<id>": { "text", "date", "issue" }`. They count more than those of
the machine and can be there for any text in another language, also for one in `und` and one of OpenStreetMap. They are found by the
id in the files of all sources, so they stay when an import brings the words of a correction. Of several the latest counts.
Without one the translation of the machine is published, that of the first source that has the text and wants it translated.

`translations/<lang>/contributed/` has what the machines of other people have translated, one file for each part that somebody has sent, for the texts of all sources.
They count last, the first file by name before the others. [`src/contributed.mjs`](../src/contributed.mjs) checks and reads them.

[Translate with a language model](machine-translation/README.md) says how people make them, [Languages and translations](translating.md) how to repair them. The scripts translate nothing, they only keep the files,
apart from the data of the sources. A translation ends by itself when an import, a correction or a mark changes the words or the
language of the text. That stops neither the import nor the build.

`translations/<lang>/outdated/` then keeps what a translation was made from, so that it can be repaired instead of made anew:
`"<old id>": { "lang", "text", "places": ["pge:12 rules"], "by": "person" }`, with `"isPrivate": true` for one that is not published, and `"isInAdvance": true` for one that came with a
[corrected translation](contributing-data.md#corrected-translations) before its text has changed, which is not published either. The import, a contribution and a new language of a text write it, as they know
the texts before and after, each into a file of its own, so that open pull requests do not conflict: `<source>.json`, `<issue>.json` and `repair.json`. The translation stays in its own file. The record of a machine's counts until
the text in its place has a language and a translation, that of a person's until the translation is bound to another text or taken out. Records that do not count
are ignored, and the import clears them away when it writes, but for the private ones. Until the new text has a translation, the old one is published [as outdated](v2/format.md#outdated-translations), if the two texts are
similar enough and nothing was only taken out, now or in an earlier change: that could be [a name](contacts.md#have-your-contact-or-name-removed). [`src/outdated.mjs`](../src/outdated.mjs)
does this, and [Outdated translations](translating.md#outdated-translations) says how to repair them.

The commands:

```sh
node src/update-translations.mjs missing <lang> <file>    # writes the texts without a translation: [{ id, lang, topic, text, was }]
node src/update-translations.mjs add <lang> <file>        # takes machine translations, also better ones: [{ id, text }]
node src/update-translations.mjs unused <lang>            # lists those whose text is gone; remove-unused removes them
node src/update-translations.mjs compare <lang> [<file>]  # lists those with other numbers than their original, to be read
node src/update-translations.mjs outdated <lang>         # lists those whose text has changed, with the old and the new one
node src/update-translations.mjs keep <lang> <old id> <new id>  # binds one by a person to the new text
node src/update-translations.mjs record <folder>         # records them after other changes, from a checkout from before
node src/update-translations.mjs parts <lang>             # lists what is left in the sixteen parts of the ids
node src/update-translations.mjs work <lang> <folder> <part>               # writes a part in batches for a model
node src/update-translations.mjs deliver <lang> <folder> <model> <effort>  # makes a contributed file of the answers
node src/update-translations.mjs review <file> <folder>  # writes a contributed file with the originals beside it
```

`missing` leaves out what a person has translated, and `compare` without a file reads what is published by the machine.
Those by people whose text is gone stay in their files, and `npm run check` fails for one that is not recorded as outdated.
With `-- --published`, as for master, an import and a contribution, that is only a warning: what is merged already must not stop the publication.

They are published once for all sets, by language, source and area, as [the format](v2/format.md#translations) says, and for the
combined set again as one file for each language.
[`src/formats/translations.mjs`](../src/formats/translations.mjs) makes the areas from the texts of all sources: squares of 64 degrees, cut in four
while the originals in one are longer than 270 kB, down to the size of a tile. So a change of one source can change the
manifests of all sets, and `generatedAt` is the same in all of them. A translation is in the file of each source
that has the text, for every area where the source or a joined place with one of its places has it; one of a correction is in that of
the source whose place it corrects.

## Layout

| Path | Content |
|---|---|
| `sources/<source>/source.json` | written by people: licence, attribution, rules of the import and its limits for launches and landing places |
| `sources/<source>/import.json` | written by the import: date of the data, numbers of the last import, `changedTexts`: places that are no longer as a [correction](contributing-data.md#corrections) with a `textHash` knows them, with `gone` after the id for a removal |
| `sources/<source>/sites/` | the records with the values of the source, one file for each country or area; FFVL and OpenStreetMap without contact data of persons |
| `sources/<source>/LICENSE.md` | licence of this data and of the changes |
| `sets.json`, `matching/` | the sets and the decisions about duplicates |
| `sources/own/`, `corrections/` | contributed launches and landing places, and corrections, see [Contributed data](contributing-data.md) |
| `contributions/` | which contributor number has sent which contribution, for the page, see [Contributed data](contributing-data.md) |
| `languages/<source>.json` | the languages that a machine has found for texts of a source, by the ids of the texts, under [their licence](../languages/LICENSE.md) |
| `translations/<lang>/<source>.json` | machine translations of the texts of a source, by the ids of the published files, under [their licence](../translations/LICENSE.md) |
| `translations/<lang>/people/<source>.json` | the same by people, each with its date and its issue |
| `translations/<lang>/contributed/` | machine translations that other people have sent, for all sources |
| `translations/<lang>/outdated/` | the former originals of translations whose text has changed |
| `src/`, `test/` | scripts and their tests, `src/sources/` has one adapter for each source |
| `site/` | static files of the published site, copied as they are: the page of the contributions, styles, scripts and pictures |
| `hosting/` | settings of the copy of the site on Cloudflare |
| `keys/` | the two public keys for the signatures of the published data |
| `src/map/` | outlines of the land for the map of the page, from Natural Earth |
| `site/contribute/borders/` | borders for the country of a contributed place, from Natural Earth, see [The country](contributing-data.md#the-country) |

A new source needs a folder, an adapter and an entry in `sets.json`.

## Build and check

Node 20.12 or later, no packages, no network.

```sh
npm test             # tests of the scripts
npm run check        # of the data: fields, coordinates, ids, files, order, formatting, contacts left in texts
npm run build        # the site to publish, into build/site/
npm run check-build  # of the built files: tiles, hashes, fields, licences, minimum numbers, translations, contract of the format, and the signing with a throwaway key
npm run check-contract  # compares the contract of the format with the one on origin/master
```

The same data gives the same bytes.

The build also writes `llms.txt`, the page for AI agents, with the numbers and sizes of the built files, and puts the documents
of `docs/v2/` beside the data as `/v2/format.txt`, `/v2/caching.txt` and `/v2/contract.json`. They are made by
[`src/llms.mjs`](../src/llms.mjs); `check-build` looks up every address in them.

[`docs/v2/contract.json`](v2/contract.json) describes the format as data. It is kept by hand: a new field or value goes in there
too, else `check-build` fails. Pull requests compare it with the one on master, and the check fails for a change that breaks apps.

`node src/import.mjs <source>` fetches a source and writes its folder; with `--from <file>` it takes a saved answer.
Sources with `"schedule": "weekly"` in `source.json` are imported every week. The import waits for nobody. What a person
should read goes into an issue, see [Corrections](contributing-data.md#corrections); the list is made by
[`src/reading-list.mjs`](../src/reading-list.mjs). The import also removes the corrections that the source has taken
over. The summary in its pull request says how many texts of all sources have no known language, how many wait for a
translation, how many of them are new, and which translations the import has made outdated.

### Where it is published

The workflow [Publish](../.github/workflows/publish.yml) puts the same files on two hosts that do not depend on each
other: GitHub Pages and the project `openlaunches` of Cloudflare Pages, where <https://openlaunches.org/> leads. Do not enter the domain in the settings of
GitHub Pages: the address of GitHub would then only redirect to it and stop working together with it.

The [environment](https://github.com/open-paragliding/launch-sites/settings/environments) `cloudflare` allows only
master and has two secrets: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, a token of the account with the
permission Cloudflare Pages Edit and no other, which cannot change domains or DNS.

Between the build and the publication the job “Sign the data” signs `index.json` and the manifests with
[`src/signatures.mjs`](../src/signatures.mjs) and checks the result;
[Who published the files](v2/format.md#who-published-the-files) says what for. Its environment `signing` allows only master and has
one secret, `SIGNING_KEY`: an Ed25519 private key as PEM (PKCS 8, without a password). No approval by a person is set
there, because the weekly import publishes by itself. Do not make `SIGNING_KEY` a secret of the whole repository: every
workflow could read it then. Without a key that belongs to one of the two in `keys/` nothing is published.

Do not run an old publication again to take a change back: its `generatedAt` is older, and apps refuse it. Revert the
change in a new commit.

#### Signatures in a fork

A fork cannot sign with my keys. It has two ways:

- **Without signatures:** set `SIGN_DATA` at the top of [`publish.yml`](../.github/workflows/publish.yml) to `"false"`. No other
  change is needed to publish on GitHub Pages. A pull request to this project must not have that line: its checks
  fail. Then take [Who published the files](v2/format.md#who-published-the-files) out of the format page, with the links to it, and
  the section about it out of `src/llms.mjs`: the keys there are mine.
- **With own keys:** make two pairs as in step 3 below. Put the public keys into `keys/working.pem` and `keys/spare.pem` and into
  the format page, also into its example, and change the address of the repository in `src/landing-page.mjs`. Make the environment `signing`, allow only master there, and put the private key of
  the first pair into its secret `SIGNING_KEY`.

#### Change to the spare key

Do this when the private key is lost or somebody else may have it. Apps have both public keys, so they accept the spare
one at once.

1. Put the spare private key into the secret `SIGNING_KEY` of the environment
   [`signing`](https://github.com/open-paragliding/launch-sites/settings/environments), in place of the old one.
2. Start the workflow Publish by hand on master. From now on the spare key signs, and nothing else has to change in a hurry.
3. Make a new pair, and keep its private key away from GitHub. It is the next spare:

   ```sh
   openssl genpkey -algorithm ed25519 -out spare-private.pem
   openssl pkey -in spare-private.pem -pubout -out spare.pem
   ```

4. In a pull request, move `keys/spare.pem` to `keys/working.pem`, put the new public key into `keys/spare.pem`, and change both keys in
   [Format 2](v2/format.md#who-published-the-files) too, also in its example.
5. Tell the developers of the apps to build in the two keys of now. An app that still has the old key accepts what a thief
   signs with it, until it is updated.

### The snapshot for Cloudbase Predictor

`node src/build.mjs <source folder> <output folder>` makes tiles with the records of ParaglidingEarth as they are. The
site of Cloudbase Predictor serves its output to installed apps (1.9.1 to 1.12.1), so keep the arguments and the
output as they are, and let `generatedAt` grow with new data: these apps take it only then. The import does so. When
the output changes without an import, raise `generatedAt` in `dataset.json` and `dataDate` in `import.json` of
ParaglidingEarth to the same later time. Its deploy runs this script on `sources/paraglidingearth/`, so do not move or
rename them.

## Records of ParaglidingEarth

A file is a list of sites with one property per line, so a diff shows which field changed. This is a site of `ar.json`:

```json
{
  "id": "11216",
  "latitude": -54.8026,
  "longitude": -68.2221,
  "name": "Playa Larga",
  "place": "paragliding takeoff",
  "countryCode": "ar",
  "takeoff_altitude": "54",
  "takeoff_description": "Walk 100m back along the road and turn right up a wide track, crossing a small fence. Follow the ridge line up to an obvious take off place with a streamer from the local club.",
  "landing_lat": "-54.8051",
  "landing_lng": "-68.2213",
  "takeoff_parking_lat": "",
  "takeoff_parking_lng": "",
  "landing_parking_lat": "",
  "landing_parking_lng": "",
  "N": "0",
  "NE": "0",
  "E": "0",
  "SE": "0",
  "S": "2",
  "SW": "1",
  "W": "0",
  "NW": "0",
  "paragliding": "1",
  "hanggliding": "0",
  "thermals": "1",
  "soaring": "1",
  "winch": "0",
  "xc": "0",
  "flatland": "0",
  "pge_site_id": "11216",
  "last_edit": "",
  "pge_link": "http://www.paraglidingearth.com/?site=11216",
  "ffvl_site_id": "0",
  "flight_rules": "",
  "going_there": "Head East out of Ushuaia on the coastal road. The hill is visible from the whole of the bay and the parking place is clearly marked as the site is popular for campers, barbecues etc.",
  "comments": "",
  "weather": "Wind is very changable. Seek local advise (it is the Southern most city in the world!)",
  "landing": {
    "site": "Playa Larga",
    "landing_name": "",
    "landing_lat": "-54.8051",
    "landing_lng": "-68.2213",
    "landing_altitude": "6",
    "landing_description": "On the beach or grassy fields next to it."
  }
}
```

The names and values are those of ParaglidingEarth. All values except `latitude` and `longitude` are texts, also the
numbers. An empty text or `null` means that nothing is known.

| Field | Meaning |
|---|---|
| `id`, `pge_site_id` | number of the site at ParaglidingEarth, the same in both |
| `latitude`, `longitude` | position of the launch in degrees |
| `name` | name of the site |
| `place` | always `paragliding takeoff` |
| `countryCode` | country code of two letters; it names the file |
| `takeoff_altitude`, `takeoff_description` | altitude of the launch in metres, description |
| `landing_lat`, `landing_lng` | position of the landing place |
| `takeoff_parking_lat`, `takeoff_parking_lng` | position of the parking place at the launch |
| `landing_parking_lat`, `landing_parking_lng` | position of the parking place at the landing |
| `N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, `NW` | wind directions: `2` best, `1` possible, `0` not suitable |
| `paragliding`, `hanggliding`, `thermals`, `soaring`, `winch`, `xc`, `flatland` | `1` yes, `0` no |
| `last_edit` | date of the last change at ParaglidingEarth |
| `pge_link` | page of the site at ParaglidingEarth |
| `ffvl_site_id` | always `0` |
| `flight_rules`, `going_there`, `comments`, `weather` | free texts |
| `landing` | only in sites with a landing place: site name, name, position, altitude and description of the landing |

The values are kept as the source has them, wrong ones too: some altitudes are `-32768`, and site 6938 has an
impossible longitude for its parking place. Only broken letters are repaired. Format 2 is cleaned.
