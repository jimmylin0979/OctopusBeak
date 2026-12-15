import { createHash } from "node:crypto";
import { multiplyExact, type ExactAmount } from "../../lib/shared-money/exact-money.ts";
import { taipeiToday } from "../../lib/automation/collection-period.ts";
import { BITFINEX_WALLETS, deriveBitfinexAccountKey, type BitfinexWallet } from "./bitfinex-holding-sign.ts";
import type {
  HoldingEffectiveTimeEvidence,
  InvestmentCaptureInput,
  InvestmentTransactionAction,
} from "./investment-financial.ts";
import { deriveSourceConnectionIdentityKey } from "./source-connection-identity.ts";

export type { BitfinexWallet };

export const BITFINEX_INVESTMENT_CONTRACT_VERSION = "bitfinex/investment/canonical-v1" as const;
export const BITFINEX_INVESTMENT_AUTHORITY_ROUTE = BITFINEX_INVESTMENT_CONTRACT_VERSION;
const HOLDING_EFFECTIVE_TIME_SOURCE_FIELD = "http-date";

/** The HTTP Date of the wallets response, the only as-of evidence Bitfinex gives a balance. */
export type BitfinexProviderDate = Readonly<{ sourceValue: string; effectiveAt: string }>;

/** `asset` is the code the ledger keeps; `providerCode` is what Bitfinex sent (ADR 0180). */
export type BitfinexBalance = Readonly<{
  wallet: BitfinexWallet;
  asset: string;
  providerCode: string;
  /** Negative only for borrowed currency in the margin wallet. */
  quantity: ExactAmount;
}>;

/** One spot fill, which Bitfinex books to the exchange wallet. The fee is not admitted. */
export type BitfinexTrade = Readonly<{
  id: string;
  baseAsset: string;
  baseProviderCode: string;
  quoteAsset: string;
  side: "buy" | "sell";
  quantity: ExactAmount;
  quoteQuantity: ExactAmount;
  time: number;
}>;

/** One ledger row: a deposit (101), withdrawal (104), reversal (105) or transfer leg (51). */
export type BitfinexMovement = Readonly<{
  id: string;
  wallet: BitfinexWallet;
  asset: string;
  providerCode: string;
  category: 101 | 104 | 105 | 51;
  direction: "in" | "out";
  amount: ExactAmount;
  time: number;
}>;

export type BitfinexPriceComponent = Readonly<{ market: string; price: string }>;
export type BitfinexTwdQuote = Readonly<{ price: ExactAmount; components: readonly BitfinexPriceComponent[] }>;

export type BitfinexInvestmentCaptureBuildInput = Readonly<{
  captureId: string;
  accountId: string;
  providerDate: BitfinexProviderDate;
  balances: readonly BitfinexBalance[];
  trades: readonly BitfinexTrade[];
  movements: readonly BitfinexMovement[];
  /** Keyed by asset; an asset without a quote stays unvalued in its own units. */
  valuationQuotes: ReadonlyMap<string, BitfinexTwdQuote>;
}>;

export class BitfinexCryptoAdapterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BitfinexCryptoAdapterError";
  }
}

const ZERO_TWD = { coefficient: "0", scale: 0, currency: "TWD" } as const;
// Bitfinex's MNT is Mantle, not the currency of the same code.
export const BITFINEX_FIAT_CURRENCIES: ReadonlySet<string> = new Set(
  Intl.supportedValuesOf("currency").filter((code) => code !== "MNT"),
);

