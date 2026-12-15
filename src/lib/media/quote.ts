import type { Campaign, MediaQuote } from "../types";
import { creativeEngineEnabled, creativeTier } from "../creative/flag";
import { quoteCreativeEnvelope } from "../creative/cost";
import {
  FAL_IMAGE_MODEL,
  FAL_VIDEO_MODEL,
  KLING_USD_PER_SECOND,
  imageCost,
} from "./fal-models";
import { imagePanels } from "./image-layout";

export { falKeyConfigured } from "./fal-key";

export const FAL_STILL_MODEL = FAL_IMAGE_MODEL;
export const FAL_VIDEO_MODEL_ID = FAL_VIDEO_MODEL;
export const FAL_STILL_USD = imageCost("square_hd", 1);
export const FAL_PANEL_USD = 0.003;
export const FAL_VIDEO_USD_PER_SEC = KLING_USD_PER_SECOND;
export const FAL_VIDEO_SECONDS = 5;
export const PAID_IMAGE_LIMIT = 3;
export const PAID_VIDEO_LIMIT = 2;

export function campaignWantsVideo(campaign: Pick<Campaign, "formatPreference" | "conceptSet">): boolean {
  if (campaign.formatPreference === "video" || campaign.formatPreference === "both") return true;
  const selected = campaign.conceptSet?.concepts.find((item) => item.id === campaign.conceptSet?.selectedId);
  return selected?.recommendedFormat === "video";
}

/** An explicit video brief is a Reel only. Image and both still include a still. */
export function campaignWantsStill(campaign: Pick<Campaign, "formatPreference">): boolean {
  return campaign.formatPreference !== "video";
}

export function buildMediaQuote(input: {
  campaign: Pick<Campaign, "formatPreference" | "conceptSet" | "paidImageCount" | "paidVideoCount"> & Partial<Pick<Campaign, "originalPrompt">>;
  keyConfigured: boolean;
  hasReferencePhoto?: boolean;
  hasSavedVideo?: boolean;
}): MediaQuote {
  const wantsVideo = campaignWantsVideo(input.campaign);
  const wantsStill = campaignWantsStill(input.campaign);
  const paidImageCount = input.campaign.paidImageCount ?? 0;
  const paidVideoCount = input.campaign.paidVideoCount ?? 0;
  const stillRemaining = Math.max(0, PAID_IMAGE_LIMIT - paidImageCount);
  const videoRemaining = Math.max(0, PAID_VIDEO_LIMIT - paidVideoCount);
  const panels = wantsStill && !input.hasReferencePhoto && imagePanels(input.campaign.originalPrompt ?? "");
  const creative = creativeEngineEnabled() && wantsStill
    ? quoteCreativeEnvelope({
        tier: creativeTier(),
        format: "feed",
        exactProduct: Boolean(input.hasReferencePhoto),
        referenceCount: input.hasReferencePhoto ? 1 : 0,
        retries: 1,
      })
    : null;
  const stillUsd = creative
    ? creative.totalUsd
    : wantsStill && !input.hasReferencePhoto ? panels ? FAL_PANEL_USD * panels.length : FAL_STILL_USD : 0;
  const canRecoverVideo = wantsVideo && Boolean(input.hasSavedVideo) && !input.hasReferencePhoto;
  const videoUsd = wantsVideo && !input.hasReferencePhoto && !canRecoverVideo ? FAL_VIDEO_USD_PER_SEC * FAL_VIDEO_SECONDS : 0;
  const chargesStill = wantsStill && paidImageCount === 0 && stillRemaining > 0;
  const chargesVideo = wantsVideo && !canRecoverVideo && videoRemaining > 0;
  const due = (chargesStill ? stillUsd : 0) + (chargesVideo ? videoUsd : 0);
  return {
    keyConfigured: input.keyConfigured,
    waitingForKey: !input.keyConfigured,
    wantsVideo,
    chargesStill,
    chargesVideo,
    canRecoverVideo,
    still: {
      provider: "fal",
      model: creative?.providerId ?? FAL_STILL_MODEL,
      label: creative ? "Creative engine" : input.hasReferencePhoto ? "Your photograph" : panels ? "Two photographs" : "FLUX.1 schnell",
      usd: stillUsd,
      remaining: stillRemaining,
      limit: PAID_IMAGE_LIMIT,
    },
    video: wantsVideo
      ? {
          provider: "fal",
          model: FAL_VIDEO_MODEL_ID,
          label: input.hasReferencePhoto ? "Edited from your photo" : canRecoverVideo ? "Saved video" : "Kling 2.5 Turbo Pro",
          usd: videoUsd,
          seconds: FAL_VIDEO_SECONDS,
          remaining: videoRemaining,
          limit: PAID_VIDEO_LIMIT,
        }
      : null,
    totalUsd: Number(due.toFixed(4)),
  };
}

export function formatUsd(value: number): string {
  return `$${value.toFixed(3)}`;
}
