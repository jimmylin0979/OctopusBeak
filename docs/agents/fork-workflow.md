# Fork workflow

Status: Current

How work moves from an issue to a merged pull request in `jimmylin0979/OctopusBeak`, a fork of `WangWilly/OctopusBeak`. These rules apply to people and coding agents alike. You need `git`, [Git LFS](https://git-lfs.com) (some app assets are stored with it), `gh` and the tools the app itself needs; no private repository, agent setup or plugin.

Issues and pull requests live in this fork. Always name it in `gh` commands (`-R jimmylin0979/OctopusBeak`): in a fork, `gh` can pick the upstream repository instead.

## Issues

Write issues in English with these sections:

```markdown
## Parent            <!-- only for a sub-issue -->
## What to build
## Acceptance criteria   <!-- one checkbox per criterion -->
## Blocked by
```

Give each issue one category label (`bug` or `enhancement`) and one state label (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human` or `wontfix`). See [triage labels](triage-labels.md).

Before you start, check that the issue has no assignee and no open pull request, then assign yourself. If you cannot assign yourself, say in a comment that you are taking it.

A problem you find that is outside your issue gets its own issue here and stays out of your pull request. Search for a duplicate first, label the new issue `needs-triage` plus its category, and say which issue you were working on when you found it.

## Branches and pull requests

| Branch | Role |
| --- | --- |
| `dev` | Default branch. Every pull request targets it. |
| `main` | Read-only mirror of upstream `main`. Nobody commits to it here. |

- Branch from the latest `dev` as `fix/<issue#>-<slug>` or `feat/<issue#>-<slug>`.
- One issue, one branch, one pull request. Put `Closes #N` in the pull request body.
- Open the pull request with `gh pr create -R jimmylin0979/OctopusBeak --base dev`.
- Pull requests are squash merged, so `dev` gets one commit for each.

## Specs

A change that needs a written design puts it in `docs/specs/<issue#>-<slug>.md`, in the same pull request or an earlier one. These files stay in this fork. A change that is later sent upstream leaves them out. Only the maintainer sends changes upstream.

## When `dev` is rebased

`dev` may be rebased onto `main` weekly to pick up upstream changes. The previous `dev` is kept as `dev-backup`. Move an open branch by replaying only your own commits:

```bash
git fetch origin                          # or the remote that points at this fork
git log --oneline -20                     # find your oldest commit on the branch
git rebase --onto origin/dev <oldest-own-commit>^
git log --oneline origin/dev..HEAD        # must list your commits and nothing else
git push --force-with-lease
```

A plain `git rebase origin/dev` can replay commits of the old `dev` as if they were yours. Force-push only your own branch. The new head needs a new CI run and a new verdict.

## Tests

Use the Node version in [`pr-tests.yml`](../../.github/workflows/pr-tests.yml) and the npm version in `package.json`.

| Command | Runs |
| --- | --- |
| `npm ci` | Install dependencies. |
| `npm run typecheck` | Svelte and TypeScript checks. |
| `node --no-warnings --experimental-strip-types --test <file>` | One check file. |
| `npx playwright install chromium` | The browser that tests launch, needed before any lane. Without it some tests fail and some hang. |
| `npm run build && node scripts/run-test-lane.mjs unit` | The unit lane. |
| `npm test` | Every lane, after a build. The Electron lanes also need a display and a system keyring. |

The `PR Tests` workflow runs all lanes, the typecheck, and the welcome-asset, package-lock and pinned-action checks (`npm run check:welcome-assets`, `check:package-lock`, `check:actions-pinned`) on every pull request. A pull request with no checks has not passed. If none start, tell the maintainer.

## Verify in the real app

For a change a user can see, also drive the desktop app with the [`verify-octopusbeak` skill](../../.agents/skills/verify-octopusbeak/SKILL.md). It uses fixture data only. Agents that do not load skills from `.agents/skills/` (Claude Code is one) can be told: "Read `.agents/skills/verify-octopusbeak/SKILL.md` and follow it."

## Verdict and merge

Before a pull request is merged, someone who did not write the change checks it and comments on the pull request with the head commit SHA and one verdict:

| Verdict | Meaning |
| --- | --- |
| `PASS` | Meets the issue's acceptance criteria. |
| `PASS+NOTES` | Meets them; the notes do not block the merge. |
| `FAIL` | Does not meet them, or breaks something. Say what and how to reproduce it. |

The verifier may be a person or a separate agent session that was not given the author's reasoning. A verdict covers only the commit it names. Any new commit or rebase needs a new one.

A pull request can be merged when all of these hold:

1. `PR Tests` ran on the current head and is green.
2. The current head has a `PASS` or `PASS+NOTES` verdict.
3. No review thread is unresolved.

Who merges:

- An agent may merge its own pull request once those three hold.
- A contributor's pull request is merged by its author or by the maintainer.
- A pull request labelled `ready-for-human` waits for the maintainer, whoever opened it. Use it for changes the maintainer must decide, such as changes to these rules.

## Real bank syncs

The app signs in to real banks. Too many attempts can trip a bank's risk controls and lock your account.

- Prove the change on fixture data first. Sync for real only when a change to collection code cannot be proved otherwise, and test only the final version.
- Use only your own accounts.
- Sync one bank account at most once every 10 minutes, counting failed runs, your own manual runs and every tool. Never write a retry loop. Read the logs of a failed run before trying again.
- When a bank asks for an OTP or device confirmation, stop unless the account owner is there to answer it.
- Never read out, print or copy stored sign-in details.

## Nothing private in public

Issues, pull requests, commits, specs, fixtures and logs here are public. Leave out names, account and card numbers, real amounts, statements, credentials and paths on your computer. Never commit a screenshot or page text that shows personal data. Fixtures keep the structure of a page with invented data.

Write public text in English; bank names and on-screen Chinese may stay as they are. Refer to upstream issues and pull requests as code spans, such as `WangWilly/OctopusBeak#421`, so they do not create a link upstream.
