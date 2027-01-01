# Contacts

The data is for flying, not a phone book. A phone number or address that pilots have posted in a database does not
mean that the person agrees to its publication here.

## Have your contact or name removed

1. Find the place on the [map](https://openlaunches.org/contribute/) and press “Correct”.
2. Take the contact or name out:
   - in a text, such as the description: open “Published”, press “Edit this text” and delete it there;
   - under “Whom to ask before flying”: press “Remove”.
3. Send it. What you send is public, so do not repeat the contact or name in another field.

The next publication is without it. If the text comes from another database, such as ParaglidingEarth, have it changed
there too: that database keeps its own text. The history of this repository and the copies of others keep what was
published before.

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

## For maintainers

### When somebody asks for the removal

A contact in a text is hidden as [described below](#when-the-check-finds-a-contact), a name by the
lists in [`src/model/pge.mjs`](../src/model/pge.mjs) and [`src/sources/ffvl.mjs`](../src/sources/ffvl.mjs). One in
`contacts` can also be deleted from the record in `sources/own/` or its entry in `corrections/`; then delete the issue
that gave it too, after closing its pull request if that is still open.
Then search `translations/` for it, also in the pull request that changes the text: delete the entry in `outdated/` that has it, and the translation with the same id.

The former version of a changed text can be published with its [outdated translation](v2/format.md#outdated-translations),
but not where the text was taken out, or something of it was only taken out or replaced by a note. If a name is still
there after another change, hide it by the lists too.

The stored records of ParaglidingEarth change only when ParaglidingEarth changes its record and the next import is merged.

### When the check finds a contact

A new text can have a contact that the removal misses. Then `npm run check` fails, also in the pull request of the
import, so nothing is merged. The message names the record and the field. Then:

1. Look at the text in `sources/<source>/sites/`.
2. In a pull request of its own, extend the patterns in [`site/contribute/personal-data.js`](../site/contribute/personal-data.js), or add
   the contact to [`src/organisation-contacts.mjs`](../src/organisation-contacts.mjs) if an organisation publishes it.
3. Merge that, press “Update branch” in the pull request of the import and merge it when its checks pass. The
   source is not asked again. FFVL is stored without contacts, so there the contact is also taken out of the record in
   the pull request of the import.
