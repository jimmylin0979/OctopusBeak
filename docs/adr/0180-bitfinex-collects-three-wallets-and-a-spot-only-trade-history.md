# Bitfinex collects three wallets and a spot-only trade history

Status: accepted

Builds on the Binance source ([ADR 0084](0084-binance-declares-bounded-trade-history.md)), [ADR 0057](0057-verified-source-definition-owns-every-per-source-fact.md) and [ADR 0077](0077-a-verified-product-declares-its-collection-period.md). Request and response facts come from the Bitfinex documentation and public API. The signature scheme comes from Bitfinex's own Node client. Anything only a real account can show is listed under [Live verification](#live-verification).

Bitfinex becomes a Verified source shaped like Binance: `NONBROWSER`, an API key and secret, Institution `bitfinex`. The exchange, margin and funding wallets are three Crypto financial accounts, because Bitfinex keeps a separate balance and ledger for each. Unrealized position profit and loss, margin and derivative trades, and funding interest records are out of scope. Interest still shows in the balances.

## Identity and requests

- The connection key comes from the account ID in `/v2/auth/r/info/user`, and each account key adds the wallet. The same response carries the email and username. The source keeps only the ID and never stores or logs the rest.
- Requests are signed with HMAC-SHA384 over `/api/v2`, the path, the nonce and the body. The nonce is a microsecond timestamp that always increases, requests run one at a time, and a retry takes a new nonce. The setup steps ask for a key used by this app only, because a shared key makes nonces collide.
- Requests are spaced to stay under each endpoint's limit. After a rate-limit answer the source waits at least 60 seconds, because Bitfinex blocks the address for that long.

## Read-only key

The sync asks `/v2/auth/r/permissions` first. It fails when the key can write `withdraw`, `ui_withdraw`, `wallets`, `orders`, `positions` or `funding`, and tells the person to create a read-only key. It also fails when a read permission it needs is missing. The setup steps say to enable read permissions only.

## Account names

Each account is named after its wallet: Exchange, Margin or Funding (現貨, 保證金, 放貸). The wallet is read from the stored data, by deriving the account key of each wallet from the stored connection key and comparing it with the account's, so no schema changes and accounts already synced are renamed too. A second connection's same wallet also carries an ordinal. Other sources keep their names.

## Balances

- `/v2/auth/r/wallets` gives the total balance of every currency in every wallet. The available balance and unsettled interest are not added. It is a complete Holding snapshot, dated by the response's HTTP `Date`.
- **Currency codes.** Only `UST` is renamed, to `USDT`, and the source keeps the provider's code as evidence. Every other code stays as sent. Bitfinex's own symbol map is not applied, because it also maps test and derivative codes to `USDt`. Two provider codes that become one code in one wallet fail the sync.
- **Valuation.** A coin is priced in UST from Bitfinex's tickers (direct, inverse, or through BTC), or through its USD market. A fiat balance converts to USD, then to UST. UST converts to TWD with MAX's public `usdttwd`. A crypto market counts only when its ticker reports trading volume. A fiat quote against USD is the one exception: for an ISO currency it counts when bid and ask are both positive, even with no volume. `MNT` is the one code on Bitfinex that is an ISO currency's but means a coin (Mantle), so it is priced as a coin (checked against the public currency labels on 2026-12-13). On 2026-12-12 the EUR, GBP, THB and JPY quotes were within 0.1% of public reference rates. A coin's market gives its last price, and a fiat quote the middle of bid and ask. With no such path the holding stays unvalued in its own units. TWD needs no price. `/v2/calc/fx` is not used, because no documentation page for it was found.

## History

The source looks back two years.

