import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createPgliteOperationalProvider,
} from "../../../ledger/pglite/operational.ts";
import { PGliteStore } from "../../../ledger/pglite/transaction.ts";
import { loadAutomationDesktopModel } from "./automation-desktop-model.ts";
import {
  automationRunHistory,
  automationSaveCredentials,
  automationSetupGuideLink,
} from "./automation-desktop-service.ts";
import { createTestPGlite } from "../../../ledger/pglite/baseline-test-template.ts";
import { createAutomationRuntimeState } from "./runtime-state.ts";
import { credentialStoreForCheck, settingsStoreForCheck } from "./task-run-check-support.ts";

const idleRuns = () => ({ snapshot: createAutomationRuntimeState().snapshot(), activeTaskIds: [] });

test("desktop automation model and history are read from the provider", async () => {
  const database = await createTestPGlite("operational");
  const store = new PGliteStore(database);
  try {
    const provider = createPgliteOperationalProvider(store);
    const created = await provider.automation.createTaskRun({
      taskId: "exchange-rates",
      kind: "sync",
      status: "running",
      attempt: 1,
      maxAttempts: 1,
      startedAt: "2026-09-22T00:00:00.000Z",
    });
    await provider.automation.transitionTaskRunToTerminal(created.taskRunId, {
      status: "completed",
      finishedAt: "2026-09-22T00:01:00.000Z",
      appWorkflowOutcome: {
        errorCode: null,
        summary: { status: "completed", counts: { count: 2 } },
      },
    });
    const model = await loadAutomationDesktopModel(provider, idleRuns(), credentialStoreForCheck(), {});
    assert.ok(model.credentialGroups.length > 0);
    assert.equal(model.automation.credentials !== undefined, true);
    const history = await automationRunHistory(provider);
    assert.equal(history[0]?.taskId, "exchange-rates");
    assert.equal(history[0]?.status, "completed");
    assert.deepEqual(history[0]?.appWorkflowOutcome, {
      errorCode: null,
      summary: { status: "completed", counts: { count: 2 } },
    });
    assert.equal(Object.hasOwn(history[0] ?? {}, "script"), false);
    assert.equal(Object.hasOwn(history[0] ?? {}, "errorMessage"), false);
    assert.equal(Object.hasOwn(history[0] ?? {}, "logPath"), false);
  } finally {
    await store.close();
  }
});

test("desktop model refreshes ordered workflow events and honors retention pruning", async () => {
  const database = await createTestPGlite("operational");
  const store = new PGliteStore(database);
  try {
    const provider = createPgliteOperationalProvider(store);
    const created = await provider.automation.createTaskRun({
      taskId: "exchange-rates",
      kind: "sync",
      status: "running",
      attempt: 1,
      maxAttempts: 1,
      startedAt: "2026-09-22T00:00:00.000Z",
    });
    await provider.automation.updateTaskRun(created.taskRunId, {
      appWorkflowOutcome: {
        errorCode: null,
        summary: { status: "partial", counts: { itemCount: 4, skippedProductCount: 1 } },
      },
    });
    const beforeEvents = await loadAutomationDesktopModel(provider, idleRuns(), credentialStoreForCheck(), {});
    assert.deepEqual(
      beforeEvents.automation.tasks.find((task) => task.id === "exchange-rates")?.events,
      [],
    );
    await provider.automation.appendRunEvent({
      runId: created.taskRunId,
      stage: "authentication",
      outcome: "completed", code: "authentication-completed",
      occurredAt: "2026-09-22T00:00:01.000Z",
    });
    await provider.automation.appendRunEvent({
      runId: created.taskRunId,
      stage: "collection",
      outcome: "completed", code: "source-collected",
      occurredAt: "2026-09-22T00:00:02.000Z",
      completed: 2,
      total: 2,
    });

    const current = await loadAutomationDesktopModel(provider, idleRuns(), credentialStoreForCheck(), {});
    const currentTask = current.automation.tasks.find(
      (task) => task.id === "exchange-rates",
    );
    assert.deepEqual(currentTask?.events.map((event) => event.code), [
      "authentication-completed",
      "source-collected",
    ]);
    assert.equal(currentTask?.events[1]?.completed, 2);
    assert.equal(currentTask?.events[1]?.total, 2);
    assert.deepEqual(currentTask?.appWorkflowOutcome, {
      errorCode: null,
      summary: { status: "partial", counts: { itemCount: 4, skippedProductCount: 1 } },
    });
    assert.equal(Object.hasOwn(currentTask ?? {}, "logPath"), false);
    assert.equal(Object.hasOwn(currentTask ?? {}, "logTail"), false);
    assert.equal(Object.hasOwn(currentTask ?? {}, "errorMessage"), false);
    assert.equal(Object.hasOwn(currentTask ?? {}, "statementFailures"), false);

    assert.equal(
      await provider.automation.pruneRunEvents("2026-09-26T00:00:00.000Z"),
      2,
    );
    const expired = await loadAutomationDesktopModel(provider, idleRuns(), credentialStoreForCheck(), {});
    const expiredTask = expired.automation.tasks.find(
      (task) => task.id === "exchange-rates",
    );
    assert.deepEqual(expiredTask?.events, []);
    assert.deepEqual(expiredTask?.appWorkflowOutcome, {
      errorCode: null,
      summary: { status: "partial", counts: { itemCount: 4, skippedProductCount: 1 } },
    });
  } finally {
    await store.close();
  }
});

