import assert from "node:assert/strict";
import test from "node:test";
import {
  bitfinexTwdQuotes,
  classifyBitfinexResponse,
  collectBitfinexSource,
  parseBitfinexJson,
  parseLedgers,
  parsePermissions,
  parseTickers,
  parseTrades,
  parseWallets,
  signBitfinexRequest,
} from "./sync-bitfinex.ts";

const amount = (coefficient: string, scale = 0) => ({ coefficient, scale });
const rows = (text: string) => parseBitfinexJson(text);

test("a signature is the HMAC-SHA384 hex of /api/v2, the path, the nonce and the body", () => {
  // Computed with: printf '%s' '/api/v2/auth/r/wallets1700000000000000{}' | openssl dgst -sha384 -hmac test-secret
  assert.equal(signBitfinexRequest("/auth/r/wallets", "1700000000000000", "{}", "test-secret"), "3a412ae5c5be49843ed7c301d32c86ec6fd14d50a14f554f004b6720a27be49f0c4ac3b9c4b0a604d77f198d8ba3833c");
});

test("each answer is read as its body or as the failure it proves", () => {
  const kind = (status: number, text: string) => {
    const result = classifyBitfinexResponse(status, text, "/auth/r/wallets");
    return result.ok ? "ok" : result.error.kind;
  };
  assert.equal(kind(200, "[]"), "ok");
  assert.equal(kind(200, "<html>"), "invalid-response");
  assert.equal(kind(500, '["error",10100,"apikey: invalid"]'), "credential");
  assert.equal(kind(500, '["error",10112,"apikey: digest invalid"]'), "credential");
  assert.equal(kind(500, '["error",10114,"nonce: small"]'), "nonce");
  assert.equal(kind(500, '["error",10001,"apikey: permission denied"]'), "permission");
  assert.equal(kind(429, '["error",11010,"ratelimit: error"]'), "rate-limited");
  assert.equal(kind(429, '{"error":"ERR_RATE_LIMIT"}'), "rate-limited");
  assert.equal(kind(503, '["error",20060,"maintenance"]'), "unavailable");
  assert.equal(kind(502, "bad gateway"), "unavailable");
  assert.equal(kind(503, '{"error":"ERR_UNAVAILABLE"}'), "unavailable", "a gateway's own error body is still an outage");
  assert.equal(kind(500, '["error",10020,"limit: invalid"]'), "rejected");
});

test("amounts keep the provider's digits, including exponent notation", () => {
  const [exchange, margin] = parseWallets(rows(
    '[["exchange","BTC",0.123456789012345678,0,0],["margin","UST",-1.5e-8,0,0],["funding","USD",0,0,0]]',
  ));
  assert.deepEqual(exchange!.quantity, amount("123456789012345678", 18));
  assert.deepEqual(margin, { wallet: "margin", asset: "USDT", providerCode: "UST", quantity: amount("-15", 9) });
  assert.equal(parseWallets(rows('[["funding","USD",0,0,0]]')).length, 0, "a zero balance is not held");
  assert.deepEqual(parseWallets(rows('[["exchange","USD",1e21,0,0]]'))[0]!.quantity, amount("1" + "0".repeat(21)));
  assert.throws(() => parseWallets(rows('[["savings","USD",1,0,0]]')), /wallet/);
});

test("only an EXCHANGE order on a spot symbol is a spot trade", () => {
  const fill = (id: number, symbol: string, type: string | null, execAmount = "0.5", price = "60000") =>
    `[${id},"${symbol}",1700000000000,1,${execAmount},${price},${type === null ? "null" : `"${type}"`},1,1,-0.1,"USD"]`;
  const parsed = parseTrades(rows(`[${[
    fill(1, "tBTCUSD", "EXCHANGE LIMIT"),
    fill(2, "tAVAX:UST", "EXCHANGE MARKET", "-2", "30.5"),
    fill(3, "tBTCUSD", "LIMIT"),
    fill(4, "tBTCF0:USTF0", "EXCHANGE LIMIT"),
  ]}]`));
  assert.deepEqual(parsed.trades.map(({ id, baseAsset, quoteAsset, side, quantity, quoteQuantity }) =>
    ({ id, baseAsset, quoteAsset, side, quantity, quoteQuantity })), [
    { id: "1", baseAsset: "BTC", quoteAsset: "USD", side: "buy", quantity: amount("5", 1), quoteQuantity: amount("30000") },
    { id: "2", baseAsset: "AVAX", quoteAsset: "USDT", side: "sell", quantity: amount("2"), quoteQuantity: amount("61") },
  ]);
  assert.equal(parsed.excludedCount, 2);
  assert.throws(() => parseTrades(rows(`[${fill(5, "tBTCUSD", null)}]`)), /order type/);
  assert.throws(() => parseTrades(rows(`[${fill(6, "tBTCUSD", "ICEBERG")}]`)), /order type/);
});

