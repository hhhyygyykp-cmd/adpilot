export type ParsedToolCall = { callId: string; name: string; arguments: string };

export type ParsedResponses = {
  outputText: string;
  toolCalls: ParsedToolCall[];
  droppedCalls: number;
  reasoning: Array<{ type: "reasoning"; id: string; summary: unknown[]; encrypted_content: string }>;
  usage: { inputTokens: number | null; outputTokens: number | null };
  incompleteReason: "max_output_tokens" | "incomplete" | null;
};

function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Reads an OpenAI Responses body. Ignores tool calls that have no id, so a bad item cannot be sent back as output. */
export function parseResponsesBody(body: unknown): ParsedResponses {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const output = Array.isArray(record.output) ? record.output : [];
  const toolCalls: ParsedToolCall[] = [];
  let droppedCalls = 0;
  const textParts: string[] = [];
  const reasoning: ParsedResponses["reasoning"] = [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.type === "reasoning" && typeof row.id === "string" && typeof row.encrypted_content === "string") {
      reasoning.push({ type: "reasoning", id: row.id, summary: [], encrypted_content: row.encrypted_content });
    }
    if (row.type === "function_call") {
      const callId = typeof row.call_id === "string" ? row.call_id : "";
      const name = typeof row.name === "string" ? row.name : "";
      if (!callId || !name) {
        droppedCalls += 1;
        continue;
      }
      const rawArgs = typeof row.arguments === "string" ? row.arguments : "{}";
      let parsedArgs = rawArgs;
      try {
        JSON.parse(rawArgs);
      } catch {
        parsedArgs = "{}";
      }
      toolCalls.push({ callId, name, arguments: parsedArgs });
      continue;
    }
    if (row.type === "message" && Array.isArray(row.content)) {
      for (const part of row.content) {
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          textParts.push((part as { text: string }).text);
        }
      }
    }
  }
  const usage = record.usage && typeof record.usage === "object" ? (record.usage as Record<string, unknown>) : {};
  const details = record.incomplete_details && typeof record.incomplete_details === "object" ? (record.incomplete_details as Record<string, unknown>) : {};
  const incompleteReason = record.status === "incomplete"
    ? details.reason === "max_output_tokens" ? "max_output_tokens" : "incomplete"
    : null;
  return {
    outputText: textParts.join("\n").trim() || (typeof record.output_text === "string" ? record.output_text.trim() : ""),
    toolCalls,
    droppedCalls,
    reasoning,
    usage: { inputTokens: tokenCount(usage.input_tokens), outputTokens: tokenCount(usage.output_tokens) },
    incompleteReason,
  };
}
