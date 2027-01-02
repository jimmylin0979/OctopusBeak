# OctopusBeak verification map

What a user can do, and how to prove it still works. Read this before driving the app, then the feature's file.

## Baseline

- Launch and pass the doctor as in [SKILL.md](../SKILL.md). The profile is a fresh fixture each launch.
- The base fixture has run history (Taipei Fubon Bank partial, E.SUN Bank failed) and no financial accounts.
- `OCTOPUSBEAK_CDP_TDCC_OUTCOME=exclusions` also seeds accounts and a TDCC e-Passbook run.
- Drive only the instance you launched.

## Features

- [Run history](run-history.md): past automation runs and their outcomes.
- [Assets accounts](assets-accounts.md): accounts, their balances and which source counts them.
- [Reset ledger](reset-ledger.md): choosing what to delete, including damaged ledgers.

Not mapped yet: Overview, Liabilities, Spending, Cash flow and the rest of Automation and Settings.

## Adding a feature

One file per feature with exactly these sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with the journey scripts`, `Gotchas`. If the fixture lacks something a journey needs, record that under `Gotchas`; do not weaken the journey.
