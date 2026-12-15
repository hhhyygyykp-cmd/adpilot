import "server-only";

import type {
  Business,
  CampaignFacts,
  ConceptSet,
  HistoryItem,
  MarketingPlan,
} from "../types";
import { emptyConceptSet } from "./concepts";
import {
  type ToolName,
  type ToolResult,
} from "./tools";

export type AgentRun = {
  plan: MarketingPlan;
  concepts: ConceptSet;
  trace: ToolResult[];
};

export { reuseFromHistory } from "./context";

export async function runMarketingAgent(input: {
  customerId: string;
  business: Business;
  facts: CampaignFacts;
  prompt: string;
  history: HistoryItem[];
  reusedFromHistory: string[];
  historyNote?: string;
  campaignId?: string;
  language?: "en" | "ar";
  conversation?: Array<{ role: string; text: string }>;
  paidImageCount?: number;
  paidVideoCount?: number;
}): Promise<AgentRun> {
  const { runCampaignMarketingTurn } = await import("./marketing-server");
  const result = await runCampaignMarketingTurn({
    business: input.business,
    campaignId: input.campaignId || "",
    text: input.prompt,
    language: input.language || "en",
    history: input.conversation || [],
    facts: {
      productName: input.facts.productName,
      offer: input.facts.offer,
      objective: input.facts.objective,
      audience: input.facts.audienceNote,
      format: input.facts.formatPreference,
    },
    paidImageCount: input.paidImageCount ?? 0,
    paidVideoCount: input.paidVideoCount ?? 0,
  });
  return {
    plan: result.plan,
    concepts: result.concepts.concepts.length ? result.concepts : emptyConceptSet(),
    trace: [],
  };
}


export function emptyPlan(
  input: {
    facts: CampaignFacts;
    history: HistoryItem[];
    reusedFromHistory: string[];
    historyNote?: string;
  },
  trace: ToolResult[],
): MarketingPlan {
  return {
    objective: input.facts.objective,
    verifiedFacts: [],
    preferences: [],
    history: input.history,
    measuredInsights: [
      {
        label: "Campaign performance",
        value: "None on file.",
        available: false,
      },
    ],
    hypotheses: [],
    audience: "",
    angle: "",
    framework: null,
    hooks: [],
    creativeDirection: "",
    cta: "",
    missing: [],
    evidence: [],
    toolsUsed: usedTools(trace),
    orchestrator: "structured",
    reusedFromHistory: input.reusedFromHistory,
    historyNote: input.historyNote ?? "",
  };
}

function usedTools(trace: ToolResult[]): string[] {
  return trace.filter((item) => item.ok).map((item) => item.tool as ToolName);
}

export function planSummary(language: "en" | "ar", plan: MarketingPlan, businessName: string): string {
  const framework = plan.framework?.name ?? (language === "ar" ? "نهج بسيط" : "a simple approach");
  const history = plan.historyNote
    ? ` ${plan.historyNote}`
    : plan.history.length > 0
      ? language === "ar"
        ? ` رجعت إلى ${plan.history.length} ملخصاً سابقاً لنفس المنتج.`
        : ` I used ${plan.history.length} earlier brief(s) for the same product at ${businessName}.`
      : language === "ar"
        ? " لم أنسخ حملة سابقة."
        : " I did not copy a previous campaign.";
  const reused =
    plan.reusedFromHistory.length > 0
      ? language === "ar"
        ? ` أعدت استخدام: ${plan.reusedFromHistory.join("، ")}.`
        : ` Reused from history: ${plan.reusedFromHistory.join(", ")}.`
      : "";
  const performance = plan.measuredInsights.some((item) => item.available)
    ? language === "ar"
      ? " توجد نتائج حملات محفوظة."
      : " Measured campaign results are on file."
    : language === "ar"
      ? " لا توجد نتائج أداء محفوظة. الإعجابات ليست مبيعات."
      : " No performance results are on file. Likes are not sales.";
  if (language === "ar") {
    return `اخترت «${framework}» لأن ${plan.framework?.reason ?? "هذا ما تدعمه الحقائق"}.${history}${reused}${performance}`;
  }
  return `I chose ${framework} because ${plan.framework?.reason ?? "that is what the facts support."}${history}${reused}${performance}`;
}
