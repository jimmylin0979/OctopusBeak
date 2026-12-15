import { createHmac } from "node:crypto";
import {
  addExact,
  divideExact,
  multiplyExact,
  normalizeExact,
  type ExactAmount,
  isZeroExact,
  absoluteExact,
} from "../lib/shared-money/exact-money.ts";
import {
  collectionPeriod,
  taipeiToday,
  type CollectionPeriodDeclaration,
} from "../lib/automation/collection-period.ts";
import type {
  BitfinexBalance,
  BitfinexMovement,
  BitfinexPriceComponent,
  BitfinexProviderDate,
  BitfinexTrade,
  BitfinexTwdQuote,
} from "./canonical/bitfinex-crypto-adapters.ts";
import { BITFINEX_FIAT_CURRENCIES, BITFINEX_INVESTMENT_AUTHORITY_ROUTE } from "./canonical/bitfinex-crypto-adapters.ts";
import { canonicalSourceRouteRegistration } from "./canonical/canonical-source-route-registry.ts";
import { BITFINEX_WALLETS, type BitfinexWallet } from "./canonical/bitfinex-holding-sign.ts";

const API_BASE_URL = "https://api.bitfinex.com";
const PUBLIC_API_BASE_URL = "https://api-pub.bitfinex.com";
const MAX_API_BASE_URL = "https://max-api.maicoin.com";
const FETCH_TIMEOUT_MS = 30_000;
const RETRY_DELAYS_MS = [500, 1_000, 2_000];
/** The authenticated endpoints used here allow 90 requests a minute each. */
const REQUEST_SPACING_MS = 700;
/** Bitfinex blocks an address for 60 seconds after a rate-limit answer. */
const RATE_LIMIT_WAIT_MS = 65_000;
const RATE_LIMIT_RETRIES = 2;
const HISTORY_PAGE_LIMIT = 2500;

export type BitfinexCredentials = Readonly<{ apiKey: string; apiSecret: string }>;

/**
 * Why a Bitfinex request failed, as the workflow names it to the person. A
 * response is classified once, here, and never read as an empty answer.
 */
export type BitfinexFailureKind =
  | "credential"
  | "nonce"
  | "permission"
  | "rate-limited"
  | "unavailable"
  | "invalid-response"
  | "rejected";

export class BitfinexSourceError extends Error {
  readonly kind: BitfinexFailureKind;

  constructor(kind: BitfinexFailureKind, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "BitfinexSourceError";
    this.kind = kind;
  }
}

/** A JSON number as the digits Bitfinex sent, before any floating-point rounding. */
export class BitfinexNumber {
  readonly source: string;

  constructor(source: string) {
    this.source = source;
  }
}

export function parseBitfinexJson(text: string): unknown {
  return JSON.parse(text, ((_key: string, value: unknown, context: { source?: string }) =>
    typeof value === "number" ? new BitfinexNumber(context.source!) : value) as (key: string, value: unknown) => unknown);
}

type Classified = Readonly<{ ok: true; body: unknown }> | Readonly<{ ok: false; error: BitfinexSourceError }>;

/** Turns one HTTP answer into its body or the failure it proves. */
export function classifyBitfinexResponse(status: number, text: string, path: string): Classified {
  let body: unknown;
  try {
    body = text === "" ? undefined : parseBitfinexJson(text);
  } catch {
    body = undefined;
  }
  // A refusal is `["error", code, message]`, or `{"error": "ERR_…"}` at the edge.
  const refusal = Array.isArray(body) && body[0] === "error"
    ? { code: body[1] instanceof BitfinexNumber ? Number(body[1].source) : undefined, message: String(body[2] ?? "") }
    : body && typeof body === "object" && "error" in body
      ? { code: undefined, message: String((body as { error: unknown }).error) }
      : null;
  const code = refusal?.code;
  const fail = (kind: BitfinexFailureKind) =>
    ({ ok: false, error: new BitfinexSourceError(kind, `Bitfinex ${path} failed with HTTP ${status}${code === undefined ? "" : ` code ${code}`}.`) }) as const;
  if (status >= 200 && status < 300 && !refusal)
    return body === undefined ? fail("invalid-response") : { ok: true, body };
  if (status === 429 || code === 11010 || refusal?.message === "ERR_RATE_LIMIT" || /ratelimit/iu.test(refusal?.message ?? "")) return fail("rate-limited");
  if (code === 10114) return fail("nonce");
  if (/permission|not permitted|action disabled/iu.test(refusal?.message ?? "")) return fail("permission");
  if (code === 10100 || code === 10112 || status === 401) return fail("credential");
  // Bitfinex answers its own refusals with HTTP 500, so only that status needs a body to tell them apart.
  if (code === 20060 || status > 500 || (status === 500 && !refusal)) return fail("unavailable");
  return fail("rejected");
}

