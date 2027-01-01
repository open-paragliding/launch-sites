# Contacts

The data is for flying, not a phone book. A phone number or address that pilots have posted in a database does not
mean that the person agrees to its publication here.

- [Have your contact or name removed](#have-your-contact-or-name-removed)
- [What is shown and what is hidden](#what-is-shown-and-what-is-hidden)
- [When the check finds a contact](#when-the-check-finds-a-contact)

## Have your contact or name removed

- **A contact under “Whom to ask”:** choose the place on the [page with the
  map](https://openlaunches.org/contribute/), press “Correct” (at a place of
  OpenStreetMap “Correct the OpenStreetMap entry”), open “Whom to ask before flying”, press “Remove” at the contact, and send it. Or [open an
  issue](https://github.com/open-paragliding/launch-sites/issues/new?template=launch.yml) with `none` in “Whom to
  ask before flying”, which removes all contacts of the place. A report that the place is gone removes its contact
  too.
- **A contact or name in a text:** [open an issue](https://github.com/open-paragliding/launch-sites/issues/new) that
  names the place, by its link or id, and the text in which it stands. Issues are public, so do not repeat the contact
  or the name.
- **In the stored records of ParaglidingEarth:** ask ParaglidingEarth to change its record. The next import that is
  merged takes the change over.

The next publication is without it. The former version of a changed text can be published with its
[outdated translation](v2/format.md#outdated-translations), but not where the text was taken out, or something of it was only taken out or replaced by a note. If a
name is still there after another change, open an issue too. The history of git, closed pull requests and the copies of others keep what was
published before.

For maintainers: a contact in a text is hidden as [described below](#when-the-check-finds-a-contact), a name by the
lists in [`src/model/pge.mjs`](../src/model/pge.mjs) and [`src/sources/ffvl.mjs`](../src/sources/ffvl.mjs). One in
`contacts` can also be deleted from the record in `sources/own/` or its entry in `corrections/`; then delete the issue
that gave it too, after closing its pull request if that is still open.
Then search `translations/` for it, also in the pull request that changes the text: delete the entry in `outdated/` that has it, and the translation with the same id.

## What is shown and what is hidden

A translation follows the same rules as its original.

- **Shown:** contacts of organisations, such as clubs, schools, control towers, weather stations and offices, that are
  listed in [`src/organisation-contacts.mjs`](../src/organisation-contacts.mjs); and `contacts`, given here. The
  contact of a person is there only with the consent of that person. A contact that a club or another organisation
  publishes for the place is public, also when it uses a private mailbox or a mobile number.
- **Hidden:** phone numbers, e-mail addresses, messenger contacts and names of private persons to contact. A note
  stands in their place: `[private phone removed, see the source record]`. `links` leads to that record. It may say
  more about whom to ask, but not every source shows the contact. A name right before such a note has no note of its
  own, elsewhere it is `[name removed]`. Where a text hides only names, the first note is the long one.
- **In what people send:** contacts and names are hidden in the same way, except in “Whom to ask”, which is
  published as it is written, also its free text, `note`. A contact that stands
  in a published text stays when that text is corrected.
- **A permission is needed:** the texts still say so, and `status` is `restricted` where the source says it in a field
  of its own or a maintainer has [corrected](contributing-data.md#corrections) it from the text. Where `status` is
  missing, read the texts.

Patterns find the contacts, so one can be missed, a name above all. Contacts of organisations that are not on the list
are hidden too. The stored records of ParaglidingEarth in `sources/paraglidingearth/sites/` and the [snapshot for
Cloudbase Predictor](data.md#the-snapshot-for-cloudbase-predictor) have the texts as they are in the source, with the
contacts. The stored records of FFVL and OpenStreetMap have no contacts of persons.

## When the check finds a contact

A new text can have a contact that the removal misses. Then `npm run check` fails, also in the pull request of the
import, so nothing is merged. The message names the record and the field. A maintainer:

1. looks at the text in `sources/<source>/sites/`;
2. in a pull request of its own, extends the patterns in [`site/contribute/personal-data.js`](../site/contribute/personal-data.js), or adds
   the contact to [`src/organisation-contacts.mjs`](../src/organisation-contacts.mjs) if an organisation publishes it;
3. merges that, presses “Update branch” in the pull request of the import and merges it when its checks pass. The
   source is not asked again. FFVL is stored without contacts, so there the contact is also taken out of the record in
   the pull request of the import.
