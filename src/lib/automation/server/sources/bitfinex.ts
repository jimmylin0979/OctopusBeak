import type { CollectionPeriodDeclaration } from "../../collection-period.ts";
import { field, link, localized, NONBROWSER, type VerifiedSource, verifiedWorkflow } from "./verified-source.ts";

/** ADR 0077 and 0180: spot fills and ledger movements look back two years. */
export const BITFINEX_COLLECTION_PERIOD = {
  lookBack: { years: 2 },
} as const satisfies CollectionPeriodDeclaration;

export const BITFINEX_SOURCE: VerifiedSource = {
  id: "bitfinex",
  label: "Bitfinex",
  enabledKey: "LIBRETTO_CLOUD_BITFINEX_ENABLED",
  displayName: localized("Bitfinex", "Bitfinex"),
  searchAliases: ["Bitfinex"],
  credentialFields: [
    field("LIBRETTO_CLOUD_BITFINEX_API_KEY", "Bitfinex API key", "Bitfinex API 金鑰", "password"),
    field("LIBRETTO_CLOUD_BITFINEX_API_SECRET", "Bitfinex API key secret", "Bitfinex API 私密金鑰", "password"),
  ],
  setupGuide: {
    summary: localized(
      "Create a read-only Bitfinex API key to synchronize your exchange, margin and funding wallets, spot trades, deposits, withdrawals and transfers.",
      "請建立唯讀的 Bitfinex API 金鑰，以同步現貨、保證金與放貸錢包，以及現貨成交、充值、提領與錢包互轉紀錄。",
    ),
    requirements: [
      localized("A verified Bitfinex account with two-factor authentication", "已完成驗證且啟用兩步驟驗證的 Bitfinex 帳戶"),
      localized("An API key and secret used by this app only", "專供本 App 使用的 API 金鑰與私密金鑰"),
    ],
    steps: [
      localized("Sign in to Bitfinex and open API Keys.", "登入 Bitfinex 後開啟 API 金鑰頁面。"),
      localized(
        "Create a new key for this app only (a key shared with another program fails to sign in) and enable read permission only for Account Info, Account History and Wallets.",
        "建立專供本 App 的新金鑰（與其他程式共用會登入失敗），只開啟「帳戶資訊」、「帳戶紀錄」與「錢包」的讀取權限。",
      ),
      localized(
        "Leave every write permission off. A key that can trade, manage positions, fund, transfer or withdraw is refused.",
        "所有寫入權限保持關閉。可下單、管理部位、放貸、轉帳或提領的金鑰會被拒絕。",
      ),
      localized(
        "Confirm the new key by email, then copy the API key and secret here.",
        "透過電子郵件確認新金鑰，再將 API 金鑰與私密金鑰填入這裡。",
      ),
    ],
    links: [
      link("service", "Open Bitfinex API Keys", "前往 Bitfinex API 金鑰", "https://setting.bitfinex.com/api", ["setting.bitfinex.com"]),
      link("api-docs", "Open Bitfinex API documentation (English)", "前往 Bitfinex API 文件（英文）", "https://docs.bitfinex.com/", ["docs.bitfinex.com"]),
    ],
    extra: {
      title: localized("Bitfinex API", "Bitfinex API"),
      steps: [
        localized(
          "The secret is shown only once. Copy it before leaving the Bitfinex screen. Do not share this key with another program.",
          "私密金鑰只會顯示一次，離開 Bitfinex 畫面前請先複製。請勿與其他程式共用此金鑰。",
        ),
        localized(
          "Only spot trades are collected. Margin and derivative trades and funding interest are left out; balances still include them.",
          "只收集現貨成交。保證金與衍生品成交、放貸利息不列入紀錄，但餘額仍會反映。",
        ),
      ],
    },
  },
  integrationNamespace: "bitfinex",
  overview: { defaultStream: "investment" },
  task: {
    id: "sync-bitfinex",
    label: "Bitfinex sync",
    kind: "sync",
  },
  workflow: verifiedWorkflow({
    requiresFinancialCommit: true,
    runtime: NONBROWSER,
    input: { credentials: true },
    async load() {
      return (await import("../../bitfinex-workflow.ts")).createBitfinexWorkflow().run;
    },
  }),
};
