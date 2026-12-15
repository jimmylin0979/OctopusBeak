import { buildBitfinexInvestmentCaptures } from "../../ledger/canonical/bitfinex-crypto-adapters.ts";
import {
  PGLITE_CANONICAL_INVESTMENT_COMMIT_COMMAND,
  PGLITE_CANONICAL_INVESTMENT_RELATIONS_RESOLVE_COMMAND,
} from "../../ledger/pglite/workflow-client.ts";
import {
  BitfinexSourceError,
  collectBitfinexSource,
  type BitfinexCredentials,
  type BitfinexFailureKind,
} from "../../ledger/sync-bitfinex.ts";
import { BITFINEX_COLLECTION_PERIOD } from "./server/sources/bitfinex.ts";
import { CommitOutcomeUnknownError } from "./commit-attempt.ts";
import { defineWorkflow, type WorkflowDefinition } from "./workflow-executor.ts";
import { FailureCodeError, type TypedWorkflowErrorCode } from "./workflow-failures.ts";
import { workflowRunResult } from "./workflow-run-result.ts";

export type BitfinexWorkflowInput = Readonly<{
  credentials: Readonly<{ bitfinex_api_key: string; bitfinex_api_secret: string }>;
}>;

/** ADR 0068: each way a Bitfinex request fails, as the Failure code the person sees. */
const FAILURE_CODES: Readonly<Record<BitfinexFailureKind, TypedWorkflowErrorCode>> = {
  credential: "authentication-failed",
  nonce: "authentication-failed",
  permission: "api-key-permission-refused",
  "rate-limited": "provider-service-unavailable",
  unavailable: "provider-service-unavailable",
  "invalid-response": "source-validation-failed",
  rejected: "source-collection-failed",
};

function credentialsFrom(input: BitfinexWorkflowInput): BitfinexCredentials {
  const apiKey = input?.credentials?.bitfinex_api_key?.trim() ?? "";
  const apiSecret = input?.credentials?.bitfinex_api_secret?.trim() ?? "";
  if (apiKey === "" || apiSecret === "")
    throw new FailureCodeError("authentication-failed", "Bitfinex API key and secret are required.");
  return { apiKey, apiSecret };
}

export function createBitfinexWorkflow(): WorkflowDefinition<BitfinexWorkflowInput> {
  return defineWorkflow({
    id: "sync-bitfinex",
    requiresFinancialCommit: true,
  }, async (context, input: BitfinexWorkflowInput) => {
    const credentials = credentialsFrom(input);
    await context.event("authentication", "advanced", "authenticating");
    await context.event("collection", "advanced", "collecting-wallets");
    let source;
    try {
      source = await collectBitfinexSource(credentials, {
        period: BITFINEX_COLLECTION_PERIOD,
        now: context.now,
        signal: context.signal,
        onWalletsCollected: (count) => context.event("collection", "advanced", "wallets-collected", { completed: count, total: count }),
        onHistoryCollected: (count) => context.event("collection", "completed", "statements-collected", { completed: count, total: count }),
      });
    } catch (error) {
      context.signal.throwIfAborted();
      if (!(error instanceof BitfinexSourceError)) throw error;
      const hint = error.kind === "nonce" ? " Use an API key that no other program uses." : "";
      throw new FailureCodeError(FAILURE_CODES[error.kind], `${error.message}${hint}`);
    }

    let captures;
    try {
      captures = buildBitfinexInvestmentCaptures({ captureId: context.runId, ...source });
    } catch (error) {
      await context.event("validation", "failed", "source-rejected");
      throw new FailureCodeError("source-validation-failed", error instanceof Error ? error.message : undefined);
    }
    await context.event("validation", "completed", "source-complete", { completed: captures.length, total: captures.length });

    context.signal.throwIfAborted();
    let commit;
    try {
      commit = await context.financialCommit.execute(captures.map((capture) => ({
        provider: "bitfinex",
        product: "investment",
        itemKey: capture.captureId,
        command: { kind: PGLITE_CANONICAL_INVESTMENT_COMMIT_COMMAND, request: { capture } },
        relationCommands: () => [{
          kind: PGLITE_CANONICAL_INVESTMENT_RELATIONS_RESOLVE_COMMAND,
          request: { sourceConnectionKey: capture.identity.sourceConnectionKey, observedAt: capture.observedAt },
        }],
      })), { provider: "bitfinex", product: "investment", signal: context.signal });
    } catch (error) {
      // Only the commit port knows a request may have landed (ADR 0056).
      if (error instanceof CommitOutcomeUnknownError) throw new FailureCodeError("commit-outcome-unknown", error.message);
      context.signal.throwIfAborted();
      throw new FailureCodeError("canonical-commit-failed", error instanceof Error ? error.message : undefined);
    }
    if (commit.status !== "completed")
      throw new FailureCodeError(commit.status === "cancelled" ? "cancelled" : "canonical-commit-failed");

    const historyRows = source.trades.length + source.movements.length;
    await context.event("finalization", "completed", "canonical-records-committed", {
      completed: commit.committedCount,
      total: captures.length,
    });
    return workflowRunResult({
      status: "completed",
      counts: {
        canonicalCaptureCount: commit.committedCount,
        accountCount: captures.length,
        statementRowCount: historyRows,
        excludedTradeCount: source.excludedTradeCount,
      },
    });
  });
}
