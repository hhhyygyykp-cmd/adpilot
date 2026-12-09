export type ProviderLog = {
  operation: string;
  model: string;
  ok: boolean;
  status?: number | null;
  durationMs?: number;
  reason?: string | null;
};

const SECRET = /sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+|fal_[A-Za-z0-9]{16,}/i;

export function safeProviderReason(error: unknown): string {
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return "timeout";
  return "provider_error";
}

export function sanitizeLogText(value: string): string {
  if (SECRET.test(value)) return "redacted";
  return value.slice(0, 80);
}

export function logProviderEvent(event: ProviderLog): void {
  const reason = event.reason ? sanitizeLogText(event.reason) : null;
  console.info(
    JSON.stringify({
      event: "marketing_provider",
      operation: event.operation,
      model: event.model,
      ok: event.ok,
      status: event.status ?? null,
      durationMs: event.durationMs ?? null,
      reason,
    }),
  );
}
