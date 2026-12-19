import sharp from "sharp";
import {
  videoSpec,
  commercialDirection,
  type VideoSpec,
} from "./video-options";
import type { directionContext } from "./video-direction";

// A category suggests camera direction, never extra ingredients or selling claims.
const subjects = [
  [
    /burger|smash|برجر|برغر|برقر|سماش/i,
    "sizzle",
    "على الصاج",
    "نظرة أقرب",
    "On the griddle",
    "Look closer",
    "Track the crisp edge on the hot griddle",
    "Stack only the visible ingredients in order, then settle on the assembled burger",
  ],
  [
    /coffee|espresso|latte|قهوة|قهوه|لاتيه|بن عربي|إسبريسو/i,
    "pour",
    "وقت القهوة",
    "من أول رشفة",
    "Coffee time",
    "First sip",
    "Follow the first drops into the cup",
    "Track the ripple and a hand lifting the cup",
  ],
  [
    /juice|soda|water bottle|drink|مشروب|عصير|مياه|غازي/i,
    "pour",
    "عطشان؟",
    "لحظة الانتعاش",
    "Thirsty?",
    "Time to refresh",
    "Track condensation and highlights",
    "Follow the drink being served and ripples settling",
  ],
  [
    /pizza|pasta|food|restaurant|bakery|chocolate|cake|مطعم|كنافة|بيتزا|شوكولات|وجبة|مخبوز|كيك|طعام/i,
    "sizzle",
    "جعت؟",
    "لقمة عن قرب",
    "Hungry?",
    "One bite",
    "Reveal texture in a low grazing light",
    "Follow one serving being lifted from the dish",
  ],
  [
    /perfume|fragrance|oud\b|parfum|عطر|عطور|بخور/i,
    "mist",
    "للعطر حكاية",
    "تفاصيل العطر",
    "A scent story",
    "In the details",
    "Trace the bottle edge in a warm beam",
    "If a sprayer is visible, follow fine mist dispersing against the light",
  ],
  [
    /watch|jewel|ring\b|ساع[ةا]|خاتم|مجوهر|ذهب/i,
    "tick",
    "نظرة أقرب",
    "تفاصيل تلمع",
    "Closer still",
    "Catch the light",
    "Follow a reflection along the metal",
    "Cut to a wrist or hand turning naturally in light",
  ],
  [
    /shoe|sneaker|حذاء|أحذية|حذاء|كوتشي|جزمة/i,
    "step",
    "جاهز؟",
    "خطوة بخطوة",
    "Ready?",
    "Step by step",
    "Track the sole meeting the ground",
    "Follow a stride and a clean stop",
  ],
  [
    /hood[iy]|shirt|dress|fashion|clothing|هودي|قميص|فستان|ملابس|عباية/i,
    "cloth",
    "على طريقتك",
    "شوف الحركة",
    "Your way",
    "In motion",
    "Follow fabric folding in motion",
    "Show a natural turn revealing the cut and stitching",
  ],
  [
    /car\b|vehicle|سيارة|سيارات/i,
    "step",
    "على الطريق",
    "من زاوية ثانية",
    "On the road",
    "Another angle",
    "Follow light moving over the bodywork",
    "Track the vehicle passing a fixed camera",
  ],
  [
    /software|app\b|service|تطبيق|برنامج|خدم[ةا]|منصة/i,
    "tick",
    "من وين تبدأ؟",
    "شوف النتيجة",
    "Where to start?",
    "See the result",
    "Show the initial need in context",
    "Follow one interaction through to its visible result, no invented interface",
  ],
  [
    /./,
    "pulse",
    "نظرة أقرب",
    "من زاوية ثانية",
    "Look closer",
    "Another angle",
    "Open on a distinctive feature or movement",
    "Demonstrate the requested use in context with a change of viewpoint",
  ],
] as const;
type Context = Awaited<ReturnType<typeof directionContext>>;
export type ShotPlan = {
  effect: string;
  color: string;
  accent: string;
  cuts: number[];
  titles: string[];
  actions: string[];
  focus: number;
  referenceColors: number[][];
  style: string;
};