/** HMAC-SHA384 hex over `/api/v2`, the path, the nonce and the body. */
export function signBitfinexRequest(path: string, nonce: string, body: string, apiSecret: string): string {
  return createHmac("sha384", apiSecret).update(`/api/v2${path}${nonce}${body}`).digest("hex");
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    function done() {
      signal?.removeEventListener("abort", abort);
      resolve();
    }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

type BitfinexResponse = Readonly<{ body: unknown; providerDate: string | null }>;
type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

/** Sends one request at a time: Bitfinex refuses a nonce that does not increase. */
class BitfinexClient {
  #nonce = 0;
  readonly #credentials: BitfinexCredentials;
  readonly #signal?: AbortSignal;
  readonly #fetch: typeof fetch;
  readonly #sleep: Sleep;

  constructor(credentials: BitfinexCredentials, signal?: AbortSignal, fetchImpl: typeof fetch = fetch, sleep: Sleep = abortableSleep) {
    this.#credentials = credentials;
    this.#signal = signal;
    this.#fetch = fetchImpl;
    this.#sleep = sleep;
  }

  async signed(path: string, params: Readonly<Record<string, unknown>> = {}): Promise<BitfinexResponse> {
    await this.#sleep(REQUEST_SPACING_MS, this.#signal);
    const body = JSON.stringify(params);
    return this.#request(`${API_BASE_URL}/v2${path}`, path, () => {
      // Microseconds, and never the same twice.
      this.#nonce = Math.max(Date.now() * 1000, this.#nonce + 1);
      const nonce = String(this.#nonce);
      return {
        method: "POST",
        body,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "bfx-apikey": this.#credentials.apiKey,
          "bfx-nonce": nonce,
          "bfx-signature": signBitfinexRequest(path, nonce, body, this.#credentials.apiSecret),
        },
      };
    });
  }

  publicGet(url: string, path: string): Promise<BitfinexResponse> {
    return this.#request(url, path, () => ({ method: "GET", headers: { Accept: "application/json" } }));
  }

  async #request(url: string, path: string, init: () => RequestInit): Promise<BitfinexResponse> {
    let limited = 0;
    for (let attempt = 0; ; ) {
      this.#signal?.throwIfAborted();
      let response: Response;
      let text: string;
      try {
        response = await this.#fetch(url, {
          ...init(),
          signal: this.#signal
            ? AbortSignal.any([this.#signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)])
            : AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        text = await response.text();
      } catch (error) {
        this.#signal?.throwIfAborted();
        if (attempt >= RETRY_DELAYS_MS.length)
          throw new BitfinexSourceError("unavailable", `Bitfinex ${path} could not be reached.`, { cause: error });
        await this.#sleep(RETRY_DELAYS_MS[attempt++]!, this.#signal);
        continue;
      }
      const classified = classifyBitfinexResponse(response.status, text, path);
      if (classified.ok) return { body: classified.body, providerDate: response.headers.get("date") };
      if (classified.error.kind === "rate-limited" && limited < RATE_LIMIT_RETRIES) {
        limited += 1;
        await this.#sleep(RATE_LIMIT_WAIT_MS, this.#signal);
        continue;
      }
      if (classified.error.kind !== "unavailable" || attempt >= RETRY_DELAYS_MS.length) throw classified.error;
      await this.#sleep(RETRY_DELAYS_MS[attempt++]!, this.#signal);
    }
  }
}

// Boundary parsers: every provider value becomes a typed model here or fails
// the run as an invalid response.

function invalid(message: string): BitfinexSourceError {
  return new BitfinexSourceError("invalid-response", message);
}

function array(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) throw invalid(`Bitfinex ${label} is not a list.`);
  return value;
}

/** The exact value of a JSON number, with any exponent expanded. */
function decimal(value: unknown, label: string): ExactAmount {
  const match = value instanceof BitfinexNumber
    ? /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/u.exec(value.source)
    : null;
  if (!match) throw invalid(`Bitfinex ${label} is not a number.`);
  const [, sign, whole, fraction = "", exponent = "0"] = match;
  const scale = fraction.length - Number(exponent);
  const coefficient = BigInt(`${sign}${whole}${fraction}`) * 10n ** BigInt(Math.max(0, -scale));
  return normalizeExact({ coefficient: coefficient.toString(), scale: Math.max(0, scale) });
}

