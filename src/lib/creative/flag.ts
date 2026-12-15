import type { QualityTier } from "./providers";

export function creativeEngineEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ADPILOT_CREATIVE_ENGINE === "1";
}

export function creativeTier(env: NodeJS.ProcessEnv = process.env): QualityTier {
  if (env.ADPILOT_CREATIVE_TIER === "draft") return "draft";
  if (env.ADPILOT_CREATIVE_TIER === "premium") return "premium";
  return "standard";
}

/** The brief compiler runs only when this is set to "brief". Anything else asks the model. */
export function creativeDirectorMode(env: NodeJS.ProcessEnv = process.env): "model" | "brief" {
  return env.ADPILOT_CREATIVE_DIRECTOR === "brief" ? "brief" : "model";
}

export function visualReviewEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ADPILOT_ALLOW_VISUAL_REVIEW === "1";
}
