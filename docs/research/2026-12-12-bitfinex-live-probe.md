# Bitfinex live probe

Status: recorded on 2026-12-12. It covers response formats only, for [ADR 0180](../adr/0180-bitfinex-collects-three-wallets-and-a-spot-only-trade-history.md). The run used the project owner's account and wrote to an isolated data folder. No key, ID, amount or holding is recorded here.

## Confirmed

- Every call succeeds when the key can read `account`, `history` and `wallets`. A key with every write permission off passes the permission check.
- The permissions response also lists the scopes `ui_withdraw` and `positions`, which the source refuses when writable.
- Every endpoint the source uses answers amounts as JSON numbers, and the wallets response carries an HTTP `Date`.
- Ledger amounts are positive for category 101, negative for 104, and of either sign for 51.
- No ledger row lacked a wallet, and the wallet names are `exchange`, `margin` and `funding`.
- A spot fill reports the order type `EXCHANGE LIMIT`.
- A second run added no duplicate transaction.

## Still inferred

- Whether `account`, `history` and `wallets` are the smallest set: the key used could read more.
- The account ID a sub-account key returns.
- The order type of a margin fill.
- Category 105, the reversal of a cancelled withdrawal.
- Whether a 104 amount includes the fee.
- A negative balance.
- Derivative (`F0`) symbols.
