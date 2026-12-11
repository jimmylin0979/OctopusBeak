import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Page } from "playwright";
import { postDetailLinkSelector } from "./post-statements.ts";
import { strictSourceText } from "../lib/automation/source-text.ts";
import { ProductCollectionInterruptedError } from "../lib/automation/product-collection.ts";
import type { WorkflowContext, WorkflowContextWith } from "../lib/automation/workflow-executor.ts";
import { withBoundProducts } from "../lib/automation/product-collection.fixtures.ts";
import { POST_SOURCE } from "../lib/automation/server/sources/post.ts";
import { runVerifiedEntry } from "../lib/automation/server/verified-entry.ts";
import { assertDepositCommitGolden, recordDepositCommit } from "./deposit-commit-golden.ts";
import {
  PGLITE_CANONICAL_BALANCE_CAPTURE_COMMAND,
  PGLITE_CANONICAL_DEPOSIT_COMMIT_COMMAND,
} from "../ledger/pglite/workflow-commands.ts";
import { createTestPGlite } from "../ledger/pglite/baseline-test-template.ts";
import { commitPGliteCanonicalBalanceCapture, type PGliteCanonicalBalanceCaptureRequest } from "../ledger/pglite/balance.ts";
import { commitPGliteCanonicalDepositCapture, type PGliteCanonicalDepositCommitRequest } from "../ledger/pglite/deposit.ts";
import { PGliteStore } from "../ledger/pglite/transaction.ts";
import { postCurrentDepositResponse } from "./post-current-deposit-balances.fixtures.ts";
import {
  parsePostStatementResponse,
  postWorkflowWith,
  stagePostDeposit,
  type PostQueriedStatement,
  type PostRawStatementRow,
} from "./post-statements.ts";

const accountA = "99990000000001";
const accountB = "99990000000002";
const accountC = "99990000000003";
const fixedNow = "2026-09-25T12:00:00.000Z";

const input = {
  credentials: {
    post_user_id: "synthetic-user-id",
    post_account: "synthetic-user-account",
    post_password: "synthetic-password",
  },
  statementTypes: ["deposit"],
};

function signedInPage(): Page {
  return {
    on: () => undefined,
    off: () => undefined,
    goto: async () => undefined,
    locator: (selector: string) => ({
      first() { return this; },
      isVisible: async () => selector === postDetailLinkSelector(true),
    }),
    url: () => "https://ipost.post.gov.tw/pst/home.html",
  } as unknown as Page;
}

function raw(date: string, time: string, memo: string, flag: "+" | "-", amount: string, balance: string): PostRawStatementRow {
  return { PRS_DATE: date, TX_TIME: time, MEM: memo, ATTACH_COMMENT: "synthetic note", TX_AMT: amount, BAL_AMT: balance, DR_FLG: flag };
}

function statement(
  accountId: string,
  items: PostRawStatementRow[] | undefined,
  startDate = "20260301",
): PostQueriedStatement {
  const screen = {
    header: { EndBracket: false, OutputType: "Screen" },
    body: items === undefined ? {} : { host_rs_1: { ITEM: items } },
  };
  const end = { header: { EndBracket: false, OutputType: "EndBracket" }, body: { result: "success" } };
  return parsePostStatementResponse({
    payload: [screen, end],
    requestPostData: JSON.stringify({
      header: { TxnCode: "EB100200", BizCode: "inquire" },
      body: { _USER_ID: accountId, DATE: startDate, END_DATE: "20260924" },
    }),
  });
}

function currentBalance(accountNumber: string, balance: string) {
  return { accountNumber, balance };
}

