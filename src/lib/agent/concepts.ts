import type {
  Business,
  CampaignFacts,
  ConceptSet,
  MarketingConcept,
  MarketingPlan,
} from "../types";
import type { ConceptLane } from "../types";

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

export function conceptIntro(language: "en" | "ar", set: ConceptSet): string {
  if (language === "ar") {
    return `جهّزت ثلاثة اتجاهات مختلفة. ${set.recommendationReason} اختر واحداً، أو اتركني أختار.`;
  }
  return `I prepared three different directions. ${set.recommendationReason} Pick one, or let me choose.`;
}

export function isConceptSet(value: unknown): value is ConceptSet {
  if (!value || typeof value !== "object") return false;
  const data = value as ConceptSet;
  return Array.isArray(data.concepts) && data.concepts.length > 0;
}
