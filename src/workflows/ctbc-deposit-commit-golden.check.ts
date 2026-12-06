import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright";
import { strictSourceText } from "../lib/automation/source-text.ts";
import type { WorkflowContext, WorkflowContextWith } from "../lib/automation/workflow-executor.ts";
import { withBoundProducts } from "../lib/automation/product-collection.fixtures.ts";
import { CTBC_SOURCE } from "../lib/automation/server/sources/ctbc.ts";
import { runVerifiedEntry } from "../lib/automation/server/verified-entry.ts";
import {
  ctbcDetailRowsToStatementRows,
  ctbcResponseShape,
  ctbcWorkflowWith,
  stageCtbcDeposit,
  type CtbcDepositSourceSnapshot,
  type CtbcDetailRow,
  type CtbcObservedAccountCapture,
  type CtbcObservedRangeResponse,
} from "./ctbc-statements.ts";
import { ctbcCurrentDepositResponse } from "./ctbc-current-deposit-balances.fixtures.ts";
import { assertDepositCommitGolden, recordDepositCommit } from "./deposit-commit-golden.ts";

const accountA = "9999000000000001";
const accountB = "9999000000000002";
const ranges = [
  { startDate: "2026/07/01", endDate: "2026/07/31" },
  { startDate: "2026/08/01", endDate: "2026/08/31" },
] as const;

const input = {
  credentials: {
    ctbc_user_id: "synthetic-user",
    ctbc_account: "synthetic-account",
    ctbc_password: "synthetic-password",
  },
  statementTypes: ["deposit"],
};

function signedInPage(): Page {
  return {
    on: () => undefined,
    off: () => undefined,
    locator: (selector: string) => ({
      isVisible: async () => selector === "#btnHeaderLogout",
    }),
  } as unknown as Page;
}

function detail(date: string, time: string, memo: string, outflow: string, inflow: string, balance: string): CtbcDetailRow {
  const dashed = date.replaceAll("/", "-");
  return {
    actDtFull: date,
    trnDtFull: date,
    actDtTm: `${dashed}-${time.replaceAll(":", ".")}.000000`,
    sortActDtTm: `${date.replaceAll("/", " ")} ${time} 000`,
    memo1: memo,
    memo2: "synthetic note",
    dbAmtDisplay: outflow,
    crAmtDisplay: inflow,
    balanceAmt: balance,
  };
}

function rangeResponse(rangeOrdinal: number, body: { code: "0000"; rsData: { detailList: CtbcDetailRow[]; nextKey: string } } | { code: "9201"; rsData: null }): CtbcObservedRangeResponse {
  const range = ranges[rangeOrdinal]!;
  return {
    rangeOrdinal,
    startDate: range.startDate,
    endDate: range.endDate,
    code: body.code,
    nextKey: null,
    terminal: true,
    rows: ctbcDetailRowsToStatementRows(body.rsData?.detailList ?? []),
    responseShape: ctbcResponseShape(body),
  };
}

function account(accountId: string, perRange: readonly (CtbcDetailRow[] | "no-data")[]): CtbcObservedAccountCapture {
  return {
    accountId,
    queryPeriods: ranges.map((range) => `${range.startDate}~${range.endDate}`),
    expectedRangeCount: ranges.length,
    responses: perRange.map((rows, rangeOrdinal) => rangeResponse(
      rangeOrdinal,
      rows === "no-data"
        ? { code: "9201", rsData: null }
        : { code: "0000", rsData: { detailList: rows, nextKey: "" } },
    )),
  };
}

function snapshot(captures: CtbcObservedAccountCapture[]): CtbcDepositSourceSnapshot {
  return {
    output: {
      count: captures.length,
      rowCount: captures.reduce((sum, capture) => sum + capture.responses.reduce((rows, response) => rows + response.rows.length, 0), 0),
    },
    captures,
  };
}

function currentBalance(accountId: string, coefficient: string) {
  return { accountId, balance: Number(coefficient).toLocaleString("en-US") };
}

