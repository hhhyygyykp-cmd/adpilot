import "server-only";

import { logProviderEvent, safeProviderReason } from "./diagnostics";
import { ChatWaitError, providerRetryAfterSeconds } from "./chat-wait";
import type { MarketingModel, ModelRequest, ModelResponse } from "./marketing-core";
import { AGENT_MAX_OUTPUT_TOKENS, responsesRequestBody } from "../creative/model-request";
import { parseResponsesBody } from "./responses-parse";

export function createOpenAiMarketingModel(apiKey: string, fetchImpl: typeof fetch = fetch, nativeTools = false): MarketingModel {
  return {
    structured: true,
    nativeTools,
    async complete(request: ModelRequest): Promise<ModelResponse> {
      const started = Date.now();
      let status: number | null = null;
      try {
        const response = await fetchImpl("https://api.openai.com/v1/responses", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(20000),
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(responsesRequestBody({
            model: request.model,
            instructions: request.instructions,
            input: request.input,
            tools: request.tools,
            maxOutputTokens: AGENT_MAX_OUTPUT_TOKENS,
            responseSchema: request.responseSchema,
          })),
        });
        status = response.status;
        if (!response.ok) {
          logProviderEvent({ operation: "responses", model: request.model, ok: false, status, durationMs: Date.now() - started, reason: "provider_error" });
          if (status === 429) {
            if (["live", "full-live"].includes(process.env.ADPILOT_LOCAL_TEST_MODE ?? "") && response.headers.get("x-adpilot-local-error") === "local_test_budget") {
              throw new ChatWaitError(null, "local_test_budget");
            }
            throw new ChatWaitError(providerRetryAfterSeconds(response.headers.get("retry-after")), "provider_rate_limit");
          }
          throw new Error("provider_error");
        }
        const parsed = parseResponsesBody(await response.json());
        logProviderEvent({
          operation: "responses",
          model: request.model,
          ok: true,
          status,
          durationMs: Date.now() - started,
          reason: parsed.toolCalls.length ? "tool_calls" : "message",
        });
        if (parsed.usage.inputTokens !== null || parsed.usage.outputTokens !== null) {
          logProviderEvent({
            operation: "responses_usage",
            model: request.model,
            ok: true,
            status,
            durationMs: Date.now() - started,
            reason: `input:${parsed.usage.inputTokens ?? 0},output:${parsed.usage.outputTokens ?? 0}`,
          });
        }
        return { outputText: parsed.outputText, toolCalls: parsed.toolCalls, reasoning: parsed.reasoning, incompleteReason: parsed.incompleteReason };
      } catch (error) {
        if (status === null) {
          logProviderEvent({
            operation: "responses",
            model: request.model,
            ok: false,
            durationMs: Date.now() - started,
            reason: safeProviderReason(error),
          });
        }
        throw error;
      }
    },
  };
}
