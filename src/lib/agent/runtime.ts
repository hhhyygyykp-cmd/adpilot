import { logProviderEvent } from "./diagnostics";

export const DEFAULT_MARKETING_MODEL = "gpt-6-luna";
export const DEFAULT_CREATIVE_TEXT_MODEL = "gpt-4o-mini";

export type GateReason = "missing_api_key" | "rate_limited" | "provider_error" | "conversation_budget";

export type MarketingRuntime =
  | { available: true; model: string; transport: "openai-responses" }
  | { available: false; model: string; reason: GateReason };

export type PaidMediaAccess = {
  image: boolean;
  video: boolean;
  subscriptionEntitlement: null;
  publishing: "customer_approval_then_admin_authorization";
  note: string;
};

export function selectMarketingModel(env: Record<string, string | undefined>, complex = false): string {
  return (complex ? env.OPENAI_AGENT_PLANNING_MODEL?.trim() : undefined)
    || env.OPENAI_AGENT_MODEL?.trim() || env.OPENAI_MODEL?.trim() || DEFAULT_MARKETING_MODEL;
}

/** Conversation is not the same switch as buying a still or a video. */
export function marketingRuntime(env: Record<string, string | undefined>, complex = false): MarketingRuntime {
  const model = selectMarketingModel(env, complex);
  if (!env.OPENAI_API_KEY?.trim()) {
    logProviderEvent({ operation: "gate", model, ok: false, reason: "missing_api_key" });
    return { available: false, model, reason: "missing_api_key" };
  }
  return { available: true, model, transport: "openai-responses" };
}

export function conversationDailyLimit(env: Record<string, string | undefined>): number {
  const raw = Number(env.OPENAI_CONVERSATION_DAILY_LIMIT);
  if (Number.isFinite(raw) && raw >= 1) return Math.min(Math.floor(raw), 200);
  return 40;
}

export function paidMediaAccess(paidGenerationApproved: boolean): PaidMediaAccess {
  return {
    image: paidGenerationApproved,
    video: paidGenerationApproved,
    subscriptionEntitlement: null,
    publishing: "customer_approval_then_admin_authorization",
    note: paidGenerationApproved
      ? "Paid stills and video still require the customer to confirm the displayed quote. Chat cannot start them."
      : "This account can plan in chat. Paid image and video generation stay off until an administrator approves the account, and chat still cannot start them.",
  };
}
