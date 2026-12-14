import type { Campaign, MediaQuote } from "../types";
import { creativeEngineEnabled, creativeTier } from "../creative/flag";
import { referenceImageQuote, textImageQuote } from "../creative/reference-image";
import { quoteCreativeEnvelope } from "../creative/cost";
import {
  FAL_IMAGE_MODEL,
  FAL_VIDEO_MODEL,
  KLING_USD_PER_SECOND,
  imageCost,
} from "./fal-models";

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
  referenceCount?: number;
  hasSavedVideo?: boolean;
  brief?: import("../agent/brief").CreativeBrief | null;
}): MediaQuote {
  const wantsVideo = campaignWantsVideo(input.campaign);
  const wantsStill = campaignWantsStill(input.campaign);
  const paidImageCount = input.campaign.paidImageCount ?? 0;
  const paidVideoCount = input.campaign.paidVideoCount ?? 0;
  const stillRemaining = Math.max(0, PAID_IMAGE_LIMIT - paidImageCount);
  const videoRemaining = Math.max(0, PAID_VIDEO_LIMIT - paidVideoCount);
  const creative = creativeEngineEnabled() && wantsStill && !input.hasReferencePhoto
    ? quoteCreativeEnvelope({
        tier: creativeTier(),
        format: "feed",
        exactProduct: Boolean(input.hasReferencePhoto),
        referenceCount: input.hasReferencePhoto ? 1 : 0,
        retries: 1,
      })
    : null;
  const stillUsd = creative?.providerId === "fal-ai/flux/schnell" ? 0 : creative?.totalUsd ?? 0;
  const canRecoverVideo = wantsVideo && Boolean(input.hasSavedVideo) && !input.hasReferencePhoto;
  const videoUsd = wantsVideo && !input.hasReferencePhoto && !canRecoverVideo ? FAL_VIDEO_USD_PER_SEC * FAL_VIDEO_SECONDS : 0;
  const chargesStill = stillUsd > 0 && !creative?.blocked && paidImageCount === 0 && stillRemaining > 0;
  const chargesVideo = wantsVideo && !canRecoverVideo && videoRemaining > 0;
  const due = (chargesStill ? stillUsd : 0) + (chargesVideo ? videoUsd : 0);
  const referenceEdit = wantsStill && input.hasReferencePhoto ? referenceImageQuote(process.env, input.referenceCount ?? 1) : null;
  const textImage = wantsStill && !input.hasReferencePhoto ? textImageQuote(input.brief ?? null) : null;
  const assistantImages = process.env.ADPILOT_SUNBURST_TEXT_IMAGES === "1" || process.env.ADPILOT_REFERENCE_IMAGE_EDITS === "1";
  const imageQuote = input.hasReferencePhoto ? referenceEdit : textImage;
  const imageBlocker = !assistantImages ? null : !wantsStill ? "video_only" as const
    : imageQuote ? (imageQuote.available ? null : "provider_unavailable" as const)
    : input.hasReferencePhoto || process.env.ADPILOT_SUNBURST_TEXT_IMAGES !== "1" ? "provider_unavailable" as const : "needs_subject" as const;
  return {
    ...(textImage ? { textImage } : {}),
    ...(imageBlocker ? { imageBlocker } : {}),
    ...(referenceEdit ? { referenceEdit: { model: referenceEdit.model, label: referenceEdit.label, usd: referenceEdit.usd, available: referenceEdit.available } } : {}),
    keyConfigured: input.keyConfigured,
    waitingForKey: !input.keyConfigured,
    wantsVideo,
    chargesStill,
    chargesVideo,
    canRecoverVideo,
    still: {
      provider: "fal",
      model: creative?.providerId ?? FAL_STILL_MODEL,
      label: creative ? "Creative engine" : input.hasReferencePhoto ? "Your photograph" : "Commercial image generation unavailable",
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
