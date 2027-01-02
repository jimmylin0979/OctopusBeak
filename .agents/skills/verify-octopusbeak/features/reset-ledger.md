# Reset ledger

Settings lets a user choose which parts of the ledger to delete. Records of damaged ledgers set aside earlier are offered as their own part.

## Sub-features

- `reset-open` opens the Reset ledger dialog.
- `reset-damaged` lists damaged ledger records with a hint, when there are any.
- `reset-cancel` closes the dialog without deleting.

## How to get to it (user POV)

- Choose `Settings` in the side navigation, then `Reset ledger`.

## Driving it with the journey scripts

Preconditions:

- The doctor passes.

- **Seed.** Run `bash $S/seed-damaged-ledger.sh <ev>`.
- **Drive.** Run `node $S/journey-reset-ledger-damaged.mjs <ev>`.
- **Option.** A checkbox named `1 damaged ledger record …` is listed with its hint.
- **Cancel.** The dialog closes. Nothing is deleted.
- **Proof.** `<ev>/settings-reset-ledger-damaged/result.txt` reads `PASS`.

## Gotchas

- Another option's description also mentions damaged ledgers, so assert the checkbox, not the dialog text.
- Never press `Delete`.
- The journey does not cover deleting.
