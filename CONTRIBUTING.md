# Contributing

## Launches and landing places

Add a launch or a landing place that is missing, correct one, or report that one is gone on the
[page with the map](https://openlaunches.org/contribute/). There are two ways to send it:

- On the page. You sign in first, with Google, GitHub or your e-mail address, which are not published. The contribution waits in
  a queue and then becomes an issue on GitHub that shows your contributor number. The page shows what became of it, and which
  of your contributions are in the database. You can send five a day.
- With a GitHub account, as an issue: fill in the [form](https://github.com/open-paragliding/launch-sites/issues/new?template=launch.yml)
  by hand.

What happens then:

- A launch can bring its landing places with it: choose published ones, or set a point on the map for a new one. A point
  says only where it is; what else is known about the landing place is a correction once it is published.
- A pull request is made from the issue. After moderation it is merged, and the issue is closed.
- The places of OpenStreetMap are kept apart from the other data, and the map shows them only when you switch them on. If you
  know a launch there yourself, add your own: find the place on the map and write the texts from what you know, not from
  OpenStreetMap. Its places are hidden on the map meanwhile.
- How you know it is needed for a correction and for a report that a place is gone.
- Write in the language you know best and choose it in the form; English reaches the most pilots. A new
  text is added to the published ones and replaces none. To change a published text, press “Edit this text”; when its
  language is not known, you can also tell only that.
- The name is the one that people use there. A name in another language goes into “Another name” and is added to it.
- Before you send a correction, the page shows each change as it was and as it will be. A form that you have not finished
  stays in your browser for up to 30 days, without the contact.
- To repair a translation, press “Correct the translation” below it. The original stays as it is.
- When you correct other names, parking places, landing places, contacts, radio channels or levels, only what you add or remove changes.
- To change something, edit your issue. The pull request follows. If something is wrong, a comment says what to fix.
  A pull request is open only while its issue is open and valid; after five for one issue a maintainer has to start the next.
  What you have sent on the page you can withdraw while it waits.
- Five of your contributions can be open at the same time.
- Send what you have seen yourself or may share. Do not copy from other maps, guides or websites.
- Everybody can read the issue. Phone numbers, e-mail addresses and names of persons go only into “Whom to ask before
  flying”: in another text they are removed from the data, but a name is not always recognised. The page asks what to do with
  one that it finds. One that stands in the published text already stays. The data names only the number of the issue.
- Only “Whom to ask before flying” is published as you write it. It needs the consent of the person, or the club or
  organisation publishes this contact itself. The
  [Contacts](docs/contacts.md#have-your-contact-or-name-removed) says how a contact is removed.

## Licence of your contribution

The page asks once for your consent to this text, after you have signed in, and the form on GitHub each time:

> I collected this data myself or have the right to share it. I license it under CC BY-SA 4.0 or ODbL 1.0, at the choice
> of the recipient. The project may also contribute it to OpenStreetMap under its Contributor Terms and release it under
> other free and open licences.

## Languages and translations of the texts

The texts of the launches need translations into many languages. Your AI agent can take a large part of a language, translate it
and open a pull request: [Translate with a language model](docs/machine-translation/README.md)
is the guide for it. It needs a strong model, such as GPT-6.3 Astra or Claude Opus 5.6 with high reasoning effort, and the pull request names
both. You look at the result before it is sent. [Languages and
translations of the texts](docs/translating.md#languages-and-repairs-by-hand) says how to repair several wrong ones; a single one
you correct on the [page with the map](https://openlaunches.org/contribute/), below the text.

## Pull requests

Pull requests are welcome for translations, scripts, pages and documents; launches and landing places go through the page
with the map. You answer for what is sent in your name. If an AI agent prepares the pull request, look at what exactly it
proposes and confirm it before the agent opens it. The pull request says that you have checked it.

For scripts and pages, `npm test`, `npm run check`, `npm run build` and `npm run check-build` have to pass. The scripts are
under the [MIT licence](LICENSE).
