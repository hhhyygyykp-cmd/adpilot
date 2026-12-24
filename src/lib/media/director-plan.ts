import {
  compileFilm,
  digest,
  filmDirection,
  type Asset,
  type Brief,
  type Idea,
  type Timeline,
} from "./film-plan";
import {
  compileSequence,
  sequenceHistory,
  type Sequence,
} from "./director-sequence";
import { intent, sourceFrames } from "./film-source";
import { verify } from "./film-concept";

export const optics = ["aperture", "prism", "veil", "tide", "clear"] as const;
export const sets = [
  "window",
  "fold",
  "metal",
  "refraction",
  "orbit",
  "structure",
  "resonance",
] as const;
export const cues = [
  "chord",
  "pulse",
  "brush",
  "click",
  "shutter",
  "tone",
  "bloom",
] as const;
export const moves = [
  "track",
  "rise",
  "unfold",
  "glide",
  "steady",
  "release",
] as const;
type Event = {
  event: string;
  asset: string;
  line: string;
  effect: (typeof optics)[number];
  light: (typeof sets)[number];
  sound: (typeof cues)[number];
  camera: (typeof moves)[number];
  weight: number;
};
export type Treatment = {
  framing?: "texture" | "silhouette" | "whole";
  audience: string;
  idea: string;
  argument: string;
  question: string;
  closing: string;
  events: Event[];
  tempo: number;
  dark: string;
  accent: string;
};
export type History = {
  story?: string;
  layout?: string;
  blocking?: string[];
  framing?: Treatment["framing"];
  openingLight?: string;
  concept: string;
  events: string[];
  effects: string[];
};
type Schema = Record<string, unknown>;
const str = { type: "string" };
const options = (values: readonly string[]) => ({ ...str, enum: values });
export const object = (properties: Schema) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
export function storyboardSchema(ids: string[]) {
  return object({
    audience: str,
    idea: str,
    argument: str,
    question: { type: "string" },
    closing: str,
    tempo: { type: "integer", minimum: 65, maximum: 146 },
    dark: str,
    accent: str,
    events: {
      type: "array",
      maxItems: 10,
      items: object({
        event: str,
        asset: options([...ids, "missing"]),
        line: str,
        effect: options(optics),
        light: options(sets),
        sound: options(cues),
        camera: options(moves),
        weight: { type: "integer", minimum: 1, maximum: 5 },
      }),
    },
  });
}
export const frameReview = object({
  identity: { type: "boolean" },
  readable: { type: "boolean" },
  eventsVisible: { type: "boolean" },
  continuity: { type: "boolean" },
  reason: str,
  fixIndex: { type: "integer" },
  fix: options(["none", "contrast", "stability", "clarity", "hold"]),
});
export type Verdict = {
  identity: boolean;
  readable: boolean;
  eventsVisible: boolean;
  continuity: boolean;
  reason: string;
  fixIndex: number;
  fix: "none" | "contrast" | "stability" | "clarity" | "hold";
};
export function signature(t: Treatment | Sequence): History {
  if ("version" in t) return sequenceHistory(t);
  return {
    framing: t.framing,
    openingLight: t.events[0]?.light,
    concept: t.idea,
    events: t.events.map((e) => e.event),
    effects: t.events.map((e) => e.asset + ":" + e.effect),
  };
}
function normalized(s: string) {
  return s
    .normalize("NFKC")
    .replace(/[\p{P}\s\u064b-\u065f]/gu, "")
    .toLowerCase();
}
export function different(t: Treatment, old: History[]) {
  const next = signature(t);
  return old.every(
    (o) =>
      normalized(o.concept) !== normalized(t.idea) &&
      normalized(o.events.join(" ")) !== normalized(next.events.join(" ")) &&
      (o.effects.join("|") !== next.effects.join("|") ||
        next.effects.some((x) => x.startsWith("V"))),
  );
}
function clean(line: string) {
  const s = filmDirection(line);
  verify(
    !/أكزيما|اكزيما|يشفي|علاج|مضمون|يعالج|نتائج فورية|guaranteed|heals|cures/iu.test(
      s,
    ),
    "claim needs review",
  );
  verify(
    s.length <= 36 &&
      !/غير مقد|لم (?:يتم|يقد)|لا يوجد|undefined|null|تعليمات|closingLine|https?:|[<>]/iu.test(
        s,
      ),
    "copy needs revision",
  );
  return s;
}
export function compileTreatment(
  b: Brief,
  assets: Asset[],
  t: Treatment | Sequence,
  old: History[],
  mode: "model" | "local-model" = "local-model",
): Timeline {
  if ("version" in t) return compileSequence(b, assets, t, old, mode, clean);
  verify(
    t.events.length > 0 && t.events.length <= 10 && !t.question,
    "missing material",
  );
  verify(different(t, old), "second idea repeats prior visual event");
  const colors = [t.dark, t.accent];
  verify(
    colors.every((x) => /^#[a-f0-9]{6}$/i.test(x)),
    "palette",
  );
  const copy: Record<string, string> = {};
  const last = t.events.length - 1;
  const hasTake = t.events.some((e) =>
    assets.some((a) => a.id === e.asset && a.kind === "footage"),
  );
  verify(!intent(b).action || hasTake, "real footage required");
  if (assets.some((a) => a.origin === "generated-image")) {
    verify(
      t.events.some((e) =>
        assets.some((a) => a.origin === "generated-image" && a.id === e.asset),
      ),
      "generated frame unused",
    );
    verify(
      !assets.some((a) => a.origin === "customer" && a.kind === "photo") ||
        t.events.some((e) =>
          assets.some(
            (a) =>
              a.origin === "customer" && a.kind === "photo" && a.id === e.asset,
          ),
        ),
      "original product missing",
    );
  }
  verify(
    !assets.some((a) => a.kind === "photo") ||
      t.events.some((e) =>
        assets.some((a) => a.id === e.asset && a.kind === "photo"),
      ),
    "product missing",
  );
  const close = clean(t.closing);
  if (!hasTake) {
    const description = [
      t.idea,
      t.argument,
      ...t.events.map((e) => e.event + " " + e.line),
      close,
    ].join(" ");
    verify(
      !/\b(?:woman|man|applies|wrinkles?|blemishes|hands?|faces?|fingers?|testimonia\w*)\b|امرأة|امرأه|وجه |البقع|تجاعيد|يشفي|يعالج|مضمون|قبل وبعد/iu.test(
        description,
      ),
      "invented action or claim; restrict to optics",
    );
  }
  verify(
    b.locale !== "ar" || /[\u0600-\u06ff]/.test(close),
    "Arabic closing required",
  );
  const lines = t.events.map((e, i) => {
    const a = assets.find((x) => x.id === e.asset);
    verify(a && a.workspace === b.workspace && a.cleared, "unknown source");
    verify(
      e.event.trim() &&
        e.event.length <= 440 &&
        Number.isInteger(e.weight) &&
        e.weight >= 1 &&
        e.weight <= 5 &&
        optics.includes(e.effect),
      "bad event",
    );
    if (a.kind === "footage") return "";
    const l = i === last ? close : clean(e.line);
    if (i !== last && normalized(l) === normalized(close)) return "";
    return l;
  });
  verify(close, "closing text required");
  const append =
    assets.find((a) => a.id === t.events[last].asset)?.kind === "footage";
  if (append) lines.push(close);
  const min = lines.map((l) =>
    Math.max(l ? 36 : 27, Math.ceil([...l].length * 2.4) + 12),
  );
  const slack = 240 - min.reduce((x, y) => x + y, 0);
  verify(slack >= 0, "insufficient reading time");
  const wantsDetail =
    t.framing &&
    t.framing !== "whole" &&
    assets.find((a) => a.id === t.events[0].asset)?.matte &&
    t.events.length < 10;
  const lead = wantsDetail ? Math.max(0, 48 - min[0]) : 0;
  const split =
    wantsDetail && slack >= lead + 30 ? Math.min(49, slack - lead) : 0;
  if (split) min[0] += lead;
  const extra = slack - split - (split ? lead : 0);
  const weights = t.events.reduce((x, e) => x + e.weight, 0);
  let cursor = split,
    weight = 0;
  const used = new Map<string, number>();
  const scenes: Idea["scenes"] = t.events.map((e, i) => {
    const from = cursor;
    cursor +=
      min[i] +
      Math.floor((extra * (weight + e.weight)) / weights) -
      Math.floor((extra * weight) / weights);
    weight += e.weight;
    const a = assets.find((x) => x.id === e.asset)!;
    const video = a.kind === "footage",
      inFrame = used.get(a.id) || 0;
    if (video) {
      const end = inFrame + cursor - from;
      verify(end <= sourceFrames(a).frames, "footage too short");
      used.set(a.id, end);
    }
    const key = lines[i] ? (i === last ? "action" : "line" + i) : "";
    if (key) copy[key] = lines[i];
    return {
      purpose: e.event,
      layer: video ? "take" : "hero",
      source: a.id,
      from,
      to: cursor,
      inFrame,
      copy: key,
      light: e.light,
      transition: video || !i ? "cut" : e.camera === "rise" ? "lift" : "focus",
      cue: e.sound,
      height: 0.55,
      x: 0.5,
      move: e.camera,
      optic: video ? "clear" : e.effect,
    };
  });
  const first = scenes[0];

  if (split) {
    // Editorial cut on the same source. A detail shot is subordinate to the
    // chosen event and never consumes the time required to read the CTA.

    first.transition = "cut";
    scenes.unshift({
      ...first,
      layer: "detail",
      purpose: first.purpose + " / " + t.framing,
      copy: "",
      move: t.framing === "texture" ? "track" : "rise",
      from: 0,
      to: split,
      optic: "clear",
    });
  }
  if (append) {
    copy.action = close;
    scenes.push({
      layer: "close",
      purpose: close,
      copy: "action",
      source: "brand",
      from: cursor,
      to: 240,
      inFrame: 0,
      move: "steady",
      light: t.events[last].light,
      transition: "cut",
      cue: "chord",
      x: 0.5,
      height: 0.5,
    });
  }
  verify(
    hasTake ||
      scenes.some(
        (s) =>
          s.optic === "aperture" ||
          s.optic === "veil" ||
          s.optic === "prism" ||
          s.optic === "tide",
      ),
    "no tangible visual change",
  );
  return compileFilm(
    { ...b, previous: old.map((h) => h.concept), copy, colors },
    assets,
    {
      concept: t.idea,
      approach: t.audience,
      proof: t.argument,
      tempo: t.tempo,
      scenes,
    },
    mode,
  );
}
export function revision(t: Treatment, v: Verdict) {
  const next = structuredClone(t);
  const e = next.events[v.fixIndex];
  if (!e || v.fix === "none" || !v.identity) return;
  if (v.fix === "contrast") e.light = e.light === "window" ? "metal" : "window";
  if (v.fix === "stability") e.camera = "steady";
  if (v.fix === "clarity") e.effect = "clear";
  if (v.fix === "hold") e.weight = Math.min(5, e.weight + 1);
  return digest(JSON.stringify(next)) !== digest(JSON.stringify(t))
    ? next
    : undefined;
}
