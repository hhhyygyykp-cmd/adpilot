import {
  conceptSchema,
  conceptSystem,
  type Concept,
  type Beat,
} from "./film-concept-schema";
import { available, intent, visibleEvidence } from "./film-source";
import {
  filmDirection,
  validateInputs,
  type Asset,
  type Brief,
} from "./film-plan";
import { readCompletion } from "./video-story";
import { detail } from "./video-direction";

export class ConceptIssue extends Error {
  status: "rejected" | "review";
  constructor(reason: string, status: "rejected" | "review" = "review") {
    super(reason);
    this.status = status;
  }
}
export function verify(
  ok: unknown,
  reason: string,
  status: "rejected" | "review" = "review",
): asserts ok {
  if (!ok) throw new ConceptIssue(reason, status);
}
function safe(value: string) {
  if (!value) return "";
  try {
    filmDirection(value);
  } catch {
    throw new ConceptIssue("sensitive or restricted text", "rejected");
  }
  verify(
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/u.test(
      value,
    ),
    "unsafe text",
    "rejected",
  );
  return value;
}
export function constraints(b: Brief, assets: Asset[] = []) {
  const rules = intent(b);
  return {
    requiresRealFootage: rules.action,
    mustEndOnPhoto: rules.finish,
    graphicsAllowed: rules.graphics,
    needsNewView: rules.angle,
    needsIsolation: rules.isolated,
    identityRequired: Boolean(
      b.subjectId ||
        b.identity.trim() ||
        assets.some(
          (a) =>
            a.protected.length ||
            a.subjectId ||
            (a.kind === "photo" && !a.origin?.startsWith("generated")),
        ),
    ),
  };
}
export function checkInventory(b: Brief, assets: Asset[]) {
  validateInputs(b, assets);
  verify(!!safe(b.direction).trim(), "missing request");
  for (const a of assets) {
    verify(
      available(a) &&
        a.visualReview === "accepted" &&
        (!b.subjectId || b.subjectId === a.subjectId),
      "unapproved source or subject",
      "rejected",
    );
  }
}
export type ConceptModel = "gpt-4o-mini" | "gpt-5.4" | "gpt-6-luna";
// No provider client, price adjustment, fallback or retry is available here.
// Offline-only payloads must be rebuilt after explicit external visual permission.
export function conceptRequest(
  b: Brief,
  assets: Asset[],
  model: ConceptModel,
  mode: "offline" | "external" = "offline",
) {
  checkInventory(b, assets);
  verify(
    model === "gpt-4o-mini" || model === "gpt-5.4" || model === "gpt-6-luna",
    "unsupported model",
    "rejected",
  );
  if (mode !== "offline")
    verify(
      assets.every((a) => a.allowDirector === true),
      "external visual consent missing",
      "rejected",
    );
  const brief = {
    advertiser: safe(b.brand),
    request: b.direction,
    subject: safe(b.subject),
    audience: safe(b.audience),
    objective: safe(b.objective),
    identity: safe(b.identity),
    language: safe(b.locale || "ar"),
    durationSeconds: 8,
    aspect: "9:16",
    fixedLines: Object.entries(b.copy)
      .filter(([k, v]) => k !== "action" && v)
      .map(([, v]) => safe(v)),
    fixedClosingLine: safe(b.copy.action || ""),
    constraints: constraints(b, assets),
  };
  const content: (
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string; detail: "low" } }
  )[] = [{ type: "text", text: JSON.stringify(brief) }];
  for (const a of assets) {
    verify(!/^(?:sk-|key_|token_)/i.test(a.id), "unsafe asset id", "rejected");
    const views = visibleEvidence(a);
    const info = {
      assetId: a.id,
      kind: a.kind,
      protected: a.protected.map(safe),
      composition: safe(a.composition || ""),
      evidence: safe(a.action?.description || a.visibleAction || ""),
      synthetic: a.origin?.startsWith("generated") ?? false,
      motion:
        a.kind === "footage"
          ? "Only the recorded view and event, preserve the full gesture"
          : "Flat still, no physical motion or new angle",
      text: a.kind === "design" || a.action ? "No overlay" : "Keep label clear",
      previewTimes: views.map((v) => v.seconds),
    };
    content.push({ type: "text", text: JSON.stringify(info) });
    for (const view of views)
      content.push({
        type: "image_url",
        image_url: { url: view.url, detail: "low" },
      });
  }
  return {
    model,
    store: false,
    max_completion_tokens: 1800,
    messages: [
      { role: "system", content: conceptSystem },
      { role: "user", content },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "AdvertisingConcept",
        strict: true,
        schema: conceptSchema,
      },
    },
  };
}

