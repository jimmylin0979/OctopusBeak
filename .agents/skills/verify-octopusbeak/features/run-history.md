# Run history

Automation shows the latest run of each source, and Run history lists past runs that you can filter by outcome.

## Sub-features

- `history-latest` shows each source's latest outcome in the Sync data table.
- `history-dialog` lists runs with their status and failure code.
- `history-filter` narrows the list to All, Running, Completed or Failed.

## How to get to it (user POV)

- Choose `Automation` in the side navigation.
- Choose the `Run history` button there.

## Driving it with the journey scripts

Preconditions:

- The doctor passes.

- **Drive.** Run `node $S/journey-run-history.mjs <ev>`.
- **Latest outcomes.** Taipei Fubon Bank reads partial and E.SUN Bank reads failed.
- **Dialog.** The same rows appear, with `workflow-failed` for E.SUN Bank.
- **Filter.** `Failed` leaves only failed runs. Escape closes the dialog.
- **Proof.** `<ev>/automation-run-history/result.txt` reads `PASS`.

## Gotchas

- Status text is uppercased by CSS; compare without case.
- With the TDCC variable there is a third run.
- `Run`, `Run again` and `Sync all` sit next to this feature and start real syncs.
