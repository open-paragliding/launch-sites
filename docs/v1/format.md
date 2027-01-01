# Format 1

**Not in use.** The build of the site does not make this format, and nothing here calls its script. It is kept for
reference. New apps read [format 2](../v2/format.md).

Cloudbase Predictor for Android up to 1.12.1 reads format 1. The site of that project serves these versions a
[frozen copy](https://github.com/CloudbasePredictor/CloudbasePredictor/tree/launch-sites-format-1) of 19 October 2026.

The format holds one source, ParaglidingEarth, and its records as they are: without the cleaning, corrections and
translations of format 2. The free texts can therefore have contacts of persons, see [Contacts](../contacts.md).

## How to build it

```sh
node src/formats/v1.mjs sources/paraglidingearth <output folder>
```

The same data gives the same bytes. The script is [`src/formats/v1.mjs`](../../src/formats/v1.mjs).

## Files

| File | Content |
|---|---|
| `manifest.json` | the source, the date of the data, and all other files with their hashes |
| `tiles/<lat>/<lon>.json` | `{ "features": [ ... ] }`, the sites of 2 by 2 degrees |
| `names.tsv` | id, position, country and name of every site that has a name, for the search |

All files are UTF-8. A tile without sites has no file.

### `manifest.json`

| Field | Meaning |
|---|---|
| `schemaVersion` | always `1` |
| `datasetId` | name of the content of all tiles: the first 32 digits of a SHA-256 |
| `generatedAt` | date of the data. The apps take new data only when it is later than that of theirs |
| `siteCount` | number of sites |
| `tileSizeDegrees` | always `2` |
| `source` | `name` and `license` of the source |
| `tiles` | the tiles, see below |
| `nameIndex` | `path`, `entryCount`, `bytes` and `sha256` of `names.tsv` |

An entry of `tiles`:

| Field | Meaning |
|---|---|
| `key` | `<lat>:<lon>`, the indexes of the tile |
| `path` | path of the file, relative to the manifest |
| `south`, `west`, `north`, `east` | edges of the tile in degrees |
| `siteCount` | number of sites in it |
| `bytes`, `sha256` | size and hash of the file |

The indexes are `floor((latitude + 90) / 2)` and `floor((longitude + 180) / 2)`. The north pole and longitude 180 belong to
the last tile, 89 and 179.

### A site

```json
{
  "id": "11216",
  "geometry": { "coordinates": [-68.2221, -54.8026] },
  "properties": { "name": "Playa Larga", "countryCode": "ar" }
}
```

The coordinates are longitude and latitude. `properties` has all other fields of the stored record, shortened here; they are
described in [Records of ParaglidingEarth](../data.md#records-of-paraglidingearth). The sites of a tile are in the order of
their ids as texts: `10` comes before `9`.

### `names.tsv`

The fields are separated by tabs. The first four lines start with `#`: the name and version of the file, the source, its
licence, and the names of the columns `id`, `latitude`, `longitude`, `country` and `name`. Then follows one line for each site
with a name, in the order of the tiles.
