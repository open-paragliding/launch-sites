# Open Launches Database

Paragliding launches of the world from open databases, joined into one that everyone can use: free of charge, in any
app, on any website, for any project. Launches that several sources know are merged, and every launch names its sources.
Landing places are there too.

- **[Find or add a launch](https://openlaunches.org/contribute/)**: find one on the map by its name, with its wind, rules and
  landing places. Is one missing or wrong? Add or correct it there, so that all pilots and all apps can use it.
- **[Use it in your app](https://openlaunches.org/#apps)**: the app reads small files by area straight from the site,
  without a key.
- **[Download the files](https://openlaunches.org/#files)**: everything in GeoJSON and CSV, also
  [with the translations](https://openlaunches.org/translations/) of the texts, all in one ZIP or each language by itself.

[Cloudbase Predictor](https://github.com/CloudbasePredictor/CloudbasePredictor) uses this data, and your app is welcome
to do the same.

## Add a launch

Press “Add a place” on the [page with the map](https://openlaunches.org/contribute/), move the map until the ring is on the
place, fill in what you know and send it. You can also correct a place or report that it is gone. Every contribution is moderated
before it is published. [CONTRIBUTING.md](CONTRIBUTING.md) says how it goes on.

**Is your phone number, address or name in the data, and you do not want that?**
[Have it removed](docs/contacts.md#have-your-contact-or-name-removed).

**Questions and discussion:** [Telegram group](https://t.me/launch_sites_pg). Do you use the data in your project? Let me know there, so that I
do not break it.

## Sources

| Source | Area | Licence |
|---|---|---|
| [ParaglidingEarth](https://paragliding.earth/) | world | CC BY-SA 3.0 |
| [FFVL](https://www.data.gouv.fr/datasets/terrains-de-pratique-de-la-ffvl-federation-francaise-de-vol-libre) | France and overseas | Licence Ouverte 2.0 |
| [HPGT flysteder](https://flysteder.hpgt.com/) | around Harstad, Norway | CC BY 4.0 |
| [OpenStreetMap](https://www.openstreetmap.org/) | world | ODbL 1.0 |

New data of these sources is fetched every week. Pilots add and correct places here.

## The sets

Every source is published on its own, and all whose licences fit together also as one database without duplicates.
OpenStreetMap is under the ODbL, so it stays out of that one.

| Set | Content | Launches | Landing places | Licence |
|---|---|---|---|---|
| `combined-by-sa` | all sources but OpenStreetMap, each place once | 12,061 | 5,299 | CC BY-SA 4.0 |
| `pge` | ParaglidingEarth | 11,477 | 4,807 | CC BY-SA 3.0 |
| `ffvl` | FFVL | 1,282 | 912 | Licence Ouverte 2.0 |
| `hpgt` | HPGT flysteder | 17 | 21 | CC BY 4.0 |
| `osm` | OpenStreetMap | 4,915 | 1,404 | ODbL 1.0 |
| `own` | contributed here | 0 | 0 | CC BY-SA 4.0 or ODbL 1.0 |

The numbers are those of December 2026.

## For developers

- [The format](docs/v2/format.md): all files and fields, and the translations of the texts.
- [Loading the data in an app](docs/v2/caching.md): only the tiles in view, kept for use without network.
- [`index.json`](https://openlaunches.org/index.json): the list of the sets with their files.
- [`llms.txt`](https://openlaunches.org/llms.txt): what an AI agent has to know to take the data, on one page.

The site has two addresses with the same files, on two hosts that do not depend on each other: <https://openlaunches.org/>
and, as the spare, <https://open-paragliding.github.io/launch-sites/>.

To work on the data or the scripts:

- [How the data is made](docs/data.md): sources, matching, layout, build and check.
- [Contributed data](docs/contributing-data.md): corrections and the queue of the page.
- [Contacts](docs/contacts.md): what is shown and what is hidden.
- [Translate with a language model](docs/machine-translation/README.md): how your AI agent translates a part of the texts.
- [Languages and translations of the texts](docs/translating.md): the files, and repairs by hand.
- [Languages of the site](docs/languages.md): how to change or add a translation.

## Your data

[What is public, what can be removed and what stays](docs/privacy.md).

## Licence

- Data: each source and each set has its own licence, see [LICENSE-DATA.md](LICENSE-DATA.md). When you use a set, keep its
  licence and show a credit. For the combined database one line is enough, with the address as a link; it leads to the list of all sources:
  `Open Launches Database, https://openlaunches.org/#sources, CC BY-SA 4.0`. If you change the data, say so.
  The credit of a single source is `attribution` in `index.json`. What was changed here is in the `NOTICE.txt` of each set.
- Scripts: [MIT](LICENSE).
- Pictures of the page: [CC0 1.0](site/images/LICENSE.md). The outlines of its map are from
  [Natural Earth](https://www.naturalearthdata.com/), public domain; the dots are the launches of `combined-by-sa`. The
  borders that give a new place its country are from there too.