function object(
  value: unknown,
  fields: readonly string[],
): asserts value is Record<string, unknown> {
  verify(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === fields.length &&
      fields.every((k) => Object.hasOwn(value, k)),
    "unexpected or missing fields",
    "rejected",
  );
}
function strings(value: Record<string, unknown>, except?: string) {
  for (const [k, v] of Object.entries(value))
    if (k !== except) {
      verify(
        typeof v === "string" && v.length <= 900,
        "invalid text",
        "rejected",
      );
      // Narrative notes may describe a visual display. Never exempt customer-facing copy.
      const narrative=["shotDescription","visibleEvent","idea","whatViewersShouldUnderstand"].includes(k)
      safe(narrative?v.replace(/(?<![\p{L}\p{M}])(?:تُ?عرض|عرض)(?=\s+(?:نظيف|أنظف|وسيلة الحجز|العبوة|المنتج|الصورة|بصري)(?![\p{L}\p{M}]))/gu,"إظهار"):v);
    }
}
// Accept provider JSON only after checking its shape again at the trust boundary.
export function parseConcept(value: unknown): Concept {
  object(value, conceptSchema.required);
  strings(value, "beats");
  verify(
    Array.isArray(value.beats) &&
      value.beats.length > 0 &&
      value.beats.length <= 10,
    "missing or excessive beats",
  );
  const spec = conceptSchema.properties.beats.items;
  for (const x of value.beats) {
    object(x, spec.required);
    strings(x);
    verify(
      spec.properties.sourceMode.enum.some((k) => k === x.sourceMode) &&
        spec.properties.change.enum.some((k) => k === x.change),
      "unrecognized source or event",
      "rejected",
    );
    verify(
      x.sourceMode === "existing" ? !!x.assetId : x.assetId === "",
      "source binding",
      "rejected",
    );
  }
  const result = value as unknown as Concept;
  verify(
    [result.idea, result.audience, result.whatViewersShouldUnderstand].every(
      (v) => v.trim(),
    ),
    "incomplete idea",
  );
  verify(result.closingLine.trim(), "missing closing line");
  verify(
    result.beats.every(
      (x) => x.visibleEvent.trim() && x.shotDescription.trim(),
    ) && result.beats.some((x) => x.change !== "hold"),
    "missing visible event",
  );
  return result;
}
export const fromCompletion = (raw: unknown): unknown => readCompletion(raw);
const normalized = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{M}ـ]/gu, "");
function language(text: string, locale: string) {
  if (/^(ar|arabic|العربية|ur|urdu)(?:-|$)/i.test(locale))
    return /\p{Script=Arabic}/u.test(text);
  if (/^(zh|chinese)/i.test(locale)) return /\p{Script=Han}/u.test(text);
  if (/^(en|english|es|spanish|fr|french)/i.test(locale))
    return (
      /\p{Script=Latin}/u.test(text) &&
      !/[\p{Script=Arabic}\p{Script=Han}]/u.test(text)
    );
  return false;
}
export function validateCopy(b: Brief, c: Concept, assets: Asset[]) {
  const lines = c.beats.map((x) => x.screenLine).filter(Boolean);
  const all = [...lines, c.closingLine],
    fixed = Object.entries(b.copy)
      .filter(([k, v]) => k !== "action" && v)
      .map(([, v]) => v);
  verify(
    !b.copy.action || b.copy.action === c.closingLine,
    "fixed closing line changed",
  );
  verify(
    fixed.every((v) => lines.filter((line) => line === v).length === 1) &&
      (!fixed.length || lines.length === fixed.length),
    "fixed lines changed",
  );
  verify(
    new Set(all.map(normalized)).size === all.length,
    "duplicate or orphan copy",
  );
  const labels = [b.brand, ...assets.flatMap((a) => a.protected)].filter(
    Boolean,
  );
  for (const text of all) {
    verify(
      text === text.trim() && text.length <= 50 && detail(text, 50) === text,
      "copy length or normalization",
    );
    verify(
      language(text, b.locale || "ar") || labels.includes(text),
      "copy language requires review",
    );
    for (const label of labels) {
      if (text.toLowerCase().includes(label.toLowerCase()))
        verify(text.includes(label), "brand spelling changed");
    }
  }
  verify(
    language(c.idea, b.locale || "ar") &&
      language(c.whatViewersShouldUnderstand, b.locale || "ar") &&
      c.beats.every((x) => language(x.visibleEvent, b.locale || "ar")),
    "concept language requires review",
  );
  const claims =
    /guarantee|clinically|certified|best in|number one|cure|مضمون|نضمن|الأفضل|افضل|يعالج|شفاء|معتمد|نتيجة مؤكدة|شهادة عميل|testimonia|garanti|garantizado|保证|ضمانت/iu;
  const notes = [
    c.idea,
    c.whatViewersShouldUnderstand,
    ...c.beats.flatMap((x) => [x.visibleEvent, x.shotDescription, x.soundCue]),
  ];
  verify(
    ![...all, ...notes].some((v) => claims.test(v)) &&
      !all.some(
        (v) =>
          /\p{N}/u.test(v) &&
          !fixed.includes(v) &&
          v !== b.copy.action &&
          !labels.includes(v),
      ),
    "unverified claim",
  );
}
export function distinctChanges(beats: Beat[]) {
  return new Set(
    beats
      .filter((x) => x.change !== "hold")
      .map((x) => normalized(x.visibleEvent)),
  ).size;
}