const isNegative = (value: ExactAmount) => value.coefficient.startsWith("-");

function identifier(value: unknown, label: string): string {
  if (value instanceof BitfinexNumber && /^\d{1,19}$/u.test(value.source)) return value.source;
  throw invalid(`Bitfinex ${label} has no usable ID.`);
}

function instant(value: unknown, label: string): number {
  const time = value instanceof BitfinexNumber ? Number(value.source) : Number.NaN;
  if (!Number.isSafeInteger(time) || time <= 0) throw invalid(`Bitfinex ${label} has no valid time.`);
  return time;
}

/** ADR 0180: only `UST` is renamed, so it matches USDT from other sources. */
function currency(value: unknown, label: string): Readonly<{ asset: string; providerCode: string }> {
  if (typeof value !== "string" || !/^[A-Z0-9]{1,20}$/u.test(value)) throw invalid(`Bitfinex ${label} has an invalid currency code.`);
  return { asset: value === "UST" ? "USDT" : value, providerCode: value };
}

function walletName(value: unknown, label: string): BitfinexWallet {
  if (!(BITFINEX_WALLETS as readonly unknown[]).includes(value)) throw invalid(`Bitfinex ${label} names no supported wallet.`);
  return value as BitfinexWallet;
}

export type BitfinexPermissions = ReadonlyMap<string, Readonly<{ read: boolean; write: boolean }>>;

export function parsePermissions(body: unknown): BitfinexPermissions {
  return new Map(array(body, "permissions").map((value) => {
    const [scope, read, write] = array(value, "permission");
    const flag = (bit: unknown) => {
      if (!(bit instanceof BitfinexNumber) || !/^[01]$/u.test(bit.source)) throw invalid("Bitfinex permission flag is not 0 or 1.");
      return bit.source === "1";
    };
    if (typeof scope !== "string") throw invalid("Bitfinex permission has no scope.");
    return [scope, { read: flag(read), write: flag(write) }];
  }));
}

const REFUSED_WRITE_SCOPES = ["withdraw", "ui_withdraw", "wallets", "orders", "positions", "funding"];
const REQUIRED_READ_SCOPES = ["account", "history", "wallets"];

function assertReadOnly(permissions: BitfinexPermissions): void {
  const writable = REFUSED_WRITE_SCOPES.filter((scope) => permissions.get(scope)?.write);
  if (writable.length > 0)
    throw new BitfinexSourceError("permission", `This Bitfinex API key can write ${writable.join(", ")}. Create a read-only key.`);
  const unreadable = REQUIRED_READ_SCOPES.filter((scope) => !permissions.get(scope)?.read);
  if (unreadable.length > 0)
    throw new BitfinexSourceError("permission", `This Bitfinex API key lacks read permission for ${unreadable.join(", ")}.`);
}

export function parseWallets(body: unknown): readonly BitfinexBalance[] {
  return array(body, "wallets").flatMap((value) => {
    const [wallet, code, balance] = array(value, "wallet");
    const quantity = decimal(balance, "wallet balance");
    const row = { wallet: walletName(wallet, "wallet balance"), ...currency(code, "wallet balance"), quantity };
    return isZeroExact(quantity) ? [] : [row];
  });
}

/** The order types of a margin or derivative order, which carry no `EXCHANGE ` prefix. */
const MARGIN_ORDER_TYPES: ReadonlySet<string> = new Set(["MARKET", "LIMIT", "STOP", "STOP LIMIT", "TRAILING STOP", "FOK", "IOC"]);

/** `tBTCUSD`, or `tAVAX:UST` when a code is not three letters. */
function symbolCodes(value: unknown): readonly [string, string] {
  const match = typeof value === "string"
    ? /^t(?:([A-Z0-9]+):([A-Z0-9]+)|([A-Z0-9]{3})([A-Z0-9]{3}))$/u.exec(value)
    : null;
  if (!match) throw invalid("Bitfinex trade has an unreadable symbol.");
  return [match[1] ?? match[3]!, match[2] ?? match[4]!];
}