async function run(
  t: test.TestContext,
  statements: PostQueriedStatement[],
  balances: readonly ReturnType<typeof currentBalance>[],
) {
  // The Post capture ID embeds Date.now(); pin it so the golden is stable.
  t.mock.method(Date, "now", () => Date.parse(fixedNow));
  const recorder = recordDepositCommit();
  let balanceReads = 0;
  const context: WorkflowContextWith<"financialCommit"> = {
    runId: "run-post-golden",
    signal: new AbortController().signal,
    now: () => fixedNow,
    browser: { withPage: async (body) => body(signedInPage()) },
    text: strictSourceText,
    verification: {
      async complete() {
        throw new Error("A signed-in synthetic session needs no assistance.");
      },
    },
    financialCommit: recorder.financialCommit,
    event: recorder.event,
    signalEvent: recorder.signalEvent,
  };
  let error: string | null = null;
  let errorCode: string | null = null;
  const output = await runVerifiedEntry(POST_SOURCE, postWorkflowWith({
    collectDeposit: async (_page, parsedInput, runContext, product) => await stagePostDeposit(
      { observedAt: "2026-09-25T20:00:00+08:00", statements },
      parsedInput,
      runContext,
      product,
      async () => {
        balanceReads += 1;
        return postCurrentDepositResponse(balances);
      },
    ),
  }), withBoundProducts(context, POST_SOURCE, input), input).catch((caught: unknown) => {
    // The golden keeps the collector's own rejection, which the run carries as its cause.
    const original = caught instanceof ProductCollectionInterruptedError ? caught.cause : caught;
    if (caught instanceof ProductCollectionInterruptedError) errorCode = caught.errorCode;
    error = original instanceof Error ? original.message : String(original);
    return null;
  });
  return { output, error, errorCode, balanceReads, recorded: recorder.recorded() };
}

async function commitStaged(store: PGliteStore, recorded: Record<string, unknown>) {
  const suffix = randomUUID();
  const committed: { accountId: string; kind: "deposit" | "balance"; count: number }[] = [];
  for (const { command } of stagedItems(recorded)) {
    // Run two's capture ids repeat run one's (pinned clock, renumbered UUIDs), so give each its own.
    const request = JSON.parse(JSON.stringify(command.request)
      .replaceAll(/post-(?:financial-post-source|current)-[\w-]+/gu, (id) => `${id}-${suffix}`));
    if (command.kind === PGLITE_CANONICAL_DEPOSIT_COMMIT_COMMAND) {
      const receipt = await commitPGliteCanonicalDepositCapture(store, request as PGliteCanonicalDepositCommitRequest);
      committed.push({ accountId: receipt.accountId, kind: "deposit", count: receipt.transactions.length });
    } else {
      const receipt = await commitPGliteCanonicalBalanceCapture(store, request as PGliteCanonicalBalanceCaptureRequest);
      committed.push({ accountId: receipt.accountId, kind: "balance", count: receipt.revisionCount });
    }
  }
  return committed;
}

