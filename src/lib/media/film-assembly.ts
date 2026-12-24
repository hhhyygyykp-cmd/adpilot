import {
  compileFilm,
  digest,
  evidence,
  reviewFilm,
  type Asset,
  type Brief,
  type Idea,
  type Timeline,
} from "./film-plan";
import { sourceFrames, thumbSize, visibleEvidence } from "./film-source";
import {
  checkInventory,
  ConceptIssue,
  constraints,
  distinctChanges,
  parseConcept,
  validateCopy,
  verify,
} from "./film-concept";
import type { Beat, Concept } from "./film-concept-schema";
import { videoInput, videoSpec } from "./video-options";
import { sunburstTextReservationMicros } from "../creative/reference-cost";

type Shot = Idea["scenes"][number];
type Slot = {
  beat: Beat;
  index: number;
  asset?: Asset;
  kind: Asset["kind"] | "graphic";
  pending?: string;
  min: number;
  max: number;
  frames: number;
  copy: string;
};
type Origin = Timeline["origin"];
const reading = (s: string) =>
  s ? Math.max(36, Math.ceil(Array.from(s).length * 2.35) + 9) : 24;
const rejection = (error: unknown) => {
  if (error instanceof ConceptIssue)
    return {
      status: error.status,
      reason: error.message,
      approved: false as const,
    };
  if (
    error instanceof Error &&
    /uncleared|asset inventory|consent|workspace/.test(error.message)
  )
    return {
      status: "rejected" as const,
      reason: "invalid source",
      approved: false as const,
    };
  const why =
    error instanceof Error && error.message.startsWith("Film review required:")
      ? error.message
      : "source or timing needs verification";
  return { status: "review" as const, reason: why, approved: false as const };
};

function hasMotion(asset: Asset) {
  const span = sourceFrames(asset);
  let n = 0;
  const step = Math.max(1, Math.floor((span.end - span.start) / 10));
  for (let f = span.start + step; f < span.end; f += step) {
    let error = 0;
    for (let i = 0; i < thumbSize; i += 8)
      error += Math.abs(
        span.pixels[f * thumbSize + i] -
          span.pixels[(f - step) * thumbSize + i],
      );
    if ((error * 8) / thumbSize > 1) n++;
  }
  verify(n > 0, "unverified moving event");
  return span;
}

function slotFor(
  b: Brief,
  assets: Asset[],
  beat: Beat,
  index: number,
  identity: boolean,
  binding?: string,
): Slot {
  const mode = beat.sourceMode,
    real = beat.change === "real-event",
    moving = real || beat.change === "illustrative-motion";
  const existing = mode === "existing",
    local = mode === "local-graphics";
  verify(
    !binding || (!existing && !local),
    "cannot rebind supplied source",
    "rejected",
  );
  const a = assets.find((x) => x.id === (binding || beat.assetId));
  if (existing || binding) verify(a, "unknown source", "rejected");
  const kind = existing
    ? a!.kind
    : local
      ? "graphic"
      : mode === "requested-footage" || mode === "generated-video"
        ? "footage"
        : mode === "requested-design"
          ? "design"
          : "photo";
  if (a) {
    verify(a.kind === kind, "wrong asset kind", "rejected");
    if (binding)
      verify(
        !identity && mode.startsWith("generated-")
          ? a.origin === mode
          : !a.origin?.startsWith("generated"),
        "replacement provenance",
        "rejected",
      );
  }
  const generated =
    (!a && mode.startsWith("generated-")) || a?.origin?.startsWith("generated");
  verify(
    !real || !generated,
    "generated material cannot prove real events",
    "rejected",
  );
  verify(
    !moving || kind === "footage",
    "visible action requires a moving source",
  );
  verify(beat.change !== "typography" || local, "type requires graphics");
  if (local)
    verify(
      constraints(b).graphicsAllowed &&
        beat.change === "typography" &&
        beat.screenLine,
      "unavailable graphics or type",
    );
  if (kind === "design")
    verify(!beat.screenLine, "cannot overlay a completed design");
  if (kind === "footage")
    verify(
      !beat.screenLine || (!real && a && !a.action),
      "cannot cover protected action",
    );
  if (a && real)
    verify(!!a.action?.description.trim(), "verified action range required");
  const span = a?.kind === "footage" ? hasMotion(a) : undefined;
  const min = Math.max(
    reading(beat.screenLine),
    a?.action ? a.action.end - a.action.start : 0,
  );
  const max = span?.frames ?? 240;
  verify(max >= min, "source too short");
  const pending = a || local ? undefined : mode.replace(/^requested-/, "");
  return {
    beat,
    index,
    asset: a,
    kind,
    pending,
    min,
    max,
    frames: min,
    copy: beat.screenLine ? "line" + (index + 1) : "",
  };
}

