import type { BitfinexInvestmentCaptureBuildInput } from "./bitfinex-crypto-adapters.ts";

const amount = (coefficient: string, scale = 0) => ({ coefficient, scale });
const taipei = (date: string) => Date.parse(`${date}T10:00:00+08:00`);

export function bitfinexInput(
  overrides: Partial<BitfinexInvestmentCaptureBuildInput> = {},
): BitfinexInvestmentCaptureBuildInput {
  return {
    captureId: "run-1",
    accountId: "424242",
    providerDate: { sourceValue: "Sat, 31 Oct 2026 07:00:00 GMT", effectiveAt: "2026-10-31T07:00:00.000Z" },
    balances: [
      { wallet: "exchange", asset: "BTC", providerCode: "BTC", quantity: amount("2", 1) },
      { wallet: "exchange", asset: "USDT", providerCode: "UST", quantity: amount("100") },
      { wallet: "margin", asset: "USD", providerCode: "USD", quantity: amount("-50") },
    ],
    trades: [{
      id: "9", baseAsset: "BTC", baseProviderCode: "BTC", quoteAsset: "USDT", side: "buy",
      quantity: amount("2", 1), quoteQuantity: amount("12000"), time: taipei("2026-10-11"),
    }],
    movements: [{
      id: "501", wallet: "funding", asset: "USDT", providerCode: "UST", category: 51,
      direction: "out", amount: amount("5"), time: taipei("2026-10-10"),
    }],
    valuationQuotes: new Map([["USD", { price: amount("32"), components: [{ market: "max:usdttwd", price: "32" }] }]]),
    ...overrides,
  };
}
