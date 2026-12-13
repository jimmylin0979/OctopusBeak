import assert from "node:assert/strict";
import test from "node:test";
import { bitfinexInput } from "../canonical/bitfinex-capture-fixture.ts";
import { buildBitfinexInvestmentCaptures } from "../canonical/bitfinex-crypto-adapters.ts";
import { buildBinanceInvestmentCaptures } from "../canonical/binance-crypto-adapters.ts";
import { applyPgliteCashFlowTransferSchema } from "./cash-flow-transfer.ts";
import { readPGliteCashFlow } from "./cash-flow.ts";
import { createTestPGlite } from "./baseline-test-template.ts";
import { commitPGliteCanonicalInvestmentCapture } from "./investment.ts";
import { createPGliteCanonicalOverviewQuery } from "./overview.ts";
import { PGliteStore } from "./transaction.ts";

const amount = (coefficient: string, scale = 0) => ({ coefficient, scale });

test("a borrowed margin balance commits, reads back negative and reduces the account", async () => {
  const store = new PGliteStore(await createTestPGlite("ledger"));
  try {
    for (const capture of buildBitfinexInvestmentCaptures(bitfinexInput()))
      await commitPGliteCanonicalInvestmentCapture(store, { capture });
    const overview = await createPGliteCanonicalOverviewQuery(store).current();
    assert.equal(overview.status, "ok");
    const amounts = overview.status === "ok"
      ? overview.projection.accounts
        .filter((account) => account.integrationNamespace === "bitfinex")
        .flatMap((account) => account.amounts.map(({ currency, exact }) => `${currency}:${exact.coefficient}`))
      : [];
    assert.ok(amounts.includes("TWD:-1600"), amounts.join());

    const [exchange] = buildBitfinexInvestmentCaptures(bitfinexInput({
      captureId: "run-2",
      balances: [{ wallet: "exchange", asset: "USD", providerCode: "USD", quantity: amount("-50") }],
    }));
    await assert.rejects(commitPGliteCanonicalInvestmentCapture(store, { capture: exchange! }), /non-negative/);

    const funding = buildBitfinexInvestmentCaptures(bitfinexInput({
      captureId: "run-3",
      balances: [{ wallet: "funding", asset: "USD", providerCode: "USD", quantity: amount("-50") }],
    }))[2]!;
    await assert.rejects(commitPGliteCanonicalInvestmentCapture(store, { capture: funding }), /non-negative/);
    const [, margin] = buildBitfinexInvestmentCaptures(bitfinexInput({ captureId: "run-4" }));
    await assert.rejects(commitPGliteCanonicalInvestmentCapture(store, {
      capture: { ...margin!, holdings: [{ ...margin!.holdings[0]!, cost: { ...amount("-1"), currency: "TWD" } }] },
    }), /non-negative/);

    const [traded] = buildBitfinexInvestmentCaptures(bitfinexInput({ captureId: "run-5" }));
    const [first, ...rest] = traded!.transactions;
    for (const tampered of [
      { ...first!, quantity: amount("-1") },
      { ...first!, cashEffect: { ...first!.cashEffect, ...amount("-1") } },
    ]) {
      await assert.rejects(commitPGliteCanonicalInvestmentCapture(store, {
        capture: { ...traded!, transactions: [tampered, ...rest] },
      }), /non-negative/);
    }
  } finally {
    await store.close();
  }
});

test("a transfer between an exchange's own wallets is never proposed as a Cash-flow transfer", async () => {
  const store = new PGliteStore(await createTestPGlite("full"));
  try {
    await applyPgliteCashFlowTransferSchema(store);
    const time = Date.parse("2026-10-10T10:00:00+08:00");
    const leg = (id: string, wallet: "exchange" | "funding", direction: "in" | "out") =>
      ({ id, wallet, asset: "USD", providerCode: "USD", category: 51 as const, direction, amount: amount("5"), time });
    const providerDate = { sourceValue: "Sat, 31 Oct 2026 07:00:00 GMT", effectiveAt: "2026-10-31T07:00:00.000Z" };
    for (const capture of [
      ...buildBitfinexInvestmentCaptures(bitfinexInput({ trades: [], movements: [leg("1", "funding", "out"), leg("2", "exchange", "in")] })),
      ...buildBinanceInvestmentCaptures({
        captureId: "binance-run", uid: "123456789", trades: [], fundMovements: [], valuationQuotes: new Map(),
        wallets: [{ wallet: "spot", providerDate, balances: [] }, { wallet: "funding", providerDate, balances: [] }],
        transfers: [{ tranId: "77", from: "spot", to: "funding", asset: "USDT", amount: amount("5"), time }],
      }),
    ]) await commitPGliteCanonicalInvestmentCapture(store, { capture });
    const report = await readPGliteCashFlow(store, { startDate: "2026-10-01", endDate: "2026-10-31" });
    assert.equal(report.transactions.length, 4, "the rows are still listed");
    assert.deepEqual(report.transfers.candidates, []);
    assert.deepEqual(report.transfers.links, []);
  } finally {
    await store.close();
  }
});

test("a fill quoted in a delisted currency that is not three letters commits", async () => {
  const store = new PGliteStore(await createTestPGlite("ledger"));
  try {
    const quotes = ["CNHT", "MXNT", "EURQ", "EURR", "USDQ", "USDR"];
    const [exchange] = buildBitfinexInvestmentCaptures(bitfinexInput({
      trades: quotes.map((quoteAsset, index) => ({ ...bitfinexInput().trades[0]!, id: `${index}`, quoteAsset })),
      movements: [],
    }));
    await commitPGliteCanonicalInvestmentCapture(store, { capture: exchange! });
    const stored = await store.query<{ cash_currency: string }>("SELECT cash_currency FROM investment_transactions ORDER BY cash_currency");
    assert.deepEqual(stored.rows.map((row) => row.cash_currency), [...quotes].sort());
  } finally {
    await store.close();
  }
});
