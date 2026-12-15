# Binance Earn is a third Crypto financial account

Status: accepted

Amends [ADR 0084](0084-binance-declares-bounded-trade-history.md), whose *Accounts* clause kept Earn out of scope.

Most of a typical Simple Earn user's Binance balance sits in Earn, which the source did not collect, so it showed almost none of it. Simple Earn positions in the spot account (`LD` plus the asset) were also dropped, which hid the rest.

- **A third account.** Earn is a Crypto financial account beside spot and funding, because it has its own balance and its own endpoints. It is not folded into spot. The account key derives from the UID and the wallet name `earn`, so existing spot and funding accounts keep their identity.
- **Positions.** Flexible (`/sapi/v1/simple-earn/flexible/position`, `totalAmount`) and locked (`/sapi/v1/simple-earn/locked/position`, `amount`) positions are read page by page (`current`, `size` 100) to their `total`. Rows of one asset are summed into one balance, and a zero balance is not reported.
- **Holdings only.** The Earn snapshot is a complete Holding observation. No Earn trade, subscription, redemption or reward is booked as a transaction, so a balance change on Earn is expected and is not an admission error, as ADR 0084 says of the other wallets. Subscriptions move value out of spot as a balance change the bounded history cannot explain.
- **No double counting.** Spot still drops `LD`-prefixed balances; the Earn account reports the same positions from the Simple Earn endpoints.
- **Valuation** is unchanged: each asset is priced in USDT from Binance's ticker and converted with MAX's `usdttwd`.
- **Still out of scope:** futures, margin, options, bots, copy trading, staking products outside Simple Earn, and Earn rewards as income.

## Consequences

- A Binance connection gains a third account on the next sync. A key without read permission for Simple Earn fails the run as a rejected request, as any other wallet endpoint would.
- Tokenized stocks such as `EQ_CRCL` have no spot pair and stay unvalued (issue #1).
