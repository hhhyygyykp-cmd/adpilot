import { photographBrief, promotedService } from "../agent/strategies";
import type { Business, Campaign } from "../types";

export function buildImagePrompt(campaign: Campaign, business: Business, visualStyle = ""): string {
  return buildPrompt(campaign, business, visualStyle, [
    "Single commercial photograph composed for a vertical 4:5 crop. Keep the hero and its recognizable detail clear of the edges.",
    "Leave the lower part of the frame quiet and keep the main subject between the upper and middle thirds.",
  ].join(" "));
}

export function buildVideoPrompt(campaign: Campaign, business: Business, visualStyle = ""): string {
  return buildPrompt(campaign, business, visualStyle, [
    "Five-second vertical 9:16 commercial. Show the hero in the first frame, above the lower third.",
    "Stage one clear, physically plausible action and settle on a stable product shot. Keep product shape and lighting consistent across frames. Avoid morphing and jump cuts.",
  ].join(" "));
}

export function buildPanelPrompt(scene: string, visualStyle: string, panel: 1 | 2): string {
  return [
    `Photograph ${panel}: Create ONE standalone editorial advertising photograph of ${scene}.`,
    "Art direct a purposeful portrait composition with directional light, natural material detail, strong color contrast, and a quiet background. Keep the main subject fully visible. Leave all branding and typography to the layout editor. Avoid invented labels, trademarks, watermarks, other products, and collage panels.",
    visualStyle.slice(0, 170),
  ].filter(Boolean).join(" ");
}

function buildPrompt(campaign: Campaign, business: Business, visualStyle: string, shot: string): string {
  const brief = (campaign.originalPrompt.match(/^Ad brief:[ \t]*(.+)$/im)?.[1] ?? campaign.originalPrompt)
    .replace(/\s+/g, " ").trim();
  const subject = campaign.productName?.trim() || business.name;
  const productDetails = campaign.originalPrompt.match(/^Product details:[ \t]*(.+)$/im)?.[1]?.trim();
  const isService = promotedService(campaign.productName, business);
  const direction = isService
    ? "Show the service experience in a believable setting. Give the viewer one recognizable moment or detail of the service. Avoid turning the business name into a product or inventing branded packaging or signage."
    : photographBrief(campaign, business);
  return [
    `Advertised subject: ${subject.slice(0, 100)}. Follow the customer's creative brief: ${brief.slice(0, 400)}.`,
    productDetails ? `Product details supplied by the customer: ${productDetails.slice(0, 200)}.` : "",
    shot,
    "Carry the exact specified variant, form, color, material and silhouette into the shot. Make the distinguishing detail readable. Keep one hero subject. Leave copy to the layout; avoid extra products, fictional labels or logos, and watermarks.",
    direction,
    visualStyle.slice(0, 170),
  ].filter(Boolean).join(" ").slice(0, 1550).trimEnd();
}
