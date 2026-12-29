# Contributed data

[CONTRIBUTING.md](../CONTRIBUTING.md) says how people add, correct or report a place, and under which licence. This is
for those who look after the data: the files of the contributions and the queue of the page. How a contact is removed
is in [Contacts](contacts.md#have-your-contact-or-name-removed).

- `sources/own/sites/<issue>.json`: a new launch (`"place": "launch"`) or landing place (`"place": "landing"`), in the
  fields of format 2 with `observed` (date) and `issue`. The number of the issue is its id.
- `corrections/<source>.json`: corrections of a source, in the fields of format 2. `position` stands for `lat` and
  `lon`.

```json
[
  { "id": "pge:1", "field": "elevation", "was": 900, "value": 950, "reason": "read on the map board", "date": "2027-02-01", "issue": 12 },
  { "id": "pge:1", "field": "landings", "was": [{ "id": "pge:landing-1" }], "value": [{ "id": "pge:landing-1" }, { "id": "ffvl:landing-8" }], "reason": "I land there", "date": "2027-02-01", "issue": 12 },
  { "id": "pge:2", "gone": true, "reason": "overgrown", "date": "2027-02-01", "issue": 13 },
  { "id": "pge:landing-3", "gone": true, "reason": "built over", "date": "2027-02-01", "issue": 14 }
]
```

## Corrections

A correction holds while the source still has the value `was`, whatever the `lang` of a text; `null` means no value,
also one that the [cleaning](data.md) has removed. When the source changes it, the source wins, and
`/reports/corrections/outdated.tsv` lists the correction. Corrections count in all sets. Maintainers can add one
without `issue`, in a pull request, when the source itself gives the value in a text or a name; `reason` then says
where. A removal always needs an issue. A landing place that is gone also disappears from the launches that name it.
For a launch or landing place with several `members`, each record needs its own correction; the page takes care of
that.

`level`, `surface`, `landings`, `parking`, `accessBy`, `amenities` and `radio` are lists, and `value` is the whole new
list; an empty one, `[]`, takes away what the source has. A contribution replaces `accessBy`, `surface` and
`amenities` as whole lists. Of the others it says only what is added and what is removed, such as `47.1, 11.1; remove
47.2, 11.2`: a removed entry leaves every record of the place, a new one goes into one record, and all others stay.
`landings` can name a landing place of another source, at most 20 km away. The link is published in the sets that have
both; the landing places of OpenStreetMap are in no combined set, so only its own launches can name them. When a
landing place that people have added no longer exists, `outdated.tsv` lists it, and so does the pull request of the
next import.

The pull request of a contribution is open only while its issue is open and valid. After five for one issue start the
next one: `gh workflow run contribution.yml -R CloudbasePredictor/launch-sites -f issue=12`.

## The queue of the page

Whoever signs in on the page sends the contribution into a queue in Firestore, the database of the Firebase project
`open-launches`. The workflow [Queue](../.github/workflows/queue.yml) empties it every hour: it checks each entry like
an issue, makes the issue under the number of the contributor and starts the workflow
[Contribution](../.github/workflows/contribution.yml), which makes the pull request. It takes 20 entries in 24 hours;
an account sends five a day. [firestore.rules](../firestore.rules) decides what an account may do.

For maintainers:

- **See the queue:**
  [entries](https://console.firebase.google.com/project/open-launches/firestore/databases/-default-/data/~2Fqueue),
  [contributors](https://console.firebase.google.com/project/open-launches/firestore/databases/-default-/data/~2Fpeople).
  The id of a contributor is the id of the account.
- **Take the queue now:** `gh workflow run queue.yml -R CloudbasePredictor/launch-sites`
- **Ban contributor 7:** `gh workflow run queue.yml -R CloudbasePredictor/launch-sites -f step=ban -f contributor=7`.
  The next run refuses what waits; what is taken already goes on, so close its pull requests and issues by hand. The
  number is in the title of the issue, and in the log of the queue when an entry could not be checked. Without a
  number, open or add the document with the id of the account under contributors and set its field `banned` to `true`.
  Also disable the account in the [list of
  accounts](https://console.firebase.google.com/project/open-launches/authentication/users), else the person can
  delete it and sign in anew.
- **Take the ban back:** the same command with `step=unban`; enable the account again.
- **Publish the rules:** after a change of `firestore.rules` is merged, paste the
  [file](https://raw.githubusercontent.com/CloudbasePredictor/launch-sites/master/firestore.rules) into the
  [editor](https://console.firebase.google.com/project/open-launches/firestore/databases/-default-/rules) and press
  Publish.
- **Change the key:** add a key of type JSON to the [service
  account](https://console.cloud.google.com/iam-admin/serviceaccounts?project=open-launches) `queue-worker`, put the
  text of the file into the secret `FIRESTORE_KEY` of the
  [environment](https://github.com/CloudbasePredictor/launch-sites/settings/environments) `contributions`, start the
  queue, then delete the old key and the file. The account has the role Cloud Datastore User and no other.

The rules are tested in the emulator of Firestore, which needs Java 25:
`EMULATOR_JAR=<file> node --test test/rules.test.mjs`. The workflow [Rules of the queue](../.github/workflows/rules.yml)
fetches it and does this. Without `EMULATOR_JAR` these tests are skipped.

The page signs in with the [Firebase JavaScript SDK](https://github.com/firebase/firebase-js-sdk) 13.5.1, Apache-2.0,
in `site/contribute/firebase-13.5.1/`: two files of its npm package, of which only the import of one by the other is
changed. It is loaded when somebody signs in.

## The map

The map of the page is [Leaflet](https://leafletjs.com/) 1.9.4, unchanged from its npm package, in
`site/contribute/leaflet-1.9.4/`. Its tiles come from OpenStreetMap under the
[tile usage policy](https://operations.osmfoundation.org/policies/tiles/).
