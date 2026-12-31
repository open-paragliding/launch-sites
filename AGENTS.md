# launch-sites — agent instructions

This is a public repository: everything here is in English and holds no private data.

Who only translates texts or reviews translations by [the guide for it](docs/machine-translation/README.md) follows that guide alone, and needs neither the skill
nor the overlay below.

## Development workflow

Develop with the [dev-flow](https://github.com/Dmitry-Borodin/dev-flow) skill; if it is not loaded,
stop and ask the operator. Project parameters:

- **Tasks and instructions:** the private overlay below, tasks in `private/tasks/`.
- **Commits:** the coordinator commits and pushes the accepted candidate without asking.
- **Checks:** `npm test`, `npm run check`, `npm run build` and `npm run check-build` locally; CI runs
  the same on every pull request.

## Private overlay

An operator may keep private rules, task plans and notes in `private/`, a separate repository
ignored here. If `private/AGENTS.md` exists, read and follow it in addition to this file.
Change and sync `private/` as the shared [private-sync](https://github.com/Dmitry-Borodin/dev-flow/blob/master/skills/private-sync/SKILL.md)
skill says.
If the overlay is missing and no other instructions say where task plans and notes live,
ask the operator.

@private/AGENTS.md
