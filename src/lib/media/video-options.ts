export const tiers = {
  basic: {
    label: "Basic · FFmpeg",
    durations: [5, 10],
    resolutions: ["720p", "1080p"],
    aspects: ["9:16", "16:9", "1:1"],
    audio: false,
    min: 1,
    max: 1,
  },
  economy: {
    label: "Economy · Kling 2.5 Turbo Standard",
    durations: [5, 10],
    resolutions: ["720p"],
    aspects: ["9:16", "16:9", "1:1"],
    audio: false,
    min: 1,
    max: 1,
  },
  professional: {
    label: "Professional · Kling 2.6 Pro",
    durations: [5, 10],
    resolutions: ["1080p"],
    aspects: ["9:16", "16:9", "1:1"],
    audio: true,
    min: 0,
    max: 1,
  },
  premium: {
    label: "Premium · Veo 3.1 Fast",
    durations: [8],
    resolutions: ["720p", "1080p"],
    aspects: ["9:16", "16:9"],
    audio: true,
    min: 1,
    max: 3,
  },
};
export type Tier = keyof typeof tiers;
export const uuid = (s: unknown): s is string =>
  typeof s === "string" &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
export function videoSpec(b: Record<string, unknown>) {
  if (typeof b.tier !== "string" || !Object.hasOwn(tiers, b.tier))
    throw Error("Invalid tier");
  const tier = b.tier as Tier,
    opt = tiers[tier];
  const { duration, aspect, resolution, audio, references, businessId } = b;
  if (
    !uuid(businessId) ||
    typeof duration !== "number" ||
    !opt.durations.includes(duration) ||
    typeof aspect !== "string" ||
    !opt.aspects.includes(aspect) ||
    typeof resolution !== "string" ||
    !opt.resolutions.includes(resolution) ||
    typeof audio !== "boolean" ||
    (audio && !opt.audio) ||
    !Array.isArray(references) ||
    !references.every(uuid) ||
    new Set(references.map((id) => id.toLowerCase())).size !==
      references.length ||
    references.length < opt.min ||
    references.length > opt.max
  )
    throw Error("Invalid video settings");
  const field = (key: string, max: number) => {
    const value = b[key] ?? "";
    if (
      typeof value !== "string" ||
      value.length > max ||
      /[\u0000-\u001f]/.test(value.replace(/[\n\r\t]/g, ""))
    )
      throw Error("Invalid text");
    return value.trim();
  };
  const prompt = field("prompt", 900),
    headline = field("headline", 70),
    offer = field("offer", 52),
    cta = field("cta", 44);
  if (!references.length && !prompt) throw Error("Describe the scene");
  const model =
    tier === "basic"
      ? "ffmpeg"
      : tier === "economy"
        ? "fal-ai/kling-video/v2.5-turbo/standard/image-to-video"
        : tier === "premium"
          ? "fal-ai/veo3.1/fast/reference-to-video"
          : "fal-ai/kling-video/v2.6/pro/" +
            (references.length ? "image-to-video" : "text-to-video");
  // Integer thousandths of a dollar. No voice IDs, extensions, 4K or paid retries.
  const rate =
    tier === "basic"
      ? 0
      : tier === "economy"
        ? 42
        : tier === "professional"
          ? audio
            ? 140
            : 70
          : audio
            ? 150
            : 100;
  return {
    tier,
    businessId: businessId.toLowerCase(),
    references: references.map((id) => id.toLowerCase()),
    duration,
    aspect,
    resolution,
    audio,
    prompt,
    headline,
    offer,
    cta,
    model,
    usd: (duration * rate) / 1000,
  };
}
export type VideoSpec = ReturnType<typeof videoSpec>;
export function dimensions(s: VideoSpec) {
  const short = s.resolution === "720p" ? 720 : 1080,
    long = (short * 16) / 9;
  return {
    width: s.aspect === "16:9" ? long : short,
    height: s.aspect === "9:16" ? long : short,
  };
}
export function videoInput(s: VideoSpec, images: string[]) {
  if (s.tier === "basic" || images.length !== s.references.length)
    throw Error("Missing video input");
  const prompt = [
    s.prompt ||
      "Gentle commercial camera movement with subtle studio lighting.",
    images.length
      ? "Keep the exact source crop, material, stitching, colors, packaging and existing lettering. Leave blank areas blank. Never reveal unseen surfaces, add logos, print, people or hands. Use smooth, subtle studio light movement around the still product."
      : "",
    "One continuous shot. No new text, graphics, captions, prices or watermarks. Settle on the product.",
  ].join(" ");
  if (s.tier === "premium")
    return {
      prompt,
      image_urls: images,
      aspect_ratio: s.aspect,
      resolution: s.resolution,
      duration: "8s",
      generate_audio: s.audio,
      auto_fix: false,
    };
  const base = {
    prompt,
    duration: String(s.duration),
    enable_safety_checker: true,
    negative_prompt:
      "distortion, product morphing, changed fabric, changed packaging, invented logos, emblems, watermarks, new lettering, extra labels, blur",
  };
  if (s.tier === "economy") return { ...base, image_url: images[0] };
  return {
    ...base,
    generate_audio: s.audio,
    ...(images.length
      ? { start_image_url: images[0] }
      : { aspect_ratio: s.aspect }),
  };
}
