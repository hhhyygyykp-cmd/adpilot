/** Published standard text rates for gpt-4o-mini. https://developers.openai.com/api/docs/models/gpt-4o-mini */
export const OPENAI_INPUT_USD_PER_MILLION = 0.15;
export const OPENAI_OUTPUT_USD_PER_MILLION = 0.6;
export const AGENT_MAX_CALLS = 6;
export const AGENT_MAX_OUTPUT_TOKENS = 2048;
export const DIRECTOR_MAX_OUTPUT_TOKENS = 2048;

export function openAiTextCeilingUsd(inputTokens: number, outputTokens: number): number {
  return Number(((inputTokens / 1_000_000) * OPENAI_INPUT_USD_PER_MILLION + (outputTokens / 1_000_000) * OPENAI_OUTPUT_USD_PER_MILLION).toFixed(6));
}

export function agentTurnCeilingUsd(): number {
  return Number((AGENT_MAX_CALLS * openAiTextCeilingUsd(8000, AGENT_MAX_OUTPUT_TOKENS)).toFixed(4));
}

/** gpt-4o-mini does not accept the Responses `reasoning` parameter. That field is for reasoning models. */
export function modelSupportsReasoning(model: string): boolean {
  const id = model.trim().toLowerCase();
  if (id.startsWith("gpt-4o") || id.startsWith("gpt-4.1") || id.startsWith("gpt-3.5") || id.startsWith("chatgpt-4o")) return false;
  return /^(o\d|gpt-[56])/.test(id);
}

export function responsesRequestBody(input: {
  model: string;
  instructions: string;
  input: unknown;
  tools: Array<{ name: string; description: string; parameters: unknown }>;
  maxOutputTokens: number;
  responseSchema?: Record<string, unknown>;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: input.model,
    max_output_tokens: input.maxOutputTokens,
    instructions: input.instructions,
    input: input.input,
    tools: input.tools.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      ...(input.responseSchema ? { strict: true } : {}),
    })),
  };
  if (input.responseSchema) {
    body.text = { format: { type: "json_schema", name: "adpilot_marketing_turn", strict: true, schema: input.responseSchema } };
    body.store = false;
    if (input.tools.length) {
      body.include = ["reasoning.encrypted_content"];
      body.parallel_tool_calls = false;
    }
  }
  if (modelSupportsReasoning(input.model)) body.reasoning = { effort: "low" };
  return body;
}

export function chatCompletionBody(input: {
  model: string;
  temperature: number;
  messages: unknown;
  maxCompletionTokens: number;
  schema?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    model: input.model,
    temperature: input.temperature,
    max_completion_tokens: input.maxCompletionTokens,
    response_format: input.schema
      ? { type: "json_schema", json_schema: { name: "CreativeProductionSpec", strict: true, schema: input.schema } }
      : { type: "json_object" },
    messages: input.messages,
  };
}