const ledger = (id: number, wallet: string | null, value: string, mts = 1700000000000) =>
  `[${id},"UST",${wallet === null ? "null" : `"${wallet}"`},${mts},null,${value},100,null,"text"]`;

test("a ledger row books its wallet and direction, checked against its category", () => {
  const parse = (category: 101 | 104 | 105 | 51, row: string) => parseLedgers(rows(`[${row}]`), category)[0];
  assert.deepEqual(parse(104, ledger(7, "funding", "-5")), {
    id: "7", wallet: "funding", asset: "USDT", providerCode: "UST", category: 104,
    direction: "out", amount: amount("5"), time: 1700000000000,
  });
  assert.equal(parse(101, ledger(1, "exchange", "5"))!.direction, "in");
  assert.equal(parse(105, ledger(2, "exchange", "5"))!.direction, "in");
  assert.equal(parse(51, ledger(3, "margin", "-5"))!.direction, "out");
  assert.throws(() => parse(101, ledger(4, "exchange", "-5")), /sign/);
  assert.throws(() => parse(104, ledger(5, "exchange", "5")), /sign/);
  assert.throws(() => parse(105, ledger(6, "exchange", "-5")), /sign/);
  assert.throws(() => parse(51, ledger(8, null, "5")), /wallet/);
  assert.throws(() => parse(51, ledger(9, "trading", "5")), /wallet/);
});

test("permissions are read as each scope's read and write flags", () => {
  assert.deepEqual(parsePermissions(rows('[["wallets",1,0],["orders",0,1]]')), new Map([
    ["wallets", { read: true, write: false }],
    ["orders", { read: false, write: true }],
  ]));
});

const ticker = (symbol: string, bid: number, ask: number, last: number | null, volume: number | null) =>
  [symbol, bid, 1, ask, 1, 0, 0, last, volume, 0, 0];

test("each asset is priced through its own market, and stays unvalued without a reliable one", () => {
  const tickers = parseTickers(rows(JSON.stringify([
    ticker("tUSTUSD", 1, 1, 1.25, 100),
    ticker("tBTCUST", 1, 1, 60000, 5),
    ticker("tETHBTC", 1, 1, 0.05, 5),
    ticker("tUST:XAUT", 1, 1, 0.0005, 5),
    ticker("tAAAUSD", 1, 1, 10, 5),
    ticker("tBBBUST", 1, 1, 3, 0),
    ticker("tEURUSD", 1.1, 1.3, null, null),
    ticker("tGBPUSD", 1.3, 0, null, null),
    ticker("tUSDJPY", 150, 250, null, null),
    ticker("tAVAX:UST", 1, 1, 30, 5),
    ticker("tMNTUSD", 2, 3, null, null),
    ticker("tMNTUST", 1, 1, 0.5, 5),
    ["fUSD", 0.0001, 0.0001, 30, 1, 0.0001, 2, 1, 0, 0, 0, 0, 0, null, null, 0],
  ])));
  const assets = ["USDT", "BTC", "ETH", "XAUT", "AAA", "BBB", "USD", "EUR", "GBP", "JPY", "AVAX", "MNT", "TWD", "NONE"]
    .map((code) => ({ asset: code, providerCode: code === "USDT" ? "UST" : code }));
  const quotes = bitfinexTwdQuotes(assets, tickers, "32");
  const price = (code: string) => quotes.get(code)?.price;
  assert.deepEqual(price("USDT"), amount("32"));
  assert.deepEqual(price("BTC"), amount("1920000"));
  assert.deepEqual(price("ETH"), amount("96000"));
  assert.deepEqual(price("XAUT"), amount("64000"));
  assert.deepEqual(price("AAA"), amount("256"), "10 USD / 1.25 USD per UST * 32");
  assert.deepEqual(price("AVAX"), amount("960"));
  assert.deepEqual(price("USD"), amount("256", 1));
  assert.deepEqual(price("EUR"), amount("3072", 2), "the middle of bid and ask, even with no volume");
  assert.deepEqual(price("JPY"), amount("128", 3), "1 / 200 JPY per USD");
  assert.deepEqual(price("MNT"), amount("16"), "Mantle shares its code with a currency and is priced as a coin");
  assert.deepEqual(price("TWD"), amount("1"));
  for (const code of ["BBB", "GBP", "NONE"]) assert.equal(price(code), undefined, code);
  assert.deepEqual([...bitfinexTwdQuotes(assets, tickers, null).keys()], ["TWD"]);
});

const PERMISSIONS = [["account", 1, 0], ["history", 1, 0], ["wallets", 1, 0]];
const HTTP_DATE = "Sat, 31 Oct 2026 07:00:00 GMT";
const NOW = "2026-10-31T07:00:00.000Z";

type Route = (body: Record<string, unknown>) => { status?: number; text: string };