async function run(
  captures: CtbcObservedAccountCapture[],
  balances: readonly ReturnType<typeof currentBalance>[],
) {
  const recorder = recordDepositCommit();
  let balanceReads = 0;
  const context: WorkflowContextWith<"financialCommit"> = {
    runId: "run-ctbc-golden",
    signal: new AbortController().signal,
    now: () => "2026-09-25T12:00:00.000Z",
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
  const output = await runVerifiedEntry(CTBC_SOURCE, ctbcWorkflowWith({
    collectDeposit: async (_page, parsedInput, productContext, product) => await stageCtbcDeposit(
      snapshot(captures),
      parsedInput,
      productContext,
      product,
      async () => {
        balanceReads += 1;
        return ctbcCurrentDepositResponse(balances);
      },
    ),
  }), withBoundProducts(context, CTBC_SOURCE, input), input);
  return { output, balanceReads, recorded: recorder.recorded() };
}

test("CTBC two accounts with inflow and outflow rows and matched current balances", async () => {
  const result = await run([
    account(accountA, [
      [
        detail("2026/07/03", "09:08:07", "Synthetic salary", "0", "1,234", "5,678"),
        detail("2026/07/15", "13:00:00", "Synthetic rent", "800", "0", "4,878"),
      ],
      [detail("2026/08/02", "10:11:12", "Synthetic transfer", "0", "122", "5,000")],
    ]),
    account(accountB, [
      [detail("2026/07/20", "08:00:00", "Synthetic card payment", "300", "0", "700")],
      [detail("2026/08/21", "18:30:45", "Synthetic refund", "0", "50", "750")],
    ]),
  ], [currentBalance(accountA, "5000"), currentBalance(accountB, "750")]);
  assert.equal(result.output.status, "financial-admitted");
  assert.equal(result.balanceReads, 1);
  await assertDepositCommitGolden("ctbc-two-accounts-inflow-outflow-balances", result.recorded);
});

test("CTBC account with an empty capture commits source-only beside a financial account", async () => {
  const result = await run([
    account(accountA, [
      [detail("2026/07/03", "09:08:07", "Synthetic salary", "0", "1,234", "5,678")],
      [detail("2026/08/09", "11:22:33", "Synthetic utility", "78", "0", "5,600")],
    ]),
    account(accountB, [[], "no-data"]),
  ], [currentBalance(accountA, "5600")]);
  assert.equal(result.output.status, "financial-admitted");
  await assertDepositCommitGolden("ctbc-empty-account-source-only", result.recorded);
});

test("CTBC capture with only empty accounts commits source-only and skips current balance", async () => {
  const result = await run([
    account(accountA, [[], []]),
    account(accountB, ["no-data", "no-data"]),
  ], [currentBalance(accountA, "1")]);
  assert.equal(result.output.status, "source-only");
  assert.equal(result.balanceReads, 0);
  await assertDepositCommitGolden("ctbc-all-empty-source-only", result.recorded);
});

/** The run wraps a collector failure; the reason is on the cause. */
async function assertRefusal(attempt: Promise<unknown>, expected: RegExp): Promise<void> {
  const error = await attempt.then(() => null, (thrown: unknown) => thrown);
  assert.ok(error instanceof Error, "the run should have failed");
  assert.match(`${error.message} ${String((error.cause as Error | undefined)?.message ?? "")}`, expected);
}

test("CTBC zero-amount line beside normal lines is skipped and the account still commits", async () => {
  const result = await run([
    account(accountA, [
      [
        detail("2026/07/03", "09:08:07", "Synthetic salary", "0", "1,234", "5,678"),
        detail("2026/07/10", "10:00:00", "Synthetic zero-amount note", "0", "0", "5,678"),
        detail("2026/07/15", "13:00:00", "Synthetic rent", "800", "0", "4,878"),
      ],
      [detail("2026/08/02", "10:11:12", "Synthetic transfer", "0", "122", "5,000")],
    ]),
  ], [currentBalance(accountA, "5000")]);
  assert.equal(result.output.status, "financial-admitted");
  await assertDepositCommitGolden("ctbc-zero-amount-line-skipped", result.recorded);
});

test("CTBC account whose lines are all zero-amount is left out and the other account commits, overview listing it too", async () => {
  const result = await run([
    account(accountA, [
      [detail("2026/07/03", "09:08:07", "Synthetic salary", "0", "1,234", "5,678")],
      [detail("2026/08/09", "11:22:33", "Synthetic utility", "78", "0", "5,600")],
    ]),
    account(accountB, [
      [detail("2026/07/20", "08:00:00", "Synthetic zero-amount note", "0.00", "0.00", "700")],
      "no-data",
    ]),
  ], [currentBalance(accountA, "5600"), currentBalance(accountB, "700")]);
  assert.equal(result.output.status, "financial-admitted");
  assert.equal(result.output.counts?.skippedAccountCount, 1);
  await assertDepositCommitGolden("ctbc-zero-amount-only-account-left-out", result.recorded);
});

test("CTBC unmatched overview balance of an account that was not left out still fails", async () => {
  await assertRefusal(
    run([
      account(accountA, [
        [detail("2026/07/03", "09:08:07", "Synthetic salary", "0", "1,234", "5,678")],
        [],
      ]),
    ], [currentBalance(accountA, "5678"), currentBalance(accountB, "700")]),
    /no admitted account identity/u,
  );
});

test("CTBC line with both amounts non-zero is still rejected", async () => {
  await assertRefusal(
    run([
      account(accountA, [
        [detail("2026/07/03", "09:08:07", "Synthetic malformed", "5", "7", "5,678")],
        [],
      ]),
    ], [currentBalance(accountA, "5678")]),
    /amount-direction-invalid/u,
  );
});

test("CTBC line with a malformed amount is still rejected", async () => {
  await assertRefusal(
    run([
      account(accountA, [
        [detail("2026/07/03", "09:08:07", "Synthetic malformed", "abc", "0", "5,678")],
        [],
      ]),
    ], [currentBalance(accountA, "5678")]),
    /amount-direction-invalid/u,
  );
});

test("CTBC run where every account has only zero-amount lines fails and names them", async () => {
  await assertRefusal(
    run([account(accountA, [[detail("2026/07/03", "09:08:07", "Synthetic zero-amount note", "0", "0", "5,678")], []])], []),
    /only zero-amount lines.*0001/su,
  );
});

const zeroLine = (memo: string, date = "2026/07/20", balance = "700") =>
  detail(date, "08:00:00", memo, "0", "0", balance);

/** A copy of a zero-amount account whose first row is changed to a source-invalid one. */
function badZeroRows(): ReadonlyMap<string, () => CtbcObservedAccountCapture> {
  const make = (row: CtbcDetailRow, shorten = false) => () => {
    const capture = account(accountB, [[row], "no-data"]);
    if (shorten) capture.responses[0]!.rows[0]!.values.length = 6;
    return capture;
  };
  return new Map([
    ["bad date", make(zeroLine("Synthetic zero-amount note", "2026/13/45"))],
    ["missing balance", make(zeroLine("Synthetic zero-amount note", "2026/07/20", ""))],
    ["cancellation marker", make(zeroLine("Synthetic 取消 note"))],
    ["too few fields", make(zeroLine("Synthetic zero-amount note"), true)],
  ]);
}

for (const [name, bad] of badZeroRows()) {
  test(`CTBC account with only zero-amount lines is rejected, not left out, when a line has ${name}`, async () => {
    await assertRefusal(
      run([
        account(accountA, [[detail("2026/07/03", "09:08:07", "Synthetic salary", "0", "1,234", "5,678")], "no-data"]),
        bad(),
      ], [currentBalance(accountA, "5678"), currentBalance(accountB, "700")]),
      /admission blocked|source admission|invalid|unsupported/iu,
    );
  });

  test(`CTBC mixed account is rejected when its zero-amount line has ${name}`, async () => {
    const mixed = bad();
    const normal = account(accountB, [[detail("2026/07/21", "09:00:00", "Synthetic salary", "0", "50", "750")], "no-data"]);
    mixed.responses[0]!.rows.unshift(
      { ...normal.responses[0]!.rows[0]!, rowOrdinal: 0 },
    );
    mixed.responses[0]!.rows.forEach((row, rowOrdinal) => { row.rowOrdinal = rowOrdinal; });
    mixed.responses[0]!.responseShape = ctbcResponseShape({ code: "0000", rsData: { detailList: mixed.responses[0]!.rows as never, nextKey: "" } });
    await assertRefusal(
      run([mixed], [currentBalance(accountB, "700")]),
      /admission blocked|source admission|invalid|unsupported/iu,
    );
  });
}

test("CTBC zero-amount account whose lines are '-0' or blank is rejected, not left out", async () => {
  for (const [out, inn] of [["-0", "0"], ["", "0"]] as const) {
    await assertRefusal(
      run([
        account(accountA, [[detail("2026/07/03", "09:08:07", "Synthetic salary", "0", "1,234", "5,678")], "no-data"]),
        account(accountB, [[detail("2026/07/20", "08:00:00", "Synthetic note", out, inn, "700")], "no-data"]),
      ], [currentBalance(accountA, "5678"), currentBalance(accountB, "700")]),
      /amount-direction-invalid/u,
    );
  }
});
