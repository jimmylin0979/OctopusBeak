import assert from "node:assert/strict";
import test from "node:test";
import { bitfinexInput } from "../canonical/bitfinex-capture-fixture.ts";
import { buildBitfinexInvestmentCaptures } from "../canonical/bitfinex-crypto-adapters.ts";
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
