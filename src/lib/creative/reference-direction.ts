import type { BrandColors, ReferenceElements, ReferenceTypography } from "../types";
import type { CreativeBrief } from "../agent/brief";

export const referenceLooks = ["luxury", "editorial", "minimal", "lifestyle", "commercial"] as const;
export type ReferenceLook = typeof referenceLooks[number];

type Direction = {
  look: ReferenceLook;
  styles: ReferenceTypography;
  elements: ReferenceElements;
  negativeSpace: string;
};

type BriefDirection = Pick<CreativeBrief, "objective" | "mood" | "artDirection" | "composition" | "language" | "palette" | "subject">;

const categoryLook: Record<NonNullable<CreativeBrief["subject"]>["kind"], ReferenceLook> = {
  vehicle: "minimal", real_estate: "editorial", food: "lifestyle", service: "lifestyle",
  app: "minimal", digital_product: "minimal", person: "editorial", product: "commercial",
  brand: "luxury", business: "editorial", event: "commercial",
};

const looks = {
  luxury: { family: "editorial", size: 94, weight: "regular", position: "top", inks: ["#edd2a3", "#261914"] },
  editorial: { family: "editorial", size: 82, weight: "bold", position: "middle", inks: ["#251813", "#f7ebd9"] },
  minimal: { family: "sans", size: 69, weight: "regular", position: "top", inks: ["#e9dfd0", "#24211d"] },
  lifestyle: { family: "sans", size: 76, weight: "regular", position: "bottom", inks: ["#f9e9d6", "#36271d"] },
  commercial: { family: "sans", size: 86, weight: "bold", position: "top", inks: ["#fff4e4", "#23160f"] },
} as const;

export function referenceDirection(brief: BriefDirection, brand: BrandColors, override?: ReferenceLook): Direction {
  const objective = brief.objective ?? "";
  const direction = [brief.mood, brief.artDirection, brief.composition].filter(Boolean).join(" ");
  const action = /\b(?:sales?|conversion|bookings?|orders?|leads?|sign.?ups?|reservations?|website visits?)\b|مبيعات|شراء|طلبات|حجز|تسجيل|زيارات الموقع/iu.test(objective);
  const explain = /\b(?:comparison|compare|consideration|explain|features?|education)\b|مقارنة|شرح|مواصفات|توضيح/iu.test(objective);
  const look = override ?? (
    /\b(?:bold|graphic|direct response|commercial)\b|جريء|تجاري/iu.test(direction) ? "commercial"
    : /\b(?:minimal|restrained|understated|clean)\b|بسيط|هادئ/iu.test(direction) ? "minimal"
    : /\b(?:luxur\w*|premium|refined|elegant)\b|فخم|فخامة|راقي|أنيق/iu.test(direction) ? "luxury"
    : /\b(?:editorial|architectur\w*|magazine|gallery)\b|تحريري|مجلة/iu.test(direction) ? "editorial"
    : /\b(?:lifestyle|everyday|routine|in use|outdoor)\b|يومي|روتين|في الاستخدام/iu.test(direction) ? "lifestyle"
    : brief.subject ? categoryLook[brief.subject.kind] : action ? "commercial" : "editorial"
  );
  const picked = looks[look];
  const readingEdge = brief.language === "ar" ? "right" : "left";
  const align = look === "luxury" ? "center" : readingEdge;
  const colors = [...new Set([brand.primary, brand.accent, ...picked.inks, ...(brief.palette ?? [])]
    .filter((value): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)))].slice(0, 4);
  return {
    look,
    styles: {
      headline: { family: picked.family, weight: picked.weight, size: picked.size, position: picked.position, align, colors },
      support: { family: "sans", weight: "regular", size: 34, align, colors },
      cta: { family: "sans", weight: "bold", size: action ? 42 : 34, align, colors },
    },
    elements: { headline: true, support: explain, cta: action || Boolean(brief.subject) },
    negativeSpace: picked.position === "bottom"
      ? "Keep a clean lower-side area with even light and place the subject beside it."
      : picked.position === "middle"
      ? "Leave a calm vertical column beside the subject with consistent brightness."
      : "Leave a calm area above or diagonally beside the subject with consistent brightness.",
  };
}
