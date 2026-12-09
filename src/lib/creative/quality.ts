import { unsupportedClaims } from "../agent/brief";
import type { CreativeProductionSpec } from "./spec";
import { canvasFor, validateLayout } from "./spec";

export type QualityReport = {
  hardFailures: string[];
  aestheticScore: number | null;
  accepted: boolean;
  reviewRequired: boolean;
};

export function reviewCreative(input: {
  spec: CreativeProductionSpec;
  evidence: string;
  width: number;
  height: number;
  productPixelsPreserved: boolean;
  logoPresent: boolean;
  providerId: string;
  tier: "draft" | "standard" | "premium";
  segmentationUsable?: boolean;
  visualFailures?: string[];
}): QualityReport {
  const hard: string[] = [];
  const canvas = canvasFor(input.spec.format);
  if (input.width !== canvas.width || input.height !== canvas.height) hard.push("Output dimensions do not match the requested format.");
  const layoutError = validateLayout(input.spec);
  if (layoutError) hard.push(layoutError);
  const claims = unsupportedClaims(`${input.spec.headline} ${input.spec.supportingCopy} ${input.spec.cta} ${input.spec.caption}`, input.evidence);
  if (claims.length) hard.push(`Unsupported claim: ${claims.join(", ")}`);
  if (input.spec.productPreservation === "exact" && !input.productPixelsPreserved) hard.push("Exact product fidelity was required and the original pixels were not used.");
  if (input.spec.logoAssetId && !input.logoPresent) hard.push("The original logo was required and was not placed.");
  if (input.tier === "premium" && input.providerId === "fal-ai/flux/schnell") hard.push("Premium output used the draft model.");
  if (input.spec.productPreservation === "exact" && input.providerId.includes("image-to-image")) hard.push("Image-to-image was used where exact product pixels were required.");
  if (input.segmentationUsable === false) hard.push("The product background could not be separated safely. The original photograph was kept.");
  for (const failure of input.visualFailures ?? []) hard.push(failure);
  return {
    hardFailures: hard,
    aestheticScore: null,
    accepted: hard.length === 0,
    reviewRequired: hard.length > 0,
  };
}
