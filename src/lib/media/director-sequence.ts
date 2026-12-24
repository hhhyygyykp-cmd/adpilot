import { sample, wipe, revealField, type Program } from "./director-motion";
import {
  compileFilm,
  digest,
  type Brief,
  type Asset,
  type Idea,
  type Timeline,
} from "./film-plan";
import { sourceFrames, intent } from "./film-source";
import { verify } from "./film-concept";
import type { History } from "./director-plan";

type SequenceEvent = Program & {
  event: string;
  weight: number;
  take: string;
  inFrame: number;
  sound: Idea["scenes"][number]["cue"];
  effect: Idea["scenes"][number]["optic"];
};
export type Sequence = {
  version: "scene-v2";
  idea: string;
  argument: string;
  audience: string;
  events: SequenceEvent[];
  tempo: number;
  score: "ambient" | "rhythmic" | "melodic" | "none";
  dark: string;
  accent: string;
  closing: string;
};
const quant = (v: number) => Math.round(v * 8);
export function sequenceHistory(t: Sequence): History {
  // Ignore grade, optical embellishment, transitions, copy and music. Compare
  // subject blocking at sample times, ordering, vector geometry and real takes.
  const layout = t.events.map((e) => [
    e.take,
    e.inFrame,
    e.layers
      .filter((l) => l.source !== "light" && l.source !== "spark")
      .map((l) => [
        l.source.replace(/^G\d+$/, "generated"),
        l.source === "path" ? l.path.replace(/\s/g, "") : "",
        sample(l, 5).map((p) => [
          quant(p.x),
          quant(p.y),
          quant(p.width),
          Math.round(p.rotate / 15),
          quant(p.opacity),
        ]),
      ]),
  ]);
  return {
    concept: t.idea,
    events: t.events.map((e) => e.event),
    effects: t.events.map((e) => e.effect || "clear"),
    story: t.argument,
    layout: digest(JSON.stringify(layout)),
    blocking: layout.map((x) => JSON.stringify(x).slice(0, 550)),
  };
}
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{P}\s\u064b-\u065f]/gu, "");
export function compileSequence(
  b: Brief,
  assets: Asset[],
  t: Sequence,
  old: History[],
  mode: Timeline["origin"],
  clean: (s: string) => string,
) {
  const history = sequenceHistory(t);
  verify(
    old.every(
      (h) =>
        h.layout !== history.layout &&
        normalize(h.concept) !== normalize(t.idea) &&
        normalize(h.events.join("")) !== normalize(history.events.join("")) &&
        (!h.story || normalize(h.story) !== normalize(t.argument)),
    ),
    "alternate needs a new story, events and blocking",
  );
  const { events } = t;
  verify(
    events.length >= 1 && events.length <= 10,
    "events must fit into 8 seconds",
  );
  const lines = events.map((e) => clean(e.line));
  const weights = events.reduce((n, e) => n + e.weight, 0);
  const min = lines.map((l) =>
    l ? Math.max(36, Math.ceil(l.length * 2.25) + 12) : 18,
  );
  const free = 240 - min.reduce((n, k) => n + k, 0);
  verify(free >= 0, "shorten text or remove a beat for reading time");
  const inventory = new Map(assets.map((a) => [a.id, a]));
  const used = new Set<string>(),
    beats = new Set<string>();
  const copy: Record<string, string> = {};
  let cursor = 0,
    weight = 0;
  const scenes: Idea["scenes"] = events.map((e, i) => {
    verify(
      e.event.trim().length > 3 && e.beat && !beats.has(e.beat),
      "missing or repeated beat",
    );
    beats.add(e.beat);
    const from = cursor;
    cursor +=
      min[i] +
      Math.floor((free * (weight + e.weight)) / weights) -
      Math.floor((free * weight) / weights);
    weight += e.weight;
    const frames = cursor - from;
    const take = e.take ? inventory.get(e.take) : undefined;
    if (e.take) {
      verify(
        take &&
          take.kind === "footage" &&
          take.visualReview === "accepted" &&
          e.inFrame >= 0 &&
          sourceFrames(take).frames >= e.inFrame + frames,
        "supply a longer cleared take or shorten the action",
      );
      verify(
        !e.layers.length && !e.transition && !e.line && e.effect === "clear",
        "keep documented movement unobstructed",
      );
      used.add(e.take);
    }
    const colors = [e.ink, e.background, ...e.layers.map((l) => l.color)];
    verify(
      colors.every((c) => /^#[0-9a-f]{6}$/i.test(c)),
      "invalid plane colour",
    );
    verify(!e.transition || i > 0, "opening has no previous picture");
    wipe(e.transition, frames);
    revealField(e.transition);
    verify(
      Number.isFinite(e.angle) && Math.abs(e.angle) <= 3600,
      "transition angle out of range",
    );
    let visibleAction = !!take,
      primary = "";
    for (const l of e.layers) {
      const poses = sample(l, frames);
      const src = l.source.replace(/^(?:pool|ground|cut):/, "");
      const accent = src === "light" || src === "spark";
      if (/^(pool|ground):/.test(l.source))
        verify(poses.every(p=>p.rotate===0), "keep grounded objects upright");
      const visible = poses.filter(
        (p) =>
          p.opacity >= (accent ? 0.025 : 0.35) &&
          p.x >= 0 &&
          p.x <= 1 &&
          p.y >= 0 &&
          p.y <= 1 &&
          p.width >= 0.06,
      );
      verify(
        visible.length >= Math.min(6, frames),
        "layer never becomes visible",
      );
      if (!accent && src !== "path") {
        const a = inventory.get(src);
        verify(
          a &&
            a.kind === "photo" &&
            a.visualReview === "accepted" &&
            a.workspace === b.workspace &&
            a.cleared,
          "source not approved",
        );
        verify(
          l.source === src || a.matte,
          "request a foreground mask or use the complete image",
        );
        verify(
          visible.some((p) => p.opacity > 0.64 && p.width >= 0.19),
          "unreadable asset size",
        );
        if (!primary) primary = src;
        used.add(src);
      }
      if (src === "path")
        verify(
          /^M[MmLlCcQqZzHhVv0-9., +\-]{3,512}$/.test(l.path),
          "invalid path",
        );
      if (
        !accent &&
        visible.some(
          (p) =>
            Math.hypot(p.x - visible[0].x, p.y - visible[0].y) > 0.08 ||
            Math.abs(p.rotate - visible[0].rotate) > 12 ||
            Math.abs(p.opacity - visible[0].opacity) > 0.4,
        )
      )
        visibleAction = true;
    }
    verify(
      take || e.layers.some((l) => l.source !== "light" && l.source !== "spark"),
      "missing executable foreground action",
    );
    if (!take && !primary)
      verify(
        e.layers.some((l) => l.source === "path"),
        "missing artwork",
      );
    if (events.length === 1)
      verify(
        visibleAction,
        "lighting, zoom and type alone cannot execute the story",
      );
    const key = lines[i]
      ? i === events.length - 1
        ? "action"
        : "line" + i
      : "";
    if (key) {
      copy[key] = lines[i];
      const poses = sample(e.type, frames);
      verify(
        poses.filter((p) => p.opacity >= 0.75 && p.width >= 0.22).length >=
          min[i] - 10,
        "not enough readable frames",
      );
      verify(
        b.locale !== "ar" || /[\u0600-\u06ff]/.test(lines[i]),
        "Arabic copy required",
      );
    }
    verify(e.at >= 0 && e.at <= 1, "cue outside event");
    return {
      layer: take ? "take" : primary ? "hero" : "graphic",
      program: e,
      source: take?.id || primary || "brand",
      purpose: e.event,
      from,
      to: cursor,
      inFrame: e.inFrame,
      move: "steady",
      transition: "cut",
      light: "structure",
      x: 0.5,
      height: 0.55,
      copy: key,
      cue: e.sound,
      optic: e.effect,
    };
  });
  if (intent(b).action)
    verify(
      assets.some(
        (a) =>
          used.has(a.id) && a.kind === "footage" && a.origin === "customer",
      ),
      "missing authentic action",
    );
  const photos = assets.filter(
    (a) => a.origin === "customer" && a.kind === "photo",
  );
  if (photos.length)
    verify(
      photos.some((a) => used.has(a.id)),
      "original product omitted",
    );
  if (/قبل.{0,25}بعد|before.{0,25}after/iu.test(b.direction))
    verify(
      assets.some(
        (a) =>
          a.kind === "footage" && a.origin === "customer" && used.has(a.id),
      ) || photos.filter((a) => used.has(a.id)).length >= 2,
      "missing original comparison",
    );
  const colors = [t.dark, t.accent];
  return compileFilm(
    { ...b, colors, copy, previous: old.map((h) => h.concept) },
    assets,
    {
      concept: t.idea,
      approach: t.audience,
      proof: t.argument,
      scenes,
      tempo: t.tempo,
      strategy: {
        product: b.subject,
        audience: t.audience,
        goal: b.objective,
        hook: events[0].event,
        message: t.argument,
        mutedStory: events.map((e) => e.event).join(" "),
        identity: b.identity,
        music: t.score,
        score: t.score,
        palette: colors,
      },
    },
    mode,
  );
}
