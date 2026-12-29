# Open Launches Database

Paragliding launches of the world from open databases, joined into one that everyone can use: free of charge, in any
app, on any website, for any project. Launches that several sources know are merged, and every launch names its sources.

- **[See the map and take the data](https://cloudbasepredictor.github.io/launch-sites/)**: ready files in GeoJSON and
  CSV, and small tiles for apps.
- **[Add your launch](https://cloudbasepredictor.github.io/launch-sites/contribute/)**: is a launch missing or wrong?
  Put it on the map, so that all pilots and all apps can use it.

[Cloudbase Predictor](https://github.com/CloudbasePredictor/CloudbasePredictor) uses this data, and your app is welcome
to do the same. Each set has its own open licence: keep it and show the credits of the sources.

The data comes from four sources:

| Source | Area | Licence |
|---|---|---|
| [ParaglidingEarth](https://paragliding.earth/) (`pge`) | world | CC BY-SA 3.0 |
| [FFVL](https://www.data.gouv.fr/datasets/terrains-de-pratique-de-la-ffvl-federation-francaise-de-vol-libre) (`ffvl`) | France and overseas | Licence Ouverte 2.0 |
| [HPGT flysteder](https://flysteder.hpgt.com/) (`hpgt`) | around Harstad, Norway | CC BY 4.0 |
| [OpenStreetMap](https://www.openstreetmap.org/) (`osm`) | world | ODbL 1.0 |

They are published one by one. All but OpenStreetMap are also published together as one database without duplicates, in
which every launch names its sources.

Landing places are published too, in files apart from those of the launches.

## Published files

Every change on `master` is published at <https://cloudbasepredictor.github.io/launch-sites/>. The addresses have the
form `/<format>/<set>/`. Those of format 1 stay as they are; a new format gets a new address.
**Format 2 is not final yet:** it can still change at the same address; see [what can change](#what-can-change-in-format-2).
[`index.json`](https://cloudbasepredictor.github.io/launch-sites/index.json) lists the sets with their licences,
attributions and addresses. The page there shows the sets for people;
[`src/landing-page.mjs`](src/landing-page.mjs) fills it from the built sets, and [`src/landing-map.mjs`](src/landing-map.mjs)
draws its map, `launches.svg`, from the combined set.

| Set | Content | Launches | Landing places | Licence |
|---|---|---|---|---|
| `combined-by-sa` | all sources that may be shared under CC BY-SA, each place once | 12,061 | 5,299 | CC BY-SA 4.0 |
| `pge` | ParaglidingEarth | 11,477 | 4,807 | CC BY-SA 3.0 |
| `ffvl` | FFVL | 1,282 | 912 | Licence Ouverte 2.0 |
| `hpgt` | HPGT flysteder | 17 | 21 | CC BY 4.0 |
| `osm` | OpenStreetMap | 4,915 | 1,404 | ODbL 1.0 |
| `own` | contributed here | 0 | 0 | CC BY-SA 4.0 or ODbL 1.0 |

The numbers are those of December 2026.

A set never changes its licence. [`sets.json`](sets.json) says which licences a combined set accepts; OpenStreetMap
is under the ODbL, so it stays out of it and has only its own set.

### Format 2

| File in `/v2/<set>/` | Content |
|---|---|
| `manifest.json` | licence, sources with attribution and date; under `launches` and `landings` the number, the files and tiles with their hashes |
| `launches/<lat>/<lon>.json` | `{ "launches": [ ... ] }`, the launches of 2 by 2 degrees |
| `launches/names.tsv` | id, position, country and name of every launch that has a name, for the search |
| `launches/other-names.tsv` | combined set only: id and name, a line for each entry of `otherNames`, for the search; `names.tsv` has one line for an id |
| `launches/ids.tsv` | combined set only: the launch that holds a record of a source |
| `launches.geojson`, `launches.csv` | all launches in one file; the CSV has the main fields without the texts |
| `landings/...`, `landings.geojson`, `landings.csv` | the same for the landing places |
| `LICENSE.txt`, `NOTICE.txt` | licence; sources, their licences and our changes |

**To update a copy:** read `index.json`, which is small. When `generatedAt` of the set has changed, read its manifest and load only
the files whose `sha256` differs from yours. Do not rely on `ETag` or `Last-Modified` for this: each publication renews
them for every file. If a file does not match its `sha256`, the site has just been published: read the manifest again.

`generatedAt` in the manifest is the time of the last commit that changed the set, `dataDate` of a source is the age of
its data. Only `id`, `lat` and `lon` are always there, in the combined set `members` and `from` too; any other field is
missing when its value is unknown.

| Field | Meaning |
|---|---|
| `id` | `<source>:<id in the source>`, such as `pge:11216`; a number alone in format 1 is the same as `pge:<number>`; `hpgt:<site>-<lat>-<lon>` for a further launch of a site. After the colon only letters, digits, `_`, `.` and `-` |
| `name` | as people have written it, in no stated language |
| `otherNames` | further names of the place: `{ source, name }`, and `lang` when the language is known. In the combined set those of the members that differ from `name` in more than case, accents and punctuation |
| `lat`, `lon` | position in degrees, WGS 84 |
| `elevation` | metres above sea level |
| `heightDifference` | launches: metres from the launch down to the landing place or the foot of the slope, a whole number, as the source says it. We do not compute it |
| `country` | of the position: ISO 3166-1, two letters |
| `launchBy` | launches: `hill`, on a slope without a tow; `winch`, by a winch or another tow. What the source names; the other way is unknown then, not impossible |
| `kind` | landing places: `emergency`: for emergencies; `top`: at or above a launch. Without it nothing is known about the kind |
| `sports` | possible here: `paragliding`, `hanggliding`, `rigid` (hang gliding with rigid wings, where the source names them apart) |
| `notFor` | values of `sports`: unsuitable or forbidden here; never also in `sports` |
| `flying` | launches: `thermal`, `soaring`, `xc`, `flatland`, `hike` (hike and fly) |
| `level` | the least experience that the source recommends or asks for: `{ system, value }`, such as `{ "system": "ippi", "value": "4" }`, and `sport` when it is only for one. An entry says what is enough without a further condition, so P4 and not “P3 with an instructor”, or has the whole expression as the source writes it. `system` is the scale: `ippi`, or `parapro` of the values `PP1` to `PP5`; `value` is a text in its notation. In the combined set the different entries of all members are there |
| `wind` | lists of the directions `N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, `NW`: `good`, `possible`, `bad`; see [below](#wind-and-status) |
| `status` | `open`, `restricted`, `closed`; see [below](#wind-and-status) |
| `official` | `true`: recognised by a club, a federation or an authority; `false`: not recognised. It is no permission to fly |
| `surface` | what the ground is: `grass`, `mat` (carpet, matting, artificial grass), `earth`, `stones`, `sand`, `snow`, `paved`, `ramp` (of wood or metal). Details are in the description |
| `landings` | launches: `{ id }` of the landing places of the launch or its site, where the source names them or people have added them here; `main: true` for the main one. The order has no meaning |
| `parking` | parking places: `{ lat, lon }` |
| `accessBy` | how to get there: `car`, `4wd` (only a four-wheel drive gets there), `foot`, `publicTransport`, `shuttle`, `cableCar` (any lift: gondola, cable car, chair lift, funicular). Details are in the `access` texts |
| `walkMinutes` | minutes on foot from the parking place, as the source says; in a joined record that can be another place than those in `parking` |
| `amenities` | what is there: `water` (of any kind, for example for ballast, not known to be drinkable), `drinkingWater`, `toilet`, `shelter`, `food`, `windsock`. What is missing is unknown |
| `radio` | channels: `{ source, channel }`, and `use` when it is known: `club`, `air` (pilots in the air) or `rescue`. `channel` is a text as pilots write it, such as `143.9875 MHz` or `UHF CB 20` |
| `contacts` | whom to ask or to tell before flying, also the club that looks after the place: `{ source, role, name, phone, email, url, note }`, of which at least one besides `source` and `role` is there. `role` is `club`, `owner`, `caretaker`, `school`, `airfield` or `authority`; `note` is a contact in the words of the person who gave it. See [Private contacts](#private-contacts) |
| `texts` | `warnings`, `description`, `access`, `rules`, `weather`, `comments`: lists of `{ source, lang, text }`; see [below](#texts-and-languages) |
| `links` | pages of the place: `{ source, url }` |
| `updated` | date of the last change in the source, for FFVL only after 20 October 2026, when it changed all its records at once; for a place contributed here the day of the observation; for a joined place the date of one of its sources, not of all values |
| `members` | combined set: the records this launch or landing place is made of |
| `from` | combined set: the sources of each field, always as a list: `{"*": ["pge"], "wind": ["ffvl"], "wind.bad": ["ffvl", "pge"]}`. `*` stands for all fields not named, `position` for `lat` and `lon`. `wind.bad`, `launchBy`, `flying`, `level`, `accessBy`, `surface`, `amenities` and `notFor` can be put together from several sources and name them all; without `wind.bad` the bad directions are from the source of `wind`, without that from `*`. Of a single value such as `official` that differs, the one of the first source counts, in the order of `sources` in the manifest. Texts, links, contacts, radio channels and other names have their `source` with them; `landings` are those of all members |

The CSV files have the main fields without the texts. A list is in one column, divided by spaces, `level`, `radio` and
`other_names` by ` | `. Contacts are only in the JSON files. `landings` has only the ids there, not which one is the main one.

The id of a landing place is `<source>:landing-<id>`. FFVL and OpenStreetMap have records of landing places, whose id it
is. ParaglidingEarth has one in the record of a launch, without a number, so it is the number of the launch; HPGT names
them by site, so it is `<site>-<lat>-<lon>`. A record that is a launch and a landing place gives one of each, and the
launch names the landing place. Beyond that FFVL and OpenStreetMap do not say which landing places belong to a launch, and
we do not guess it. A landing place more than 25 km from its launch is as a rule an error, so the launch does not name it.

#### Wind and status

A wind direction stands for “about this direction”. When a source has degrees or finer directions, it is `good` only if the
range of the source holds its very bearing; the others that the range clearly touches are `possible`. So 140° to 185° gives `S` as good
and `SE` as possible, and WNW alone gives `W` and `NW` as possible and no good one. For a landing place the
directions are those in which it can be used. FFVL lists a direction as bad on purpose; ParaglidingEarth rates every direction, so its
`bad` only means “not suitable”. HPGT and OpenStreetMap name no bad ones.

| `status` | Meaning |
|---|---|
| `open` | the source says that the place is in use and names no condition |
| `restricted` | there is something to check before going, such as a permission, a call, a licence, a membership, a fee, a season or animals on the ground, or the source advises against the place |
| `closed` | do not fly or land here: forbidden or out of use, also for a time |
| missing | not said; the place can be closed or need a permission |

**`status` is the promise:** where we know of a limit, it is `restricted` or `closed`, also when the source calls the place open and
only its text names the limit. The condition is in `rules` where the source gives it as a rule. Else it can stand in another
text, or nowhere: OpenStreetMap often says only that there is one. The page of the source in `links` can say more.
Dangers are in `warnings` or in another text. We can have missed a limit: the texts can name one even where `status` is `open` or missing.
Limits of the airspace, and bans that hold only for a part of the area around the place, are in the texts alone,
and so are conditions only for groups or schools: they are no limit for a single pilot.

#### Texts and languages

`text` is always the original, as its author wrote it. `lang` is the language of it as a BCP 47 tag, such as `de` or
`pt-BR`; `und` means unknown or several, and can become a language later. The entries of a topic are different texts,
not translations of each other. Contact data is in the texts only of the organisations in
[`src/organisation-contacts.mjs`](src/organisation-contacts.mjs).

An entry can have `machineTranslations`, texts by the tags of their languages. **None are published yet.** English is planned first;
other languages can follow without notice.

```json
{ "source": "ffvl", "lang": "fr", "text": "Interdit par vent d'ouest.", "machineTranslations": { "en": "Forbidden in west wind." } }
```

**A machine translation is unreliable.** A machine has made it and nobody has checked it. It can be wrong, also about wind, bans and
dangers. Use it at your own risk, and only as a fallback for people who do not read the original. An app that shows it marks it as
a machine translation and keeps the original at hand. It can be missing for any text, and vanish when the original changes.

#### What can change in format 2

**Format 2 is not final yet.** Until it is declared final here, anything in it can change at the same address. From then on
these rules hold.

**Added without notice:**

- optional fields at any level of the JSON files, the manifest and `index.json`;
- files, sets and sources;
- columns at the end of the CSV files;
- values of `sports`, `notFor`, `flying`, `launchBy`, `accessBy`, `surface`, `amenities`, the `kind` of a landing place, the `system` of a level, the `role` of a
  contact and the `use` of a radio channel; topics in `texts`,
  languages in `machineTranslations`.

**So a reader:**

- skips fields and values it does not know, and keeps the record;
- takes a missing field as unknown, never as “none” or “open”; a wind direction in none of the lists is unknown too;
- takes the entries of a topic in `texts` as different texts, not as translations of each other;
- takes an id as a whole; only the source key before the colon and `landing-` after it have a meaning;
- finds a saved favourite again by `members` or `ids.tsv`, as its place can get another id when records are joined or
  separated. An id stands for a record of the source: save the position too, because a source can move a record or
  delete it;
- shows texts as plain text, never as HTML;
- may choose one of several `licences`: they are alternatives;
- finds CSV columns by their names in the first line; the file is UTF-8 without a byte-order mark.

**Only in a format 3:**

- a field, file or column is removed or renamed, or gets another type or meaning;
- a new value of `status`, a new wind direction or a new list beside `good`, `possible` and `bad`. A finer fact
  comes as a new field, while the old one keeps the cautious value;
- other columns in `names.tsv`, `other-names.tsv` or `ids.tsv`;
- another division into tiles;
- ids that are made in another way.

**The end of a format** is announced here and in new fields of its manifest. It is still updated for
12 months after the new format is published, and its addresses stay.

### Format 1

`/v1/pge/` has the fields of ParaglidingEarth as they are, for the app Cloudbase Predictor:
[`manifest.json`](https://cloudbasepredictor.github.io/launch-sites/v1/pge/manifest.json), `tiles/`, `names.tsv` and
`LICENSE.txt`. It gets no data of other sources.

### Private contacts

Format 2 is for flying, not a phone book. A phone number or address that pilots have posted in a database does not mean
that the person agrees to its publication here.

A translation follows the same rules as its original.

- **Shown:** contacts of organisations, such as clubs, schools, control towers, weather stations and offices, that are listed in
  [`src/organisation-contacts.mjs`](src/organisation-contacts.mjs); and `contacts`, given here. The contact
  of a person is there only with the consent of that person. A contact that a club or another organisation publishes for the
  place is public, also when it uses a private mailbox
  or a mobile number.
- **Hidden:** phone numbers, e-mail addresses, messenger contacts and names of private persons to contact. A note stands in
  their place: `[private phone removed, see the source record]`. `links` leads to that record. It may say more about whom
  to ask, but not every source shows the contact. A name right before such a note
  has no note of its own, elsewhere it is `[name removed]`. Where a text hides only names, the first note is the long one.
- **A permission is needed:** the texts still say so, and `status` is `restricted` where the source says it in a field of its
  own or a maintainer has [corrected](#contribute) it from the text. Where `status` is missing, read the texts.

Patterns find the contacts, so one can be missed, a name above all. Contacts of organisations that are not on the list are hidden too.
Format 1 and the stored records of ParaglidingEarth in `sources/paraglidingearth/sites/` show the texts as the source has
them, with the contacts in them. The stored records of FFVL and OpenStreetMap have no contacts of persons.

**To have your contact or name removed:**

- From format 2: [open an issue](https://github.com/CloudbasePredictor/launch-sites/issues/new) that names the place, by its
  link or id, and the text in which it stands. Issues are public, so do not repeat the contact or the name. A maintainer
  hides it as [described below](#when-the-check-finds-a-contact), a name by the lists in [`src/model/pge.mjs`](src/model/pge.mjs)
  and [`src/sources/ffvl.mjs`](src/sources/ffvl.mjs). For `contacts` see [Contribute](#contribute).
- From format 1 and the stored records: ask ParaglidingEarth to change its record. The next import that is merged takes the change over.

The history of git and the copies of others keep what was published before.

## How the data is made

[`src/pipeline.mjs`](src/pipeline.mjs) shows the whole way from the stored records to the sets; read it first.

| Step | What happens | File |
|---|---|---|
| Import | once a week the records of a source are fetched and stored in `sources/<source>/sites/` | [`src/import.mjs`](src/import.mjs) |
| 1 Read | the stored records and their date are read | [`src/pipeline.mjs`](src/pipeline.mjs) |
| 2 Normalise | the adapter of the source turns its notation into the common fields and removes contact data of persons | [`src/sources/`](src/sources/) |
| 3 Clean | rules for all sources remove junk: texts that are only “null”, notes about an old import, impossible altitudes | [`src/clean.mjs`](src/clean.mjs) |
| 4 Correct | corrections of people are applied; they come after the rules and win | [`src/corrections.mjs`](src/corrections.mjs) |
| 5 Link and check | launches are linked with their landing places; a contact left in a text stops the build | [`src/pipeline.mjs`](src/pipeline.mjs) |
| 6 Deduplicate | records of the same place are grouped | [`src/match.mjs`](src/match.mjs) |
| 7 Merge | each group becomes one launch or landing place | [`src/merge.mjs`](src/merge.mjs) |
| 8 Write | the files of the sets and the reports are written | [`src/build-site.mjs`](src/build-site.mjs), [`src/formats/`](src/formats/) |

Format 1 is made from the stored records alone, by [`src/build.mjs`](src/build.mjs).

| Source | Download code | Address |
|---|---|---|
| ParaglidingEarth | [`src/sources/pge.mjs`](src/sources/pge.mjs), its step 2 is in [`src/model/pge.mjs`](src/model/pge.mjs) | <https://www.paragliding.earth/api/geojson/getBoundingBoxSites.php> |
| FFVL | [`src/sources/ffvl.mjs`](src/sources/ffvl.mjs) | <https://www.data.gouv.fr/api/1/datasets/r/4375c95d-cf26-4e71-b72d-2e09be5a0e36> |
| HPGT flysteder | [`src/sources/hpgt.mjs`](src/sources/hpgt.mjs) | <https://flysteder.hpgt.com/flysteder.geojson> |
| OpenStreetMap | [`src/sources/osm.mjs`](src/sources/osm.mjs) | <https://overpass.private.coffee/api/interpreter> |
| Contributed here | none, people write the records: [`src/sources/own.mjs`](src/sources/own.mjs) | |

A cleaning rule only removes a value, it never guesses a better one. What the rules have changed is published in
`/reports/cleaning/changes.tsv`. A new rule is a function in `src/clean.mjs` with cases in
[`test/fixtures/cleaning-cases.json`](test/fixtures/cleaning-cases.json).

### When the check finds a contact

A new text can have a contact that the removal misses. Then `npm run check` fails, also in the pull request of the
import, so nothing is merged. The message names the record and the field. A maintainer:

1. looks at the text in `sources/<source>/sites/`;
2. in a pull request of its own, extends the patterns in [`src/personal-data.mjs`](src/personal-data.mjs), or adds the
   contact to [`src/organisation-contacts.mjs`](src/organisation-contacts.mjs) if an organisation publishes it;
3. merges that, presses “Update branch” in the pull request of the import and merges it when its checks pass. The source
   is not asked again. FFVL is stored without contacts, so there the contact is also taken out of the record in the pull
   request of the import.

## How launches are matched

[`src/match.mjs`](src/match.mjs) compares launches of different sources by distance, name, wind and altitude:

- up to 25 m: the winds agree, or they are unknown and the altitudes fit;
- up to 50 m: the names are related or one is missing, or winds and altitudes agree;
- up to 150 m: the names are related and the altitudes fit, or one name contains the other and the winds agree;
- up to 300 m: one name contains the other and the altitudes fit;
- up to 600 m: name, wind and altitude all agree.

Opposed winds and other directions or numbers in the names (north and south, 1 and 2) always prevent it. Launches of
one source are never merged by the rules. [`matching/cases.json`](matching/cases.json) has examples for programs that use
the same rules: pairs with their verdict, and groups.

[`src/merge.mjs`](src/merge.mjs) makes one launch of a group. It has the id of the source that comes first in
`sets.json`; new sources are added at the end, so ids stay.
Each value comes from one source, nothing is averaged: position, name and altitude from the first source, the wind
from the national database, the strictest `status`, and all texts, links, landing places, contacts and radio channels. Put together are `launchBy`, `flying`, `level`, `accessBy`, `surface`, `amenities` and
`notFor`, without what is in `sports`, and `bad` of the wind: a
direction that another source calls bad is added unless the source of the wind calls it good or possible.

Landing places have rules of their own, without wind. Their names are compared, and those of the launches that lead there:

- up to 10 m: always;
- up to 50 m: the altitudes fit or the names are related;
- up to 150 m: the names are related and the altitudes fit, unless both have names of their own that differ.

Of one source only landing places that launches name are joined, up to 50 m; the launches then lead to the joined one.
A record that is a launch and a landing place does not count as named.
Examples are in [`matching/landing-cases.json`](matching/landing-cases.json).

People decide the rest in [`matching/decisions.json`](matching/decisions.json), and their word counts more than the rules,
also for landing places with their ids:

```json
[
  { "same": ["pge:1", "ffvl:2"], "date": "2027-02-01", "note": "one launch, the names differ" },
  { "same": ["pge:5", "ffvl:6"], "position": "ffvl:6", "date": "2027-02-01", "note": "equal name and wind" },
  { "different": ["pge:3", "ffvl:4"], "date": "2027-02-01", "note": "north and south launch" }
]
```

`position` names the record whose position and altitude count for the joined launch, instead of those of the first source.
They are read at every build, so they follow the source. When it has no altitude, the launch has none: that of another
spot would mislead. When the record is missing, the usual order applies; when two decisions of one group name different
records, the first member counts. The check, the build and `positions.tsv` in the reports say so.

The open cases are published in `/reports/combined-by-sa/`, in `launches/` and `landings/`: `candidates.tsv` (perhaps the
same place) and `conflicts.tsv` (values that differ a lot). `landings/unlinked.tsv` has
the landing places that are too far from their launch, `dropped.tsv` has the records that are neither.

## Layout

| Path | Content |
|---|---|
| `sources/<source>/source.json` | written by people: licence, attribution, rules of the import and its limits for launches and landing places |
| `sources/<source>/import.json` | written by the import: date of the data, numbers of the last import |
| `sources/<source>/sites/` | the records with the values of the source, one file for each country or area; FFVL and OpenStreetMap without contact data of persons |
| `sources/<source>/LICENSE.md` | licence of this data and our changes |
| `sets.json`, `matching/` | the sets and the decisions about duplicates |
| `sources/own/`, `corrections/` | contributed launches and landing places, and corrections, see [Contribute](#contribute) |
| `site/` | pages, copied into the published site as they are |
| `src/`, `test/` | scripts and their tests, see [How the data is made](#how-the-data-is-made); `src/sources/` has one adapter for each source |
| `site/` | static files of the published site, copied as they are: styles, script and pictures of the page |
| `src/map/` | outlines of the land for the map of the page, from Natural Earth |

A new source needs a folder, an adapter and an entry in `sets.json`.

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

### Fields of ParaglidingEarth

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
impossible longitude for its parking place. Only broken letters are repaired. Format 1 shows these values; format 2 is cleaned.

## Build and check

Node 20.12 or later, no packages, no network.

```sh
npm test             # tests of the scripts
npm run check        # of the data: fields, coordinates, ids, files, order, formatting, contacts left in texts
npm run build        # the site to publish, into build/site/
npm run check-build  # of the built files: tiles, hashes, fields, licences, minimum numbers
```

The same data gives the same bytes.

`node src/import.mjs <source>` fetches a source and writes its folder; with `--from <file>` it takes a saved answer.
Sources with `"schedule": "weekly"` in `source.json` are imported every week.

Cloudbase Predictor builds format 1 with `node src/build.mjs <source folder> <output folder>`, and its installed apps take
new data only when `generatedAt` grows. So keep this command, and when format 1 changes without an import, raise
`generatedAt` in `dataset.json` and `dataDate` in `import.json` of ParaglidingEarth to the same later time.

## Contribute

Add a launch or a landing place, correct one or report that one is gone on the
[page with the map](https://cloudbasepredictor.github.io/launch-sites/contribute/); [CONTRIBUTING.md](CONTRIBUTING.md)
says what happens then and under which licence. The files are:

- `sources/own/sites/<issue>.json`: a new launch (`"place": "launch"`) or landing place (`"place": "landing"`), in the fields of format 2 with
  `observed` (date) and `issue`. The number of the issue is its id.
- `corrections/<source>.json`: corrections of a source, in the fields of format 2. `position` stands for `lat` and `lon`.

```json
[
  { "id": "pge:1", "field": "elevation", "was": 900, "value": 950, "reason": "read on the map board", "date": "2027-02-01", "issue": 12 },
  { "id": "pge:1", "field": "landings", "was": [{ "id": "pge:landing-1" }], "value": [{ "id": "pge:landing-1" }, { "id": "ffvl:landing-8" }], "reason": "I land there", "date": "2027-02-01", "issue": 12 },
  { "id": "pge:2", "gone": true, "reason": "overgrown", "date": "2027-02-01", "issue": 13 },
  { "id": "pge:landing-3", "gone": true, "reason": "built over", "date": "2027-02-01", "issue": 14 }
]
```

A correction holds while the source still has the value `was`, whatever the `lang` of a text; `null` means no value, also one that the
[cleaning](#how-the-data-is-made) has removed. When the source changes it, the
source wins, and `/reports/corrections/outdated.tsv` lists the correction. Corrections count in all sets of format 2.
Maintainers can add one without `issue`, in a pull request, when the source itself gives the value in a text or a name;
`reason` then says where. A removal always needs an issue.
Format 1 stays as the source has it. A landing place that is gone also disappears from the launches that name it. For a
launch or landing place with several `members`, each record needs its own correction; the page takes care of that.

`level`, `surface`, `landings`, `parking`, `accessBy`, `amenities` and `radio` are lists, and `value` is the whole new list; an empty one, `[]`, takes away what the source has. A
contribution replaces `accessBy`, `surface` and `amenities` as whole lists. Of the others it says only what is added and what is removed, such as `47.1, 11.1; remove 47.2, 11.2`: a removed entry leaves every
record of the place, a new one goes into one record, and all others stay. `landings` can name a landing place of another
source, at most 20 km away. The link is published in the sets that have both; the landing places of OpenStreetMap are in no
combined set, so only its own launches can name them. When a landing place that people have added no longer exists,
`outdated.tsv` lists it, and so does the pull request of the next import.

**To have a contact removed**, choose the place on the page, press “Correct it”, then “Remove” at the contact, and send
it, or [open an issue](https://github.com/CloudbasePredictor/launch-sites/issues/new?template=launch.yml) with `none` in
“Whom to ask before flying”, which removes all contacts of the place. Maintainers can also delete it in `contacts` from the record in `sources/own/` or its entry in `corrections/`,
and delete the issue that gave the contact, after closing its pull request if that is still open. The next publication is without it; the history of git, closed pull requests and the
copies of others keep it. A report that the place is gone removes its contact too.

The pull request of a contribution is open only while its issue is open and valid. After five for one issue start the next one:
`gh workflow run contribution.yml -R CloudbasePredictor/launch-sites -f issue=12`.

### The queue of the page

Whoever signs in on the page sends the contribution into a queue in Firestore, the database of the Firebase project
`open-launches`. The workflow [Queue](.github/workflows/queue.yml) empties it every hour: it checks each entry like an
issue, makes the issue under the number of the contributor and starts the workflow
[Contribution](.github/workflows/contribution.yml), which makes the pull request. It takes 20 entries in 24 hours; an
account sends five a day. [firestore.rules](firestore.rules) decides what an account may do.

For the maintainers:

- **See the queue:** [entries](https://console.firebase.google.com/project/open-launches/firestore/databases/-default-/data/~2Fqueue),
  [contributors](https://console.firebase.google.com/project/open-launches/firestore/databases/-default-/data/~2Fpeople). The id
  of a contributor is the id of the account.
- **Take the queue now:** `gh workflow run queue.yml -R CloudbasePredictor/launch-sites`
- **Ban contributor 7:** `gh workflow run queue.yml -R CloudbasePredictor/launch-sites -f step=ban -f contributor=7`. The next
  run refuses what waits; what is taken already goes on, so close its pull requests and issues by hand. The number is in the
  title of the issue, and in the log of the queue when an entry could not be checked. Without a number, open or
  add the document with the id of the account under contributors and set its field `banned` to `true`. Also disable the account in the
  [list of accounts](https://console.firebase.google.com/project/open-launches/authentication/users), else the person can
  delete it and sign in anew.
- **Take the ban back:** the same command with `step=unban`; enable the account again.
- **Publish the rules:** after a change of `firestore.rules` is merged, paste the
  [file](https://raw.githubusercontent.com/CloudbasePredictor/launch-sites/master/firestore.rules) into the
  [editor](https://console.firebase.google.com/project/open-launches/firestore/databases/-default-/rules) and press Publish.
- **Change the key:** add a key of type JSON to the
  [service account](https://console.cloud.google.com/iam-admin/serviceaccounts?project=open-launches) `queue-worker`, put
  the text of the file into the secret `FIRESTORE_KEY` of the
  [environment](https://github.com/CloudbasePredictor/launch-sites/settings/environments) `contributions`, start the
  queue, then delete the old key and the file. The account has the role Cloud Datastore User and no other.

The rules are tested in the emulator of Firestore, which needs Java 25:
`EMULATOR_JAR=<file> node --test test/rules.test.mjs`. The workflow [Rules of the queue](.github/workflows/rules.yml)
fetches it and does this. Without `EMULATOR_JAR` these tests are skipped.

The page signs in with the [Firebase JavaScript SDK](https://github.com/firebase/firebase-js-sdk) 13.5.1, Apache-2.0, in
`site/contribute/firebase-13.5.1/`: two files of its npm package, of which only the import of one by the other is changed. It is
loaded when somebody signs in.

### The map

The map of the page is [Leaflet](https://leafletjs.com/) 1.9.4, unchanged from its npm package, in
`site/contribute/leaflet-1.9.4/`. Its tiles come from OpenStreetMap under the
[tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

## Licence

- Scripts: [MIT](LICENSE).
- Pictures of the page: [CC0 1.0](site/images/LICENSE.md). The outlines of its map are from
  [Natural Earth](https://www.naturalearthdata.com/), public domain; the dots are the launches of `combined-by-sa`.
- Data: each source has its own licence, see [LICENSE-DATA.md](LICENSE-DATA.md). When you use a set, name all its sources;
  the texts are in `NOTICE.txt` and in the manifest.
