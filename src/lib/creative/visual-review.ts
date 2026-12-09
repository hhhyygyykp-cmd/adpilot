import sharp from "sharp";
import { DEFAULT_MARKETING_MODEL } from "../agent/runtime";
import type { CreativeProductionSpec } from "./spec";

export type AestheticReview = {
  ran: boolean;
  score: number | null;
  accepted: boolean;
  reasons: string[];
  usage: { inputTokens: number | null; outputTokens: number | null };
};

export async function inspectRenderedAd(buffer: Buffer, spec: CreativeProductionSpec): Promise<string[]> {
  const failures: string[] = [];
  const meta = await sharp(buffer).metadata();
  if (!meta.width || !meta.height) return ["The rendered advertisement could not be read."];
  for (const region of spec.layout) {
    if (region.role !== "headline" && region.role !== "support" && region.role !== "cta") continue;
    const copy = region.role === "headline" ? spec.headline : region.role === "support" ? spec.supportingCopy : spec.cta;
    if (!copy.trim()) continue;
    if (region.x + region.width > meta.width || region.y + region.height > meta.height) {
      failures.push("Text was placed outside the rendered image.");
      continue;
    }
    const stats = await sharp(buffer).extract({
      left: Math.round(region.x),
      top: Math.round(region.y),
      width: Math.round(region.width),
      height: Math.round(region.height),
    }).stats();
    const mean = (stats.channels[0].mean + stats.channels[1].mean + stats.channels[2].mean) / 3;
    if (mean > 170) failures.push("Light text sits on a bright area.");
  }
  return failures;
}

export function createOpenAiVisualReviewer(options: {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
}): (buffer: Buffer, spec: CreativeProductionSpec) => Promise<AestheticReview> {
  const model = options.model?.trim() || DEFAULT_MARKETING_MODEL;
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (buffer, spec) => {
    if (!options.apiKey.trim()) {
      return { ran: false, score: null, accepted: false, reasons: ["Visual reviewer model is not configured."], usage: { inputTokens: null, outputTokens: null } };
    }
    const response = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: {
        authorization: `Bearer ${options.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: "You review one advertisement image. Score is not allowed to excuse a wrong product, a redrawn logo, a wrong price, or an unsupported claim. Return JSON with score from 0 to 10, reasons as an array of short strings, and notes for advertisingQuality, hierarchy, composition, lighting, productIntegration, brand, readability, logo, relevance, and professional.",
          },
          {
            role: "user",
            content: [
              { type: "text", text: JSON.stringify({ headline: spec.headline, cta: spec.cta, concept: spec.concept, heroSubject: spec.heroSubject }) },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${buffer.toString("base64")}` } },
            ],
          },
        ],
      }),
    });
    if (!response.ok) {
      return { ran: false, score: null, accepted: false, reasons: ["Visual reviewer request failed."], usage: { inputTokens: null, outputTokens: null } };
    }
    const body = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const usage = {
      inputTokens: body.usage?.prompt_tokens ?? null,
      outputTokens: body.usage?.completion_tokens ?? null,
    };
    let parsed: { score?: unknown; reasons?: unknown };
    try {
      parsed = JSON.parse(body.choices?.[0]?.message?.content || "");
    } catch {
      return { ran: false, score: null, accepted: false, reasons: ["Visual reviewer returned invalid JSON."], usage };
    }
    const score = typeof parsed.score === "number" ? parsed.score : null;
    const reasons = Array.isArray(parsed.reasons) ? parsed.reasons.filter((item): item is string => typeof item === "string") : [];
    const blocks = reasons.some((reason) => /product|logo|price|claim|discount/i.test(reason));
    const accepted = score !== null && score >= 6 && !blocks;
    return { ran: true, score, accepted, reasons, usage };
  };
}
