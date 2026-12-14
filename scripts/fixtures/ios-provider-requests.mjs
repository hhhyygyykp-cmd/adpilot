import { assistantTransportBytes } from "../../src/lib/agent/context-budget.ts";
import { sunburstEditReservationMicros } from "../../src/lib/creative/reference-cost.ts";

export const lunaEndpoint = "https://api.openai.com/v1/responses";
export const sunburstGenerationEndpoint = "https://api.openai.com/v1/images/generations";
export const sunburstEndpoint = "https://api.openai.com/v1/images/edits";
export const lunaModel = "gpt-6-luna";
export const sunburstModel = "gpt-image-2.6-sunburst";
export const lunaReservationMicros = 3524;
export const sunburstReservationMicros = sunburstEditReservationMicros();

const localAssistantTools = new Set([
  "inspect_workspace", "inspect_campaign", "save_brief", "patch_brief", "prepare_image_quote", "revise_copy",
  "request_visual_revision", "read_generation_status", "list_saved_ads", "plan_month", "search_conversation",
  "search_catalog", "inspect_references", "remember_preference", "revise_typography",
  "prepare_official_publish", "prepare_official_schedule", "prepare_official_promotion",
]);
const lunaFields = new Set(["model", "max_output_tokens", "instructions", "input", "tools", "text", "store", "reasoning", "include", "parallel_tool_calls"]);
const imageFields = new Set(["model", "size", "prompt", "output_format", "quality", "complexity", "n", "image[]"]);

export function isLoopback(url) {
  return (url.protocol === "http:" || url.protocol === "https:") &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
}

function validAssistantInput(items, tools) {
  if (!Array.isArray(items) || !items.length || items.length > 72) return false;
  const pending = new Set();
  for (const item of items) {
    if (["user", "assistant"].includes(item?.role) && typeof item.content === "string" && Object.keys(item).length === 2) continue;
    if (!tools || !item || Object.hasOwn(item, "role")) return false;
    if (item.type === "reasoning" && /^rs_[\w-]+$/.test(item.id) &&
        Array.isArray(item.summary) && item.summary.length === 0 && typeof item.encrypted_content === "string" &&
        Object.keys(item).length === 4) continue;
    if (item.type === "function_call" && /^call_[\w-]{1,100}$/.test(item.call_id) &&
        localAssistantTools.has(item.name) && typeof item.arguments === "string" && Object.keys(item).length === 4 &&
        !pending.has(item.call_id)) {
      pending.add(item.call_id);
      continue;
    }
    if (item.type === "function_call_output" && typeof item.output === "string" && Object.keys(item).length === 3 &&
        pending.delete(item.call_id)) continue;
    return false;
  }
  return pending.size === 0;
}

export function lunaReservationFor(options) {
  const body = JSON.parse(options.body);
  // Byte ceiling bounds tokens even for unseen scripts. Include framing overhead and worst-case cache-write pricing.
  return Math.max(lunaReservationMicros, Math.ceil((Buffer.byteLength(options.body) + 4096) * 0.125 + body.max_output_tokens * 0.5));
}

export function lunaRequest(options) {
  if (options?.method !== "POST" || options.redirect !== "error" || typeof options.body !== "string" ||
      Buffer.byteLength(options.body) > assistantTransportBytes) {
    throw new Error("External request blocked by the local live AI test.");
  }
  const body = JSON.parse(options.body);
  if (!body || Object.keys(body).some((key) => !lunaFields.has(key)) ||
      body.model !== lunaModel || body.store !== false ||
      (body.reasoning !== undefined && (body.reasoning?.effort !== "low" || Object.keys(body.reasoning).length !== 1)) ||
      !Number.isInteger(body.max_output_tokens) || body.max_output_tokens < 1 || body.max_output_tokens > 2048 ||
      !Array.isArray(body.tools) || body.tools.length > localAssistantTools.size || body.tools.some((tool) =>
        tool?.type !== "function" || !localAssistantTools.has(tool.name) ||
        typeof tool.description !== "string" || tool.parameters?.type !== "object" ||
        Object.keys(tool).some((field) => !["type", "name", "description", "parameters", "strict"].includes(field))) ||
      (body.parallel_tool_calls !== undefined && body.parallel_tool_calls !== false) ||
      (body.include !== undefined && JSON.stringify(body.include) !== '["reasoning.encrypted_content"]') || typeof body.instructions !== "string" ||
      body.text?.format?.name !== "adpilot_marketing_turn" || body.text?.format?.strict !== true ||
       !validAssistantInput(body.input, body.tools.length > 0)) {
    throw new Error("Only bounded Luna text conversation requests are allowed.");
  }
  // Explicit Standard pricing and a 30-minute cache even if the OpenAI project has other defaults.
  return { ...options, body: JSON.stringify({ ...body, service_tier: "default", prompt_cache_options: { ttl: "30m" } }) };
}

export function sunburstReference(options, maxReferences = 1) {
  const form = options?.body;
  if (!(form instanceof FormData) || options.method !== "POST" || options.redirect !== "error") {
    throw new Error("Expected the explicit Sunburst reference edit request.");
  }
  const photos = form.getAll("image[]");
  const size = form.get("size");
  const prompt = form.get("prompt");
  const fields = [...form.keys()].filter((name) => name !== "image[]");
  if (fields.length !== imageFields.size - 1 || new Set(fields).size !== fields.length ||
      fields.some((key) => !imageFields.has(key)) || form.get("model") !== sunburstModel || form.get("n") !== "1" ||
      form.get("quality") !== "high" || form.get("complexity") !== "medium" || form.get("output_format") !== "png" ||
      !["1008x1792", "1024x1024", "1024x1280"].includes(size) ||
      typeof prompt !== "string" || !prompt.trim() || Buffer.byteLength(prompt) > 3500 ||
      photos.length < 1 || photos.length > maxReferences ||
      photos.some((photo) => !(photo instanceof Blob) || photo.size === 0 || photo.size > 12_000_000 ||
        !["image/png", "image/jpeg", "image/webp"].includes(photo.type))) {
    throw new Error("Image parameters exceeded the approved reference edit scope.");
  }
  return { form, photos, photo: photos[0], size };
}

export function sunburstTextRequest(options) {
  if (options?.method !== "POST" || options.redirect !== "error" || typeof options.body !== "string" ||
      Buffer.byteLength(options.body) > 5000) throw new Error("Expected a bounded Sunburst generation request.");
  const body = JSON.parse(options.body);
  if (!body || Object.keys(body).length !== imageFields.size - 1 ||
      Object.keys(body).some((field) => field === "image[]" || !imageFields.has(field)) ||
      body.model !== sunburstModel || body.n !== 1 || body.quality !== "high" || body.complexity !== "medium" ||
      body.output_format !== "png" || !["1008x1792", "1024x1024", "1024x1280"].includes(body.size) ||
      typeof body.prompt !== "string" || !body.prompt.trim() || Buffer.byteLength(body.prompt) > 3500) {
    throw new Error("Image parameters exceeded the approved text-to-image scope.");
  }
  return options;
}

export function localBudgetExhausted() {
  return Response.json({ error: { code: "local_test_budget" } }, {
    status: 429, headers: { "x-adpilot-local-error": "local_test_budget" },
  });
}
