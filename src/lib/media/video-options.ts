export const tiers = {
  basic: {
    label: "Basic · FFmpeg",
    durations: [5, 10, 15, 30],
    resolutions: ["720p", "1080p"],
    aspects: ["9:16", "16:9", "1:1"],
    audio: false,
    min: 1,
    max: 3,
  },
  economy: {
    label: "Economy · Kling 2.5 Turbo",
    durations: [5, 10],
    resolutions: ["720p"],
    aspects: ["9:16", "16:9", "1:1"],
    audio: false,
    min: 0,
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
    min: 0,
    max: 3,
  },
};
export const directions = {
  luxury: "Luxury: amber rim light, sculpted reflections, velvet shadows, slow orbit and a luminous reveal.",
  lifestyle: "Lifestyle: natural window light, flowing fabric, lived-in surroundings, energetic match cuts.",
  business: "Business: precise tracking, architectural depth, cool daylight, clear problem-to-result movement.",
};
export type StudioStyle = keyof typeof directions;
export function chooseStyle(brief: string): StudioStyle {
  const text = brief.normalize("NFKC").replace(/[\u064b-\u065f\u0640]/g, "");
  if (/perfume|\boud\b|fragrance|jewel|watch\b|luxury|cosmetic|عطر|عطور|مجوهر|ساعة|ساعات|بخور|عود فاخر|فخام/i.test(text)) return "luxury";
  if (/\b(apps?|software|saas|agency|office|platform|service[s]?|business|consulting|adpilot|real estate)\b|تطبيق|وكالة|خدمة|خدمات|شركة|عقار|منصة|برنامج|استشار/i.test(text)) return "business";
  return "lifestyle";
}

export type Tier = keyof typeof tiers;
export const uuid = (s: unknown): s is string =>
  typeof s === "string" &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
// Check explicit intent at the HTTP boundary only. Previously approved jobs
// retain their original spec when the worker resumes them.
export function requestedVideoSpec(b: Record<string, unknown>, drafting = false) {
  const spec = videoSpec({ ...b, references: b.references === undefined ? [] : b.references }, drafting);
  const mode = b.inputMode ?? (spec.tier === "basic" ? "images" : "text");
  if (mode !== (spec.baseTake ? "footage" : spec.references.length ? "images" : "text"))
    throw Error("Choose video input again");
  return spec;
}

