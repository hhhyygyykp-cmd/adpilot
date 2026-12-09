import "server-only";

import { logProviderEvent, safeProviderReason } from "./diagnostics";
import type { MarketingModel, ModelRequest, ModelResponse } from "./marketing-core";

type ResponseItem = { type?: string; name?: string; arguments?: string; call_id?: string };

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
        const body = (await response.json()) as { output?: ResponseItem[]; output_text?: string };
        const output = body.output ?? [];
        const toolCalls = output
          .filter((item) => item.type === "function_call" && item.name && item.call_id)
          .map((item) => ({ callId: item.call_id || "", name: item.name || "", arguments: item.arguments || "{}" }));
        logProviderEvent({
          operation: "responses",
          model: request.model,
          ok: true,
          status,
          durationMs: Date.now() - started,
          reason: toolCalls.length ? "tool_calls" : "message",
        });
        return { outputText: body.output_text || "", toolCalls };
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
