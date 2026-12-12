import assert from "node:assert/strict";
import test from "node:test";
import { bitfinexInput } from "./bitfinex-capture-fixture.ts";
import { buildBitfinexInvestmentCaptures } from "./bitfinex-crypto-adapters.ts";
import { admitCanonicalInvestmentCapture } from "./investment-financial-admission.ts";

const amount = (coefficient: string, scale = 0) => ({ coefficient, scale });

test("three wallets become three accounts, each with its own balances and history", () => {
  const captures = buildBitfinexInvestmentCaptures(bitfinexInput());
  assert.equal(captures.length, 3);
  assert.equal(new Set(captures.map(({ identity }) => identity.accountKey)).size, 3);
  const [exchange, margin, funding] = captures;
  assert.deepEqual(exchange!.transactions.map(({ action, cashEffect }) => [action, cashEffect.currency]), [["buy", "USDT"]]);
  assert.deepEqual(margin!.holdings.map(({ quantity, valuation }) => [quantity, valuation]), [
    [amount("-50"), { ...amount("-1600"), currency: "TWD" }],
  ]);
  assert.deepEqual(funding!.holdings, []);
  assert.deepEqual(funding!.transactions.map(({ action }) => action), ["corporate_action_out"]);
  assert.equal(exchange!.securities.find(({ producerSecurityId }) => producerSecurityId === "USDT")?.name, "UST",
    "the provider's code stays as evidence");
  assert.equal(exchange!.scope.transactionHistory, undefined);
});

test("only the margin wallet may admit a negative holding", () => {
  const [, margin] = buildBitfinexInvestmentCaptures(bitfinexInput());
  assert.doesNotThrow(() => admitCanonicalInvestmentCapture(margin!));
  for (const wallet of ["exchange", "funding"] as const) {
    const captures = buildBitfinexInvestmentCaptures(bitfinexInput({
      balances: [{ wallet, asset: "USD", providerCode: "USD", quantity: amount("-50") }],
    }));
    assert.throws(() => admitCanonicalInvestmentCapture(captures[wallet === "exchange" ? 0 : 2]!), /non-negative/);
  }
  const negativeZero = structuredClone(margin!);
  negativeZero.holdings[0]!.quantity = amount("-0");
  assert.throws(() => admitCanonicalInvestmentCapture(negativeZero), /exact/);
  const negativeCost = structuredClone(margin!);
  negativeCost.holdings[0]!.cost = { ...amount("-1"), currency: "TWD" };
  assert.throws(() => admitCanonicalInvestmentCapture(negativeCost), /non-negative/);
  const [exchange] = buildBitfinexInvestmentCaptures(bitfinexInput());
  for (const field of ["quantity", "cashEffect"] as const) {
    const negative = structuredClone(exchange!);
    negative.transactions[0]![field] = { ...negative.transactions[0]![field], coefficient: "-1" };
    assert.throws(() => admitCanonicalInvestmentCapture(negative), /non-negative/, field);
  }
  // Another source's capture cannot use the margin wallet's account key to widen the rule.
  assert.throws(() => admitCanonicalInvestmentCapture({ ...margin!, sourceId: "binance" }), /non-negative|contract/);
});
