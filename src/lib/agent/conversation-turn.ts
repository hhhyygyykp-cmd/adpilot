import type { ConversationSource, Language } from "../types";
import { ChatWaitError, chatWaitResponse } from "./chat-wait";

export type TurnSourceReporter = (source: ConversationSource, reason?: string) => void;

export class AssistantUnavailableError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super("assistant_unavailable");
    this.reason = reason;
  }
}

export function modelResponseSource(result: { mode: string; reason: string | null; providerFailure?: boolean }): ConversationSource {
  if (result.providerFailure) return "provider_failure";
  if (result.mode === "degraded" || result.reason) return "validation_error";
  return ["fixture", "workflow", "image"].includes(process.env.ADPILOT_LOCAL_TEST_MODE ?? "") ? "fixture" : "provider";
}

export function statedPreferredName(text: string): string | null {
  const name = text.trim().match(/^(?:(?:please )?call me|my name is|اسمي|إسمي|ناديني)\s+([\p{L}\p{M}][\p{L}\p{M}'’ -]{0,79})[.!]?$/iu)?.[1]?.trim();
  return name && name.split(/\s+/).length <= 5 ? name : null;
}

export async function reportConversationTurn(surface: "business" | "campaign" | "campaign_start",
  run: (turn: { report: TurnSourceReporter; language: Language }) => Promise<Response>): Promise<Response> {
  const id = crypto.randomUUID();
  const started = Date.now();
  let source: ConversationSource | undefined;
  let reason: string | undefined;
  const turn = {
    language: "en" as Language,
    report: ((value, detail) => { source = value; reason = detail; }) satisfies TurnSourceReporter,
  };
  let response: Response;
  try {
    response = await run(turn);
  } catch (error) {
    const ar = turn.language === "ar";
    if (error instanceof ChatWaitError) {
      turn.report(error.code === "provider_rate_limit" ? "provider_failure" : "validation_error", error.code);
      response = chatWaitResponse(error, turn.language);
    } else if (error instanceof AssistantUnavailableError) {
      turn.report("provider_failure", error.reason);
      response = Response.json({
        code: "assistant_unavailable",
        error: ar ? "تعذّر الاتصال بمساعد أدبايلوت. أعد إرسال رسالتك عندما يتوفر الاتصال."
          : "The live AD Pilot assistant is unavailable. Try sending your message again when it reconnects.",
      }, { status: 503 });
    } else {
      turn.report("server_error", "conversation_request_failed");
      response = Response.json({
        error: ar ? "تعذّر إكمال المحادثة. حاول مجدداً." : "AD Pilot could not complete this conversation turn. Try again.",
      }, { status: 500 });
    }
  }
  if (response.status >= 400 && response.status < 500 && source !== "provider_failure") {
    source = "validation_error";
    reason ??= "request_rejected";
  }
  source ??= response.ok ? "local_action" : "server_error";
  response.headers.set("x-adpilot-turn-source", source);
  response.headers.set("x-adpilot-turn-id", id);
  const retryAfter = response.headers.get("retry-after");
  console.info(JSON.stringify({ event: "assistant_turn", id, surface, source, reason: reason ?? null,
    status: response.status, durationMs: Date.now() - started, ...(retryAfter ? { retryAfterSec: Number(retryAfter) } : {}) }));
  return response;
}
