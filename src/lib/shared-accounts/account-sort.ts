import type { AccountRowDto } from "../shared-ledger/types.ts";
import { primaryAmount } from "../shared-money/money.ts";

/** An asset account whose balance is below zero, such as one with a borrowed margin balance. */
export function isNegativeAsset(account: Pick<AccountRowDto, "group" | "amountLines">): boolean {
  return account.group !== "liability" && (primaryAmount(account.amountLines)?.value ?? 0) < 0;
}

/**
 * Moves negative asset accounts after every other account, whatever the sort
 * key or direction. The order within each part is unchanged. Liability
 * accounts are never moved.
 */
export function negativeAssetsLast<T extends Pick<AccountRowDto, "group" | "amountLines">>(rows: readonly T[]): T[] {
  return [...rows.filter((row) => !isNegativeAsset(row)), ...rows.filter(isNegativeAsset)];
}
