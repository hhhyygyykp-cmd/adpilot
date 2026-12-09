/**
 * Bounded live check for the OpenAI Responses API.
 * Refuses to run unless ADPILOT_ALLOW_LIVE_OPENAI=1 and OPENAI_API_KEY are both set.
 * Sends one short turn with one tool. Does not generate images or video.
 */
const allowed = process.env.ADPILOT_ALLOW_LIVE_OPENAI === "1";
const key = process.env.OPENAI_API_KEY?.trim();
const model = process.env.OPENAI_AGENT_MODEL?.trim() || process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";

if (!allowed || !key) {
  console.log(JSON.stringify({
    ran: false,
    reason: !key ? "missing_api_key" : "live_call_not_authorized",
    model,
    note: "Set ADPILOT_ALLOW_LIVE_OPENAI=1 to run one Responses call. This script does not print the key.",
  }));
  process.exit(0);
}

const started = Date.now();
const response = await fetch("https://api.openai.com/v1/responses", {
  method: "POST",
  signal: AbortSignal.timeout(20000),
  headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
  body: JSON.stringify({
    model,
    instructions: "Return JSON {\"reply\":\"ok\"}. If you call the tool, stop after it.",
    input: [{ role: "user", content: "Reply with the JSON object only." }],
    tools: [{ type: "function", name: "get_business_profile", description: "No data.", parameters: { type: "object", properties: {} } }],
  }),
});
const body = await response.json();
const usage = body.usage || {};
console.log(JSON.stringify({
  ran: true,
  ok: response.ok,
  status: response.status,
  model,
  durationMs: Date.now() - started,
  inputTokens: usage.input_tokens ?? null,
  outputTokens: usage.output_tokens ?? null,
  outputItems: Array.isArray(body.output) ? body.output.map((item) => item.type) : [],
}));
process.exit(response.ok ? 0 : 1);