test("automation setup links remain stable without loading the ledger", () => {
  assert.equal(
    automationSetupGuideLink("maicoin", "api-guide", "en")?.url,
    "https://campaign.maicoin.com/en/api",
  );
  assert.equal(automationSetupGuideLink("maicoin", "missing", "en"), null);
});

test("Fubon statement subset round-trips through settings and desktop model", async () => {
  const root = await mkdtemp(join(tmpdir(), "automation-statement-selection-"));
  const store = new PGliteStore(await createTestPGlite("operational"));
  const credentials = credentialStoreForCheck(join(root, "credentials.json"));
  const settings = settingsStoreForCheck(join(root, "settings.json"));
  try {
    const provider = createPgliteOperationalProvider(store);
    const saved = automationSaveCredentials(credentials, settings, {
      LIBRETTO_CLOUD_FUBON_ENABLED: "true",
      LIBRETTO_CLOUD_FUBON_STATEMENT_TYPES: "loan,deposit,loan",
    });
    assert.equal(saved.saved, true);
    assert.equal(
      settings.read().LIBRETTO_CLOUD_FUBON_STATEMENT_TYPES,
      "deposit,loan",
    );

    const model = await loadAutomationDesktopModel(provider, idleRuns(), credentials, settings.read());
    const fubon = model.credentialGroups.find((group) => group.id === "fubon");
    assert.deepEqual(fubon?.selectedStatementTypeIds, ["deposit", "loan"]);
    assert.equal(fubon?.statementSetupRequired, false);

    assert.throws(
      () => automationSaveCredentials(credentials, settings, {
        LIBRETTO_CLOUD_FUBON_ENABLED: "true",
        LIBRETTO_CLOUD_FUBON_STATEMENT_TYPES: "deposit,unknown",
      }),
      /Unknown Fubon statement type: unknown/u,
    );
    assert.equal(
      settings.read().LIBRETTO_CLOUD_FUBON_STATEMENT_TYPES,
      "deposit,loan",
      "rejected selection leaves the persisted choice unchanged",
    );
  } finally {
    await store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a stored 玉山 deposit choice does not make the row need setup while preview sources are off (#26)", async () => {
  const root = await mkdtemp(join(tmpdir(), "automation-preview-off-selection-"));
  const store = new PGliteStore(await createTestPGlite("operational"));
  const credentials = credentialStoreForCheck(join(root, "credentials.json"));
  try {
    const provider = createPgliteOperationalProvider(store);
    const model = await loadAutomationDesktopModel(provider, idleRuns(), credentials, {
      LIBRETTO_CLOUD_ESUN_ENABLED: "true",
      LIBRETTO_CLOUD_ESUN_STATEMENT_TYPES: "credit_card,deposit",
    });
    const esun = model.credentialGroups.find((group) => group.id === "esun");
    assert.deepEqual(esun?.selectedStatementTypeIds, ["credit_card"]);
    assert.equal(esun?.statementSetupRequired, false);
  } finally {
    await store.close();
    await rm(root, { recursive: true, force: true });
  }
});

async function esunRow(settings: Record<string, string | boolean>) {
  const root = await mkdtemp(join(tmpdir(), "automation-esun-row-"));
  const store = new PGliteStore(await createTestPGlite("operational"));
  try {
    const credentials = credentialStoreForCheck(join(root, "credentials.json"));
    const model = await loadAutomationDesktopModel(
      createPgliteOperationalProvider(store),
      idleRuns(),
      credentials,
      { LIBRETTO_CLOUD_ESUN_ENABLED: "true", ...settings },
    );
    return model.credentialGroups.find((group) => group.id === "esun");
  } finally {
    await store.close();
    await rm(root, { recursive: true, force: true });
  }
}

test("with preview sources off, an unknown 玉山 statement type still needs setup (#26 guard)", async () => {
  const esun = await esunRow({ LIBRETTO_CLOUD_ESUN_STATEMENT_TYPES: "credit_card,bogus" });
  assert.equal(esun?.statementSetupRequired, true);
});

test("with preview sources off, a deposit-only 玉山 choice still needs setup because nothing verified would sync (#26)", async () => {
  const esun = await esunRow({ LIBRETTO_CLOUD_ESUN_STATEMENT_TYPES: "deposit" });
  assert.deepEqual(esun?.selectedStatementTypeIds, []);
  assert.equal(esun?.statementSetupRequired, true);
});

test("with preview sources on, a stored 玉山 deposit choice is a selected product and needs no setup (#26 guard)", async () => {
  const esun = await esunRow({
    PREVIEW_FEATURES_ENABLED: "true",
    LIBRETTO_CLOUD_ESUN_STATEMENT_TYPES: "credit_card,deposit",
  });
  assert.deepEqual(esun?.selectedStatementTypeIds, ["credit_card", "deposit"]);
  assert.equal(esun?.statementSetupRequired, false);
});