function fakeBitfinex(overrides: Record<string, Route> = {}) {
  const calls: { path: string; body: Record<string, unknown>; nonce: string | null }[] = [];
  const waits: number[] = [];
  const json = (value: unknown): Route => () => ({ text: JSON.stringify(value) });
  const routes: Record<string, Route> = {
    "/v2/auth/r/permissions": json(PERMISSIONS),
    "/v2/auth/r/info/user": json([424242, "person@example.com", "person"]),
    "/v2/auth/r/wallets": json([["exchange", "UST", 100, 0, 100]]),
    "/v2/auth/r/trades/hist": json([]),
    "/v2/auth/r/ledgers/hist": json([]),
    "/v2/tickers": json([ticker("tUSTUSD", 1, 1, 1, 100)]),
    "/api/v3/ticker": json({ market: "usdttwd", last: "32" }),
    ...overrides,
  };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input.toString());
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : {};
    calls.push({ path: url.pathname, body, nonce: new Headers(init?.headers).get("bfx-nonce") });
    const route = routes[url.pathname];
    if (!route) throw new Error(`Unexpected Bitfinex endpoint: ${url.pathname}`);
    const { status = 200, text } = route(body);
    return new Response(text, { status, headers: { Date: HTTP_DATE } });
  }) as typeof fetch;
  const collect = () => collectBitfinexSource({ apiKey: "k", apiSecret: "s" }, {
    period: { lookBack: { years: 2 } },
    now: () => NOW,
    fetch: fetchImpl,
    sleep: async (ms) => { waits.push(ms); },
  });
  return { calls, waits, collect };
}

const failure = (kind: string, message?: RegExp) => (error: unknown) =>
  (error as { kind?: string }).kind === kind && (!message || message.test((error as Error).message));

test("a run keeps only the account ID and reads each ledger category on its own", async () => {
  const bitfinex = fakeBitfinex();
  const source = await bitfinex.collect();
  assert.equal(source.accountId, "424242");
  assert.ok(!JSON.stringify([...source.valuationQuotes, source.balances, source.accountId]).includes("person"));
  assert.deepEqual(bitfinex.calls.filter(({ path }) => path.endsWith("ledgers/hist")).map(({ body }) => body.category), [101, 104, 105, 51]);
  assert.equal(bitfinex.calls[0]!.path, "/v2/auth/r/permissions");
  assert.ok(!bitfinex.calls.some(({ path }) => path.includes("movements")));
  const nonces = bitfinex.calls.flatMap(({ nonce }) => nonce === null ? [] : [BigInt(nonce)]);
  assert.ok(nonces.every((nonce, index) => index === 0 || nonce > nonces[index - 1]!));
});

test("a key that can write, or cannot read, is refused before anything is collected", async () => {
  for (const scope of ["withdraw", "wallets", "orders", "funding", "ui_withdraw", "positions"]) {
    const bitfinex = fakeBitfinex({ "/v2/auth/r/permissions": () => ({ text: JSON.stringify([...PERMISSIONS, [scope, 1, 1]]) }) });
    await assert.rejects(bitfinex.collect(), failure("permission", new RegExp(`read-only.*${scope}|${scope}.*read-only`)));
    assert.equal(bitfinex.calls.length, 1);
  }
  const blind = fakeBitfinex({ "/v2/auth/r/permissions": () => ({ text: JSON.stringify(PERMISSIONS.slice(0, 2)) }) });
  await assert.rejects(blind.collect(), failure("permission", /wallets/));
});

test("a rate limit waits at least a minute and retries with a new nonce", async () => {
  let refused = false;
  const bitfinex = fakeBitfinex({
    "/v2/auth/r/wallets": () => {
      if (refused) return { text: "[]" };
      refused = true;
      return { status: 429, text: '{"error":"ERR_RATE_LIMIT"}' };
    },
  });
  await bitfinex.collect();
  assert.ok(bitfinex.waits.some((ms) => ms >= 60_000));
  const [first, second] = bitfinex.calls.filter(({ path }) => path.endsWith("wallets"));
  assert.notEqual(first!.nonce, second!.nonce);
});

test("full pages are read backwards without losing or repeating a row", async () => {
  const PAGE = 2500;
  const all = Array.from({ length: PAGE + 10 }, (_, index) =>
    JSON.parse(ledger(index + 1, "exchange", "1", Date.parse("2026-01-01T00:00:00Z") - index * 1000)));
  const bitfinex = fakeBitfinex({
    "/v2/auth/r/ledgers/hist": (body) => ({
      text: JSON.stringify(body.category === 101 ? all.filter((row) => row[3] <= (body.end as number)).slice(0, PAGE) : []),
    }),
  });
  const source = await bitfinex.collect();
  assert.equal(source.movements.length, PAGE + 10);

  const oneInstant = Array.from({ length: PAGE }, (_, index) => JSON.parse(ledger(index + 1, "exchange", "1")));
  const stuck = fakeBitfinex({ "/v2/auth/r/ledgers/hist": () => ({ text: JSON.stringify(oneInstant) }) });
  await assert.rejects(stuck.collect(), failure("invalid-response", /millisecond/));
});