/** The currency a booked fill's cash effect is in, refused here rather than at commit (ADR 0180). */
function quoteCurrency(code: string): string {
  const { asset } = currency(code, "trade");
  const admitted = canonicalSourceRouteRegistration(BITFINEX_INVESTMENT_AUTHORITY_ROUTE)!.nonIsoFinancialDenominations!;
  if (!/^[A-Z]{3}$/u.test(asset) && !admitted.includes(asset))
    throw invalid(`Bitfinex trade has an unsupported quote currency ${asset}.`);
  return asset;
}

export function parseTrades(body: unknown): Readonly<{ trades: readonly BitfinexTrade[]; excludedCount: number }> {
  let excludedCount = 0;
  const trades = array(body, "trades").flatMap((value): BitfinexTrade[] => {
    const [id, symbol, time, , executed, price, orderType] = array(value, "trade");
    const [base, quote] = symbolCodes(symbol);
    if (base.endsWith("F0") || quote.endsWith("F0") || (typeof orderType === "string" && MARGIN_ORDER_TYPES.has(orderType))) {
      excludedCount += 1;
      return [];
    }
    if (typeof orderType !== "string" || !orderType.startsWith("EXCHANGE "))
      throw invalid(`Bitfinex trade has a missing or unknown order type${typeof orderType === "string" ? ` ${orderType}` : ""}.`);
    const amount = decimal(executed, "trade amount");
    const unit = decimal(price, "trade price");
    if (isZeroExact(amount) || isZeroExact(unit) || isNegative(unit)) throw invalid("Bitfinex trade has no usable amount and price.");
    const baseCode = currency(base, "trade");
    return [{
      id: identifier(id, "trade"),
      baseAsset: baseCode.asset,
      baseProviderCode: baseCode.providerCode,
      quoteAsset: quoteCurrency(quote),
      side: isNegative(amount) ? "sell" : "buy",
      quantity: absoluteExact(amount),
      quoteQuantity: multiplyExact(absoluteExact(amount), unit),
      time: instant(time, "trade"),
    }];
  });
  return { trades, excludedCount };
}

export type BitfinexLedgerCategory = BitfinexMovement["category"];
export const BITFINEX_LEDGER_CATEGORIES: readonly BitfinexLedgerCategory[] = [101, 104, 105, 51];

/** The sign each category's amount must have; a transfer's sign gives its direction. */
const CATEGORY_DIRECTION: Readonly<Record<BitfinexLedgerCategory, "in" | "out" | null>> = {
  101: "in",
  104: "out",
  105: "in",
  51: null,
};

export function parseLedgers(body: unknown, category: BitfinexLedgerCategory): readonly BitfinexMovement[] {
  return array(body, "ledgers").map((value) => {
    const [id, code, wallet, time, , amountValue] = array(value, "ledger row");
    const amount = decimal(amountValue, "ledger amount");
    const direction = isNegative(amount) ? "out" : "in";
    const expected = CATEGORY_DIRECTION[category];
    if (isZeroExact(amount) || (expected !== null && direction !== expected))
      throw invalid(`Bitfinex ledger category ${category} has an amount of the wrong sign.`);
    return {
      id: identifier(id, "ledger row"),
      wallet: walletName(wallet, "ledger row"),
      ...currency(code, "ledger row"),
      category,
      direction,
      amount: absoluteExact(amount),
      time: instant(time, "ledger row"),
    };
  });
}

export function parseBitfinexProviderDate(value: string | null): BitfinexProviderDate {
  const parsed = value === null ? Number.NaN : Date.parse(value);
  if (value === null || !Number.isFinite(parsed) || new Date(parsed).toUTCString() !== value.trim())
    throw invalid("Bitfinex wallet response has no valid HTTP Date; the local clock cannot stand in for it.");
  return { sourceValue: value.trim(), effectiveAt: new Date(parsed).toISOString() };
}

// Pricing (ADR 0180).

export type BitfinexTicker = Readonly<{
  bid: ExactAmount;
  ask: ExactAmount;
  last: ExactAmount | null;
  traded: boolean;
}>;

/** The trading tickers, keyed by symbol. Funding tickers (`f…`) are lending rates. */
export function parseTickers(body: unknown): ReadonlyMap<string, BitfinexTicker> {
  return new Map(array(body, "tickers").flatMap((value): [string, BitfinexTicker][] => {
    const row = array(value, "ticker");
    const symbol = row[0];
    if (typeof symbol !== "string" || !symbol.startsWith("t")) return [];
    const [, bid, , ask, , , , last, volume] = row;
    const optional = (field: unknown) => field === null ? null : decimal(field, `${symbol} ticker`);
    const traded = optional(volume);
    return [[symbol, {
      bid: optional(bid) ?? { coefficient: "0", scale: 0 },
      ask: optional(ask) ?? { coefficient: "0", scale: 0 },
      last: optional(last),
      traded: traded !== null && !isZeroExact(traded),
    }]];
  }));
}