// Missing sources are proposals, never quotes or reservations. Text-only
// generation is restricted to independent illustration; it receives no photo.
function acquisition(
  s: Slot,
  from: number,
  to: number,
  b: Brief,
  identity: boolean,
) {
  const { beat, pending } = s;
  const common = {
    index: s.index,
    from,
    to,
    source: pending,
    description: beat.shotDescription,
    event: beat.visibleEvent,
    approval: "required" as const,
    approved: false,
    submitted: false,
  };
  if (!pending?.startsWith("generated-"))
    return { ...common, estimateUsd: null, requiresVerifiedSource: true };
  if (identity)
    return {
      ...common,
      source: s.kind === "footage" ? "footage" : "photo",
      estimateUsd: null,
      blocked: "identity requires approved customer material",
      requiresVerifiedSource: true,
    };
  const prompt = [
    beat.shotDescription,
    beat.visibleEvent,
    "Vertical 9:16. Illustration only. No text, logos, recognizable people, product identity or simulated proof.",
  ].join("\n");
  if (pending === "generated-image")
    return {
      ...common,
      estimateUsd: sunburstTextReservationMicros / 1e6,
      proposal: { prompt, aspect: "9:16", count: 1 },
    };
  const spec = videoSpec({
    businessId: b.workspace,
    tier: "premium",
    duration: 8,
    aspect: "9:16",
    resolution: "1080p",
    audio: false,
    references: [],
    clips: [],
    prompt,
    language: b.locale === "ar" ? "ar" : "en",
  });
  const input = videoInput(spec, [], prompt);
  verify(
    !("image_urls" in input) && input.prompt === prompt,
    "unexpected provider input",
    "rejected",
  );
  return {
    ...common,
    estimateUsd: spec.usd,
    proposal: { model: spec.model, input },
  };
}
function cueFor(text: string): Shot["cue"] {
  if (/click|tap|نقر|طقطق/i.test(text)) return "click";
  if (/camera|غالق|shutter/i.test(text)) return "shutter";
  if (/swish|whoosh|حفيف|مرور|انسياب/i.test(text)) return "brush";
  if (/beat|نبض|وقع/i.test(text)) return "pulse";
  if (/chord|وتر|وترية/i.test(text)) return "chord";
  if (/bloom|تصاعد/i.test(text)) return "bloom";
  return "tone";
}
function compile(
  b: Brief,
  assets: Asset[],
  c: Concept,
  origin: Origin,
  bindings: Record<number, string>,
) {
  const rules = constraints(b, assets);
  verify(
    c.idea.trim().length >= 12 &&
      c.whatViewersShouldUnderstand.trim().length >= 10 &&
      !b.previous.includes(c.idea),
    "incomplete or repeated concept",
  );
  const identity = rules.identityRequired;
  validateCopy(b, c, assets);
  verify(
    Object.keys(bindings).every(
      (k) =>
        Number.isInteger(+k) && String(+k) === k && c.beats[+k] && bindings[+k],
    ),
    "unknown replacement",
    "rejected",
  );
  const slots = c.beats.map((beat, i) =>
    slotFor(b, assets, beat, i, identity, bindings[i]),
  );
  const last = slots[slots.length - 1];

  const real = slots.some(
    (s) => s.beat.change === "real-event" && s.kind === "footage",
  );
  verify(!rules.requiresRealFootage || real, "real footage required");
  verify(
    !rules.needsNewView ||
      slots.some(
        (s) => s.kind === "footage" || s.beat.sourceMode === "requested-photo",
      ),
    "requested angle unavailable",
  );
  verify(
    !rules.mustEndOnPhoto || last.kind === "photo",
    "photo finish omitted",
  );
  verify(
    !rules.needsIsolation ||
      slots.every((s) => s.kind !== "photo" || s.asset?.matte),
    "isolation needs verification",
  );
  const subjects = new Set(
    slots.map((s) => s.asset?.subjectId).filter(Boolean),
  );
  verify(subjects.size <= 1, "conflicting identities", "rejected");
  const fingerprints = new Set<string>();
  for (const s of slots) {
    if (s.asset)
      fingerprints.add(
        s.asset.kind === "footage"
          ? digest(s.asset.bytes)
          : digest(visibleEvidence(s.asset)[0].url),
      );
    else if (s.pending)
      fingerprints.add(s.beat.shotDescription.trim().toLowerCase());
  }
  verify(
    !slots.some(
      (s) =>
        s.beat.change === "distinct-view" &&
        s.kind === "footage" &&
        !s.asset?.action &&
        !s.pending,
    ),
    "unverified view",
  );
  const active = slots.some(
    (s) =>
      s.kind === "footage" &&
      ["real-event", "illustrative-motion"].includes(s.beat.change),
  );
  const graphic = slots.some((s) => s.kind === "graphic");
  // Identifiers are not proof. Distinct stills require a described visible
  // state difference AND reviewed evidence of a different composition.
  if (!active && !graphic) {
    verify(
      fingerprints.size > 1 && distinctChanges(c.beats) > 1,
      "insufficient visual progression",
    );
    const stills = slots.filter((s) => s.asset);
    if (stills.length > 1) {
      verify(
        new Set(stills.map((s) => s.asset?.composition?.trim()).filter(Boolean))
          .size > 1,
        "unverified composition change",
      );
      verify(
        new Set(
          stills.map((s) => s.asset?.visibleAction?.trim()).filter(Boolean),
        ).size > 1,
        "unverified change of state",
      );
    }
  }
  if (graphic && !active && distinctChanges(c.beats) < 2)
    throw new ConceptIssue("isolated caption is not a story");
  const copy: Record<string, string> = {};
  for (const s of slots) if (s.copy) copy[s.copy] = s.beat.screenLine;
  copy.action = c.closingLine;
  const closing = reading(c.closingLine);
  const onPhoto = last.kind === "photo";
  if (onPhoto && !last.copy) {
    last.copy = "action";
    last.frames = last.min = closing;
  }
  const append = last.copy !== "action";
  let left =
    240 - slots.reduce((n, s) => n + s.frames, 0) - (append ? closing : 0);
  verify(
    left >= 0 && slots.length + Number(append) <= 10,
    "insufficient reading or action time",
  );
  let closeFrames = append ? closing : 0;
  // Distribute spare frames only within decoded handles, never accelerate action.
  while (left) {
    let changed = false;
    for (const slot of slots)
      if (left && slot.frames < slot.max) {
        slot.frames++;
        left--;
        changed = true;
      }
    if (!changed) break;
  }
  if (left) {
    verify(append, "insufficient usable frames");
    closeFrames += left;
  }
  verify(closeFrames <= 105, "insufficient moving footage for runtime");
  const scenes: Shot[] = [];
  const pending: ReturnType<typeof acquisition>[] = [];
  let cursor = 0;
  for (const s of slots) {
    const from = cursor,
      to = (cursor += s.frames);
    if (s.pending) pending.push(acquisition(s, from, to, b, identity));
    const layer =
      s.kind === "photo"
        ? "hero"
        : s.kind === "footage"
          ? "take"
          : s.kind === "design"
            ? "art"
            : "graphic";
    const src =
      s.asset?.id ?? (s.pending ? "need:" + pending.at(-1)!.source : "brand");
    const start = s.asset?.action
      ? Math.max(
          0,
          Math.min(
            s.max - s.frames,
            s.asset.action.start -
              Math.floor(
                (s.frames - (s.asset.action.end - s.asset.action.start)) / 2,
              ),
          ),
        )
      : 0;
    const cue = cueFor(s.beat.soundCue);
    const light = /sun|شمس|نهار|نافذة/i.test(s.beat.shotDescription)
      ? "window"
      : /glass|زجاج|انعكاس/i.test(s.beat.shotDescription)
        ? "refraction"
        : "structure";
    const transition =
      from && layer === "hero" && scenes.at(-1)?.layer === "hero"
        ? "focus"
        : "cut";
    scenes.push({
      purpose: [s.beat.visibleEvent, s.beat.shotDescription].join(" — "),
      layer,
      source: src,
      from,
      to,
      inFrame: start,
      x: 0.5,
      height: 0.54,
      move: layer === "graphic" ? "rise" : "steady",
      light,
      transition,
      copy: s.copy,
      cue,
    });
  }
  if (append)
    scenes.push({
      purpose: c.closingLine,
      layer: onPhoto ? "hero" : "close",
      source: onPhoto ? scenes.at(-1)!.source : "brand",
      from: cursor,
      to: cursor + closeFrames,
      inFrame: 0,
      x: 0.5,
      height: 0.54,
      move: "steady",
      light: scenes.at(-1)!.light,
      transition: "cut",
      copy: "action",
      cue: "chord",
    });
  const proposal = {
    concept: c.idea,
    proof: c.whatViewersShouldUnderstand,
    approach: c.idea,
    tempo: Math.min(136, 72 + 8 * slots.length),
    scenes,
  };
  const plan = { proposal, copy, approved: false as const };
  if (pending.length)
    return { ...plan, status: "needs-media" as const, pending };
  const brief = {
    ...b,
    copy,
    colors: b.colors.length ? b.colors : ["#161616", "#fafafa"],
  };
  const timeline = compileFilm(brief, assets, proposal, origin);
  const review = reviewFilm(timeline);
  verify(!review.editorialRisks.length, "visual or copy review");
  return { ...plan, status: "draft" as const, timeline, review };
}

