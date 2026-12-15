import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createPGliteChildRpcServer, requirePGliteChildRpcClientFromEnv } from "../../../electron/pglite-child-rpc.ts";
import {
  createPGliteFinancialLocalPort,
  createPGliteFinancialRegistry,
} from "../../../electron/pglite-financial-registry.ts";
import { createBitfinexWorkflow } from "../../lib/automation/bitfinex-workflow.ts";
import { createWorkflowFinancialCommitPort } from "../../lib/automation/workflow-financial-commit.ts";
import { strictSourceText } from "../../lib/automation/source-text.ts";
import { createWorkflowExecutor } from "../../lib/automation/workflow-executor.ts";
import { FailureCodeError, workflowFailureExplanation, workflowFailureShortExplanation } from "../../lib/automation/workflow-failures.ts";
import { createTestPGlite } from "./baseline-test-template.ts";
import { createPGliteCanonicalOverviewQuery } from "./overview.ts";
import { readAssetsPage } from "./financial-pages.ts";
import { NO_PREVIEW_VISIBILITY } from "./preview-financial-data.ts";
import { readAssetsSummary } from "../../lib/assets/assets-summary.ts";
import { translations as dictionaries } from "../../lib/i18n/i18n.ts";
import { accountShortLabel, localizeAccount } from "../../lib/shared-accounts/localize-account.ts";
import { createPgliteOperationalProvider } from "./operational.ts";
import { PGliteStore } from "./transaction.ts";
import { createPGliteFinancialPageActions } from "./spending-command.ts";

const HTTP_DATE = "Sat, 31 Oct 2026 07:00:00 GMT";
const at = (date: string) => Date.parse(`${date}T10:00:00+08:00`);

function bitfinexFetch(
  { write = 0, margin = -50, extraTrades = [] }: { write?: number; margin?: number; extraTrades?: unknown[][] } = {},
  date = HTTP_DATE,
): typeof fetch {
  const ticker = (symbol: string, last: number) => [symbol, last, 1, last, 1, 0, 0, last, 10, 0, 0];
  const routes: Readonly<Record<string, (body: Record<string, unknown>) => unknown>> = {
    "/v2/auth/r/permissions": () => [["account", 1, 0], ["history", 1, 0], ["wallets", 1, 0], ["withdraw", 0, write]],
    "/v2/auth/r/info/user": () => [424242, "person@example.com", "person"],
    "/v2/auth/r/wallets": () => [
      ["exchange", "BTC", 0.2, 0, 0.2],
      ["margin", "USD", margin, 0, 0],
      ["funding", "UST", 95, 0, 95],
    ],
    "/v2/auth/r/trades/hist": () => [
      [9, "tBTCUST", at("2026-10-11"), 1, 0.2, 60000, "EXCHANGE LIMIT", 60000, 1, -0.1, "BTC"],
      [10, "tBTCUSD", at("2026-10-12"), 2, 1, 60000, "LIMIT", 60000, 1, -0.1, "USD"],
      ...extraTrades,
    ],
    "/v2/auth/r/ledgers/hist": ({ category }) => category === 101
      ? [[501, "UST", "funding", at("2026-09-01"), null, 100, 100, null, "Deposit"]]
      : category === 51
        ? [[502, "UST", "funding", at("2026-10-10"), null, -5, 95, null, "Transfer"]]
        : [],
    "/v2/tickers": () => [ticker("tUSTUSD", 1), ticker("tBTCUST", 60000)],
    "/api/v3/ticker": () => ({ market: "usdttwd", last: "32" }),
  };
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input.toString());
    const route = routes[url.pathname];
    if (!route) throw new Error(`Unexpected Bitfinex endpoint: ${url.pathname}`);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : {};
    return new Response(JSON.stringify(route(body)), { headers: { Date: date } });
  }) as typeof fetch;
}

