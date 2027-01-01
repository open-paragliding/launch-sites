# Contributed data

[CONTRIBUTING.md](../CONTRIBUTING.md) says how people add, correct or report a place, and under which licence. This is
for those who look after the data: the files of the contributions and the queue of the page. How a contact is removed
is in [Contacts](contacts.md#have-your-contact-or-name-removed).

- `sources/own/sites/<issue>.json`: a new launch (`"place": "launch"`) or landing place (`"place": "landing"`), in the
  fields of format 2 with `observed` (date) and `issue`. The number of the issue is its id.
- `sources/own/sites/<issue>-<n>.json`: a new landing place that came with a launch, as a point: the first is `<issue>-1`,
  published as `own:landing-<issue>-1`.
- `contributions/<issue>.json`: who has sent it, as the number of the contributor, and what it was, such as
  `{ "contributor": 3, "action": "add", "kind": "launch" }`. Only a contribution from the queue has one; it comes with its pull
  request. The page shows from these files which contributions of a person are in the database, and the published data has nothing of them.
  Who takes a contribution back by hand deletes its file too.
- `corrections/<source>.json`: corrections of a source, in the fields of format 2. `position` stands for `lat` and
  `lon`.

```json
[
  { "id": "pge:1", "field": "elevation", "was": 900, "value": 950, "reason": "read on the map board", "date": "2027-02-01", "issue": 12 },
  { "id": "pge:1", "field": "landings", "was": [{ "id": "pge:landing-1" }], "value": [{ "id": "pge:landing-1" }, { "id": "ffvl:landing-8" }], "reason": "I land there", "date": "2027-02-01", "issue": 12 },
  { "id": "pge:2", "gone": true, "reason": "overgrown", "date": "2027-02-01", "issue": 13, "textHash": "0a1b2c3d4e5f" },
  { "id": "pge:landing-3", "gone": true, "reason": "built over", "date": "2027-02-01", "issue": 14, "textHash": "5f4e3d2c1b0a" }
]
```

## Corrections

A correction holds while the source still has the value `was`, whatever the `lang` of a text; `null` means no value,
also one that the [cleaning](data.md) has removed. When the source changes it, the source wins, and
`/reports/corrections/outdated.tsv` lists the correction. Corrections count in all sets. Maintainers can add one
without `issue`, in a pull request, when the source itself gives the value in a text or a name, or when its own position shows that its
country is wrong; `reason` then says where or why. A removal always needs an issue.

A correction that was read in a text can have a `textHash`, a hash of the name and the texts of the record. When the
source changes one of them, a person has to read the text again, and `outdated.tsv` says so. Until then a correction
that replaces a value of the source (`was` has one) still counts: without it a closed place would be open again. One
that fills an empty field (`was` is `null`) no longer counts.

When the source has taken over the corrected value, the import removes the correction in the same pull request, and
its summary lists it. Else the correction would count again when the source returns to the old value. Of a text only
the words are compared; when the source does not tell its language, the one that a person has told goes into
[`languages/`](data.md#languages-of-texts). A correction that only tells a language is never removed. A correction stays when the source has written something else, or no longer has the record,
which can be a passing fault.

A removal has a `textHash` too, of the name, the texts, the status and the position of the record. When the source
changes one of them, the place stays hidden and a person looks again: it can be open again, or the source has given
the number to another place. If it is still gone, renew the hash; if not, delete the removal.

The weekly import puts all these cases, corrections that count again, and new texts with words such as “closed”,
into the issue “Changed texts to check”, or into a comment on it while it is open, before the import is merged. When that fails, the pull request of the
import is closed, and the next import brings the list again. Read the texts, correct the marks or write new hashes with
`node src/renew-text-hashes.mjs pge:1`, and close the issue with the pull request (`Closes #…`); it does not close by
itself. The command takes the present texts, also for a new correction or removal. When our own rules change the
texts, `npm run check` fails, and the same command without an id renews the hashes.

A landing place that is gone also disappears from the launches that name it. For a launch or landing place with several
`members`, each record needs its own correction; the page takes care of that.

`level`, `surface`, `landings`, `parking`, `accessBy`, `amenities`, `radio` and `otherNames` are lists, and `value` is
the whole new list; an empty one, `[]`, takes away what the source has. A contribution replaces `accessBy`, `surface` and
`amenities` as whole lists. Of the others it says only what is added and what is removed, such as `47.1, 11.1; remove
47.2, 11.2`: a removed entry leaves every record of the place, a new one goes into one record, and all others stay.

A name in another language never replaces the main `name`, which has no stated language: it is added to `otherNames`, one
in a contribution. Those with a language can be removed on the page.

Duplicates are found without the country.

The three lists of the wind replace the published ones together; an empty one is `none`, and three of them clear the wind,
which is `{}` as `value`. Bad directions that a contribution does not mention stay, unless it calls them good or possible.

A new text has the language that the person has chosen and is added to the published texts of its topic: it replaces
none, in whatever language, and the same text is not added twice. “Edit this text” on the page names one text by a hash
of it under “Published texts to replace”, and only this one is replaced, if it is in the same language or in an unknown
one (`und`). When several sources have the same text, it is replaced in the records of all of them. A text that has got
its [language from us](data.md#languages-of-texts) since the page was opened is still
found. When only the language of such a text is told, it stays the text of its source. When the edited text has
changed or is gone, nothing is replaced: the new text comes beside the others, and the pull request says so. An added
text goes into a record of the place that has no text of this topic, if there is one, so a change of the source does not
end it. Without a language, as in a contribution made before the form asked for it, the text is `und` and is added as
well; whoever checks the pull request looks whether an older one has to go.

`landings` can name a landing place of another source, at most 20 km away. The link is published in the sets that have
both; the landing places of OpenStreetMap are in no combined set, so only its own launches can name them. When a
landing place that people have added no longer exists, `outdated.tsv` lists it, and so does the pull request of the
next import.

The positions in “Landing places of this launch” are new landing places. The pull request has their records and the launch that names them, or
nothing: one that is more than 20 km away stops all. The map decides about the country, without a question; where a border is
within 3 km the pull request says so. Up to 50 m from a published landing place, which the build would join with it, a new one is that one:
it is linked, no record is made, and the pull request says so. A launch of OpenStreetMap gets none: its set has no records of
ours. An edit of the issue can give the points other numbers, but only until the merge.

The map shows the places of OpenStreetMap, launches and landing places, only when the person switches them on, and their files are
loaded only then. One that a link names opens all the same, alone.

Where OpenStreetMap has a place, a person can add their own, for the sets that OpenStreetMap is not in. It comes from what the
person knows: the form is empty and names no place of OpenStreetMap, and from the ring to the sent form the map does not show
the places of OpenStreetMap, so nobody can trace them. When one of them is open, or the ring would start within 10 m of one that
was shown, the map goes out to about 40 km and 5 to 10 km to a random side, so that the person looks for their place anew. For
that the tab of the browser remembers where those are that were open, also when the page is loaded anew.

The ring for a new landing place of a launch starts on the launch. So that nobody sends that by mistake, it is locked until the person
moves it at least 10 m away or uses “My position”. Seen from far away, where a pixel is more than that, it has to be three pixels: a
new size of the page shifts the map by one or two. After that they can also move it back. A tap within 10 m of a place of
OpenStreetMap that was shown before locks it too. In a correction the places of OpenStreetMap are hidden as soon as the form asks
for a tap on the map.

Both places stay on the map, as nothing compares the two sets. The pull request still lists the launches of OpenStreetMap close by;
there the same place is no reason to refuse it.

The pull request of a contribution is open only while its issue is open and valid. After five for one issue start the
next one: `gh workflow run contribution.yml -R open-paragliding/launch-sites -f issue=12`.

This and the weekly import need the setting “Allow GitHub Actions to create and approve pull requests”, of the
[organization](https://github.com/organizations/open-paragliding/settings/actions) and of the
[repository](https://github.com/open-paragliding/launch-sites/settings/actions).

## Corrected translations

“Correct the translation” on the page sends the id of the text, the language and the new translation, as an issue of the action
`translate`. Its pull request writes `{ "text", "date", "issue" }` into
[`translations/<lang>/people/`](translating.md#what-is-where), into the file of each source that has the text. Only a
published translation can be corrected; the original and its language never change.

- When the text has changed or is gone, its id is too: nothing is applied, and the issue says so.
- When the published translation has changed since the person began, the numbers differ from those of the original, or a link is new, the pull
  request says so. Compare the texts there.
- An import can change the text while the pull request waits. So it also brings a record of the original, `translations/<lang>/outdated/<issue>.json`.
  The record counts only once the text is gone: the translation is then listed as an [outdated one](translating.md#outdated-translations), also
  when the import was merged first, and there is nothing to press. From this record alone nothing is published. A later import clears the file away.
- Before a name or a contact is taken out of a text, close the open pull requests that correct its translation: they have the text too.
- Markup is refused. A contact that the original does not have is removed.
- The topic, the original and the translation before are in the issue only to be read: they come from the data, and an edit of them changes nothing.

## The country

A new place gets its country by its position, from the borders of [Natural Earth](https://www.naturalearthdata.com/), 1:10m,
public domain. [`borders.js`](../site/contribute/borders.js) answers for the page and for the check of a contribution, and the
check decides:

- **In an area that Natural Earth marks as disputed or special, and up to 3 km around it:** no country, and no question. All
  areas of its [list](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_admin_0_disputed_areas.geojson)
  count, and those of its map to which it gives no country code. We make no exception and keep no list of our own.
- **Up to 3 km from another country:** the form has the field “Country”, with the country that the place has, else that of the map.
  Only the countries within 3 km can be chosen.
- **Elsewhere:** the country of the map, without a question.

Off the coast and on islands that the map does not have the nearest land counts, up to 20 km away; farther out there is no country. A
country that a contribution gives where there is no choice is ignored, also one from an older issue or draft; the form on GitHub does
not ask for it. When the page cannot load the borders, the contribution goes on without a country, and the check sets it.

What a source says about the country stays, unless a person corrects it at a border. When a place of `sources/own/` is moved, its country
is set anew, in its record and not as a correction, because a correction cannot say that there is none.

The files in `site/contribute/borders/` have 20° each, at most 75 kB, 50 kB as they are sent, and the page loads only the one for the
place. For a new version of Natural Earth load its two layers and make them anew:

```sh
base=https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson
curl -fO $base/ne_10m_admin_0_map_units.geojson -fO $base/ne_10m_admin_0_disputed_areas.geojson
node src/build-borders.mjs ne_10m_admin_0_map_units.geojson ne_10m_admin_0_disputed_areas.geojson
```

## The queue of the page

The page keeps a form that is not finished only in the browser: five at most, for 30 days, without the fields of the
contact and without what the removal of [contacts](contacts.md) finds in the texts, see
[`drafts.js`](../site/contribute/drafts.js). A form that comes back from there after the page was loaded anew says that its
contact has to be entered once more. Each open form has a draft of its own: going on with a draft moves it to the new form, and a
tab that still has the old form keeps what it changes as another draft. The same contribution is one entry in the queue,
from whichever tab it is sent, until it is withdrawn or refused. What the page shows before sending is what goes into
the queue, with contact data already removed from the texts.

Looking at the map needs no account. Whoever wants to correct or add a place signs in first, agrees to the licence once and
then comes to what they have pressed, also after the page was loaded anew, in another language or through the link of an
e-mail. That link has the action and the id of the place in its address, such as `?ask=wind&place=pge:11216`, so that it works in
another browser too; for a translation also `text` and `into`, the id of the text and the language; for a new place it has the view of the map, such as `?ask=add&map=16/47.66341/11.51234`, or the position
and the kind once its form is open. What was typed stays in the browser, which also knows better than the link what was pressed.
The link of an e-mail also has `for`, the first six characters of the SHA-256 of the address it was sent to. Where somebody is signed in
with another address the page says so, and the person chooses with which one to go on.
A place of OpenStreetMap is in no list of ids, so another browser signs the person in and then asks them to choose it on the map. The
last step is the check of the changes: the account stands below it, and “Send” there sends at once. The way and its steps are
in [`steps.js`](../site/contribute/steps.js). The browser remembers the agreement by the account and the text, see
[`agreement.js`](../site/contribute/agreement.js); each contribution is sent with the text.

The page sends the contribution into a queue in Firestore, the database of the Firebase project
`open-launches`. The workflow [Queue](../.github/workflows/queue.yml) empties it, usually every ten minutes: it checks each
entry like an issue, makes the issue under the number of the contributor and starts the workflow
[Contribution](../.github/workflows/contribution.yml), which makes the pull request. It takes 100 entries in 24 hours and at
most ten in a run, so that its reads and writes stay below half of what Firestore gives for free; an account sends five a
day. [firestore.rules](../firestore.rules) decides what an account may do.

Whoever signs in by e-mail confirms the address. The page makes an account with a random password and asks Firebase for the
e-mail; the link in it can be opened on any device, and the page, which stays open, notices it, see
[`email-way.js`](../site/contribute/email-way.js). The page of Firebase that the link opens has a button back to what was pressed. The rules refuse the account until then. Without a card at the project
Firebase [sends](https://firebase.google.com/docs/auth/limits) 1000 of these e-mails a day. An address that has an account
already, whose password is not in this browser, gets a link to sign in instead; another browser asks for the address once
more. Of these links Firebase sends only 5 a day for the whole project. After an e-mail of either kind the next one of that kind
has to wait a minute, also after the page was loaded anew.

Whoever types the address of somebody else stays signed in to that account if the owner opens the link in an e-mail that they
did not ask for. That browser then sees, withdraws and sends contributions as the owner, and can delete the account; if the
owner reports it, delete the account in the list of accounts below.

For maintainers:

- **The e-mails:** the name of the sender is set under [Email address
  verification](https://console.firebase.google.com/project/open-launches/authentication/emails), but the e-mail with the link to
  sign in does not show it. So the page names the address, `noreply@openlaunches.org`. The provider Email/Password must be enabled, with the e-mail link.
- **An address that was never confirmed** keeps its account in the [list of
  accounts](https://console.firebase.google.com/project/open-launches/authentication/users) when the person just leaves. It
  can send nothing, and can be deleted there.
- **See the queue:**
  [entries](https://console.firebase.google.com/project/open-launches/firestore/databases/-default-/data/~2Fqueue),
  [contributors](https://console.firebase.google.com/project/open-launches/firestore/databases/-default-/data/~2Fpeople).
  The id of a contributor is the id of the account.
- **The timer:** the Cloudflare Worker `launch-sites-timer` starts the workflow every ten minutes. Its GitHub token may only
  start workflows and expires in December 2027: replace it before. The schedule in the workflow, once an hour, is the
  spare.
- **Take the queue now:** `gh workflow run queue.yml -R open-paragliding/launch-sites`
- **Ban contributor 7:** `gh workflow run queue.yml -R open-paragliding/launch-sites -f step=ban -f contributor=7`.
  The next run refuses what waits; what is taken already goes on, so close its pull requests and issues by hand. The
  number is in the title of the issue, and in the log of the queue when an entry could not be checked. Without a
  number, open or add the document with the id of the account under contributors and set its field `banned` to `true`.
  Also disable the account in the [list of
  accounts](https://console.firebase.google.com/project/open-launches/authentication/users), else the person can
  delete it and sign in anew.
- **Take the ban back:** the same command with `step=unban`; enable the account again.
- **Publish the rules:** after a change of `firestore.rules` is merged, paste the
  [file](https://raw.githubusercontent.com/open-paragliding/launch-sites/master/firestore.rules) into the
  [editor](https://console.firebase.google.com/project/open-launches/firestore/databases/-default-/security/rules) and press
  Publish.
- **Change the key:** add a key of type JSON to the [service
  account](https://console.cloud.google.com/iam-admin/serviceaccounts?project=open-launches) `queue-worker`, put the
  text of the file into the secret `FIRESTORE_KEY` of the
  [environment](https://github.com/open-paragliding/launch-sites/settings/environments) `contributions`, start the
  queue, then delete the old key and the file. The account has the role Cloud Datastore User and no other.

The rules are tested in the emulator of Firestore, which needs Java 25:
`EMULATOR_JAR=<file> node --test test/rules.test.mjs`. The workflow [Rules of the queue](../.github/workflows/rules.yml)
fetches it and does this. Without `EMULATOR_JAR` these tests are skipped.

The page signs in with the [Firebase JavaScript SDK](https://github.com/firebase/firebase-js-sdk) 13.5.1, Apache-2.0,
in `site/contribute/firebase-13.5.1/`: two files of its npm package, of which only the import of one by the other is
changed. It is loaded when somebody begins a contribution or signs in, not before. The page itself needs no file of the sign-in:
[`contribute.js`](../site/contribute/contribute.js) loads [`account.js`](../site/contribute/account.js) beside the map, and when
that fails the map, the search and the places stay, and the page to sign in says so. The page to sign in then asks the servers
of Google without any data whether they can be reached, and says when they cannot, see
[`reach.js`](../site/contribute/reach.js). That is only a message: signing in and sending stay possible. It asks again after a
sign-in or a sending that has failed.

## The map

The map of the page is [Leaflet](https://leafletjs.com/) 1.9.4, unchanged from its npm package, in
`site/contribute/leaflet-1.9.4/`. [`placing.js`](../site/contribute/placing.js) corrects how it tells its middle, because the
position of a new place is the middle of the map, and sets the step of the arrow keys by a private function: check both with
a new version. Its tiles come from OpenStreetMap under the
[tile usage policy](https://operations.osmfoundation.org/policies/tiles/).
