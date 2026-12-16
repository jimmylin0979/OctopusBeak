// How a card member system reply reads, shared by the source and by the page driver, which waits on it.
import { fail, optionalText, record, type SourceRecord } from "./source-kit.ts";

export const isBlank = (value: string | undefined) => value === undefined || /^[\s\-—–－﹣]*$/u.test(value);

const fieldKey = (name: string) => name.toLowerCase().replace(/[\s_\-:]/gu, "");

/** The first named property that holds a non-blank value, matched case- and separator-insensitively as all-set-tw does. */
export function cardField(value: SourceRecord, names: readonly string[]): unknown {
  const keys = new Map(Object.keys(value).map((key) => [fieldKey(key), key] as const));
  for (const name of names) {
    const key = keys.get(fieldKey(name));
    const found = key === undefined ? undefined : value[key];
    if (found !== undefined && found !== null && !(typeof found === "string" && isBlank(found))) return found;
  }
  return undefined;
}

// all-set-tw saw these exact RETURNDESC and REFRETURNDESC texts from an account without a card.
const NO_CARD_DESCRIPTIONS = new Set(["查無卡人", "查無卡片資訊"]);
// all-set-tw's isNoCreditCardMessage: a message that opens by saying the person holds no card, not an application hint.
const NO_CARD_MESSAGE =
  /^(?:您)?(?:目前)?(?:(?:尚未|未|沒有|無)(?:持有|申辦|申請)?(?:本行)?信用卡|沒有(?:本行)?有效卡|非(?:本行)?(?:信用卡)?(?:持卡人|卡友)|非(?:本行)?信用卡客戶)(?=[，,。.!！；;]|$)/u;
export const isNoCardMessage = (value: unknown) =>
  typeof value === "string" && NO_CARD_MESSAGE.test(value.replace(/\s+/gu, "").replace(/^\d{4}[:：]/u, ""));
const isNoCardDescription = (value: unknown) =>
  isNoCardMessage(value) || (typeof value === "string" && NO_CARD_DESCRIPTIONS.has(value.trim()));
/** A reply's HEAD and CONTENT: an explicit no-card answer carries no content, and an error answer fails. */
export function cardReply(body: unknown, code: string): Readonly<{ noCard: boolean; content: SourceRecord | null }> {
  const root = record(body, `CMSQRY${code}`);
  const head = record(cardField(root, ["HEAD"]), `CMSQRY${code}.HEAD`);
  const messageId = optionalText(cardField(head, ["MSGID"]));
  if (messageId !== null && !messageId.includes(code)) return fail("unexpected-response", `CMSQRY${code} answered ${messageId}`);
  if (isNoCardDescription(cardField(head, ["RETURNDESC"])) || isNoCardDescription(cardField(head, ["REFRETURNDESC"])))
    return { noCard: true, content: null };
  const returnCode = optionalText(cardField(head, ["RETURNCODE", "STATUSCODE"]));
  if (returnCode !== null && !/^0{1,4}$/u.test(returnCode)) return fail("unexpected-response", `CMSQRY${code} returned code ${returnCode}`);
  return { noCard: false, content: record(cardField(root, ["CONTENT"]), `CMSQRY${code}.CONTENT`) };
}

/** Whether a CMSQRY9999 bill-date list names no statement. */
export const isEmptyBillDates = (content: SourceRecord) =>
  String(cardField(content, ["ResultCount"]) ?? "") === "0" && optionalText(cardField(content, ["Result"])) === null;