type Priced = Readonly<{ price: ExactAmount; components: readonly BitfinexPriceComponent[] }>;

const ONE: ExactAmount = { coefficient: "1", scale: 0 };

const pairSymbol = (base: string, quote: string) =>
  base.length === 3 && quote.length === 3 ? `t${base}${quote}` : `t${base}:${quote}`;

const positive = (value: ExactAmount | null): value is ExactAmount =>
  value !== null && !isZeroExact(value) && !isNegative(value);

const text = ({ coefficient, scale }: ExactAmount) => {
  const digits = coefficient.padStart(scale + 1, "0");
  return scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
};

/** One unit of `base` in `quote` from one market, either way round. */
function market(tickers: ReadonlyMap<string, BitfinexTicker>, base: string, quote: string, fiat: boolean): Priced | null {
  for (const [from, to, inverse] of [[base, quote, false], [quote, base, true]] as const) {
    const symbol = pairSymbol(from, to);
    const ticker = tickers.get(symbol);
    if (!ticker) continue;
    // A fiat quote counts on its bid and ask alone; a coin needs real volume.
    const price = fiat
      ? positive(ticker.bid) && positive(ticker.ask)
        ? multiplyExact(addExact(ticker.bid, ticker.ask), { coefficient: "5", scale: 1 })
        : null
      : ticker.traded ? ticker.last : null;
    if (!positive(price)) continue;
    const converted = inverse ? divideExact(ONE, price) : price;
    if (converted) return { price: converted, components: [{ market: symbol, price: text(price) }] };
  }
  return null;
}

function chain(first: Priced | null, second: Priced | null): Priced | null {
  return first && second && {
    price: multiplyExact(first.price, second.price),
    components: [...first.components, ...second.components],
  };
}

/** The price of one unit of `code` (Bitfinex's own code) in UST. */
function ustPrice(code: string, tickers: ReadonlyMap<string, BitfinexTicker>): Priced | null {
  if (code === "UST") return { price: ONE, components: [] };
  const usd = market(tickers, "UST", "USD", false);
  const usdInUst = usd && (() => {
    const price = divideExact(ONE, usd.price);
    return price && { price, components: usd.components };
  })();
  if (code === "USD") return usdInUst;
  if (BITFINEX_FIAT_CURRENCIES.has(code)) return chain(market(tickers, code, "USD", true), usdInUst);
  const viaUsd = market(tickers, code, "USD", false);
  return market(tickers, code, "UST", false)
    ?? chain(market(tickers, code, "BTC", false), market(tickers, "BTC", "UST", false))
    // Divided once, so 10 USD at 1.25 USD per UST is exactly 8 UST.
    ?? (viaUsd && usd && (() => {
      const price = divideExact(viaUsd.price, usd.price);
      return price && { price, components: [...viaUsd.components, ...usd.components] };
    })());
}

/**
 * Each asset's TWD price: its UST price from Bitfinex times MAX's public
 * `usdttwd`. TWD needs no price. An asset without both gets no quote and its
 * holding stays unvalued in its own units.
 */
export function bitfinexTwdQuotes(
  assets: Iterable<Readonly<{ asset: string; providerCode: string }>>,
  tickers: ReadonlyMap<string, BitfinexTicker>,
  usdtTwd: ExactAmount | string | null,
): ReadonlyMap<string, BitfinexTwdQuote> {
  const rate = typeof usdtTwd === "string" ? decimal(new BitfinexNumber(usdtTwd), "MAX usdttwd") : usdtTwd;
  const quotes = new Map<string, BitfinexTwdQuote>();
  for (const { asset, providerCode } of assets) {
    if (asset === "TWD") {
      quotes.set(asset, { price: ONE, components: [] });
      continue;
    }
    const ust = rate && ustPrice(providerCode, tickers);
    if (rate && ust) quotes.set(asset, {
      price: multiplyExact(ust.price, rate),
      components: [...ust.components, { market: "max:usdttwd", price: text(rate) }],
    });
  }
  return quotes;
}

// Collection.

