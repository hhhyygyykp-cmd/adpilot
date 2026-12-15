import type { CreativeBrief } from "../agent/brief";
import { quoteCreativeEnvelope } from "./cost";
import { directCreative } from "./director";
import { renderProduction } from "./layout";
import { reviewCreative } from "./quality";
import { selectImageProvider, type QualityTier } from "./providers";
import type { CreativeProductionSpec } from "./spec";
import { canvasFor } from "./spec";

export type SceneCall = {
  modelId: string;
  prompt: string;
  imageSize: { width: number; height: number } | string;
  imageUrls: string[];
  costUsd: number;
};

export type CreativeRun = {
  status: "ready" | "review_required" | "not_started" | "failed";
  note: string;
  buffer: Buffer | null;
  spec: CreativeProductionSpec | null;
  providerId: string | null;
  requests: SceneCall[];
  spentUsd: number;
  authorizedUsd: number;
  attempts: number;
};

export async function runCreativeProduction(input: {
  brief: CreativeBrief;
  evidence: string;
  businessName: string;
  productName: string;
  tier: QualityTier;
  products: Buffer[];
  productDataUris: string[];
  logo: Buffer | null;
  accent: string;
  authorizedUsd: number;
  retries: number;
  scene: (call: SceneCall) => Promise<Buffer>;
  model?: (instructions: string, payload: unknown) => Promise<unknown>;
  paperScene?: Buffer;
}): Promise<CreativeRun> {
  const directed = await directCreative(input);
  if (!directed.ok) {
    return { status: "review_required", note: directed.error, buffer: null, spec: null, providerId: null, requests: [], spentUsd: 0, authorizedUsd: input.authorizedUsd, attempts: 0 };
  }
  const spec = directed.spec;
  const canvas = canvasFor(spec.format);
  const exact = spec.productPreservation === "exact";
  const quote = quoteCreativeEnvelope({
    tier: input.tier,
    format: spec.format,
    exactProduct: exact,
    referenceCount: input.products.length,
    retries: input.retries,
  });
  if (quote.blocked || quote.totalUsd > input.authorizedUsd + 0.0001) {
    return {
      status: "not_started",
      note: quote.blocked ?? `This production costs up to $${quote.totalUsd.toFixed(3)}. The confirmed quote is $${input.authorizedUsd.toFixed(3)}. No image was requested.`,
      buffer: null,
      spec,
      providerId: quote.providerId,
      requests: [],
      spentUsd: 0,
      authorizedUsd: input.authorizedUsd,
      attempts: 0,
    };
  }
  if (exact && input.products.length === 0) {
    return { status: "review_required", note: "Exact product fidelity was requested, but no authorized product photograph was loaded.", buffer: null, spec, providerId: null, requests: [], spentUsd: 0, authorizedUsd: input.authorizedUsd, attempts: 0 };
  }
  const choice = selectImageProvider({ tier: input.tier, aspect: canvas.aspectRatio, referenceCount: input.products.length, exactProduct: exact });
  if (!choice.provider || !choice.request) {
    return { status: "not_started", note: choice.reason, buffer: null, spec, providerId: null, requests: [], spentUsd: 0, authorizedUsd: input.authorizedUsd, attempts: 0 };
  }
  const attemptsAllowed = 1 + Math.max(0, input.retries);
  const requests: SceneCall[] = [];
  let spent = 0;
  let lastNote = "Quality review did not accept the advertisement.";
  for (let attempt = 1; attempt <= attemptsAllowed; attempt += 1) {
    const once = quote.totalUsd / attemptsAllowed;
    if (spent + once > input.authorizedUsd + 0.0001) {
      lastNote = "The next generation would exceed the authorized cost. No further image was requested.";
      break;
    }
    const imageSize = choice.request.image_size ?? { width: canvas.width, height: canvas.height };
    const sendReferences = !exact && choice.provider.capabilities.some((item) => item === "multi_reference" || item === "reference_edit" || item === "image_to_image");
    const call: SceneCall = {
      modelId: choice.provider.id,
      prompt: spec.generationPrompt,
      imageSize: imageSize as SceneCall["imageSize"],
      imageUrls: sendReferences ? input.productDataUris : [],
      costUsd: once,
    };
    requests.push(call);
    let scene: Buffer;
    try {
      scene = input.paperScene && input.tier === "draft" ? input.paperScene : await input.scene(call);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Image provider failed";
      return { status: "failed", note: message, buffer: null, spec, providerId: choice.provider.id, requests, spentUsd: spent, authorizedUsd: input.authorizedUsd, attempts: attempt - 1 };
    }
    spent += once;
    let rendered;
    try {
      rendered = await renderProduction({ spec, scene, products: input.products, logo: input.logo, accent: input.accent });
    } catch (error) {
      lastNote = error instanceof Error ? error.message : "The layout could not be rendered.";
      continue;
    }
    const review = reviewCreative({
      spec,
      evidence: input.evidence,
      width: rendered.width,
      height: rendered.height,
      productPixelsPreserved: exact ? rendered.productPixelsPreserved : true,
      logoPresent: spec.logoAssetId ? rendered.logoPresent : true,
      providerId: choice.provider.id,
      tier: input.tier,
    });
    if (review.accepted) {
      return {
        status: "ready",
        note: `${choice.reason} Quality checks passed. Aesthetic review was not run.`,
        buffer: rendered.buffer,
        spec,
        providerId: choice.provider.id,
        requests,
        spentUsd: Number(spent.toFixed(4)),
        authorizedUsd: input.authorizedUsd,
        attempts: attempt,
      };
    }
    lastNote = review.hardFailures.join(" ");
  }
  return {
    status: "review_required",
    note: `${lastNote} This is not a finished professional advertisement.`,
    buffer: null,
    spec,
    providerId: choice.provider.id,
    requests,
    spentUsd: Number(spent.toFixed(4)),
    authorizedUsd: input.authorizedUsd,
    attempts: requests.length,
  };
}
