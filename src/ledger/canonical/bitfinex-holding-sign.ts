import { createHash } from "node:crypto";

export type BitfinexWallet = "exchange" | "margin" | "funding";
export const BITFINEX_WALLETS: readonly BitfinexWallet[] = ["exchange", "margin", "funding"];

export function deriveBitfinexAccountKey(sourceConnectionKey: string, wallet: BitfinexWallet): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(["bitfinex-investment-account-v1", sourceConnectionKey, wallet].join("\u0000")).digest("base64url")}`;
}

/** The wallet whose account key this is, proved by deriving each one. */
export function bitfinexWalletOf(sourceConnectionKey: string, accountKey: string): BitfinexWallet | undefined {
  return BITFINEX_WALLETS.find((wallet) => deriveBitfinexAccountKey(sourceConnectionKey, wallet) === accountKey);
}

/**
 * ADR 0180: borrowed currency is the one negative holding, and only the
 * Bitfinex margin wallet has it. The wallet is proved by deriving its account
 * key, so no capture field can widen the exception.
 */
export function holdingMayBeNegative(capture: Readonly<{
  sourceId: string;
  identity: Readonly<{ sourceConnectionKey: string; accountKey: string }>;
}>): boolean {
  return capture.sourceId === "bitfinex" &&
    capture.identity.accountKey === deriveBitfinexAccountKey(capture.identity.sourceConnectionKey, "margin");
}

/** A quantity or valuation coefficient that may carry a sign; zero never does. */
export const SIGNED_COEFFICIENT = /^(?:0|-?[1-9]\d*)$/u;