type Saved = {
  brief: Brief;
  concept: unknown;
  inventory: ReturnType<typeof evidence>[];
  origin: Origin;
  bindings: Record<number, string>;
};
function evaluate(
  b: Brief,
  assets: Asset[],
  value: unknown,
  origin: Origin,
  bindings: Record<number, string>,
) {
  try {
    checkInventory(b, assets);
    const concept = parseConcept(value);
    const result = compile(b, assets, concept, origin, bindings);
    const saved: Saved = structuredClone({
      brief: b,
      concept,
      inventory: assets.map(evidence),
      origin,
      bindings,
    });
    return { ...result, saved, revision: digest(JSON.stringify(saved)) };
  } catch (e) {
    const failure = rejection(e);
    // Keep the original and idea on the private review side only.
    return {
      ...failure,
      ...(failure.status === "review"
        ? { privateDraft: structuredClone({ brief: b, concept: value }) }
        : {}),
    };
  }
}
export function assembleConcept(
  b: Brief,
  assets: Asset[],
  value: unknown,
  origin: Origin = "offline",
) {
  return evaluate(b, assets, value, origin, {});
}
// expectedRevision comes from the host's private record, never the submitted payload.
export function resumeConcept(
  saved: Saved,
  expectedRevision: string,
  workspace: string,
  assets: Asset[],
  added: Record<number, string> = {},
) {
  try {
    verify(
      saved.brief.workspace === workspace &&
        digest(JSON.stringify(saved)) === expectedRevision,
      "stale or modified draft",
      "rejected",
    );
    for (const old of saved.inventory) {
      const current = assets.find((a) => a.id === old.id);
      verify(
        current && JSON.stringify(evidence(current)) === JSON.stringify(old),
        "source changed",
        "rejected",
      );
    }
    verify(
      Object.values(added).every((id) =>
        assets.some(
          (a) =>
            a.id === id &&
            a.visualReview === "accepted" &&
            !saved.inventory.some((old) => old.id === id),
        ),
      ),
      "new reviewed source required",
      "rejected",
    );
    verify(
      assets.every(
        (a) =>
          saved.inventory.some((old) => old.id === a.id) ||
          Object.values(added).includes(a.id),
      ),
      "unrequested source",
      "rejected",
    );
    verify(
      Object.keys(added).every((k) => !Object.hasOwn(saved.bindings, k)),
      "existing binding changed",
      "rejected",
    );
    return evaluate(saved.brief, assets, saved.concept, saved.origin, {
      ...saved.bindings,
      ...added,
    });
  } catch (e) {
    return rejection(e);
  }
}
