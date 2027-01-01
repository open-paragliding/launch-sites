# Format 2

The launches and landing places of every set, in the same form for all sources. How an app loads and stores them is in
[Loading the data in an app](caching.md).

[`contract.json`](contract.json) has the files, fields, types and values as data; every build is checked against it.

- [Files](#files)
- [Fields](#fields)
- [Wind and status](#wind-and-status)
- [Texts and languages](#texts-and-languages)
- [Translations](#translations)
- [How to read the files](#how-to-read-the-files)
- [Who published the files](#who-published-the-files)
- [What can change](#what-can-change)

## Files

The base address is <https://openlaunches.org/>. The same files are at
<https://open-paragliding.github.io/launch-sites/>, on another host: use that address when the first one does not answer.
[`index.json`](https://openlaunches.org/index.json) there lists the sets with their licences,
attributions and files; the [README](../../README.md#the-sets) says what is in them. In an app take the addresses from
`index.json` and the manifests, and follow redirects: files can move. A `path` is relative to the file that names it, as in
`new URL(path, manifestUrl)`. Today the files of a set are in `/v2/<set>/`:

| File in `/v2/<set>/` | Content |
|---|---|
| `manifest.json` | licence, sources with attribution and date; under `launches` and `landings` the number, the files and tiles with their hashes; `translations`: the languages with their index and `file`; `fullArchive`, `archive` |
| `launches/<lat>/<lon>.json` | `{ "launches": [ ... ] }`, the launches of 2 by 2 degrees |
| `launches/names.tsv` | id, position, country and name of every launch that has a name, for the search |
| `launches/other-names.tsv` | combined set only: id and name, a line for each entry of `otherNames`, for the search; `names.tsv` has one line for an id |
| `launches/ids.tsv` | combined set only: the launch that holds a record of a source |
| `launches.geojson`, `launches.csv` | all launches in one file; the CSV has the main fields without the texts |
| `landings/...`, `landings.geojson`, `landings.csv` | the same for the landing places |
| `translations/<lang>.json` | combined set only, `file` of the language in the manifest: [all its translations](#the-whole-world) of the texts of the set |
| `with-translations.zip` | combined set only, `fullArchive` in the manifest: `launches.geojson`, `landings.geojson`, `translations/<lang>.json` of all languages, `LICENSE.txt` and `NOTICE.txt`, the same files as here |
| `with-english.zip` | combined set only, `archive` in the manifest: both GeoJSON files with the English translations in the texts, as `"machineTranslations": { "en": "…" }` or, by a person, `"translations": { "en": "…" }` |
| `LICENSE.txt`, `NOTICE.txt` | licence; sources, their licences and what was changed |
| `manifest.json.sig` | signature of `manifest.json`, see [Who published the files](#who-published-the-files); `/index.json.sig` is that of `index.json` |

The [translations](#translations) of all sets are beside them:

| File in `/v2/translations/` | Content |
|---|---|
| `<lang>/index.json` | the files of a language with their sources, areas and hashes |
| `<lang>/<source>/<area>.json` | the translations of the texts of one source in an area of the map |
| `LICENSE.txt` | the sources and licences of the translated texts, and the licence of the translations |

`generatedAt` in the manifest is the time of the last commit that can have changed the set or its translations, `dataDate`
of a source is the age of its data.

The CSV files have the main fields without the texts. A list is in one column, divided by spaces, `level`, `radio` and
`other_names` by ` | `. Contacts are only in the JSON files. `landings` has only the ids there, not which one is the
main one.

## Fields

Only `id`, `lat` and `lon` are always there, in the combined set `members` and `from` too; any other field is
missing when its value is unknown.

| Field | Meaning |
|---|---|
| `id` | `<source>:<id in the source>`, such as `pge:11216`; `hpgt:<site>-<lat>-<lon>` for a further launch of a site. After the colon only letters, digits, `_`, `.` and `-` |
| `name` | as people have written it, in no stated language |
| `otherNames` | further names of the place: `{ source, name }`, and `lang` when the language is known. In the combined set those of the members that differ from `name` in more than case, accents and punctuation; one with a `lang` is there whatever its spelling |
| `lat`, `lon` | position in degrees, WGS 84 |
| `elevation` | metres above sea level |
| `heightDifference` | launches: metres from the launch down to the landing place or the foot of the slope, a whole number, as the source says it. It is not computed here |
| `country` | of the position: ISO 3166-1, two letters, as the source says it; for places that people have added here, by the borders of Natural Earth. Missing when the source names none, and for added places at sea and in or close to areas that Natural Earth marks as disputed or special |
| `launchBy` | launches: `hill`, on a slope without a tow; `winch`, by a winch or another tow. What the source names; the other way is unknown then, not impossible |
| `kind` | landing places: `emergency`: for emergencies; `top`: at or above a launch. Without it nothing is known about the kind |
| `sports` | possible here: `paragliding`, `hanggliding`, `rigid` (hang gliding with rigid wings, where the source names them apart) |
| `notFor` | values of `sports`: unsuitable or forbidden here; never also in `sports` |
| `flying` | launches: `thermal`, `soaring`, `xc`, `flatland`, `hike` (hike and fly) |
| `level` | the least experience that the source recommends or asks for: `{ system, value }`, such as `{ "system": "ippi", "value": "4" }`, and `sport` when it is only for one. An entry says what is enough without a further condition, so P4 and not “P3 with an instructor”, or has the whole expression as the source writes it. `system` is the scale: `ippi`, or `parapro` of the values `PP1` to `PP5`; `value` is a text in its notation. In the combined set the different entries of all members are there |
| `wind` | lists of the directions `N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, `NW`: `good`, `possible`, `bad`; see [Wind and status](#wind-and-status) |
| `status` | `open`, `restricted`, `closed`; see [Wind and status](#wind-and-status) |
| `official` | `true`: recognised by a club, a federation or an authority; `false`: not recognised. It is no permission to fly |
| `surface` | what the ground is: `grass`, `mat` (carpet, matting, artificial grass), `earth`, `stones`, `sand`, `snow`, `paved`, `ramp` (of wood or metal). Details are in the description |
| `landings` | launches: `{ id }` of the landing places of the launch or its site, where the source names them or people have added them here; `main: true` for the main one. The order has no meaning |
| `parking` | parking places: `{ lat, lon }` |
| `accessBy` | how to get there: `car`, `4wd` (only a four-wheel drive gets there), `foot`, `publicTransport`, `shuttle`, `cableCar` (any lift: gondola, cable car, chair lift, funicular). Details are in the `access` texts |
| `walkMinutes` | minutes on foot from the parking place, as the source says; in a joined record that can be another place than those in `parking` |
| `amenities` | what is there: `water` (of any kind, for example for ballast, not known to be drinkable), `drinkingWater`, `toilet`, `shelter`, `food`, `windsock`. What is missing is unknown |
| `radio` | channels: `{ source, channel }`, and `use` when it is known: `club`, `air` (pilots in the air) or `rescue`. `channel` is a text as pilots write it, such as `143.9875 MHz` or `UHF CB 20` |
| `contacts` | whom to ask or to tell before flying, also the club that looks after the place: `{ source, role, name, phone, email, url, note }`, of which at least one besides `source` and `role` is there. `role` is `club`, `owner`, `caretaker`, `school`, `airfield` or `authority`; `note` is a contact in the words of the person who gave it. See [Contacts](../contacts.md) |
| `texts` | `warnings`, `description`, `access`, `rules`, `weather`, `comments`: lists of `{ id, source, lang, text }`, in the combined set also with `sources`; see [Texts and languages](#texts-and-languages) |
| `links` | pages of the place: `{ source, url }` |
| `updated` | date of the last change in the source, for FFVL only after 20 October 2026, when it changed all its records at once; for a place contributed here the day of the observation; for a joined place the date of one of its sources, not of all values |
| `members` | combined set: the records this launch or landing place is made of |
| `from` | combined set: the sources of each field, always as a list: `{"*": ["pge"], "wind": ["ffvl"], "wind.bad": ["ffvl", "pge"]}`. `*` stands for all fields not named, `position` for `lat` and `lon`. `wind.bad`, `launchBy`, `flying`, `level`, `accessBy`, `surface`, `amenities` and `notFor` can be put together from several sources and name them all; without `wind.bad` the bad directions are from the source of `wind`, without that from `*`. Of a single value such as `official` that differs, the one of the first source counts, in the order of `sources` in the manifest. Texts, links, contacts, radio channels and other names have their `source` with them; `landings` are those of all members |

The id of a landing place is `<source>:landing-<id>`. FFVL and OpenStreetMap have records of landing places, whose id
it is. ParaglidingEarth has one in the record of a launch, without a number, so it is the number of the launch; HPGT
names them by site, so it is `<site>-<lat>-<lon>`. A record that is a launch and a landing place gives one of each,
and the launch names the landing place. Beyond that FFVL and OpenStreetMap do not say which landing places belong to a
launch, and it is not guessed here. A landing place more than 25 km from its launch is as a rule an error, so the launch
does not name it.

## Wind and status

A wind direction stands for “about this direction”. When a source has degrees or finer directions, it is `good` only
if the range of the source holds its very bearing; the others that the range clearly touches are `possible`. So 140°
to 185° gives `S` as good and `SE` as possible, and WNW alone gives `W` and `NW` as possible and no good one. For a
landing place the directions are those in which it can be used. FFVL lists a direction as bad on purpose;
ParaglidingEarth rates every direction, so its `bad` only means “not suitable”. HPGT and OpenStreetMap name no bad
ones.

| `status` | Meaning |
|---|---|
| `open` | the source says that the place is in use and names no condition |
| `restricted` | there is something to check before going, such as a permission, a call, a licence, a membership, a fee, a season or animals on the ground, or the source advises against the place |
| `closed` | do not fly or land here: forbidden or out of use, also for a time |
| missing | not said; the place can be closed or need a permission |

**`status` is the promise:** where a limit is known, it is `restricted` or `closed`, also when the source calls the
place open and only its text names the limit. The condition is in `rules` where the source gives it as a rule. Else it
can stand in another text, or nowhere: OpenStreetMap often says only that there is one. The page of the source in
`links` can say more. Dangers are in `warnings` or in another text. A limit can have been missed: the texts can name one
even where `status` is `open` or missing. Limits of the airspace, and bans that hold only for a part of the area
around the place, are in the texts alone, and so are conditions only for groups or schools: they are no limit for a
single pilot.

## Texts and languages

`text` is always the original, as its author wrote it, without HTML tags. `lang` is the language of it as a BCP 47 tag, such as `de` or
`pt-BR`; `und` means unknown or several, and can become a language later. The language of most texts of ParaglidingEarth is
found by a machine, because the source does not tell it: it can be wrong. A topic can have several entries, also in
several languages. Each is a text of its own: two can say the same in two languages, or different things. So an app
that shows only some of them keeps the others at hand, above all of `warnings` and `rules`. [Contacts](../contacts.md) says which contact data the texts have.

In the combined set an entry can have `sources`: all sources that have this same text in the topic, as a list of at least
two. The first one is `source`, whose spelling `text` is. Only white space and the Unicode form can differ in the others.
When one source tells the language and another does not, `lang` is the known one. The same words in two known languages
are two entries. Without `sources` the text is only from `source`.

`id` names the words in their language, white space aside: the same text has the same `id` everywhere, and “NO” in French has another
one than “NO” in English. Take it as it is given, 16 hexadecimal digits; an app need not compute it. [Translations](#translations) are
found by it.

## Translations

The places have only the originals. The translations of each language, English too, are in files of their own, so an app takes only
the languages that it needs. `translations` in the manifest lists the languages with the index of each. A line of an index:

```json
{ "source": "ffvl", "area": "44_6_2", "path": "ffvl/44_6_2.json", "count": 972, "bytes": 198682, "sha256": "…" }
```

and that file:

```json
{ "lang": "en", "translations": { "67710020d20f5855": "Shrubs lower down and houses." }, "machineTranslations": { "cdf5f2b8166368ca": "Breeze" } }
```

- `translations` are by people, `machineTranslations` by a machine. A text is in one of them only, and one without an entry is left out.
  `count` is the number of both together. It can be 0, and the manifest can name a language, where there are only outdated ones.
  A file has at least one of the two lists: with outdated ones alone `machineTranslations` is empty.
- `outdatedTranslations`, where there are any, are of an [earlier version](#outdated-translations) of a text. An app can ignore them.
- The files serve all sets. Take those whose `source` is among the `sources` of your manifest.
- An area is a part of the map with several tiles, the same for all languages and sources. A tile whose places have texts names its
  own in `area`. The name is only a name, and the division can change with the data. An area without translations has no file.
- Any text can be without a translation. No machine has translated those in `und` and those of OpenStreetMap, and mostly none where
  the source has a text in that language in the same topic. People can translate all of them.

**A machine translation is unreliable.** A language model has made it.
It can mislead a pilot and lead to danger, so use it at your own risk. An app that shows it marks it as a machine
translation. With every translation keep the original at hand.

### Which text to show

For every text on its own, not for the whole place, the first of these:

1. the original, if it is in a language of the reader, whatever translations there are;
2. its translation into the language of the reader, by a person, else by a machine;
3. English: the original, else its translation by a person, else by a machine;
4. the original, with its language.

Show the originals at once. Load the language of the reader, and the English file of the same area only when a text
still has nothing after step 2. For use without network take both.

```js
const json = async (url) => (await fetch(url)).json();

/** The translations into `lang`, for one area or for the whole world: { people, machine, outdated }, by the ids of the texts. */
async function translationsInto(lang, manifest, manifestUrl, area) {
  const language = manifest.translations.find((it) => it.lang === lang);
  if (!language) return { people: {}, machine: {}, outdated: {} };
  const indexUrl = new URL(language.index.path, manifestUrl);
  const sources = manifest.sources.map(({ key }) => key);
  const files = (await json(indexUrl)).files.filter((it) => sources.includes(it.source) && (!area || it.area === area));
  const parts = await Promise.all(files.map(({ path }) => json(new URL(path, indexUrl))));
  return {
    people: Object.assign({}, ...parts.map((part) => part.translations)),
    machine: Object.assign({}, ...parts.map((part) => part.machineTranslations)),
    outdated: Object.assign({}, ...parts.map((part) => part.outdatedTranslations)),
  };
}

/**
 * What to show of a text. `languages` are those that the reader reads, such as ["de"]; `lists` are the translations into the
 * language of the reader and into English, in this order. With `takesOutdated` the result can have `isOutdated`: mark it, and show
 * the original with it.
 */
function textFor({ id, lang, text }, languages, lists, takesOutdated = false) {
  const base = (tag) => tag.split("-")[0];
  if (languages.some((it) => base(it) === base(lang))) return { lang, text };
  for (const { lang: into, people, machine } of lists) {
    if (people[id]) return { lang: into, text: people[id] };
    if (machine[id]) return { lang: into, text: machine[id], isMachine: true };
  }
  for (const { lang: into, outdated } of takesOutdated ? lists : []) {
    if (outdated[id]) return { lang: into, text: outdated[id].text, isMachine: outdated[id].by === "machine", isOutdated: true };
  }
  return { lang, text };
}
```

A list is `{ lang: "de", ...(await translationsInto("de", manifest, manifestUrl, tile.area)) }`.

A file of another version does no harm: a text whose words or language have
changed has another `id`, so it is without a translation until the new file is there, and never gets that of other words.

### Outdated translations

When an original changes, its translation ends. Until the new text has one, a file can have the former translation, by the `id` of
the new text:

```json
{ "lang": "de", "machineTranslations": {}, "outdatedTranslations": { "3f0c1b7e5a9d2468": { "text": "Bei Westwind verboten.", "original": "Interdit par vent d'ouest.", "by": "person" } } }
```

| Field | Meaning |
|---|---|
| `text` | the former translation |
| `original` | the former text, of which it is the translation. Compare it with the new one to judge how much has changed |
| `originalLang` | the language of `original`, only where it differs from that of the new text. The new text is often `und` at first |
| `by` | `person` or `machine`; that by a machine is marked as such too |

**It can say the opposite of what holds now**, as here, where the new text forbids flying in east wind. So:

- take it only after the steps 1 to 3 above, when a text has no right translation, and only if your app wants it;
- always mark it, such as “translation of an earlier version”, and show the new original beside it;
- better leave it out for `rules` and `warnings`.

It is there only when the new text clearly is another version of the old one, in the same place and topic. The
percentages of the translated texts do not count it, and `with-english.zip` does not have it.

### The whole world

Take the originals of a set, `launches.geojson` and `landings.geojson` or all tiles. They are needed once, whatever the number of
languages: an app can have them inside and take a language when somebody needs it. For the combined set each language is one file,
`translations/<lang>.json`, in the form of the files by area. `with-translations.zip` has the originals and the files of all languages.
For another set take all files of the language for its sources, as `translationsInto` does without an area.

How much of each language is translated is on the [page of the translations](https://openlaunches.org/translations/).

### Licence of the translations

A file by area has translations of the texts of one source, and former texts of the same source. They have the licence of these texts, so name the source; those of
ParaglidingEarth are under CC BY-SA 3.0 or 4.0, as you choose. `LICENSE.txt` in `translations/` names the licence of each source. The file of a
language of the combined set has texts of several sources: it is under the licence of the set, as the archives are.

## How to read the files

A reader:

- skips fields and values it does not know, and keeps the record;
- takes a missing field as unknown, never as “none” or “open”; a wind direction in none of the lists is unknown too;
- takes an id as a whole; only the source key before the colon and `landing-` after it have a meaning;
- finds a saved favourite again by `members` or `ids.tsv`, as its place can get another id when records are joined or
  separated. An id stands for a record of the source: save the position too, because a source can move a record or
  delete it;
- shows texts as plain text, never as HTML;
- may choose one of several `licences`: they are alternatives;
- finds CSV columns by their names in the first line; the file is UTF-8 without a byte-order mark.

## Who published the files

With the signatures an app or a person can check that files are from this project, whatever address they came from. Somebody
who takes over a lost domain can put other data there, but cannot sign it.

A signature is Ed25519, 64 raw bytes, over the exact bytes of the file, after gzip is undone. The manifest has the
`sha256` of all data files of its set, so its signature covers them too. It also has that of the index of each language, and the
index has those of the files with the translations. `LICENSE.txt` and `NOTICE.txt` are not in the manifest; it has the
licences and attributions itself.

There are two public keys, and a signature by either of them is right. The first one is in use, the second one is a spare.

[`keys/working.pem`](../../keys/working.pem):

```text
-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAO475iolHazDYUb6oIqd5yo4XnenKw2ZPzQdD1ADeDEs=
-----END PUBLIC KEY-----
```

[`keys/spare.pem`](../../keys/spare.pem):

```text
-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAp3YMEB8K6hcoctFSjxZPMbMvrIrfx1NRFlyRk3/OuoA=
-----END PUBLIC KEY-----
```

**Build both keys into your app.** Take them from the repository on GitHub, never from the site, also not from the copy of
this page there: who can change the data there can change the keys too. A library that wants the raw key takes the last
32 bytes of the decoded Base64 text.

### In an app

1. Load `manifest.json` and `manifest.json.sig`. Check the signature over the bytes as they came, before you parse them.
2. `schemaVersion` in the manifest must be `2`, and `set` the set that you asked for. Else somebody has put another signed
   manifest there.
3. If `generatedAt` is older than in your stored manifest, this is an old copy. Keep yours. In the published files
   `generatedAt` never goes back.
4. Compare each data file with its `sha256` in the manifest, as in [Loading the data in an app](caching.md#step-by-step). For
   translations compare the index with the manifest, then the files with the index.

`index.json` is checked in the same way. You can skip that if you only take `generatedAt` and the address of the manifest
from it.

```js
const SITE = "https://openlaunches.org/";
// The text between BEGIN and END of both keys.
const PUBLIC_KEYS = [
  "MCowBQYDK2VwAyEAO475iolHazDYUb6oIqd5yo4XnenKw2ZPzQdD1ADeDEs=",
  "MCowBQYDK2VwAyEAp3YMEB8K6hcoctFSjxZPMbMvrIrfx1NRFlyRk3/OuoA=",
];

async function isSigned(bytes, signature) {
  for (const text of PUBLIC_KEYS) {
    const spki = Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
    const key = await crypto.subtle.importKey("spki", spki, "Ed25519", false, ["verify"]);
    if (await crypto.subtle.verify("Ed25519", key, signature, bytes)) return true;
  }
  return false;
}

/** The new manifest, or the stored one when the new one is not right. Throws when one cannot be loaded: keep the stored one. */
async function loadManifest(set, stored) {
  const load = async (file) => {
    const response = await fetch(`${SITE}v2/${set}/${file}`);
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    return response.arrayBuffer();
  };
  const [bytes, signature] = await Promise.all([load("manifest.json"), load("manifest.json.sig")]);
  if (!(await isSigned(bytes, signature))) return stored;
  const manifest = JSON.parse(new TextDecoder().decode(bytes));
  if (manifest.schemaVersion !== 2 || manifest.set !== set) return stored;
  if (stored && Date.parse(manifest.generatedAt) < Date.parse(stored.generatedAt)) return stored;
  return manifest;
}
```

### By hand

With OpenSSL 3, a copy of the repository and the files `manifest.json`, `manifest.json.sig` and `launches.geojson` of a set.
The first line must say `Signature Verified Successfully`, the second one must show the `path` of the file:

```sh
openssl pkeyutl -verify -pubin -inkey keys/working.pem -rawin -in manifest.json -sigfile manifest.json.sig
grep -B 2 "$(sha256sum < launches.geojson | cut -c 1-64)" manifest.json
```

If the first line fails, try `keys/spare.pem`. Look at `set` and `generatedAt` in the manifest too.

With Node.js, one command checks all files in a folder. The folder has the whole site, or some files of one set with their
manifest and its signature. The translations of a set are looked for beside its folder, in `../translations/` as on the site; the
command says when they are missing. The exit code is 0 only when all files that are there are right. It names the files that are
not signed:

```sh
node src/signatures.mjs verify <folder>
```

### When the check fails

Do not use the new files, and keep what you have stored. Just after a publication the manifest and its signature can be of
different versions for some minutes, so load both again later, as
[Loading the data in an app](caching.md#when-a-file-does-not-match-its-hash) says for a wrong hash. If it still fails, load
them from the [other host](#files). If it fails there too for more than a day, write to me in the
[Telegram group](https://t.me/launch_sites_pg).

### What a signature does not show

- **That the data is new.** A site that was taken over can go on serving an old signed version. You see that only by its
  dates, `generatedAt` and `dataDate`.
- **That the repository is safe.** The private key is a secret of the same GitHub repository. Somebody who takes that over
  can sign too.
- **That the pages are from me.** The pages of the site, `llms.txt`, the documents, the reports and the licence files are not
  signed.

## What can change

Added without notice, so skip what you do not know:

- optional fields at any level of the JSON files, the manifest and `index.json`;
- files, sets, sources and languages;
- columns at the end of the CSV files;
- values of `sports`, `notFor`, `flying`, `launchBy`, `accessBy`, `surface`, `amenities`, the `kind` of a landing
  place, the `system` of a level, the `role` of a contact and the `use` of a radio channel; topics in `texts`.

A change that breaks apps is announced in the [Telegram group](https://t.me/launch_sites_pg). Do you use the data? Write to me
there, so that I do not break your project.
