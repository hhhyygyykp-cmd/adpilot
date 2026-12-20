import { PHOTO_ONLY, printCopy } from "./print-copy";
import { inspectLettering } from "./lettering";
import type { CreativeBrief } from "../agent/brief";
import { quoteCreativeEnvelope } from "./cost";
import { directCreative } from "./director";
import { renderProduction } from "./layout";
import { reviewCreative } from "./quality";
import { inspectRenderedAd, type AestheticReview } from "./visual-review";
import { selectImageProvider, type QualityTier } from "./providers";
import { prepareCreativeLayout } from "./layout-resolve";
import type { AdFormatName, CreativeProductionSpec } from "./spec";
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
  diagnostic?: unknown;
  imageRequested: boolean;
};

export async function runCreativeProduction(input: {
  brief: CreativeBrief;
  evidence: string;
  businessName: string;
  contactLine?: string;
  productName: string;
  tier: QualityTier;
  products: Buffer[];
  productDataUris: string[];
  logo: Buffer | null;
  accent: string;
  authorizedUsd: number;
  retries: number;
  scene: (call: SceneCall) => Promise<Buffer>;
  directorMode?: "model" | "brief";
  model?: (instructions: string, payload: unknown) => Promise<unknown>;
  visualReviewer?: (buffer: Buffer, spec: CreativeProductionSpec, tier: QualityTier) => Promise<AestheticReview>;
  logoDataUri?: string | null;
  paperScene?: Buffer;
  canvasFormat?: AdFormatName;
}): Promise<CreativeRun> {
  const directed = await directCreative(input);
  if (!directed.ok) {
    return { status: "review_required", note: directed.error, buffer: null, spec: null, providerId: null, requests: [], spentUsd: 0, authorizedUsd: input.authorizedUsd, attempts: 0, diagnostic: directed.diagnostic, imageRequested: false };
  }
  const approvedSpec = input.contactLine === undefined ? directed.spec : { ...directed.spec, cta: input.contactLine };
  const prepared = await prepareCreativeLayout(approvedSpec, { products: input.products, logo: input.logo });
  if (!prepared.ok) {
    return {
      status: "review_required",
      note: prepared.error,
      buffer: null,
      spec: directed.spec,
      providerId: null,
      requests: [],
      spentUsd: 0,
      authorizedUsd: input.authorizedUsd,
      attempts: 0,
      diagnostic: { error: prepared.error, layout: directed.spec.layout },
      imageRequested: false,
    };
  }
  const spec = prepared.spec;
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
      imageRequested: false,
    };
  }
  if (exact && input.products.length === 0) {
    return { status: "review_required", note: "Exact product fidelity was requested, but no authorized product photograph was loaded.", buffer: null, spec, providerId: null, requests: [], spentUsd: 0, authorizedUsd: input.authorizedUsd, attempts: 0, imageRequested: false };
  }
  const choice = selectImageProvider({ tier: input.tier, aspect: canvas.aspectRatio, referenceCount: input.products.length, exactProduct: exact });
  if (!choice.provider || !choice.request) {
    return { status: "not_started", note: choice.reason, buffer: null, spec, providerId: null, requests: [], spentUsd: 0, authorizedUsd: input.authorizedUsd, attempts: 0, imageRequested: false };
  }
  if (choice.provider.id === "fal-ai/flux/schnell") {
    return { status: "not_started", note: "FLUX Schnell is limited to draft previews.", buffer: null, spec, providerId: choice.provider.id, requests: [], spentUsd: 0, authorizedUsd: input.authorizedUsd, attempts: 0, imageRequested: false };
  }
  const attemptsAllowed = 1 + Math.max(0, input.retries);
  let imageRequested = false;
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
      prompt: spec.generationPrompt + "\n" + PHOTO_ONLY,
      imageSize: imageSize as SceneCall["imageSize"],
      imageUrls: sendReferences ? input.productDataUris : [],
      costUsd: once,
    };
    requests.push(call);
    let scene: Buffer;
    try {
      if (input.paperScene) scene = input.paperScene;
      else {
        imageRequested = true;
        scene = await input.scene(call);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Image provider failed";
      return { status: "failed", note: message, buffer: null, spec, providerId: choice.provider.id, requests, spentUsd: spent, authorizedUsd: input.authorizedUsd, attempts: attempt - 1, imageRequested: true };
    }
    spent += once;
    let rendered;
    try {
      const scan = await inspectLettering(scene, [spec.headline, spec.supportingCopy, spec.cta].join(" "), input.productName, sendReferences);
      const { headline, supportingCopy, cta } = printCopy(spec, scan.printed);
      rendered = await renderProduction({ spec: { ...spec, headline, supportingCopy, cta }, scene, products: sendReferences ? [] : input.products, logo: input.logo, accent: input.accent });
    } catch (error) {
      lastNote = error instanceof Error ? error.message : "The layout could not be rendered.";
      continue;
    }
    const direction = directed.source === "brief"
      ? "Direction source: brief compiler, not a model."
      : "Direction source: creative director model.";
    if (exact && !rendered.segmentationUsable) {
      return {
        status: "review_required",
        note: `${direction} ${rendered.separations.map((item) => item.reason).join(" ")} The original photograph could not be separated, so no finished advertisement was returned.`,
        buffer: null,
        spec: rendered.spec,
        providerId: choice.provider.id,
        requests,
        spentUsd: Number(spent.toFixed(4)),
        authorizedUsd: input.authorizedUsd,
        attempts: attempt,
        imageRequested,
      };
    }
    const visualFailures = await inspectRenderedAd(rendered.buffer, rendered.spec);
    const review = reviewCreative({
      spec: rendered.spec,
      evidence: [input.evidence, input.contactLine].filter(Boolean).join("\n"),
      width: rendered.width,
      height: rendered.height,
      productPixelsPreserved: exact ? rendered.productPixelsPreserved : true,
      logoPresent: rendered.spec.logoAssetId ? rendered.logoPresent : true,
      providerId: choice.provider.id,
      tier: input.tier,
      segmentationUsable: rendered.segmentationUsable,
      visualFailures,
    });
    if (review.accepted && input.tier === "premium" && !input.visualReviewer) {
      return {
        status: "review_required",
        note: `${direction} Premium output is not aesthetically approved because the visual reviewer did not run. This is not a finished professional advertisement.`,
        buffer: null,
        spec: rendered.spec,
        providerId: choice.provider.id,
        requests,
        spentUsd: Number(spent.toFixed(4)),
        authorizedUsd: input.authorizedUsd,
        attempts: attempt,
        imageRequested,
      };
    }
    if (review.accepted && input.visualReviewer) {
      const aesthetic = await input.visualReviewer(rendered.buffer, rendered.spec, input.tier);
      if (!aesthetic.accepted) {
        const flaws = aesthetic.flaws ?? aesthetic.reasons ?? [];
        lastNote = `${direction} ${flaws.join(" ") || "Visual review did not accept the advertisement."} A score cannot override a failed check.`;
        continue;
      }
      return {
        status: "ready",
        note: `${direction} ${choice.reason} Hard checks passed. Overall visual score ${aesthetic.scores?.overall ?? aesthetic.score ?? "unscored"} did not replace those checks.`,
        buffer: rendered.buffer,
        spec: rendered.spec,
        providerId: choice.provider.id,
        requests,
        spentUsd: Number(spent.toFixed(4)),
        authorizedUsd: input.authorizedUsd,
        attempts: attempt,
        imageRequested,
      };
    }
    if (review.accepted) {
      return {
        status: "ready",
        note: `${direction} ${choice.reason} Hard checks passed. This result is not aesthetically approved. The visual reviewer did not run.`,
        buffer: rendered.buffer,
        spec: rendered.spec,
        providerId: choice.provider.id,
        requests,
        spentUsd: Number(spent.toFixed(4)),
        authorizedUsd: input.authorizedUsd,
        attempts: attempt,
        imageRequested,
      };
    }
    lastNote = `${direction} ${review.hardFailures.join(" ")}`;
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
    imageRequested,
  };
}
