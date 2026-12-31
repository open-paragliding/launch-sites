# Format 2

The launches and landing places of every set, in the same form for all sources. How an app loads and stores them is in
[Loading the data in an app](caching.md).

**Format 2 is final.** It can still grow, but nothing an app relies on changes at the same address:
[What can change](#what-can-change) has the rules.

[`contract.json`](contract.json) has the files, fields, types and values as data; every build is checked against it.

- [Files](#files)
- [Fields](#fields)
- [Wind and status](#wind-and-status)
- [Texts and languages](#texts-and-languages)
- [How to read the files](#how-to-read-the-files)
- [Who published the files](#who-published-the-files)
- [What can change](#what-can-change)

## Files

The base address is <https://openlaunches.org/>. The same files are at
<https://cloudbasepredictor.github.io/launch-sites/>, on another host: use that address when the first one does not answer.
[`index.json`](https://openlaunches.org/index.json) there lists the sets with their licences,
attributions and files; the [README](../../README.md#the-sets) says what is in them. The files of a set are in
`/v2/<set>/`:

| File in `/v2/<set>/` | Content |
|---|---|
| `manifest.json` | licence, sources with attribution and date; under `launches` and `landings` the number, the files and tiles with their hashes |
| `launches/<lat>/<lon>.json` | `{ "launches": [ ... ] }`, the launches of 2 by 2 degrees |
| `launches/names.tsv` | id, position, country and name of every launch that has a name, for the search |
| `launches/other-names.tsv` | combined set only: id and name, a line for each entry of `otherNames`, for the search; `names.tsv` has one line for an id |
| `launches/ids.tsv` | combined set only: the launch that holds a record of a source |
| `launches.geojson`, `launches.csv` | all launches in one file; the CSV has the main fields without the texts |
| `landings/...`, `landings.geojson`, `landings.csv` | the same for the landing places |
| `LICENSE.txt`, `NOTICE.txt` | licence; sources, their licences and what was changed |
| `manifest.json.sig` | signature of `manifest.json`, see [Who published the files](#who-published-the-files); `/index.json.sig` is that of `index.json` |

`generatedAt` in the manifest is the time of the last commit that changed the set, `dataDate` of a source is the age of
its data.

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
| `country` | of the position: ISO 3166-1, two letters |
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
| `texts` | `warnings`, `description`, `access`, `rules`, `weather`, `comments`: lists of `{ source, lang, text }`, in the combined set also with `sources`; see [Texts and languages](#texts-and-languages) |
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

An entry can have `machineTranslations`, texts by the tags of their languages. Today these are English ones of texts in
any other known language, where the same source has no English text in that topic; other languages can follow without
notice. A text in `und` has none, nor has OpenStreetMap.

```json
{ "source": "ffvl", "lang": "fr", "text": "Interdit par vent d'ouest.", "machineTranslations": { "en": "Forbidden in west wind." } }
```

**A machine translation is unreliable.** One language model has made it and another one has checked it; no person has.
It can mislead a pilot and lead to danger, so use it at your own risk. An app that shows it marks it as a machine
translation and keeps the original at hand. It can be missing for any text, and vanish when the original changes.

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
`sha256` of all data files of its set, so its signature covers them too. `LICENSE.txt` and `NOTICE.txt` are not in the
manifest; it has the licences and attributions itself.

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
4. Compare each data file with its `sha256` in the manifest, as in [Loading the data in an app](caching.md#step-by-step).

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
manifest and its signature. The exit code is 0 only when all of them are right. It names the files that are not signed:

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
- **That the pages are from me.** The pages of the site, `llms.txt`, the documents and the reports are not signed.

## What can change

**Added without notice:**

- optional fields at any level of the JSON files, the manifest and `index.json`;
- files, sets and sources;
- columns at the end of the CSV files;
- values of `sports`, `notFor`, `flying`, `launchBy`, `accessBy`, `surface`, `amenities`, the `kind` of a landing
  place, the `system` of a level, the `role` of a contact and the `use` of a radio channel; topics in `texts`,
  languages in `machineTranslations`.

**Only in a format 3:**

- a field, file or column is removed or renamed, or gets another type or meaning;
- a new value of `status`, a new wind direction or a new list beside `good`, `possible` and `bad`. A finer fact
  comes as a new field, while the old one keeps the cautious value;
- other columns in `names.tsv`, `other-names.tsv` or `ids.tsv`;
- another division into tiles;
- ids that are made in another way.

**The end of a format** is announced here and in new fields of its manifest. It is still updated for
12 months after the new format is published, and its paths, all below `/v2/`, stay. The host before them can change one
day; that is why the same files are on [two hosts](#files).

Do you use the data? Write to me in the [Telegram group](https://t.me/launch_sites_pg), so that I do not break your project.
