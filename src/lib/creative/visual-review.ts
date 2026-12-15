import sharp from "sharp";
import { DEFAULT_CREATIVE_TEXT_MODEL } from "../agent/runtime";
import { chatCompletionBody, DIRECTOR_MAX_OUTPUT_TOKENS } from "./model-request";
import type { CreativeProductionSpec } from "./spec";

export type VisualScores = {
  artDirection: number | null;
  composition: number | null;
  lighting: number | null;
  typography: number | null;
  brand: number | null;
  productPresentation: number | null;
  effectiveness: number | null;
  overall: number | null;
};

export type AestheticReview = {
  ran: boolean;
  score: number | null;
  scores: VisualScores | null;
  flaws: string[];
  accepted: boolean;
  reasons: string[];
  usage: { inputTokens: number | null; outputTokens: number | null };
};

const EMPTY_SCORES: VisualScores = {
  artDirection: null,
  composition: null,
  lighting: null,
  typography: null,
  brand: null,
  productPresentation: null,
  effectiveness: null,
  overall: null,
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
}, tier?: "draft" | "standard" | "premium"): (buffer: Buffer, spec: CreativeProductionSpec, reviewTier?: "draft" | "standard" | "premium") => Promise<AestheticReview> {
  const model = options.model?.trim() || DEFAULT_CREATIVE_TEXT_MODEL;
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (buffer, spec, reviewTier) => {
    const required = (reviewTier ?? tier ?? "standard") === "premium" ? 7 : 6;
    if (!options.apiKey.trim()) {
      return { ran: false, score: null, scores: EMPTY_SCORES, flaws: ["Visual reviewer model is not configured."], accepted: false, reasons: ["Visual reviewer model is not configured."], usage: { inputTokens: null, outputTokens: null } };
    }
    const response = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: {
        authorization: `Bearer ${options.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(chatCompletionBody({
        model,
        temperature: 0,
        maxCompletionTokens: DIRECTOR_MAX_OUTPUT_TOKENS,
        messages: [
          {
            role: "system",
            content: "You review one advertisement image. Scores are not allowed to excuse a wrong product, a redrawn logo, a wrong price, or an unsupported claim. Return JSON with numeric scores from 0 to 10 for artDirection, composition, lighting, typography, brand, productPresentation, effectiveness, and overall. flaws must be an array of specific problems, not a single number.",
          },
          {
            role: "user",
            content: [
              { type: "text", text: JSON.stringify({ headline: spec.headline, cta: spec.cta, concept: spec.concept, heroSubject: spec.heroSubject }) },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${buffer.toString("base64")}` } },
            ],
          },
        ],
      })),
    });
    if (!response.ok) {
      return { ran: false, score: null, scores: EMPTY_SCORES, flaws: ["Visual reviewer request failed."], accepted: false, reasons: ["Visual reviewer request failed."], usage: { inputTokens: null, outputTokens: null } };
    }
    const body = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const usage = {
      inputTokens: body.usage?.prompt_tokens ?? null,
      outputTokens: body.usage?.completion_tokens ?? null,
    };
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(body.choices?.[0]?.message?.content || "");
    } catch {
      return { ran: false, score: null, scores: EMPTY_SCORES, flaws: ["Visual reviewer returned invalid JSON."], accepted: false, reasons: ["Visual reviewer returned invalid JSON."], usage };
    }
    const scoreOf = (key: keyof VisualScores) => typeof parsed[key] === "number" ? parsed[key] as number : null;
    const scores: VisualScores = {
      artDirection: scoreOf("artDirection"),
      composition: scoreOf("composition"),
      lighting: scoreOf("lighting"),
      typography: scoreOf("typography"),
      brand: scoreOf("brand"),
      productPresentation: scoreOf("productPresentation"),
      effectiveness: scoreOf("effectiveness"),
      overall: scoreOf("overall") ?? (typeof parsed.score === "number" ? parsed.score : null),
    };
    const flawSource = Array.isArray(parsed.flaws) ? parsed.flaws : Array.isArray(parsed.reasons) ? parsed.reasons : [];
    const flaws = flawSource.filter((item): item is string => typeof item === "string");
    const blocks = flaws.some((reason) => /product|logo|price|claim|discount/i.test(reason));
    const complete = Object.values(scores).every((value) => typeof value === "number");
    const accepted = complete && (scores.overall ?? 0) >= required && !blocks;
    return { ran: true, score: scores.overall, scores, flaws, accepted, reasons: flaws, usage };
  };
}
