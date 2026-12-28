# launch-sites

Paragliding launch sites of the world for [Cloudbase Predictor](https://github.com/CloudbasePredictor/CloudbasePredictor),
as readable files, with the scripts that build the files the app loads.

The data comes from [ParaglidingEarth](https://paragliding.earth/): 11,500 sites with 134 country codes, in the state
of 19 October 2026.

## Layout

Each source of data has its own folder in `sources/`, with its own licence. Sites of different sources are never mixed
in one file, so a site is identified by the source and its number there.

| Path | Content |
|---|---|
| `sources/paraglidingearth/dataset.json` | name, address, licence and attribution of the source, date of the data |
| `sources/paraglidingearth/sites/<country>.json` | the sites of one country, for example `at.json`, sorted by number |
| `sources/paraglidingearth/sites/no-country.json` | seven sites without a valid country code |
| `sources/paraglidingearth/LICENSE.md` | licence of this data |
| `src/`, `test/` | scripts and their tests |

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

### Fields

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
impossible longitude for its parking place.

## Build and check

Node 20.12 or later, no packages, no network.

```sh
npm test             # tests of the scripts
npm run check        # of the data: fields, coordinates, site numbers, country files, order, formatting
npm run build        # the site to publish, into build/site/
npm run check-build  # of the built files, with at least 8,000 sites
```

The build writes the sites as tiles of 2 by 2 degrees (`tiles/`), a list of the tiles with their hashes
(`manifest.json`) and an index of the names for the search (`names.tsv`). The same data gives the same bytes.

## Published files

Every change on `master` is published at <https://cloudbasepredictor.github.io/launch-sites/>. The addresses have the
form `/<format>/<set>/` and stay as they are; a new format gets a new address.

| Address | Content |
|---|---|
| [`index.json`](https://cloudbasepredictor.github.io/launch-sites/index.json) | list of the sets with licence, attribution and addresses |
| [`v1/pge/manifest.json`](https://cloudbasepredictor.github.io/launch-sites/v1/pge/manifest.json) | ParaglidingEarth: list of the tiles with their hashes; `tiles/` and `names.tsv` are beside it |
| [`v1/pge/LICENSE.txt`](https://cloudbasepredictor.github.io/launch-sites/v1/pge/LICENSE.txt) | licence, attribution and our changes |

The app still loads the same files from the site of its own repository. Updates of the data are not automatic yet.

## Correct a site

Correct it at [ParaglidingEarth](https://paragliding.earth/); `pge_link` leads to its page.

## Licence

- Scripts: [MIT](LICENSE).
- Data: each source has its own licence, see [LICENSE-DATA.md](LICENSE-DATA.md). The data of ParaglidingEarth and the
  files built from it are under CC BY-SA 3.0:

> Paragliding launch site data is provided by ParaglidingEarth and licensed under Creative Commons Attribution-ShareAlike 3.0.
