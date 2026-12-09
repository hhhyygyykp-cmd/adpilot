import { logProviderEvent } from "./diagnostics";

/** Chat Completions in this repo already uses gpt-4o-mini. Do not default to an unverified model id. */
export const DEFAULT_MARKETING_MODEL = "gpt-4o-mini";

export type GateReason = "missing_api_key" | "paid_generation_not_approved" | "rate_limited" | "provider_error";

export type MarketingRuntime =
  | { available: true; model: string; transport: "openai-responses" }
  | { available: false; model: string; reason: GateReason };

export function selectMarketingModel(env: Record<string, string | undefined>): string {
  const chosen = env.OPENAI_AGENT_MODEL?.trim() || env.OPENAI_MODEL?.trim();
  return chosen || DEFAULT_MARKETING_MODEL;
}

export function marketingRuntime(
  env: Record<string, string | undefined>,
  paidGenerationApproved: boolean,
): MarketingRuntime {
  const model = selectMarketingModel(env);
  if (!env.OPENAI_API_KEY?.trim()) {
    logProviderEvent({ operation: "gate", model, ok: false, reason: "missing_api_key" });
    return { available: false, model, reason: "missing_api_key" };
  }
  if (!paidGenerationApproved) {
    logProviderEvent({ operation: "gate", model, ok: false, reason: "paid_generation_not_approved" });
    return { available: false, model, reason: "paid_generation_not_approved" };
  }
  return { available: true, model, transport: "openai-responses" };
}
