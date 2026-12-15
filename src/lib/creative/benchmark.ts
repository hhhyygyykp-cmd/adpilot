import { imageCost } from "../media/fal-models";
import { sniff } from "../media/sniff";
import type { CreativeBrief } from "../agent/brief";
import { quoteCreativeEnvelope } from "./cost";
import { canvasFor, type AdFormatName } from "./spec";

export type BenchmarkCase = {
  id: string;
  businessName: string;
  productName: string;
  language: "en" | "ar";
  format: AdFormatName;
  objective: string;
  headline: string;
  cta: string;
  brief: CreativeBrief;
  referencePath: string;
};

export type BenchmarkPlan = {
  valid: boolean;
  errors: string[];
  liveAllowed: boolean;
  blockReason: string | null;
  maxUsd: number;
  estimatedUsd: number;
  measuredUsd: null;
  lines: Array<{ id: string; label: string; usd: number; measured: false }>;
  cases: BenchmarkCase[];
};

const FORMATS = new Set<AdFormatName>(["feed", "square", "story"]);

export function planBenchmark(input: {
  cases: BenchmarkCase[];
  files: Record<string, Buffer | undefined>;
  authorized: boolean;
  openaiKeyPresent: boolean;
  falKeyPresent: boolean;
  maxUsd: number;
  directorCeilingUsd: number | null;
  reviewCeilingUsd: number | null;
  retries: number;
}): BenchmarkPlan {
  const errors: string[] = [];
  const retries = Number.isInteger(input.retries) && input.retries >= 0 && input.retries <= 1 ? input.retries : null;
  if (retries === null) errors.push("Retries must be 0 or 1.");
  if (!Number.isFinite(input.maxUsd) || input.maxUsd <= 0 || input.maxUsd > 2) errors.push("The benchmark budget must be above 0 and at most $2.");
  if (input.cases.length === 0) errors.push("The benchmark has no cases.");
  const attempts = 1 + (retries ?? 0);
  const lines: BenchmarkPlan["lines"] = [];
  for (const item of input.cases) {
    if (!item.businessName.trim() || !item.productName.trim() || !item.objective.trim() || !item.headline.trim() || !item.cta.trim()) {
      errors.push(`${item.id} is missing business, product, objective, headline, or CTA.`);
    }
    if (!FORMATS.has(item.format)) errors.push(`${item.id} has an unsupported aspect format.`);
    if (!item.brief?.concept && !item.brief?.artDirection) errors.push(`${item.id} has no creative brief concept.`);
    const bytes = input.files[item.referencePath];
    if (!bytes) errors.push(`${item.id} reference file is missing: ${item.referencePath}`);
    else if (!sniff(bytes)?.startsWith("image/")) errors.push(`${item.id} reference is not a jpeg, png, or webp.`);
    const canvas = canvasFor(item.format);
    const legacyOnce = imageCost({ width: canvas.width, height: canvas.height }, 1);
    const engine = quoteCreativeEnvelope({
      tier: "standard",
      format: item.format,
      exactProduct: true,
      referenceCount: 1,
      retries: retries ?? 0,
    });
    lines.push({ id: item.id, label: "legacy FLUX Schnell", usd: Number((legacyOnce * attempts).toFixed(4)), measured: false });
    lines.push({ id: item.id, label: "creative engine scene", usd: engine.totalUsd, measured: false });
    lines.push({ id: item.id, label: "creative director ceiling", usd: input.directorCeilingUsd === null ? 0 : Number((input.directorCeilingUsd * attempts).toFixed(4)), measured: false });
    lines.push({ id: item.id, label: "visual review ceiling", usd: input.reviewCeilingUsd === null ? 0 : Number((input.reviewCeilingUsd * attempts).toFixed(4)), measured: false });
  }
  if (input.directorCeilingUsd === null || input.reviewCeilingUsd === null || input.directorCeilingUsd <= 0 || input.reviewCeilingUsd <= 0) {
    errors.push("Director and visual-review ceilings must be set before a live run. They are authorization caps, not a measured vendor price.");
  }
  const estimatedUsd = Number(lines.reduce((sum, line) => sum + line.usd, 0).toFixed(4));
  if (errors.length === 0 && estimatedUsd > input.maxUsd) errors.push(`Estimated maximum $${estimatedUsd.toFixed(3)} exceeds the budget $${input.maxUsd.toFixed(3)}.`);
  let blockReason: string | null = null;
  if (!input.authorized) blockReason = "ADPILOT_ALLOW_PAID_IMAGE is not set.";
  else if (!input.openaiKeyPresent) blockReason = "OPENAI_API_KEY is not set.";
  else if (!input.falKeyPresent) blockReason = "FAL_KEY is not set.";
  return {
    valid: errors.length === 0,
    errors,
    liveAllowed: errors.length === 0 && blockReason === null,
    blockReason,
    maxUsd: input.maxUsd,
    estimatedUsd,
    measuredUsd: null,
    lines,
    cases: input.cases,
  };
}

export type ComparedImage = {
  id: string;
  pipeline: "legacy" | "engine";
  modelId: string;
  width: number;
  height: number;
  milliseconds: number;
  measuredUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  error: string | null;
};

export async function runControlledComparison(input: {
  plan: BenchmarkPlan;
  files: Record<string, Buffer | undefined>;
  produce: (item: BenchmarkCase, pipeline: "legacy" | "engine", reference: Buffer) => Promise<ComparedImage>;
}): Promise<{ images: ComparedImage[]; measuredUsd: number; stopped: string | null }> {
  if (!input.plan.liveAllowed) {
    return { images: [], measuredUsd: 0, stopped: input.plan.blockReason ?? input.plan.errors[0] ?? "Benchmark is not allowed to call a provider." };
  }
  const images: ComparedImage[] = [];
  let measured = 0;
  for (const item of input.plan.cases) {
    const reference = input.files[item.referencePath];
    const caseEstimate = input.plan.lines.filter((line) => line.id === item.id).reduce((sum, line) => sum + line.usd, 0);
    if (!reference) return { images, measuredUsd: measured, stopped: `${item.id} lost its reference file.` };
    for (const pipeline of ["legacy", "engine"] as const) {
      if (measured + caseEstimate / 2 > input.plan.maxUsd + 0.0001) {
        return { images, measuredUsd: Number(measured.toFixed(4)), stopped: "The next generation would exceed the benchmark budget." };
      }
      const image = await input.produce(item, pipeline, reference);
      images.push(image);
      measured += image.measuredUsd ?? caseEstimate / 2;
      if (image.error) return { images, measuredUsd: Number(measured.toFixed(4)), stopped: image.error };
    }
  }
  return { images, measuredUsd: Number(measured.toFixed(4)), stopped: null };
}
