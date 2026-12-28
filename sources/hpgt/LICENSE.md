# Licence of the HPGT data

This file covers the data in this folder.

Flysteder: HPGT flysteder (<https://flysteder.hpgt.com>), CC BY 4.0

The data is the [open data file](https://flysteder.hpgt.com/flysteder.geojson) of the club Harstad Hang og
Paragliderklubb, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The statement was read on
28 December 2026 on the [website](https://flysteder.hpgt.com/en/about/) and in
[LICENSE_DATA.md](https://github.com/hpgt-com/flying-sites/blob/main/LICENSE_DATA.md) of the club.

Changes made here:

- Launches, landing and parking places whose position comes from flightlog are left out: flightlog has no open licence.
- The landing and parking places of a site are in the record of each of its launches; the built files have each landing
  place once.
- Only the fields in `src/sources/hpgt.mjs` are kept.