test("Post two accounts with inflow and outflow rows and matched current balances", async (t) => {
  const result = await run(t, [
    statement(accountA, [
      raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678"),
      raw("20260815", "130000", "Synthetic rent", "-", "800", "4,878"),
    ]),
    statement(accountB, [
      raw("20260720", "080000", "Synthetic card payment", "-", "300", "700"),
      raw("20260921", "183045", "Synthetic refund", "+", "50", "750"),
    ]),
  ], [currentBalance(accountA, "4878"), currentBalance(accountB, "750")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
  assert.equal(result.balanceReads, 1);
  await assertDepositCommitGolden("post-two-accounts-inflow-outflow-balances", result.recorded);
});

test("Post current balance rows cover only some admitted accounts", async (t) => {
  const result = await run(t, [
    statement(accountA, [raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678")]),
    statement(accountB, [raw("20260720", "080000", "Synthetic card payment", "-", "300", "700")]),
  ], [currentBalance(accountB, "700")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
  await assertDepositCommitGolden("post-partial-current-balances", result.recorded);
});

test("Post account whose only lines are zero-amount commits no transaction and keeps its balance", async (t) => {
  const result = await run(t, [
    statement(accountA, [raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678")]),
    statement(accountB, [
      raw("20260720", "080000", "Synthetic interest", "+", "0.00", "700"),
      raw("20260721", "080000", "Synthetic fee", "-", "0.00", "700"),
    ]),
  ], [currentBalance(accountA, "5678"), currentBalance(accountB, "700")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
  await assertDepositCommitGolden("post-zero-amount-only-account-no-transactions", result.recorded);
});

test("Post single zero-amount line object also commits no transaction", async (t) => {
  const single = statement(accountB, undefined);
  const zero = parsePostStatementResponse({
    payload: [
      { header: { EndBracket: false, OutputType: "Screen" }, body: { host_rs_1: { ITEM: raw("20260720", "080000", "Synthetic interest", "+", "0.00", "700") } } },
      { header: { EndBracket: false, OutputType: "EndBracket" }, body: { result: "success" } },
    ],
    requestPostData: JSON.stringify({
      header: { TxnCode: "EB100200", BizCode: "inquire" },
      body: { _USER_ID: accountB, DATE: "20260301", END_DATE: "20260924" },
    }),
  });
  assert.equal(single.itemShape, "absent");
  assert.equal(zero.itemShape, "single");
  const result = await run(t, [
    statement(accountA, [raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678")]),
    zero,
  ], [currentBalance(accountA, "5678"), currentBalance(accountB, "700")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
});

test("Post zero-amount line is validated before it is skipped", () => {
  const valid = raw("20260720", "080000", "Synthetic interest", "+", "0.00", "1,700");
  assert.equal(statement(accountA, [valid]).zeroAmountLinesOnly, true);
  const invalid: Partial<PostRawStatementRow>[] = [
    { PRS_DATE: "20260231" },
    { TX_TIME: "256000" },
    { TX_AMT: "0.0.0" },
    { TX_AMT: "," },
    { BAL_AMT: "synthetic" },
  ];
  for (const fields of invalid) {
    assert.throws(
      () => statement(accountA, [{ ...valid, ...fields }]),
      /invalid zero-amount transaction row/u,
      JSON.stringify(fields),
    );
  }
});

type StagedItem = { command: { kind: string; request: { capture: { records?: unknown[] } } } };

function stagedItems(recorded: Record<string, unknown>): StagedItem[] {
  return (recorded.executions as { items: StagedItem[] }[]).flatMap((execution) => execution.items);
}

test("Post run where every account has only zero-amount lines succeeds with no transactions and keeps each balance", async (t) => {
  const result = await run(t, [
    statement(accountA, [raw("20260720", "080000", "Synthetic interest", "+", "0.00", "700")]),
    statement(accountB, [raw("20260721", "080000", "Synthetic fee", "-", "0", "300")]),
  ], [currentBalance(accountA, "700"), currentBalance(accountB, "300")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
  assert.equal(result.output?.counts?.skippedAccountCount, undefined, "no account is left out");
  const items = stagedItems(result.recorded);
  assert.deepEqual(items.map((item) => item.command.kind), [
    PGLITE_CANONICAL_DEPOSIT_COMMIT_COMMAND,
    PGLITE_CANONICAL_DEPOSIT_COMMIT_COMMAND,
    PGLITE_CANONICAL_BALANCE_CAPTURE_COMMAND,
    PGLITE_CANONICAL_BALANCE_CAPTURE_COMMAND,
  ]);
  assert.deepEqual(items.slice(0, 2).map((item) => item.command.request.capture.records?.length), [0, 0]);
});

test("Post staged zero-transaction captures and their balances commit to the ledger", async (t) => {
  const result = await run(t, [
    statement(accountA, [raw("20260720", "080000", "Synthetic interest", "+", "0.00", "700")]),
    statement(accountB, [raw("20260721", "080000", "Synthetic fee", "-", "0", "300")]),
  ], [currentBalance(accountA, "700"), currentBalance(accountB, "300")]);
  assert.equal(result.error, null);
  const database = await createTestPGlite("ledger");
  t.after(() => database.close());
  const store = new PGliteStore(database);
  const committed = await commitStaged(store, result.recorded);
  const [depositA, depositB, balanceA, balanceB] = committed;
  assert.deepEqual(committed.map(({ kind, count }) => [kind, count]), [
    ["deposit", 0], ["deposit", 0], ["balance", 1], ["balance", 1],
  ]);
  assert.notEqual(depositA!.accountId, depositB!.accountId);
  assert.deepEqual([balanceA!.accountId, balanceB!.accountId], [depositA!.accountId, depositB!.accountId]);
});

test("Post zero-only account whose earlier transaction has left the query window still commits", async (t) => {
  const database = await createTestPGlite("ledger");
  t.after(() => database.close());
  const store = new PGliteStore(database);
  const earlier = await run(t, [
    statement(accountA, [raw("20260310", "090807", "Synthetic salary", "+", "1,234", "5,678")]),
  ], [currentBalance(accountA, "5678")]);
  const before = await commitStaged(store, earlier.recorded);
  t.mock.restoreAll();
  const later = await run(t, [
    statement(accountA, [raw("20260720", "080000", "Synthetic interest", "+", "0.00", "5,678")], "20260401"),
  ], [currentBalance(accountA, "5678")]);
  assert.equal(later.error, null);
  const after = await commitStaged(store, later.recorded);
  // The fixture reports one provider instant, so the unchanged balance adds no revision.
  assert.deepEqual(after.map(({ kind, count }) => [kind, count]), [["deposit", 0], ["balance", 0]]);
  assert.deepEqual(after.map(({ accountId }) => accountId), before.map(({ accountId }) => accountId));
});

test("Post account with no statement lines is left out and the other account still commits", async (t) => {
  const result = await run(t, [
    statement(accountA, [raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678")]),
    statement(accountB, undefined),
  ], [currentBalance(accountA, "5678")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
  assert.equal(result.output?.counts?.skippedAccountCount, 1, "the run result reports the account it left out");
  await assertDepositCommitGolden("post-empty-account-left-out", result.recorded);
});

test("Post empty account that the overview also lists is left out and the other account commits", async (t) => {
  const result = await run(t, [
    statement(accountA, [raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678")]),
    statement(accountB, undefined),
  ], [currentBalance(accountA, "5678"), currentBalance(accountB, "0")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
  await assertDepositCommitGolden("post-empty-account-with-overview-balance-left-out", result.recorded);
});

test("Post unmatched overview balance of an account that was not left out still fails", async (t) => {
  const result = await run(t, [
    statement(accountA, [raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678")]),
  ], [currentBalance(accountA, "5678"), currentBalance(accountB, "0")]);
  assert.match(result.error ?? "", /without an existing admitted identity/u);
});

test("Post run where only the empty account has an overview balance row still completes", async (t) => {
  const result = await run(t, [
    statement(accountA, [raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678")]),
    statement(accountB, undefined),
  ], [currentBalance(accountB, "0")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
});

test("Post mixed run: the no-lines account is left out, the zero-amount-only and normal accounts commit", async (t) => {
  const result = await run(t, [
    statement(accountA, undefined),
    statement(accountB, [
      raw("20260720", "080000", "Synthetic interest", "+", "0.00", "700"),
      raw("20260721", "080000", "Synthetic fee", "-", "0.00", "700"),
    ]),
    statement(accountC, [raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678")]),
  ], [currentBalance(accountA, "0"), currentBalance(accountB, "700"), currentBalance(accountC, "5678")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
  assert.equal(result.output?.counts?.skippedAccountCount, 1);
  await assertDepositCommitGolden("post-mixed-no-lines-and-zero-amount", result.recorded);
});

test("Post run of a no-lines account and a zero-amount-only account completes", async (t) => {
  const result = await run(t, [
    statement(accountA, undefined),
    statement(accountB, [raw("20260720", "080000", "Synthetic interest", "+", "0.00", "700")]),
  ], [currentBalance(accountB, "700")]);
  assert.equal(result.error, null);
  assert.equal(result.output?.status, "financial-admitted");
  assert.equal(result.output?.counts?.skippedAccountCount, 1);
});

test("Post run where every account has no statement lines fails and names them", async (t) => {
  const result = await run(t, [statement(accountA, undefined), statement(accountB, undefined)], []);
  assert.match(result.error ?? "", /no statement lines.*0001, 0002/su);
});

test("Post unknown-direction row is rejected because row-direction-unknown never arrives alone", async (t) => {
  const known = statement(accountA, [raw("20260803", "090807", "Synthetic salary", "+", "1,234", "5,678")]);
  const unknown: PostQueriedStatement = {
    ...statement(accountB, [raw("20260720", "080000", "Synthetic adjustment", "+", "1", "700")]),
  };
  unknown.rows = unknown.rows.map((row) => ({
    ...row,
    directionFlag: "unknown",
    values: row.values.map((value, index) => index === 5 ? "" : value),
  }));
  const result = await run(t, [known, unknown], [currentBalance(accountA, "5678")]);
  assert.match(result.error ?? "", /financial admission failed: .*row-direction-unknown/u);
  assert.equal(result.errorCode, "source-validation-failed");
  await assertDepositCommitGolden("post-unknown-direction-rejected", { error: result.error, ...result.recorded });
});
