import type { AdFormatName } from "./spec";
import { canvasFor } from "./spec";
import { type QualityTier, roundedMegapixelCost, selectImageProvider } from "./providers";

export type CostLine = { label: string; usd: number; measured: false };

export function quoteCreativeEnvelope(input: {
  tier: QualityTier;
  format: AdFormatName;
  exactProduct: boolean;
  referenceCount: number;
  retries: number;
}): { totalUsd: number; lines: CostLine[]; providerId: string | null; blocked: string | null } {
  const canvas = canvasFor(input.format);
  const choice = selectImageProvider({
    tier: input.tier,
    aspect: canvas.aspectRatio,
    referenceCount: input.referenceCount,
    exactProduct: input.exactProduct,
  });
  if (!choice.provider || !choice.provider.publishedUsd) {
    return { totalUsd: 0, lines: [], providerId: choice.provider?.id ?? null, blocked: choice.reason };
  }
  const attempts = 1 + Math.max(0, input.retries);
  const price = choice.provider.publishedUsd;
  const once = price.unit === "image"
    ? price.amount
    : roundedMegapixelCost(canvas.width, canvas.height, price.amount);
  const lines: CostLine[] = [
    { label: "Creative direction", usd: 0, measured: false },
    { label: `${choice.provider.id} x${attempts}`, usd: Number((once * attempts).toFixed(4)), measured: false },
    { label: "Local product composite", usd: 0, measured: false },
    { label: "Background removal", usd: 0, measured: false },
    { label: "Deterministic quality review", usd: 0, measured: false },
  ];
  return {
    totalUsd: Number(lines.reduce((sum, line) => sum + line.usd, 0).toFixed(4)),
    lines,
    providerId: choice.provider.id,
    blocked: null,
  };
}