function digest(...parts: string[]): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(parts.join("\u0000")).digest("base64url")}`;
}

export function deriveBitfinexSourceConnectionKey(accountId: string): `sha256:${string}` {
  if (!/^\d+$/u.test(accountId)) throw new BitfinexCryptoAdapterError("Bitfinex account ID is required.");
  return deriveSourceConnectionIdentityKey("bitfinex", [accountId]);
}

type Leg = Readonly<{
  sourceRecordKey: string;
  asset: string;
  providerCode: string;
  action: InvestmentTransactionAction;
  quantity: ExactAmount;
  cashEffect: InvestmentCaptureInput["transactions"][number]["cashEffect"];
  time: number;
}>;

function walletLegs(input: BitfinexInvestmentCaptureBuildInput, wallet: BitfinexWallet): Leg[] {
  const trades = wallet === "exchange"
    ? input.trades.map((trade): Leg => ({
      sourceRecordKey: digest("bitfinex-trade-v1", trade.id),
      asset: trade.baseAsset,
      providerCode: trade.baseProviderCode,
      action: trade.side,
      quantity: trade.quantity,
      cashEffect: { ...trade.quoteQuantity, currency: trade.quoteAsset },
      time: trade.time,
    }))
    : [];
  const movements = input.movements
    .filter((movement) => movement.wallet === wallet)
    .map((movement): Leg => ({
      sourceRecordKey: digest("bitfinex-ledger-v1", movement.id),
      asset: movement.asset,
      providerCode: movement.providerCode,
      action: movement.direction === "in" ? "corporate_action_in" : "corporate_action_out",
      quantity: movement.amount,
      cashEffect: ZERO_TWD,
      time: movement.time,
    }));
  return [...trades, ...movements];
}

function captureForWallet(input: BitfinexInvestmentCaptureBuildInput, wallet: BitfinexWallet): InvestmentCaptureInput {
  const sourceConnectionKey = deriveBitfinexSourceConnectionKey(input.accountId);
  const accountKey = deriveBitfinexAccountKey(sourceConnectionKey, wallet);
  const observedAt = input.providerDate.effectiveAt;
  const effectiveOn = taipeiToday(observedAt);
  const balances = input.balances.filter((balance) => balance.wallet === wallet);
  if (new Set(balances.map(({ asset }) => asset)).size !== balances.length)
    throw new BitfinexCryptoAdapterError(`Bitfinex ${wallet} wallet lists an asset twice.`);
  const holdings = balances.map((balance, row) => {
    const sourceRecordKey = digest("bitfinex-holding-v1", wallet, observedAt, balance.asset);
    const quote = input.valuationQuotes.get(balance.asset);
    const effectiveTimeEvidence: HoldingEffectiveTimeEvidence = {
      kind: "source-reported-as-of",
      sourceRecordKey,
      sourceField: HOLDING_EFFECTIVE_TIME_SOURCE_FIELD,
      value: effectiveOn,
      contractVersion: BITFINEX_INVESTMENT_CONTRACT_VERSION,
      ...(quote
        ? { components: quote.components.map(({ market, price }) => ({ role: "market-price" as const, sourceField: market, value: price })) }
        : {}),
    };
    return {
      measurementKey: sourceRecordKey,
      measurementSubjectKey: digest("bitfinex-holding-subject-v1", sourceConnectionKey, accountKey, balance.asset),
      sourceRecordKey,
      securityKey: `bitfinex:${balance.asset}`,
      quantity: balance.quantity,
      ...(quote ? { valuation: { ...multiplyExact(balance.quantity, quote.price), currency: "TWD" } } : {}),
      effectiveOn,
      observedAt,
      effectiveTimeEvidence,
      lineage: { page: 0, row, contractVersion: BITFINEX_INVESTMENT_CONTRACT_VERSION },
    };
  });
  const legs = walletLegs(input, wallet);
  const providerCodes = new Map([...balances, ...legs].map(({ asset, providerCode }) => [asset, providerCode]));
  return {
    captureId: `${input.captureId}:bitfinex:${wallet}`,
    sourceId: "bitfinex",
    authorityRoute: BITFINEX_INVESTMENT_AUTHORITY_ROUTE,
    contractVersion: BITFINEX_INVESTMENT_CONTRACT_VERSION,
    observedAt,
    identity: {
      sourceConnectionKey,
      identityEpochKey: digest("bitfinex-identity-epoch-v1", sourceConnectionKey, BITFINEX_INVESTMENT_CONTRACT_VERSION),
      accountKey,
      accountType: "investment",
      accountSubtype: "crypto_exchange",
      reportingCurrency: "TWD",
    },
    // ADR 0180: no transactionHistory, because margin fills are left out on
    // purpose. The holdings are still a complete snapshot.
    scope: {
      effectiveOn,
      complete: true,
      holdingSnapshot: {
        sourceField: HOLDING_EFFECTIVE_TIME_SOURCE_FIELD,
        value: effectiveOn,
        contractVersion: BITFINEX_INVESTMENT_CONTRACT_VERSION,
      },
    },
    securities: [...providerCodes].map(([asset, providerCode]) => ({
      securityKey: `bitfinex:${asset}`,
      producerSecurityId: asset,
      name: providerCode,
      ticker: asset,
      currency: asset,
      securityType: BITFINEX_FIAT_CURRENCIES.has(asset) ? "cash" : "cryptocurrency",
      identityEvidence: { kind: "producer-security-id", contractVersion: BITFINEX_INVESTMENT_CONTRACT_VERSION },
    })),
    holdings,
    transactions: legs.map((leg) => ({
      sourceRecordKey: leg.sourceRecordKey,
      transactionKey: digest("bitfinex-investment-transaction-v1", accountKey, leg.sourceRecordKey),
      securityKey: `bitfinex:${leg.asset}`,
      action: leg.action,
      quantity: leg.quantity,
      cashEffect: leg.cashEffect,
      effectiveOn: taipeiToday(new Date(leg.time).toISOString()),
      description: null,
      fundingEvidence: { kind: "unresolved", sourceRecordKey: leg.sourceRecordKey },
    })),
  };
}

/** One capture per wallet: exchange, margin, funding. */
export function buildBitfinexInvestmentCaptures(input: BitfinexInvestmentCaptureBuildInput): InvestmentCaptureInput[] {
  if (!input.captureId.trim()) throw new BitfinexCryptoAdapterError("Bitfinex capture ID is required.");
  return BITFINEX_WALLETS.map((wallet) => captureForWallet(input, wallet));
}