export function videoSpec(b: Record<string, unknown>, drafting = false) {
  if (typeof b.tier !== "string" || !Object.hasOwn(tiers, b.tier))
    throw Error("Invalid tier");
  const tier = b.tier as Tier,
    opt = tiers[tier];
  const directed = b.directed ?? (tier==="basic"&&Array.isArray(b.references)&&b.references.length>1&&!!b.style), soundtrack = b.soundtrack ?? false, clips = b.clips ?? [], language = b.language ?? "en";
  if ((directed && !b.style) || typeof directed !== "boolean" || typeof soundtrack !== "boolean" || !["ar","en"].includes(String(language)) || typeof language !== "string" || !Array.isArray(clips) || !clips.every(uuid) || clips.length>2 || new Set(clips.map(id=>id.toLowerCase())).size!==clips.length || (!directed && (soundtrack || clips.length || (tier==="basic" && Array.isArray(b.references) && b.references.length>1)))) throw Error("Invalid edit settings");
  const { duration, aspect, resolution, audio, references, businessId } = b;
  const baseTake = b.baseTake;
  if (baseTake !== undefined && (!uuid(baseTake) || tier !== "basic" || !directed ||
      clips.some(id => id.toLowerCase() === baseTake.toLowerCase())))
    throw Error("Invalid original clip");
  if (
    !uuid(businessId) ||
    typeof duration !== "number" ||
    (baseTake ? ![5,8,10].includes(duration) : !opt.durations.includes(duration)) ||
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
    (baseTake ? references.length !== 0 : references.length < opt.min) ||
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
  if (!references.length && !prompt && !drafting && !baseTake) throw Error("Describe the scene");
  if (b.style !== undefined && b.style !== "auto" &&
      (typeof b.style !== "string" || !Object.hasOwn(directions, b.style)))
    throw Error("Invalid style");
  const style = b.style as StudioStyle | "auto" | undefined;
  const lockProduct = b.lockProduct ?? false;
  const recorded = b.recorded ?? false;
  const voiceover = field("voiceover", 18 * duration);
  if (typeof lockProduct !== "boolean" || typeof recorded !== "boolean" ||
      (lockProduct && (references.length !== 1 || tier === "basic")) ||
      (recorded && audio) || (!style && (recorded || lockProduct || voiceover)) ||
      (voiceover && !recorded && (!audio || tier !== "premium")))
    throw Error("Invalid voice or product mode");
  const smartDirector = b.smartDirector ?? false;
  const autoNarrate = b.autoNarrate ?? false;
  if (typeof smartDirector !== "boolean" || typeof autoNarrate !== "boolean" ||
      (smartDirector && !directed) || (autoNarrate && (!smartDirector || tier!=="premium" || !audio || recorded)))
    throw Error("Invalid director settings");
  const dialect = b.dialect ?? "auto", speaker = b.speaker ?? "auto";
  if (typeof dialect !== "string" || !["auto","gulf","jordan","egypt","msa"].includes(dialect) ||
      typeof speaker !== "string" || !["auto","female","male"].includes(speaker) ||
      ((dialect !== "auto" || speaker !== "auto") && ((!voiceover && !autoNarrate) || recorded || tier !== "premium" || !audio)))
    throw Error("Invalid voice direction");
  const clipStart = b.clipStart ?? 0;
  if (typeof clipStart !== "number" || !Number.isInteger(clipStart) || clipStart < 0 ||
      clipStart + clips.length > 3 || (clipStart && (!clips.length || b.separateOpening)))
    throw Error("Invalid scene placement");
  if (duration > 10 && (!directed || tier !== "basic")) throw Error("Long cuts require local editing");
  const hook = field("hook",42), detailTitle = field("detailTitle",42);
  const separateOpening=b.separateOpening??false;
  if(typeof separateOpening!=="boolean"||(separateOpening&&(!directed||lockProduct||clips.length>1||!["professional","premium"].includes(tier))))throw Error("Invalid opening");
  const sendImages = !lockProduct && references.length > 0;
  const model =
    tier === "basic"
      ? "ffmpeg"
      : tier === "economy"
        ? sendImages
          ? "fal-ai/kling-video/v2.5-turbo/standard/image-to-video"
          : "fal-ai/kling-video/v2.5-turbo/pro/text-to-video"
        : tier === "premium"
          ? sendImages
            ? "fal-ai/veo3.1/fast/reference-to-video"
            : "fal-ai/veo3.1/fast"
          : "fal-ai/kling-video/v2.6/pro/" +
            (sendImages ? "image-to-video" : "text-to-video");
  // Integer thousandths of a dollar. No voice IDs, extensions, 4K or paid retries.
  const rate =
    tier === "basic"
      ? 0
      : tier === "economy"
        ? sendImages ? 42 : 70
        : tier === "professional"
          ? audio
            ? 140
            : 70
          : audio
            ? 150
            : 100;
  return {
    tier,
    smartDirector: smartDirector || undefined, autoNarrate: autoNarrate || undefined,
    baseTake: baseTake?.toLowerCase(),
    style, lockProduct, recorded, voiceover, dialect, speaker, clipStart, hook, detailTitle, separateOpening, directed, soundtrack, language, clips: clips.map(id=>id.toLowerCase()),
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
type Direction = {
  previous: number;
  subject?: string;
  style?: string;
  audience?: string;
  goal?: string;
  avoid?: string;
  distinct?: boolean;
  automatic?: boolean;
};

// Rotate the story after completed ads, never between quote and approval.
const stories = [
  "Start mid-action on a detail. Follow its use. Reveal the result in a fresh setting.",
  "Open on the result. Match-cut to what caused it. Return to the payoff from a new angle.",
  "Follow a user's point of view from need to interaction to a wide reveal.",
  "Build a visual loop: a moving shape leads into use, then returns as the final composition.",
];

// Pick a physical action from the matched subject, not from unrelated items
// in the same store. A customer's own action always takes precedence.
function actionFor(subject: string) {
  if (/\b(app|software|dashboard|digital platform|adpilot)\b|تطبيق|منصة|برنامج/iu.test(subject))
    return "Show a software interaction from input to result: a selection triggers a preview that unfolds into the finished output.";
  if (/\b(perfume|fragrance|parfum|cologne)\b|عطر|عطور/iu.test(subject))
    return "Follow the bottle in use. If a sprayer is visible, catch the mist in side light as it disperses.";
  if (/\b(hoodie|hoody|jacket|shirt|dress|abaya|clothing)\b|هودي|سترة|قميص|عباية|فستان/iu.test(subject))
    return "Follow a wearer in motion. Show the fabric folding with each step, then settling as they turn.";
  if (/\b(headphones|earbuds|headset)\b|سماعات/iu.test(subject))
    return "Track the headphones as a listener puts them on and starts moving to the beat.";
  return "Show real use with physical contact or a software interaction from input to result.";
}

export function voiceDirection(s: VideoSpec, localMusic=false) {
  const voiceStyle = [
    s.speaker === "female" ? "adult female voice" : s.speaker === "male" ? "adult male voice" : "",
    ({gulf:"Gulf Arabic",jordan:"Jordanian Arabic",egypt:"Egyptian Arabic",msa:"Modern Standard Arabic"} as Record<string,string>)[s.dialect] ?? "",
  ].filter(Boolean).join(", ");
  return s.voiceover && !s.recorded
    ? (voiceStyle ? "Voice direction: " + voiceStyle + ". " : "") + 'Speak exactly once in the original language, no translation, clear natural voice' + (localMusic ? ' without backing music: ' + s.voiceover : ' over soft music: “' + s.voiceover + '”.')
    : "";
}

export function commercialDirection(s: VideoSpec, context: Direction = { previous: 0 }) {
  const count = s.references.length;
  const start = s.duration === 5 ? 1 : 2;
  const end = s.duration - start;
  const style = s.style === "auto" ? chooseStyle(s.prompt + " " + s.headline) : s.style;
  const narration = voiceDirection(s);
  if (s.lockProduct) {
    // The identity layer never leaves our renderer. A clean plate avoids a second product.
    return [
      "Create ONLY a moving background plate. Leave the center empty throughout for a real product added later.",
      style && directions[style],
      "Animate the light, shadows and atmosphere at the edges. Keep the camera steady.",
      s.prompt && "Mood reference only: " + s.prompt,
      "No products, objects in the center, people, text, packaging, logos or watermarks.",
      narration || (s.audio && "Ambient sound only."),
    ].filter(Boolean).join(" ");
  }
  const instructions = [
    style && directions[style],
    narration,
    `Original ${s.aspect} commercial. Follow the customer's brief. Invent a new setting and action, never replay a still ad.`,
    s.prompt && (context.automatic ? `Advertised subject: ${s.prompt}` : `Customer direction: ${s.prompt}`),
    count > 0 && (s.tier === "premium"
      ? `Use ${count === 1 ? "the photo" : `all ${count} images`} for identity and depth, not a slideshow.`
      : "Move out of the supplied opening frame immediately."),
    count > 1 && (context.distinct
      ? "Keep each distinct product separate, never merge them."
      : "Connect views through action without cloning the subject."),
    count > 0 && "Match shape, material, color, packaging and markings. Keep blank areas blank.",
    "The action must read even with a locked camera.",
    "If unspecified: " + actionFor(context.subject || s.prompt || s.headline),
    `0–${start}s: hook. ${start}–${end}s: action. ${end}–${s.duration}s: payoff.`,
    !style && "Unless otherwise directed: " + stories[context.previous % stories.length],
    "No zoom-only shots, invented claims, extra logos, lettering or watermarks.",
    s.audio && (narration ? "Synchronize sound." : "Synchronize sound with action. No unsolicited narration."),
  ].filter(Boolean).join(" ");
  // Bound each field independently so a long brief cannot displace either
  // product evidence or history. Context never changes quote or overlay copy.
  const fields = [
    ["Product",context.subject,150], ["Style",context.style,90],
    ["Avoid repeating",context.avoid,55], ["Audience",context.audience,46],
    ["Past goal",context.goal,45],
  ] as const;
  const active = fields.filter(([,v]) => v);
  if (instructions.length > 2000) return instructions.slice(0, 2000).replace(/[\uD800-\uDBFF]$/, "");
  if (!active.length) return instructions;
  const prefix = count ? " Context only, defer to photos and brief. " : " Context only, defer to the brief. ";
  let room = 2000 - instructions.length - prefix.length -
    active.reduce((len,[key]) => len + key.length + 4,0);
  const parts = active.map(([key,value,max],i) => {
    const size = Math.min(max, Math.max(0,Math.floor(room / (active.length-i))));
    const part = (value ?? "").slice(0, size).replace(/[\uD800-\uDBFF]$/, "");
    room -= part.length;
    return part && key + ": " + part;
  }).filter(Boolean);
  return parts.length ? instructions + prefix + parts.join(". ") : instructions;
}

export function videoInput(s: VideoSpec, images: string[], direction?: string) {
  if (s.tier === "basic" || images.length !== (s.lockProduct ? 0 : s.references.length))
    throw Error("Missing video input");
  const prompt = direction || commercialDirection(s);
  if (s.tier === "premium")
    return {
      prompt,
      ...(images.length ? { image_urls: images } : {}),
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
      "static slideshow, zoom only, distortion, product morphing, changed fabric, changed packaging, invented logos, emblems, watermarks, new lettering, extra labels, blur",
  };
  if (s.tier === "economy")
    return images.length
      ? { ...base, image_url: images[0] }
      : { prompt, duration: base.duration, aspect_ratio: s.aspect, negative_prompt: base.negative_prompt };
  return {
    ...base,
    generate_audio: s.audio,
    ...(images.length
      ? { start_image_url: images[0] }
      : { aspect_ratio: s.aspect }),
  };
}
