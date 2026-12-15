import "server-only";

import { logProviderEvent, safeProviderReason } from "./diagnostics";
import type { MarketingModel, ModelRequest, ModelResponse } from "./marketing-core";
import { parseResponsesBody } from "./responses-parse";

export function createOpenAiMarketingModel(apiKey: string): MarketingModel {
  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      const started = Date.now();
      let status: number | null = null;
      try {
        const response = await fetch("https://api.openai.com/v1/responses", {
          method: "POST",
          signal: AbortSignal.timeout(20000),
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: request.model,
            reasoning: { effort: "low" },
            instructions: request.instructions,
            input: request.input,
            tools: request.tools.map((tool) => ({
              type: "function",
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            })),
          }),
        });
        status = response.status;
        if (!response.ok) {
          logProviderEvent({ operation: "responses", model: request.model, ok: false, status, durationMs: Date.now() - started, reason: "provider_error" });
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
        return { outputText: parsed.outputText, toolCalls: parsed.toolCalls };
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