- **Spot trades** come from `/v2/auth/r/trades/hist`. A fill is a spot buy or sell only when its order type starts with `EXCHANGE ` and its symbol is not a derivative (`F0`). A fill with a known type without that prefix (`MARKET`, `LIMIT`, `STOP`, `STOP LIMIT`, `TRAILING STOP`, `FOK`, `IOC`) is left out and counted, and the run reports the count. A missing or unknown order type fails the sync with `source-validation-failed`. Reading a missing prefix as margin is an inference to be verified. Fees are not booked, as for Binance.
- **Deposits, withdrawals and transfers** come from `/v2/auth/r/ledgers/hist`, because a ledger row names its wallet and `/v2/auth/r/movements/hist` does not. `category` is a request filter and a returned row does not carry it, so the source reads categories 101, 104, 105 and 51 separately, each with its own pages, and the request decides what a row is. Category 101 is a deposit (`corporate_action_in`, positive amount), 104 a withdrawal (`corporate_action_out`, negative), 105 the reversal of a cancelled withdrawal (`corporate_action_in`, positive), and 51 a transfer, whose sign gives the direction. The booked quantity is the absolute amount. Each row is one movement in its wallet, keyed by its ledger ID. The two sides of a transfer are not paired. A row without a wallet, or with an unknown one, fails the sync. So does an amount whose sign contradicts its category. `movements` is not called, because no key was found that joins it to a ledger row.
- **Pages** are read newest first and de-duplicated by ID. A full page that shares one millisecond fails the sync rather than drop rows.
- **No complete history is claimed.** Like Binance, the capture declares no `transactionHistory`, because margin fills and interest are left out on purpose.

Trade IDs and ledger IDs keep a repeated sync from storing a record twice.

## Exact numbers

Bitfinex sends JSON numbers. The source reads each amount's original text through the `JSON.parse` reviver's `context.source` and expands exponent notation exactly. No amount passes through a floating-point value.

## Cash flow

The three accounts are investment accounts, so their rows are listed but never counted in Cash flow totals, and stay out of Spending ([ADR 0138](0138-investment-and-loan-accounts-decide-their-own-cash-flow.md)). A Bitfinex withdrawal is a `corporate_action_out` from a source other than MaiCoin, so it can show that a MAX deposit is the person's own transfer ([ADR 0146](0146-max-rewards-and-outside-crypto-deposits-count-as-income.md)). The `USDT` rename is what lets a USDT withdrawal match. A transfer between wallets never left the exchange, so its outgoing row is not offered for the match: a Bitfinex outflow is left out when another Bitfinex wallet received the same quantity of the coin on the same day. A withdrawal that happens to equal such a receipt is left out too, and the MAX deposit then counts as income. Tests cover both.

Both legs of a wallet transfer carry a zero cash effect, so Cash flow proposed them as a transfer to confirm. A candidate now needs a nonzero amount on at least one side (amending [ADR 0137](0137-cash-flow-pairs-transfers-across-sources-at-the-report-level.md) and [ADR 0143](0143-cash-flow-pairs-a-currency-exchange-across-currencies.md)). The rule is shared, so Binance's wallet transfers stop being proposed too. Manual pairing and stored links are unchanged.

## Negative margin balances

A borrowed currency can make a margin wallet balance negative. The project owner decided on 2026-12-12 to show it as it is. **The quantity and valuation of a holding in the Bitfinex margin account may be negative.** Every other amount stays non-negative: the exchange and funding accounts, every other source, holding cost, and transaction quantity and cash effect.

Admission and the commit boundary use one shared rule. It allows a negative amount only when the capture's source is `bitfinex` and its account key is the margin wallet's key derived from its connection key, so no capture field can widen the exception. A negative zero is rejected. The database has no sign constraint on holding observations, so no schema migration is needed.

