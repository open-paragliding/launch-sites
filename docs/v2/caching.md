# Loading the data in an app

The site only serves files. An app loads what it needs, keeps it, and later loads only what has changed. The fields
are in [Format 2](format.md). All sizes here are those of `combined-by-sa` in December 2026, compressed with gzip as
the site sends them.

## Whole files or tiles

Take the two whole files, `launches.geojson` (2.3 MB) and `landings.geojson` (0.6 MB), for an app that works
everywhere without network. Take the tiles for one area, or for a map that loads as one moves: those of the Alps are
48 with 0.9 MB, those of most of Europe 408 with 2 MB. Both have the same fields, and the manifest has the `sha256`
of both.

Both have the texts in their original languages. The translations are in [files of their own](format.md#translations), for
an area or for the whole world: English has 0.5 MB.

## The levels

`index.json` stands above the versions of the format and is the one fixed address. It names for each set the manifest of each
format, today `v2`. Everything else is inside the folder of its format, so another format would have files of its own, in `v3/`,
and those of `v2/` would stay apart from them.

| File | What it tells | Size | When to load it |
|---|---|---|---|
| `index.json` | each set with the time of its last change, `generatedAt`, and its manifests by format, `formats` | about 1 KB | once a day is enough |
| `v2/<set>/manifest.json` | each file of the set with its `sha256` | about 120 KB | when `generatedAt` of the set is another one than yours |
| `v2/<set>/launches/<lat>/<lon>.json`, `v2/<set>/landings/<lat>/<lon>.json` | the places in an area of 2 by 2 degrees | mostly below 1 KB, at most about 130 KB | when the map shows the area and you have no copy with this `sha256` |
| `v2/translations/<lang>/index.json` | each file of a language with its `sha256` | about 4 KB | when somebody reads that language and its `sha256` in the manifest is another one than yours |
| `v2/translations/<lang>/<source>/<area>.json` | the translations for an area with several tiles | at most about 80 KB for English | when somebody opens a place with texts there and you have no copy with this `sha256` |

## Step by step

This is for the tiles. For the whole files compare the `sha256` under `launches.geojson` and `landings.geojson`
instead in step 4.

1. Load `index.json` from <https://openlaunches.org/index.json>. Take the entry of your set,
   such as `combined-by-sa`, by its `id`. Its `formats.v2` is the address of the manifest, relative to `index.json`.
2. Is `generatedAt` the same as in your stored manifest? Then nothing has changed. Otherwise load the manifest. To be sure
   that it is from this project, check its signature: [Who published the files](format.md#who-published-the-files).
3. In the manifest, `launches.tiles` and `landings.tiles` list the tiles that exist, each with its borders `south`,
   `west`, `north` and `east`. Take those that touch the map in view. An area without a tile has no places.
4. For each of them compare `sha256` with that of your stored copy. Load the tile only if it differs or you have none.
   Its `path` is relative to the manifest. Request all tiles that you need at once, over one connection (the site
   speaks HTTP/2), not one after the other. There is no request for a list of tiles.
5. Compute the SHA-256 of the bytes you got, after gzip is undone. Store the tile with its hash if it is the one in the
   manifest.
6. Delete stored tiles that are no longer in the manifest.
7. For the texts of a place take the `area` of its tile. Load the index of the language of the reader, whose `path` and
   `sha256` are in `translations` of the manifest, and from it the files with this `area` and a `source` of your set, each only
   if its `sha256` differs from your copy. Load English in the same way when a text has no translation. Delete stored files that
   the index no longer has. [Which text to show](format.md#which-text-to-show) has the order and an example.

```text
index = load("index.json")
entry = index.sets where id = "combined-by-sa"
if entry.generatedAt != stored.manifest.generatedAt:
    manifest = load(entry.formats.v2), with its signature checked
    for tile in stored.tiles: delete it if manifest does not list its path
    stored.manifest = manifest

for tile in stored.manifest.launches.tiles that touch the view, all at once:
    if stored.tiles[tile.path].sha256 != tile.sha256:
        bytes = load(folder of the manifest + tile.path)
        if sha256(bytes) == tile.sha256: stored.tiles[tile.path] = bytes
    show stored.tiles[tile.path]
```

## Without network

Use the stored manifest and tiles, whatever their age. A failed request never deletes anything. Show the user the date
of the data if it matters: `dataDate` of each source in the manifest.

## When the site does not answer

The same files are at <https://open-paragliding.github.io/launch-sites/>, on another host. Try them there before you
give up. The files and hashes are the same, so what you have stored stays valid. After a new publication one of the two
can be some minutes behind.

## When a file does not match its hash

The site has just been published, and you have the old manifest with a new tile or the other way round. The same can happen with a translation and its index. Keep your
stored copy, load the manifest again after some minutes, and compare again. Do not store a file with a wrong hash, and
do not ask in a loop. The same holds for a manifest that does not match its signature.

## Why not `ETag` or `Last-Modified`

Each publication renews them for every file, also for those whose content is the same. An app that relies on them loads
everything again. The `sha256` changes only with the content.

## The files for the search

For the search by name load `launches/names.tsv` (about 240 KB for the world) and `landings/names.tsv`, in `v2/<set>/` too. They,
`other-names.tsv` and `ids.tsv` are in the manifest with their `sha256` as well, so the same steps hold for them.