test("Bitfinex workflow commits three wallets and their history through the canonical worker", async () => {
  const root = await mkdtemp(join(tmpdir(), "bitfinex-pglite-workflow-"));
  const database = await createTestPGlite("full", { dataDir: join(root, "pglite") });
  const store = new PGliteStore(database);
  const server = createPGliteChildRpcServer({
    provider: { operational: createPgliteOperationalProvider(store), financial: createPGliteFinancialLocalPort(createPGliteFinancialRegistry(store, createPGliteFinancialPageActions(store))) },
  });
  const previous = { ...process.env };
  const originalFetch = globalThis.fetch;
  let child: ReturnType<typeof requirePGliteChildRpcClientFromEnv> | undefined;
  const count = async (sql: string) => (await store.query<{ count: number }>(sql)).rows[0]?.count;
  try {
    await server.ready;
    Object.assign(process.env, server.env);
    child = requirePGliteChildRpcClientFromEnv();
    await child.ready;
    const events: string[] = [];
    const executor = createWorkflowExecutor([createBitfinexWorkflow()], {
      browser: { withPage: async () => { throw new Error("Bitfinex does not use a browser."); } },
      text: strictSourceText,
      humanAssistance: { request: async () => { throw new Error("Bitfinex does not request assistance."); } },
      financialCommit: createWorkflowFinancialCommitPort(child.workflow),
      commitAttempts: { record: async () => undefined },
      events: { append: async (event) => { events.push(JSON.stringify(event)); } },
      now: () => "2026-10-31T07:00:00.000Z",
    });
    const input = { credentials: { bitfinex_api_key: "test-key", bitfinex_api_secret: "test-secret" } };
    globalThis.fetch = bitfinexFetch();
    const run = (id: string) => executor.run("sync-bitfinex", id, input, new AbortController().signal);
    const result = await run("synthetic-bitfinex-run") as { counts: Record<string, number> };
    assert.deepEqual(result.counts, { canonicalCaptureCount: 3, accountCount: 3, statementRowCount: 3, excludedTradeCount: 1 });
    assert.equal(await count("SELECT COUNT(*)::int AS count FROM investment_accounts WHERE source_id = 'bitfinex'"), 3);
    assert.equal(await count("SELECT COUNT(*)::int AS count FROM investment_holding_observations WHERE is_current = 1"), 3);
    assert.deepEqual((await store.query<{ action: string; cash_currency: string }>(
      "SELECT action, cash_currency FROM investment_transactions ORDER BY effective_on",
    )).rows.map(({ action, cash_currency }) => `${action}:${cash_currency}`), [
      "corporate_action_in:TWD",
      "corporate_action_out:TWD",
      "buy:USDT",
    ]);

    await run("synthetic-bitfinex-rerun");
    assert.equal(await count("SELECT COUNT(*)::int AS count FROM investment_transactions"), 3, "a recapture adds no transaction");

    const amounts = async () => {
      const overview = await createPGliteCanonicalOverviewQuery(store).current();
      assert.equal(overview.status, "ok");
      return overview.status === "ok"
        ? overview.projection.accounts
          .filter((account) => account.integrationNamespace === "bitfinex")
          .flatMap((account) => account.amounts.map(({ currency, exact }) => `${currency}:${exact.coefficient}`))
          .sort()
        : [];
    };
    assert.deepEqual(await amounts(), ["TWD:-1600", "TWD:3040", "TWD:384000"]);

    // The renderer's page, carried over the RPC contract, and the Assets page's figures.
    const page = await child.financial.request("financial.overview.current", []);
    const named = (locale: "en" | "zh-TW") => page.accounts
      .map((account) => [localizeAccount(account, dictionaries[locale]).label, accountShortLabel(account, dictionaries[locale])])
      .sort();
    assert.deepEqual(named("en"), [["Bitfinex · Exchange", "Exchange"], ["Bitfinex · Funding", "Funding"], ["Bitfinex · Margin", "Margin"]]);
    assert.deepEqual(named("zh-TW"), [["Bitfinex · 保證金", "保證金"], ["Bitfinex · 放貸", "放貸"], ["Bitfinex · 現貨", "現貨"]]);
    const negative = page.accounts.filter((account) => account.amountLines.some(({ value }) => value < 0));
    assert.deepEqual(negative.map(({ amountLines }) => amountLines.map(({ currency, value }) => [currency, value])), [[["TWD", -1600]]],
      "the borrowed margin account shows its own signed TWD total");
    assert.equal(page.summary.net.display, "converted");
    assert.equal(page.summary.net.display === "converted" && page.summary.net.twd, 385440);
    assert.deepEqual(page.dailyHistory.at(-1)!.netAssets.map(({ currency, value }) => [currency, value]), [["TWD", 385440]]);
    const assets = await readAssetsPage(store, { expectedSources: [], previewVisibility: NO_PREVIEW_VISIBILITY, today: "2026-10-31" });
    const summary = readAssetsSummary(assets);
    assert.equal(summary.state, "ready");
    if (summary.state === "ready") {
      assert.equal(summary.total, 385440);
      assert.equal(summary.shares.has(negative[0]!.id), false, "a negative account has no share");
    }

    globalThis.fetch = bitfinexFetch({ margin: 0 }, "Sat, 31 Oct 2026 08:00:00 GMT");
    await run("synthetic-bitfinex-repaid");
    assert.deepEqual(await amounts(), ["TWD:0", "TWD:3040", "TWD:384000"], "a repaid loan clears the margin holding");

    globalThis.fetch = bitfinexFetch({ write: 1 });
    await assert.rejects(run("synthetic-bitfinex-writable"),
      (error: unknown) => error instanceof FailureCodeError && error.errorCode === "api-key-permission-refused" && /withdraw/.test(error.message));

    // What the screen shows is the Failure code's own words, never the thrown message.
    globalThis.fetch = (async () => new Response('{"error":"ERR_UNAVAILABLE"}', { status: 503 })) as typeof fetch;
    await assert.rejects(run("synthetic-bitfinex-outage"),
      (error: unknown) => error instanceof FailureCodeError && error.errorCode === "provider-service-unavailable");
    for (const locale of ["zh-TW", "en"]) {
      for (const code of ["api-key-permission-refused", "provider-service-unavailable"]) {
        for (const words of [workflowFailureExplanation(code, locale), workflowFailureShortExplanation(code, locale)]) {
          assert.ok(words, `${code} has words in ${locale}`);
          assert.doesNotMatch(words, /登入表單|login/iu);
        }
      }
    }
    assert.match(workflowFailureExplanation("api-key-permission-refused", "zh-TW")!, /唯讀.*帳戶資訊.*帳戶紀錄.*錢包/u);
    assert.match(workflowFailureExplanation("provider-service-unavailable", "zh-TW")!, /Bitfinex.*稍後/u);

    // Delisted quote currencies of the two-year history commit; a margin fill's quote is never checked.
    const fill = (id: number, symbol: string, type: string) =>
      [id, symbol, at("2026-10-13"), id, 2, 17, type, 17, 1, -0.1, "UST"];
    const transactions = () => count("SELECT COUNT(*)::int AS count FROM investment_transactions");
    const before = (await transactions())!;
    globalThis.fetch = bitfinexFetch({ extraTrades: [
      fill(11, "tUST:MXNT", "EXCHANGE LIMIT"), fill(12, "tUST:CNHT", "EXCHANGE LIMIT"), fill(13, "tUST:ZZZT", "LIMIT"),
    ] });
    const delisted = await run("synthetic-bitfinex-delisted") as { counts: Record<string, number> };
    assert.equal(delisted.counts.excludedTradeCount, 2);
    assert.equal(await transactions(), before + 2);
    assert.equal((await createPGliteCanonicalOverviewQuery(store).current()).status, "ok");

    globalThis.fetch = bitfinexFetch({ extraTrades: [fill(14, "tUST:ZZZT", "EXCHANGE LIMIT")] });
    await assert.rejects(run("synthetic-bitfinex-unknown-quote"),
      (error: unknown) => error instanceof FailureCodeError && error.errorCode === "source-validation-failed" && /ZZZT/.test(error.message));
    assert.equal(await transactions(), before + 2);

    // Cancelling while a request is in flight ends the run as cancelled and commits nothing.
    const cancel = new AbortController();
    globalThis.fetch = (async () => {
      cancel.abort();
      throw cancel.signal.reason;
    }) as typeof fetch;
    const committed = await count("SELECT COUNT(*)::int AS count FROM investment_transactions");
    events.length = 0;
    await assert.rejects(executor.run("sync-bitfinex", "synthetic-bitfinex-cancelled", input, cancel.signal));
    assert.match(events.at(-1) ?? "", /run-cancelled/);
    assert.equal(await count("SELECT COUNT(*)::int AS count FROM investment_transactions"), committed);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(server.env)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    child?.close();
    await server.close();
    await store.close();
    await rm(root, { recursive: true, force: true });
  }
});