Net position and daily history add signed amounts, so a negative holding reduces them. Allocation and shares do not show the negative part: an account or position at or below zero has no share, a category at or below zero has no slice, and a negative balance inside a positive total only reduces that total. The balance history of an asset account keeps the sign, so a borrowed margin account is drawn below zero; a liability account's history is drawn as the size of the debt, as before. Two shared screens do not yet treat the sign: account tables order by size, and the allocation chart's hover detail can list a negative account with a negative share (#42).

Rejected:

- **Fail the sync.** A person who borrows on margin could never sync.
- **Leave out negative balances.** It overstates Net position and hides a balance the person holds.
- **Record a `margin_loan` balance observation.** Net position and daily history do not read it, so they would be overstated. A capture holds one embedded margin amount, not one per currency, and it also books an outflow. A separate loan account needs an account identity that Bitfinex does not report.

## Failures

| Bitfinex answer | Failure |
| --- | --- |
| Bad key or signature (10100, 10112) | `authentication-failed` |
| Nonce too small (10114) | `authentication-failed`; the setup steps ask for a dedicated key |
| Missing or write permission | `api-key-permission-refused` |
| Rate limit after retries, server error, maintenance | `provider-service-unavailable` |
| A response that does not match the contract | `source-validation-failed` |

Bitfinex also answers its own refusals with HTTP 500, so a 500 carrying an error body that matches no row above is a rejected request (`source-collection-failed`) and is not retried. Any other 5xx is a server error.

The screen shows the Failure code's own words, never the thrown message, so the two codes above are new and only this source raises them ([ADR 0068](0068-one-failure-classification.md)). Their words name a read-only key and its read permissions, and a temporary outage. A nonce collision keeps `authentication-failed`, and the setup steps ask for a key used by this app only.

## Quote currencies

A booked fill's cash effect is in its quote currency. A code that is not three capital letters must be listed on the Bitfinex source route: `USDT`, `XAUT`, `TESTUSD`, `TESTUSDT`, `CNHT`, `MXNT`, `EURQ`, `EURR`, `USDQ` and `USDR`.

The list was read on 2026-12-13 from two public endpoints of `api-pub.bitfinex.com`, `/v2/conf/pub:list:pair:exchange` (listed pairs) and `/v2/conf/pub:list:pair:exchange:inactive` (delisted pairs). A pair's quote is the part after its colon, or else its last three characters, and derivative (`F0`) pairs were skipped. The last six codes appear only among delisted pairs. The delisted list carries no dates, and nothing found says it is complete, so the route takes every code in either list and cannot be shown to hold every quote of the past two years.

A booked spot fill quoted in any other such code fails the sync as `source-validation-failed` before anything is committed, rather than being dropped. The thrown message names the code. The person does not see it, because the screen shows only the Failure code's words. A new code is supported by adding it to the route. Margin and derivative fills are left out before this check, so their quote never fails a sync.

## Considered options

- **Book deposits and withdrawals from `movements`.** Rejected: it names no wallet, and reading both endpoints risks booking one event twice.
- **Treat every fill as spot.** Rejected: a margin fill would be booked as an asset purchase.
- **Leave out fills of unknown type and carry on.** Rejected: a new spot order type would be lost without anyone noticing.
- **Rename currencies with Bitfinex's symbol map.** Rejected: see Balances.

## Consequences

- The Bitfinex Kind route needs a new taxonomy seed step. An applied step does not run again, and editing one fails the store's signature check. The source contract itself is installed when a store opens ([ADR 0085](0085-opening-a-store-installs-newly-registered-contracts.md)).
- A withdrawal that was later cancelled stays in the history with its reversal. In a rare case it could still explain a MAX deposit.
- Withdrawal fees (ledger category 254) are not booked, so balances can differ from the sum of movements.

## Live verification

A run with the project owner's account on 2026-12-12 confirmed the response formats. [The record](../research/2026-12-12-bitfinex-live-probe.md) lists what it showed and what is still inferred: the smallest set of read permissions, the account ID of a sub-account key, the order type of a margin fill, category 105, whether a 104 amount includes the fee (above 1% it would stop the MAX own-transfer match), negative balances and derivative symbols.

Two further points are inferred, and both concern the derivatives code `USTF0`:

1. **USDt moved to the derivatives wallet.** It is not known whether the receiving leg is booked as `USTF0`. The transfer exclusion matches one coin code, and only `UST` is renamed to `USDT`, so in that case the outgoing `USDT` leg would still be offered for the MAX own-transfer match. It could then explain a MAX deposit that was not this money, which would leave that deposit out of income, or make a real match ambiguous, which would count the deposit as income.
2. **A code that cannot be priced in the margin wallet.** It is not known whether the margin wallet lists `USTF0` or a like code. No rule prices `USTF0` through `UST`, so without a market of its own it stays unvalued, and then the whole margin account shows no TWD amount. The current net worth leaves the account out, so a borrowed balance in it is not subtracted. The daily history adds holding by holding and still subtracts it, so the two figures differ.
