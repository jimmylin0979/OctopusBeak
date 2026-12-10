# Binance stocks are priced from the public market page data

Status: accepted

Builds on [ADR 0084](0084-binance-declares-bounded-trade-history.md) (*Valuation*) and [ADR 0178](0178-binance-earn-is-a-third-crypto-financial-account.md).

Binance Stocks assets such as `EQ_CRCL` sit in the funding wallet but have no spot pair, so none of the USDT routes of ADR 0084 reaches them and the holding stayed unvalued (issue #1). Binance documents no API for them.

- **Source.** The price comes from `GET https://www.binance.com/bapi/equity/v1/public/equity/market/get-info?assetCode=<EQ_…>`, the call the Binance stock page itself makes. It needs no key. The answer must be `success`, name the same `assetCode`, and carry a non-zero decimal string `currentPrice` (the US last price in USD); anything else is refused.
- **Currency.** USD is taken as USDT, then converted with MAX's `usdttwd`, as every other asset is. The price and the `usdttwd` rate are kept as valuation components, the market named `binance-equity:<asset>`.
- **Order.** It is the last route: an asset with a spot pair never reaches it. Only held assets whose code starts with `EQ_` are looked up, so a run without a stock makes no such request.
- **A failed lookup does not fail the run.** The endpoint is not a documented API and may change or be blocked by region. If the request fails or the answer is refused, that stock stays unvalued in its own units, as an asset without a pair does; the other holdings and the sync are unaffected.

## Considered options

- **`get-latest-quote` (bid and ask).** Rejected: it needs the ticker (`CRCL`) mapped from the asset code, and the quote can be empty or stale outside market hours.
- **Leave stocks unvalued.** Rejected: the funding account then shows no balance at all.

## Consequences

- The stock price is the last US trade, so it can be hours old outside market hours; the holding's as-of time is still the wallet response's HTTP Date.
- A change to the page data can silently leave stocks unvalued. The unit checks pin the answer shape, and a live probe shows it.
