import type {
  Business,
  CampaignFacts,
  ConceptSet,
  MarketingConcept,
  MarketingPlan,
} from "../types";
import type { ConceptLane } from "../types";
import type { StrategyDraft } from "./brief";

export function emptyConceptSet(): ConceptSet {
  return {
    concepts: [],
    recommendedId: "",
    recommendationReason: "",
    selectedId: null,
    chosenBy: null,
  };
}

export function proposeConcepts(input: {
  business: Business;
  facts: CampaignFacts;
  plan: MarketingPlan;
  prompt?: string;
  strategies?: Array<{ id: ConceptLane; title: string; hook: string; headline: string; supportingCopy: string; benefit: string; visualConcept: string; format: "image" | "video"; cta: string }>;
}): ConceptSet {
  void input.business;
  void input.facts;
  void input.prompt;
  const planned = input.strategies;
  if (!planned || planned.length < 3) return emptyConceptSet();
  const concepts: MarketingConcept[] = planned.map((strategy) => ({
    id: strategy.id,
    lane: strategy.id,
    title: strategy.title,
    hook: strategy.hook,
    headline: strategy.headline,
    supportingCopy: strategy.supportingCopy,
    coreMessage: strategy.supportingCopy,
    audienceBenefit: strategy.benefit,
    creativeDirection: strategy.visualConcept,
    recommendedFormat: strategy.format,
    cta: strategy.cta,
  }));
  const recommendedId = planned[0].id;
  const recommendationReason = input.plan.framework?.reason || "Proposed from the saved brief.";

  return {
    concepts,
    recommendedId,
    recommendationReason,
    selectedId: null,
    chosenBy: null,
  };
}

export function modelConcepts(strategies: StrategyDraft[] | null, recommendedIndex: number): ConceptSet {
  if (!strategies?.length) return emptyConceptSet();
  const concepts = strategies.slice(0, 3).map((strategy, index): MarketingConcept => ({
    id: `strategy-${index + 1}`,
    lane: "strategy",
    title: strategy.title, hook: strategy.hook, headline: strategy.headline, supportingCopy: strategy.supportingCopy,
    coreMessage: strategy.supportingCopy, audienceBenefit: strategy.benefit, creativeDirection: strategy.visualDirection,
    recommendedFormat: strategy.format, cta: strategy.cta,
  }));
  return {
    concepts, recommendedId: concepts[recommendedIndex]?.id ?? concepts[0].id,
    recommendationReason: "", selectedId: null, chosenBy: null,
  };
}

export function conceptIntro(language: import("../types").Language, set: ConceptSet): string {
  const single = set.concepts.length === 1;
  if (language === "ar") return single
    ? "راجع الفكرة المقترحة وأكّدها إذا كانت مناسبة."
    : "اختَر الاتجاه الأقرب لهدفك، أو استخدم الاقتراح الموصى به.";
  return single
    ? "Review the proposed direction and confirm it if it fits."
    : "Choose the direction closest to your goal, or use the recommended option.";
}

export function isConceptSet(value: unknown): value is ConceptSet {
  if (!value || typeof value !== "object") return false;
  const data = value as ConceptSet;
  return Array.isArray(data.concepts) && data.concepts.length > 0;
}
