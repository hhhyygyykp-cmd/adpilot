export type QualityTier = "draft" | "standard" | "premium";
export type ImageCapability = "text_to_image" | "image_to_image" | "reference_edit" | "multi_reference";

export type ProviderOption = {
  id: string;
  tier: QualityTier;
  capabilities: ImageCapability[];
  /** Aspect ratios named in the provider's published schema. */
  nativeAspects: string[];
  maxReferences: number;
  /** Published price. Null means the id is documented but not selected for billing. */
  publishedUsd: { unit: "megapixel_rounded_up" | "image"; amount: number } | null;
  source: string;
  selectable: boolean;
  note: string;
};

/** Identifiers and parameters below were read from fal.ai model pages on 9 Dec 2026. */
export const IMAGE_PROVIDERS: ProviderOption[] = [
  {
    id: "fal-ai/flux/schnell",
    tier: "draft",
    capabilities: ["text_to_image"],
    nativeAspects: ["square_hd", "square", "portrait_4_3", "portrait_16_9", "landscape_4_3", "landscape_16_9"],
    maxReferences: 0,
    publishedUsd: { unit: "megapixel_rounded_up", amount: 0.003 },
    source: "https://fal.ai/learn/tools/how-to-use-flux",
    selectable: true,
    note: "Explicit draft only. No reference image input in this integration.",
  },
  {
    id: "fal-ai/flux/dev",
    tier: "standard",
    capabilities: ["text_to_image"],
    nativeAspects: ["custom_width_height", "square_hd", "square", "portrait_4_3", "portrait_16_9", "landscape_4_3", "landscape_16_9"],
    maxReferences: 0,
    publishedUsd: { unit: "megapixel_rounded_up", amount: 0.025 },
    source: "https://fal.ai/models/fal-ai/flux/dev/api",
    selectable: true,
    note: "Text-to-image. Custom image_size width and height are in the published schema. Used for an empty scene, not for redrawing a product.",
  },
  {
    id: "fal-ai/flux/dev/image-to-image",
    tier: "standard",
    capabilities: ["image_to_image"],
    nativeAspects: ["square_hd", "square", "portrait_4_3", "portrait_16_9", "landscape_4_3", "landscape_16_9"],
    maxReferences: 1,
    publishedUsd: { unit: "megapixel_rounded_up", amount: 0.03 },
    source: "https://fal.ai/models/fal-ai/flux/dev/image-to-image",
    selectable: true,
    note: "Transforms the input. strength defaults toward a large change. Not used when product preservation is exact.",
  },
  {
    id: "fal-ai/flux-pro/kontext",
    tier: "premium",
    capabilities: ["reference_edit"],
    nativeAspects: ["21:9", "16:9", "4:3", "3:2", "1:1", "2:3", "3:4", "9:16", "9:21"],
    maxReferences: 1,
    publishedUsd: null,
    source: "https://fal.ai/models/fal-ai/flux-pro/kontext/api",
    selectable: false,
    note: "Verified image_url edit endpoint. 4:5 is not in its aspect list. Price was not on the page we checked, so it is not billed automatically.",
  },
  {
    id: "fal-ai/gemini-3.1-flash-image-preview/edit",
    tier: "premium",
    capabilities: ["multi_reference", "reference_edit"],
    nativeAspects: ["auto", "21:9", "16:9", "3:2", "4:3", "5:4", "1:1", "4:5", "3:4", "2:3", "9:16"],
    maxReferences: 14,
    publishedUsd: { unit: "image", amount: 0.08 },
    source: "https://fal.ai/models/fal-ai/gemini-3.1-flash-image-preview/edit",
    selectable: true,
    note: "1K image price published as $0.08. 2K is 1.5x and 4K is 2x on that page. Web search adds $0.015 and is left off. Reference output is not treated as exact product pixels.",
  },
];

export type ProviderChoice = {
  provider: ProviderOption | null;
  request: Record<string, unknown> | null;
  reason: string;
};

export function selectImageProvider(input: {
  tier: QualityTier;
  aspect: "4:5" | "1:1" | "9:16";
  referenceCount: number;
  exactProduct: boolean;
}): ProviderChoice {
  if (input.tier === "draft") {
    if (input.exactProduct) {
      return { provider: null, request: null, reason: "Draft FLUX Schnell cannot protect a real product. Choose standard or supply no exact-fidelity requirement." };
    }
    const provider = IMAGE_PROVIDERS.find((item) => item.id === "fal-ai/flux/schnell")!;
    return {
      provider,
      request: {
        modelId: provider.id,
        promptRole: "scene_only",
        image_size: input.aspect === "1:1" ? "square_hd" : input.aspect === "9:16" ? "portrait_16_9" : "portrait_4_3",
        num_images: 1,
        num_inference_steps: 4,
        output_format: "jpeg",
        enable_safety_checker: true,
        labeled: "draft",
      },
      reason: "Explicit draft tier uses FLUX Schnell text-to-image. It is not a silent fallback from premium.",
    };
  }
  if (input.exactProduct) {
    const provider = IMAGE_PROVIDERS.find((item) => item.id === "fal-ai/flux/dev")!;
    return {
      provider,
      request: {
        modelId: provider.id,
        promptRole: "empty_environment",
        image_size: imageSizeFor(input.aspect),
        num_images: 1,
        output_format: "jpeg",
        enable_safety_checker: true,
        referenceImagesSentToModel: false,
      },
      reason: "Exact product pixels stay out of the generator. FLUX dev builds only the empty scene.",
    };
  }
  if (input.tier === "premium" && input.referenceCount === 0) {
    return { provider: null, request: null, reason: "Premium editing needs a reference image. FLUX Schnell was not substituted." };
  }
  if (input.tier === "premium" && input.referenceCount > 0) {
    const provider = IMAGE_PROVIDERS.find((item) => item.id === "fal-ai/gemini-3.1-flash-image-preview/edit")!;
    return {
      provider,
      request: {
        modelId: provider.id,
        prompt: "",
        image_urls: [],
        num_images: 1,
        aspect_ratio: input.aspect,
        resolution: "1K",
        output_format: "png",
        limit_generations: true,
      },
      reason: "Premium non-exact edit uses Gemini 3.1 Flash Image on fal because it publishes image_urls and a native 4:5 aspect. Output is not accepted as exact packaging.",
    };
  }
  const provider = IMAGE_PROVIDERS.find((item) => item.id === "fal-ai/flux/dev")!;
  return {
    provider,
    request: {
      modelId: provider.id,
      promptRole: "scene_only",
      image_size: imageSizeFor(input.aspect),
      num_images: 1,
      output_format: "jpeg",
      enable_safety_checker: true,
    },
    reason: "Standard scene uses FLUX dev text-to-image at the requested canvas size.",
  };
}

export function imageSizeFor(aspect: "4:5" | "1:1" | "9:16"): { width: number; height: number } {
  if (aspect === "1:1") return { width: 1080, height: 1080 };
  if (aspect === "9:16") return { width: 1080, height: 1920 };
  return { width: 1080, height: 1350 };
}

export function roundedMegapixelCost(width: number, height: number, usdPerMegapixel: number): number {
  const megapixels = Math.max(1, Math.ceil((width * height) / 1_000_000));
  return Number((megapixels * usdPerMegapixel).toFixed(6));
}
