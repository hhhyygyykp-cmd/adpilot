import type { QualityTier } from "./providers";

export function creativeEngineEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ADPILOT_CREATIVE_ENGINE === "1";
}

export function creativeTier(env: NodeJS.ProcessEnv = process.env): QualityTier {
  if (env.ADPILOT_CREATIVE_TIER === "draft") return "draft";
  if (env.ADPILOT_CREATIVE_TIER === "premium") return "premium";
  return "standard";
}
