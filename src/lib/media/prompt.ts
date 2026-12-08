import { photographBrief } from "../agent/strategies";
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

function buildPrompt(campaign: Campaign, business: Business, visualStyle: string, shot: string): string {
  const brief = campaign.originalPrompt.match(/^Ad brief:\s*(.+)$/im)?.[1] ?? campaign.originalPrompt.split("\n")[0];
  const subject = campaign.productName?.trim() || business.name;
  return [
    `Advertised subject: ${subject.slice(0, 100)}. Follow the customer's creative brief: ${brief.slice(0, 250)}.`,
    shot,
    "Leave ad copy for post-production. Avoid invented labels, extra products and watermarks.",
    visualStyle.slice(0, 170),
    photographBrief(campaign, business),
  ].filter(Boolean).join(" ").slice(0, 1200).trimEnd();
}
