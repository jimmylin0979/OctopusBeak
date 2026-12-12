import { createHash } from "node:crypto";

export type BitfinexWallet = "exchange" | "margin" | "funding";
export const BITFINEX_WALLETS: readonly BitfinexWallet[] = ["exchange", "margin", "funding"];

export function deriveBitfinexAccountKey(sourceConnectionKey: string, wallet: BitfinexWallet): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(["bitfinex-investment-account-v1", sourceConnectionKey, wallet].join("\u0000")).digest("base64url")}`;
}