export async function planShots(
  s: VideoSpec,
  context: Context,
  sources: { labels: string[]; category: string; precomposed: boolean },
  original?: Buffer,
): Promise<ShotPlan> {
  const fallback = subjects[subjects.length - 1];
  const evidence = [
    s.prompt + " " + s.headline,
    context.subject,
    ...sources.labels,
    ...(s.references.length ? [sources.category] : []),
  ];
  const rule =
    evidence
      .map((x) =>
        subjects
          .slice(0, -1)
          .find((r) => r[0].test((x || "").replace(/[\u064B-\u065F]/g, ""))),
      )
      .find(Boolean) ?? fallback;
  const [, effect, ar1, ar2, en1, en2, action1, action2] = rule;
  const ar = s.language === "ar";
  let focus = 0.5;
  const referenceColors: number[][] = [];
  if (original) {
    const pixels = await sharp(original, { limitInputPixels: 40000000 })
      .rotate()
      .resize(48, 48, { fit: "fill" })
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer();
    let sum = 0,
      moment = 0;
    const groups = new Map<number, number[]>();
    for (let i = 4; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 140) continue;
      const r = pixels[i],
        g = pixels[i + 1],
        b = pixels[i + 2],
        x = (i / 4) % 48;
      const weight =
        Math.abs(r - pixels[i - 4]) +
        Math.abs(g - pixels[i - 3]) +
        Math.abs(b - pixels[i - 2]);
      if (x > 3 && x < 45) {
        sum += weight;
        moment += weight * x;
      }
      if (Math.max(r, g, b) - Math.min(r, g, b) < 32) continue;
      const key = (r >> 6) * 16 + (g >> 6) * 4 + (b >> 6),
        group = groups.get(key) ?? [0, 0, 0, 0];
      group[0]++;
      group[1] += r;
      group[2] += g;
      group[3] += b;
      groups.set(key, group);
    }
    if (sum) focus = Math.min(0.68, Math.max(0.32, moment / (sum * 47)));
    referenceColors.push(
      ...[...groups.values()]
        .filter((x) => x[0] > 45)
        .sort((a, b) => b[0] - a[0])
        .slice(0, 3)
        .map((x) => x.slice(1).map((v) => Math.round(v / x[0]))),
    );
  }
  const warm = effect === "sizzle",
    style = s.style ?? "lifestyle";
  const rgb = referenceColors[0];
  const color = warm
    ? "#b60616"
    : rgb
      ? "#" +
        rgb
          .map((c) =>
            Math.round(c * 0.53 + 7)
              .toString(16)
              .padStart(2, "0"),
          )
          .join("")
      : style === "luxury"
        ? "#75421f"
        : style === "business"
          ? "#174688"
          : "#165956";
  const accent = warm
    ? "#ffca39"
    : style === "luxury"
      ? "#ffdc9a"
      : style === "business"
        ? "#bbdfff"
        : "#dcffdb";
  const fractions =
    style === "luxury"
      ? [0.27, 0.53, 0.76]
      : style === "business"
        ? [0.22, 0.49, 0.71]
        : [0.2, 0.43, 0.7];
  const cuts = [
    0,
    ...fractions.map((n) => Math.round(n * s.duration * 30) / 30),
    s.duration,
  ];
  const product = s.headline.trim() || context.verifiedTitle || "";
  const titles = sources.precomposed
    ? [product, "", s.offer, s.cta]
    : [
        ar ? ar1 : en1,
        ar ? ar2 : en2,
        s.offer || product,
        s.cta || (ar ? "اكتشف المزيد" : "Discover more"),
      ];
  if (s.offer && product && !sources.precomposed) titles[1] = product;
  const seen = new Set<string>();
  return {
    effect,
    color,
    accent,
    focus,
    referenceColors,
    style,
    cuts,
    titles: titles.map((t) => {
      const key = t.trim().toLowerCase();
      if (!key || seen.has(key)) return "";
      seen.add(key);
      return t;
    }),
    actions: [
      action1,
      action2,
      "Reveal the finished subject in use",
      "Hold a clean hero composition",
    ],
  };
}

export function directShots(s: VideoSpec, plan: ShotPlan, context: Context) {
  if (s.tier === "basic") return undefined;
  const base = commercialDirection(s, context);
  if (s.lockProduct) return base;
  const beats = plan.actions
    .map((a, i) => plan.cuts[i].toFixed(1) + "s " + a)
    .join("; ");
  const shotList =
    "Use distinct camera setups with clean cuts, preserving continuity. If consistent with the brief: " +
    beats +
    ". ";
  // Keep exact narration and user intent ahead of descriptive history.
  const full = shotList + base.replace(/\d+–\d+s: hook\..*?s: payoff\./, "");
  return full.length <= 2000 ? full : base;
}

export function openingShot(s: VideoSpec, plan: ShotPlan) {
  if (!s.separateOpening) return undefined;
  const spec = videoSpec({
    ...s,
    separateOpening: false,
    clips: [],
    duration: s.tier === "premium" ? 8 : 5,
    recorded: false,
    voiceover: "",
    audio: false,
    soundtrack: false,
  });
  const direction = (
    "Film one continuous macro opening shot, different from the wide hero shot. " +
    plan.actions[0] +
    ". Begin immediately with physical motion. Match the exact product, colors, material, shape and original marks. No new text, labels, claims or watermarks. Subject: " +
    (s.headline + " " + s.prompt).trim()
  ).slice(0, 1800);
  return { spec, direction };
}
