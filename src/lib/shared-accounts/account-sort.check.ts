import assert from "node:assert/strict";
import test from "node:test";
import type { AccountRowDto, CurrencyAmountDto } from "../shared-ledger/types.ts";
import { isNegativeAsset, negativeAssetsLast } from "./account-sort.ts";

const row = (id: string, value: number, group: AccountRowDto["group"] = "asset", currency = "TWD"): Pick<AccountRowDto, "group" | "amountLines"> & { id: string } => ({
  id,
  group,
  amountLines: [{ currency, value }] satisfies CurrencyAmountDto[],
});

const ids = (rows: readonly { id: string }[]) => rows.map((item) => item.id);

test("negative asset accounts follow every positive one, however large they are", () => {
  const rows = [row("big-negative", -9000), row("small", 10), row("zero", 0), row("large", 5000)];
  assert.deepEqual(ids(negativeAssetsLast(rows)), ["small", "zero", "large", "big-negative"]);
});

test("the order among positive accounts, and among negative ones, is unchanged", () => {
  const rows = [row("p3", 3), row("n1", -1), row("p1", 100), row("n2", -50), row("p2", 20)];
  assert.deepEqual(ids(negativeAssetsLast(rows)), ["p3", "p1", "p2", "n1", "n2"]);
});

test("liability accounts keep their place, even with a negative figure", () => {
  const rows = [row("debt", -400, "liability"), row("cash", 10), row("owed", 700, "liability")];
  assert.equal(isNegativeAsset(rows[0]), false);
  assert.deepEqual(ids(negativeAssetsLast(rows)), ["debt", "cash", "owed"]);
});

test("the sign is read from the TWD line, else the first", () => {
  const mixed = { id: "mixed", group: "asset" as const, amountLines: [{ currency: "USD", value: -5 }, { currency: "TWD", value: 100 }] };
  assert.equal(isNegativeAsset(mixed), false);
  assert.equal(isNegativeAsset(row("usd", -5, "asset", "USD")), true);
});
