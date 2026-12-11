import { createHash } from "node:crypto";
import sharp from "sharp";
import { imageCost } from "../media/fal-models";
import { sniff } from "../media/sniff";
import type { CreativeBrief } from "../agent/brief";
import { SpendingLedger } from "./benchmark-ledger";
import { quoteCreativeEnvelope } from "./cost";
import { canvasFor, type AdFormatName } from "./spec";
import type { QualityTier } from "./providers";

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
  audience?: string;
  verifiedFacts?: string[];
  brandColors?: { primary?: string; accent?: string };
  logoPath?: string | null;
  tier?: QualityTier;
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
  if (input.cases.length > 2) errors.push("A first live run is limited to two cases.");
  const attempts = 1 + (retries ?? 0);
  const lines: BenchmarkPlan["lines"] = [];
  for (const item of input.cases) {
    if (!item.businessName.trim() || !item.productName.trim() || !item.objective.trim() || !item.headline.trim() || !item.cta.trim()) {
      errors.push(`${item.id} is missing business, product, objective, headline, or CTA.`);
    }
    if ([item.businessName, item.productName, item.headline, item.cta, item.objective].some((value) => value.startsWith("REPLACE_WITH"))) {
      errors.push(`${item.id} still has placeholder copy. Supply the operator's verified text.`);
    }
    if (!FORMATS.has(item.format)) errors.push(`${item.id} has an unsupported aspect format.`);
    if (!item.brief?.concept && !item.brief?.artDirection) errors.push(`${item.id} has no creative brief concept.`);
    const bytes = input.files[item.referencePath];
    if (!bytes) errors.push(`${item.id} reference file is missing: ${item.referencePath}`);
    else if (!sniff(bytes)?.startsWith("image/")) errors.push(`${item.id} reference is not a jpeg, png, or webp.`);
    if (item.logoPath) {
      const logo = input.files[item.logoPath];
      if (!logo) errors.push(`${item.id} logo file is missing: ${item.logoPath}`);
      else if (!sniff(logo)?.startsWith("image/")) errors.push(`${item.id} logo is not a jpeg, png, or webp.`);
    }
    for (const color of [item.brandColors?.primary, item.brandColors?.accent]) {
      if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) errors.push(`${item.id} has a brand color that is not #rrggbb.`);
    }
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
  providerCalled?: boolean;
  imageRequested?: boolean;
};

export async function inspectBenchmarkImage(buffer: Buffer): Promise<{ width: number; height: number; mime: string; bytes: number; sha256: string }> {
  if (!buffer?.length) throw new Error("The image buffer is empty.");
  const mime = sniff(buffer);
  if (!mime?.startsWith("image/")) throw new Error("The output is not a jpeg, png, or webp image.");
  const meta = await sharp(buffer).metadata();
  if (!meta.width || !meta.height) throw new Error("The image has no dimensions.");
  return {
    width: meta.width,
    height: meta.height,
    mime,
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
  };
}

export async function runControlledComparison(input: {
  plan: BenchmarkPlan;
  files: Record<string, Buffer | undefined>;
  ledger?: SpendingLedger;
  produce: (item: BenchmarkCase, pipeline: "legacy" | "engine", reference: Buffer) => Promise<ComparedImage>;
}): Promise<{ images: ComparedImage[]; measuredUsd: number; chargedUsd: number; stopped: string | null; ledger: ReturnType<SpendingLedger["summary"]> }> {
  const ledger = input.ledger ?? new SpendingLedger(input.plan.maxUsd);
  if (!input.plan.liveAllowed) {
    return { images: [], measuredUsd: 0, chargedUsd: 0, stopped: input.plan.blockReason ?? input.plan.errors[0] ?? "Benchmark is not allowed to call a provider.", ledger: ledger.summary() };
  }
  const images: ComparedImage[] = [];
  for (const item of input.plan.cases) {
    const reference = input.files[item.referencePath];
    if (!reference) {
      const summary = ledger.summary();
      return { images, measuredUsd: summary.measuredUsd, chargedUsd: summary.heldUsd, stopped: `${item.id} lost its reference file.`, ledger: summary };
    }
    for (const pipeline of ["legacy", "engine"] as const) {
      const labels = pipeline === "legacy"
        ? ["legacy FLUX Schnell"]
        : ["creative engine scene", "creative director ceiling", "visual review ceiling"];
      const reservationIds: string[] = [];
      let blocked: string | null = null;
      for (const label of labels) {
        const line = input.plan.lines.find((entry) => entry.id === item.id && entry.label === label);
        if (!line || line.usd <= 0) {
          blocked = `${item.id} has no positive ceiling for ${label}.`;
          break;
        }
        const reserved = ledger.reserve({ id: item.id, label, maximumUsd: line.usd });
        if (!reserved.ok) {
          blocked = reserved.error;
          break;
        }
        reservationIds.push(reserved.reservationId);
      }
      if (blocked) {
        for (const reservationId of reservationIds) ledger.release(reservationId, "Released because a later reservation did not fit.");
        const summary = ledger.summary();
        return { images, measuredUsd: summary.measuredUsd, chargedUsd: summary.heldUsd, stopped: blocked, ledger: summary };
      }
      const image = await input.produce(item, pipeline, reference);
      if (!image.error && image.providerCalled === false) {
        for (const reservationId of reservationIds) ledger.release(reservationId, "Reused a verified local file. No provider call was made.");
      } else if (image.error && image.imageRequested === false) {
        labels.forEach((label, index) => {
          const reservationId = reservationIds[index];
          if (!reservationId) return;
          if (/director/i.test(label)) {
            ledger.reconcile(reservationId, {
              measuredUsd: null,
              inputTokens: image.inputTokens,
              outputTokens: image.outputTokens,
              note: `${image.error} The image provider was not called.`,
            });
          } else {
            ledger.release(reservationId, "No image was requested. This line was not sent to a provider.");
          }
        });
      } else if (image.error) {
        for (const reservationId of reservationIds) {
          ledger.reconcile(reservationId, {
            measuredUsd: null,
            note: `${image.error} Reservation kept because it is not confirmed that the provider did not charge.`,
          });
        }
      } else {
        ledger.reconcile(reservationIds[0], {
          measuredUsd: image.measuredUsd,
          inputTokens: null,
          outputTokens: null,
          note: image.measuredUsd === null ? "No provider dollar amount was returned. The reservation is a ceiling, not an invoice." : "Provider-reported cost.",
        });
        for (const reservationId of reservationIds.slice(1)) {
          ledger.reconcile(reservationId, {
            measuredUsd: null,
            inputTokens: image.inputTokens,
            outputTokens: image.outputTokens,
            note: "Token counts are recorded. No dollar price was returned, so the ceiling stays reserved and is not an invoice.",
          });
        }
      }
      images.push(image);
    }
  }
  const summary = ledger.summary();
  const failed = images.find((image) => image.error);
  return { images, measuredUsd: summary.measuredUsd, chargedUsd: summary.heldUsd, stopped: failed?.error ?? null, ledger: summary };
}
