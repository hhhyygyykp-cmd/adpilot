type ChatWaitCode = "chat_wait" | "chat_burst_limit" | "chat_hourly_limit" | "chat_daily_limit" | "provider_rate_limit" | "local_test_budget";

export class ChatWaitError extends Error {
  readonly retryAfterSec: number | null;
  readonly code: ChatWaitCode;

  constructor(retryAfterSec: number | null, code: ChatWaitCode = "chat_wait") {
    super(code);
    this.retryAfterSec = retryAfterSec;
    this.code = code;
  }
}

export function providerRetryAfterSeconds(header: string | null, now = Date.now()): number {
  const value = header?.trim() ?? "";
  const seconds = /^\d+$/.test(value) ? Number(value)
    : /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/i.test(value) ? (Date.parse(value) - now) / 1000 : NaN;
  return Number.isSafeInteger(Math.ceil(seconds)) ? Math.max(1, Math.ceil(seconds)) : 30;
}

export function chatWaitResponse(error: unknown, language: import("../types").Language): Response {
  if (!(error instanceof ChatWaitError)) throw error;
  const messages: Record<ChatWaitCode, Record<"en" | "ar", string>> = {
    local_test_budget: { en: "The live AI test has reached its approved budget.", ar: "بلغ اختبار الذكاء الاصطناعي الحد المصرّح به." },
    provider_rate_limit: { en: "The AI provider is temporarily rate-limiting requests.", ar: "مزود الذكاء الاصطناعي يحدّ من الطلبات مؤقتاً." },
    chat_burst_limit: { en: "Too many messages arrived at once.", ar: "وصلت رسائل كثيرة دفعة واحدة." },
    chat_hourly_limit: { en: "This account has reached its hourly conversation limit.", ar: "بلغ هذا الحساب حدّ المحادثة لكل ساعة." },
    chat_daily_limit: { en: "This account has reached its daily conversation limit.", ar: "بلغ هذا الحساب الحدّ اليومي للمحادثة." },
    chat_wait: { en: "Chat is temporarily limited. You can send your message again after the wait.", ar: "المحادثة متوقفة مؤقتاً. يمكنك إعادة إرسال رسالتك بعد الانتظار." },
  };
  const message = messages[error.code][language === "ar" ? "ar" : "en"];
  const headers = new Headers({ "cache-control": "private, no-store" });
  if (error.retryAfterSec !== null) headers.set("retry-after", String(error.retryAfterSec));
  return Response.json({ error: message, code: error.code, retryAfterSec: error.retryAfterSec }, { status: 429, headers });
}