export type BitfinexSourceCollection = Readonly<{
  accountId: string;
  providerDate: BitfinexProviderDate;
  balances: readonly BitfinexBalance[];
  trades: readonly BitfinexTrade[];
  movements: readonly BitfinexMovement[];
  valuationQuotes: ReadonlyMap<string, BitfinexTwdQuote>;
  /** Margin and derivative fills that were left out. */
  excludedTradeCount: number;
}>;

export type BitfinexCollectionOptions = Readonly<{
  period: CollectionPeriodDeclaration;
  /** The run's clock; it decides the Taipei date the period ends on. */
  now(): string;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  sleep?: Sleep;
  onWalletsCollected?(count: number): void | Promise<void>;
  onHistoryCollected?(count: number): void | Promise<void>;
}>;

/**
 * Reads a history backwards from `end`, newest first, until a short page. The
 * next page ends on the oldest millisecond of this one, so rows are kept by ID.
 */
async function history(
  client: BitfinexClient,
  path: string,
  params: Readonly<Record<string, unknown>>,
  start: number,
  end: number,
  timeIndex: number,
): Promise<unknown[]> {
  const rows = new Map<string, unknown>();
  for (let until = end; ; ) {
    const page = array((await client.signed(path, { ...params, start, end: until, limit: HISTORY_PAGE_LIMIT })).body, path);
    const times = page.map((value) => {
      const row = array(value, path);
      rows.set(identifier(row[0], path), row);
      return instant(row[timeIndex], path);
    });
    if (page.length < HISTORY_PAGE_LIMIT) return [...rows.values()];
    const oldest = times.reduce((earliest, time) => Math.min(earliest, time));
    // A full page whose rows share one millisecond cannot be split further.
    if (times.every((time) => time === oldest)) throw invalid(`Bitfinex ${path} has more rows in one millisecond than one page holds.`);
    until = oldest;
  }
}

async function maxUsdtTwd(client: BitfinexClient, signal?: AbortSignal): Promise<ExactAmount | null> {
  try {
    const body = (await client.publicGet(`${MAX_API_BASE_URL}/api/v3/ticker?market=usdttwd`, "usdttwd")).body;
    const last = (body as { last?: unknown } | null)?.last;
    const rate = typeof last === "string" ? decimal(new BitfinexNumber(last), "MAX usdttwd") : null;
    return positive(rate) ? rate : null;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof BitfinexSourceError) return null;
    throw error;
  }
}

/** Collect every Bitfinex value of one run in memory before anything is committed. */
export async function collectBitfinexSource(
  credentials: BitfinexCredentials,
  options: BitfinexCollectionOptions,
): Promise<BitfinexSourceCollection> {
  const client = new BitfinexClient(credentials, options.signal, options.fetch, options.sleep);
  assertReadOnly(parsePermissions((await client.signed("/auth/r/permissions")).body));
  // The same answer carries the email and username; only the ID is read.
  const accountId = identifier(array((await client.signed("/auth/r/info/user")).body, "user")[0], "user");
  const walletResponse = await client.signed("/auth/r/wallets");
  const providerDate = parseBitfinexProviderDate(walletResponse.providerDate);
  const balances = parseWallets(walletResponse.body);
  await options.onWalletsCollected?.(BITFINEX_WALLETS.length);

  const today = taipeiToday(options.now());
  const { windows } = collectionPeriod({ today, ...options.period });
  const start = Date.parse(`${windows.at(-1)!.start}T00:00:00.000+08:00`);
  const end = Date.parse(options.now());
  // Every history is read before any of it is parsed, so one run shows each answer.
  const tradeRows = await history(client, "/auth/r/trades/hist", { sort: -1 }, start, end, 2);
  const ledgerRows: (readonly [BitfinexLedgerCategory, unknown[]])[] = [];
  for (const category of BITFINEX_LEDGER_CATEGORIES)
    ledgerRows.push([category, await history(client, "/auth/r/ledgers/hist", { category }, start, end, 3)]);
  const { trades, excludedCount } = parseTrades(tradeRows);
  const movements = ledgerRows.flatMap(([category, rows]) => parseLedgers(rows, category));

  const tickers = parseTickers((await client.publicGet(`${PUBLIC_API_BASE_URL}/v2/tickers?symbols=ALL`, "tickers")).body);
  const valuationQuotes = bitfinexTwdQuotes(balances, tickers, await maxUsdtTwd(client, options.signal));
  await options.onHistoryCollected?.(trades.length + movements.length);
  return { accountId, providerDate, balances, trades, movements, valuationQuotes, excludedTradeCount: excludedCount };
}
