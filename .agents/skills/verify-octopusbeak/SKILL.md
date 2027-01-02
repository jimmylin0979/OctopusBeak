---
name: verify-octopusbeak
description: Drive the real OctopusBeak desktop app (Electron, CDP) on fixture data to prove a change, save evidence and clean up. Use when a change to the app must be checked the way a user would see it. Never for real bank syncs.
---

# Verify OctopusBeak

Launches the development app on a disposable fixture profile, checks it is the instance you started, drives a feature like a user, and saves screenshots and accessibility snapshots. Nothing here signs in to a bank.

Linux only: the helpers use `/proc` and `ss`. On macOS or Windows they refuse to run or do not work; there you can start `npm run desktop:dev:cdp-fixture` and drive it by hand ([desktop development](../../../docs/runbooks/desktop-development.md)), which these helpers do not check.

Run every command from the repository root:

```bash
S=.agents/skills/verify-octopusbeak/scripts
```

## Launch

Needs `npm ci`, `python3`, a display or `xvfb-run`, and an unlocked system keyring. The launch stays in the foreground, so run it in a second terminal or as a background job of your agent.

```bash
VERIFY_HEADLESS=1 bash $S/launch.sh <label>   # drop VERIFY_HEADLESS=1 to see the window
```

It prints `evidence: <dir>`; use that path as `<ev>` below. The default is `${XDG_STATE_HOME:-~/.local/state}/octopusbeak-verify/<worktree>-<label>`; set `VERIFY_EVIDENCE_DIR` to choose another folder outside the repository. The app builds first, so allow a few minutes. Ready means the doctor passes, not that the port answers.

For the Assets journey, add `OCTOPUSBEAK_CDP_TDCC_OUTCOME=exclusions` to the launch command.

## Doctor

```bash
node $S/doctor.mjs <ev> --wait
```

Checks that the process and port are yours, the profile is the fixture under `/tmp/octopusbeak-verify-<worktree>`, the language is English and the seeded runs are on screen. It waits up to four minutes. If it fails, read `<ev>/app.log`, run Cleanup and do not drive.

## Drive

Pick the journey for your change from the [feature map](features/README.md):

```bash
node $S/journey-run-history.mjs <ev>
node $S/journey-assets-accounts.mjs <ev>          # needs OCTOPUSBEAK_CDP_TDCC_OUTCOME=exclusions
bash $S/seed-damaged-ledger.sh <ev>
node $S/journey-reset-ledger-damaged.mjs <ev>
```

For a feature with no journey, write one next to these, built on `openApp`, `recorder` and `safeClick` from `scripts/lib.mjs`. Click only through `safeClick`. Use roles and accessible names, not positions.

`safeClick` refuses, by exact name in English and Chinese:

- anything that starts or schedules a collection: `Run`, `Run again`, `Sync all`, `Start sync`, `Sync again`, `Retry`, `Try again`, `Retry workflow`, `Collect every source now`, the `Daily scheduled collection` switch, and `Save changes`
- device registration and its `Submit code`, update checks, downloads, anything starting with `Delete`, and controls with no name

`Save changes` starts the first collection during onboarding, so it is refused on every screen, even where it would only save. `Start onboarding`, `Restart onboarding` and `Restart` are allowed: they reset the guide and do not start a collection. A new or renamed control is allowed until someone adds it to `FORBIDDEN` in `scripts/lib.mjs`.

It guards clicks only. Never press Enter in the sign-in details form, which submits it, and never change the scheduled collection time.

The fixture sign-in details are fake, but a sync still starts real automation against the bank's website. Never press one.

## Evidence

Everything lands in `<ev>`:

| File | Content |
| --- | --- |
| `run.json` | Commit, branch, port and data folder of the run |
| `doctor.json`, `app.log`, `cleanup.txt` | Checks, app output, teardown |
| `<journey>/steps.jsonl` | Each action and assertion |
| `<journey>/*.png`, `*.aria.txt` | Screenshot and accessibility snapshot after each step |
| `<journey>/result.txt` | `PASS` or `FAIL` |

A proof shows the action and the resulting state through the real user path. Report what you did not drive as not verified.

`run.json` and `app.log` contain paths on your computer. Do not paste them into a public issue or pull request.

## Cleanup

```bash
bash $S/cleanup.sh <ev>
```

Stops only the app this run started, checks the port is free and deletes the fixture data folder. Evidence stays. The launch command then exits with a non-zero status; that is expected. Run it after failed attempts too. If it reports `LEFTOVER` processes, check they are yours before stopping them by PID; never kill by name.

## Helpers

| Script | Use |
| --- | --- |
| `bash $S/launch.sh [label]` | Start the app on a fixture profile |
| `node $S/doctor.mjs <ev> [--wait]` | Read-only readiness check |
| `bash $S/cleanup.sh <ev>` | Stop the app and remove its data |
| `bash $S/seed-damaged-ledger.sh <ev>` | Add a fake damaged-ledger folder to the fixture |
| `node $S/journey-*.mjs <ev>` | Drive one feature and assert its result |
| `scripts/lib.mjs` | Shared code for journeys; not run directly |
