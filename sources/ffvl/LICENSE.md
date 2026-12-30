# Licence of the FFVL data

This file covers the data in this folder.

The data is the dataset [Terrains de pratique](https://www.data.gouv.fr/datasets/terrains-de-pratique-de-la-ffvl-federation-francaise-de-vol-libre)
of the Fédération Française de Vol Libre (FFVL), licensed under the
[Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/). The licence asks to name the source and
the date of its last update; the date is `dataDate` in [import.json](import.json). The statement was read on
28 December 2026 at the [dataset](https://www.data.gouv.fr/api/1/datasets/terrains-de-pratique-de-la-ffvl-federation-francaise-de-vol-libre/),
field `license`: `lov2`.

Changes made here:

- Only sites for paragliding and hang gliding are kept, and of them only the fields in `src/sources/ffvl.mjs`.
- Sites that the federation took from other databases are left out. It marks them with `{CREDITS}` in a text.
- The contact person is dropped. Phone numbers, e-mail addresses and names of persons to contact are removed from the
  texts, some texts that name a person are left out, and names of sites that hold one are shortened to the place.
- English machine translations of the texts are added in `translations-en.json`.
- Lines about nature that only name a charter or an organisation are left out.
