# Assets accounts

Assets lists each account with its balance in its own currency, and keeps accounts already counted by another source in a separate group.

## Sub-features

- `assets-list` shows institution, type and balance for each counted account.
- `assets-filter` narrows by All Assets, Bank, Brokerage or Foreign.
- `assets-covered` expands `Counted through another source` and names the source that counts each account.

## How to get to it (user POV)

- Choose `Assets` in the side navigation.

## Driving it with the journey scripts

Preconditions:

- The app was launched with `OCTOPUSBEAK_CDP_TDCC_OUTCOME=exclusions` and the doctor passes.

- **Drive.** Run `node $S/journey-assets-accounts.mjs <ev>`.
- **List.** Five accounts in two currencies are counted.
- **Filter.** `Foreign` leaves only the USD account; `All Assets` restores the list.
- **Covered group.** Expanding it adds three accounts, each marked `Counted by <source>`.
- **Proof.** `<ev>/assets-accounts/result.txt` reads `PASS`.

## Gotchas

- Without the variable the journey fails on purpose.
- The ` · 1` and ` · 2` suffixes of the two TDCC accounts sharing a Fubon number can swap between launches.
- Totals depend on exchange rates and are not asserted.
