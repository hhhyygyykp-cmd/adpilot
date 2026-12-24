import { intent, available, sourceFrames } from "./film-source";
import {
  compileFilm,
  need,
  digest,
  type Brief,
  type Asset,
  type Idea,
  type Material,
  type Scene,
} from "./film-plan";

// Cost-free previsualization. Select assets and visual treatments by communication
// task, art properties and available evidence, never the name of an industry.
export function localFilm(b: Brief, assets: Asset[]) {
  const seed = parseInt(digest(JSON.stringify(b)).slice(0, 8), 16);
  const scenes: Idea["scenes"] = [];
  const request = intent(b);
  const approved = assets
    .filter(
      (a) =>
        a.workspace === b.workspace &&
        available(a) &&
        (!b.subjectId || a.subjectId === b.subjectId),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const variants = b.offerVariants || [];
  const photo = approved.find((a) => a.kind === "photo");
  const designs = approved.filter((a) => a.kind === "design");
  const takes = approved.filter(
    (a) =>
      a.kind === "footage" &&
      (!request.action || a.origin !== "generated-video"),
  );
  const input = !!b.copy.brief || !!b.copy.opening;
  const show = !!b.copy.preview || !!b.copy.choices;
  const art = b.direction.toLowerCase();
  const material = (text: string): Material =>
    /wave|frequency|voice|acoustic|echo|صوت/i.test(text)
      ? "resonance"
      : /linework|grid|geometry|structure|axis|مخطط/i.test(text)
        ? "structure"
        : /window|linen|daylight|morning|شمس/i.test(text)
          ? "window"
          : /water|cool|aqua|ripple|ماء/i.test(text)
            ? "refraction"
            : /metal|charcoal|foil|معدن/i.test(text)
              ? "metal"
              : /warm|amber|facet|glass|upward|light|silk|ضوء/i.test(text)
                ? "fold"
                : "orbit";
  const key = material(art),
    tempo = variants.length
      ? 122
      : input
        ? 99
        : /slow|quiet|settle|restrained/.test(art)
          ? 76
          : 88 + (seed % 37);
  const close = show ? 204 : 240;
  let cursor = 0;
  function add(
    layer: Scene["layer"],
    source: string,
    purpose: string,
    end: number,
    copy: string,
    light: Material,
    move: Scene["move"],
    transition: Scene["transition"],
    cue: Scene["cue"],
    height = 0.54,
    x = 0.5,
  ) {
    scenes.push({
      layer,
      source,
      purpose,
      from: cursor,
      to: end,
      inFrame: 0,
      copy,
      light,
      move,
      transition,
      cue,
      x,
      height,
    });
    cursor = end;
  }
  if (request.angle)
    throw need(
      b,
      "photo",
      "offline",
      "أرفق صورة من الزاوية المطلوبة أو لقطة دوران حقيقية للمنتج.",
    );
  const marked = takes.some((a) => a.action);
  const useAction =
    request.action ||
    (!request.graphics &&
      !input &&
      takes.length &&
      ((!photo && !designs.length) ||
        (marked && !/photo only|image only|الصورة فقط|بدون فيديو/i.test(art))));
  if (useAction) {
    const roles = Object.keys(b.copy).filter(
      (k) => b.copy[k] && k !== "action",
    );
    if (b.copy.action) roles.push("action");
    const maxTake = 240 - Math.max(1, roles.length) * 36;
    let chosen;
    for (const clip of takes.sort(
      (a, b) => Number(!!b.action) - Number(!!a.action),
    )) {
      if (photo?.subjectId && clip.subjectId !== photo.subjectId) continue;
      try {
        const v = sourceFrames(clip);
        const span = clip.action ? v.end - v.start : Math.min(150, maxTake);
        if (span < 18 || span > maxTake || span > v.frames) continue;
        const length = Math.min(
          v.frames,
          maxTake,
          Math.max(90, span + (clip.action ? 12 : 0)),
        );
        const start = clip.action
          ? Math.min(
              v.start,
              Math.max(
                0,
                v.end - length,
                Math.min(v.frames - length, v.start - 6),
              ),
            )
          : 0;
        chosen = { clip, start, length };
        break;
      } catch {
        continue;
      }
    }
    if (!chosen) throw need(b, "footage");
    if (request.finish && !photo) throw need(b, "photo");
    const { clip, start, length } = chosen;
    add(
      "take",
      clip.id,
      clip.action?.description || b.direction,
      length,
      "",
      key,
      "steady",
      "cut",
      "pulse",
    );
    scenes[0].inFrame = start;
    if (photo) {
      if (!roles.length) roles.push("");
      roles.forEach((role, i) =>
        add(
          "hero",
          photo.id,
          role === "action"
            ? b.objective
            : "Show the original photograph after the action",
          length + Math.round(((240 - length) * (i + 1)) / roles.length),
          role,
          key,
          i ? "steady" : "glide",
          i ? "cut" : "focus",
          i ? "chord" : "tone",
        ),
      );
    } else if (roles.length === 1)
      add(
        "close",
        "brand",
        b.objective,
        240,
        roles[0],
        key,
        "steady",
        "cut",
        "chord",
      );
    else throw need(b, "photo");
  } else if (request.finish && !photo) throw need(b, "photo");
  else if (!request.graphics && !photo && !designs.length)
    throw need(b, "footage");
  if (!useAction && input && photo)
    add(
      "input",
      photo.id,
      "Establish the supplied source and request",
      variants.length ? 37 : 58,
      b.copy.brief ? "brief" : "opening",
      "orbit",
      "rise",
      "cut",
      b.copy.brief ? "tone" : "shutter",
    );
  const heroEnd = show ? close - (variants.length ? 39 : 37) : 240;
  if (
    !useAction &&
    (variants.length || b.copy.choices) &&
    designs.length !== (variants.length || 3)
  )
    throw need(
      b,
      "design",
      "offline",
      "أرفق التصاميم المختلفة المعتمدة لعرضها كاملة ثم معًا.",
    );
  if (!useAction) {
    if (
      photo &&
      !request.graphics &&
      (!designs.length ||
        (!show && !/approved design|التصميم المعتمد/i.test(art)))
    ) {
      const detail = /macro|facet|texture|تفصيل/i.test(art) && !input;
      if (detail)
        add(
          "detail",
          photo.id,
          "Lead with the real surface before revealing its scale",
          62,
          "",
          key,
          "release",
          "cut",
          "tone",
        );
      const end = show ? heroEnd : b.copy.action ? 173 : 240;
      add(
        "hero",
        photo.id,
        b.direction,
        end,
        b.copy.hero
          ? "hero"
          : Object.keys(b.copy).find(
              (k) =>
                !["brief", "opening", "action", "preview", "choices"].includes(
                  k,
                ),
            ) || "",
        key,
        detail ? "release" : "glide",
        input && /reveal|كشف/i.test(art) ? "edge" : "focus",
        "bloom",
      );
      if (!show && b.copy.action)
        add(
          "hero",
          photo.id,
          b.objective,
          240,
          "action",
          key,
          "steady",
          "cut",
          "chord",
        );
    } else if (designs.length && !request.graphics) {
      const start = cursor;
      const artEnd = show ? heroEnd : b.copy.action ? 188 : 240;
      designs.forEach((d, i) =>
        add(
          "art",
          d.id,
          d.provenance,
          Math.round(start + ((i + 1) * (artEnd - start)) / designs.length),
          "",
          "orbit",
          "steady",
          "lift",
          "tone",
        ),
      );
      if (!show && b.copy.action)
        add(
          "close",
          "brand",
          b.objective,
          240,
          "action",
          key,
          "rise",
          "cut",
          "chord",
        );
    } else {
      const roles = Object.keys(b.copy).filter(
        (k) => !!b.copy[k] && k !== "action",
      );
      roles.push("action");
      const weight = roles.map((k) =>
          Math.max(10, Array.from(b.copy[k] || "").length),
        ),
        total = weight.reduce((a, c) => a + c, 0);
      const reserved = roles.map((k) =>
        Math.max(
          k === "action" ? 36 : 28,
          Math.ceil((b.copy[k]?.length || 0) * 1.4),
        ),
      );
      const free = 240 - reserved.reduce((a, c) => a + c, 0);
      if (free < 0) throw Error("Shorten approved copy or split the brief");
      const words = art.split(/\s*→\s*/);
      let floor = 0;
      let used = 0;
      roles.forEach((role, i) => {
        used += weight[i];
        floor += reserved[i];
        const end = floor + Math.round((free * used) / total);

        const treatment =
          words.length === roles.length ? material(words[i]) : key;
        const transition =
          i === 0
            ? "cut"
            : treatment === scenes.at(-1)?.light
              ? "focus"
              : i % 2
                ? "lift"
                : "flare";
        add(
          "graphic",
          "brand",
          words.length === roles.length
            ? words[i]
            : role === "action"
              ? b.objective
              : b.copy[role],
          end,
          role,
          treatment,
          i === 0 ? "rise" : i % 2 ? "track" : "unfold",
          transition,
          i === 0 ? "pulse" : role === "action" ? "chord" : "tone",
        );
        if (b.illustrations?.[role])
          scenes[scenes.length - 1].curves = b.illustrations[role];
      });
    }
  }
  if (show && !useAction) {
    add(
      "gallery",
      "results",
      "Return the actual finished compositions for inspection",
      close,
      b.copy.choices ? "choices" : "preview",
      "orbit",
      "unfold",
      "focus",
      "click",
    );
    add(
      "close",
      "brand",
      b.objective,
      240,
      "action",
      "orbit",
      "rise",
      "lift",
      "chord",
    );
  }
  const treatment = scenes.some((s) => s.layer === "take")
    ? scenes.some((s) => s.layer === "hero")
      ? "observed action with photographic close"
      : "observed action"
    : scenes.some((s) => s.layer === "art")
      ? "approved design"
      : variants.length
        ? "contrasting original material studies"
        : input
          ? "source-to-result transformation"
          : scenes.some((s) => s.layer === "hero")
            ? "continuous material study"
            : key + " driven kinetic typography";
  return compileFilm(b, assets, {
    concept: `For ${b.audience}, show ${b.subject} through ${treatment}. ${b.direction}`,
    approach: treatment,
    proof: `${b.objective} — ${scenes.map((x) => x.purpose).join(" → ")}`,
    tempo,
    scenes,
  });
}
