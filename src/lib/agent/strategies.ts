import { isNewProductIntent, advertisingThisBusiness } from "./context";
import type { Business, Campaign, CampaignFacts, ConceptLane, HistoryItem } from "../types";

export type AdStrategy = {
  id: ConceptLane;
  title: string;
  hook: string;
  headline: string;
  supportingCopy: string;
  visualConcept: string;
  benefit: string;
  cta: string;
  format: "image" | "video";
};

export type StrategyPlan = {
  strategies: [AdStrategy, AdStrategy, AdStrategy];
  recommendedId: ConceptLane;
  reason: string;
};

export function planStrategies(input: {
  business: Business;
  facts: CampaignFacts;
  prompt?: string;
  history?: HistoryItem[];
  performanceOnFile?: boolean;
}): StrategyPlan {
  const subject = subjectOf(input.facts, input.business, input.prompt ?? "");
  const audience = audienceOf(input.facts, input.business);
  const place = input.business.location.trim();
  const offer = verifiedOffer(input.facts.offer, subject);
  const objective = input.facts.objective?.trim() || `Promote ${subject}`;
  const earlier = relevantEarlier(input.history ?? [], subject);
  const performance = input.performanceOnFile === true;
  const cta = actionLine(objective, subject, input.business.name, offer);
  const where = place ? ` in ${place}` : "";
  const avoid = earlier
    ? ` This must look different from the earlier ad for ${earlier.productName || subject}, which was aimed at ${earlier.objective || "another goal"}.`
    : "";

  const proof: AdStrategy = {
    id: "appetite",
    title: "Show the work",
    hook: `See ${subject} before you decide.`,
    headline: clip(subject, 42),
    supportingCopy: advertisingThisBusiness({ prompt: input.prompt ?? "", productName: input.facts.productName, business: input.business })
      ? clip(businessDetail(input.business, subject), 110)
      : "",
    visualConcept: `Make ${subject} the clear hero${where}. Pick one detail that makes the product or work recognizable and show it clearly. Use a purposeful close or medium shot, directional light, believable textures and a quiet setting.${avoid}`,
    benefit: `${audience} can judge ${subject} from the thing itself.`,
    cta,
    format: formatFor("appetite", input.facts.formatPreference),
  };

  const customer: AdStrategy = {
    id: "lifestyle",
    title: "The customer's moment",
    hook: `${clip(audience, 48)} already know this moment.`,
    headline: clip(subject, 42),
    supportingCopy: "",
    visualConcept: `Show ${subject} in one recognizable moment for ${audience}. Frame one believable action with the product or service clearly visible in the foreground. Use natural gestures and light motivated by the setting.${avoid}`,
    benefit: `${audience} should feel the picture is about their situation, not a generic stock scene.`,
    cta,
    format: formatFor("lifestyle", input.facts.formatPreference),
  };

  const decision: AdStrategy = {
    id: "offer",
    title: offer ? "The verified offer" : "The next step",
    hook: offer ? `${offer} is the only price in this ad.` : "One clear next step. No invented discount.",
    headline: clip(decisionHeadline(objective, subject), 42),
    supportingCopy: "",
    visualConcept: `Make ${subject} the clear hero. Frame the full product or the result of the service with clean edges, a restrained palette and controlled highlights. Leave quiet space for the offer to be added later. Include people only when the brief calls for them.${avoid}`,
    benefit: offer
      ? `${audience} see ${offer} and a single way to act.`
      : `${audience} know the next step without a made-up price.`,
    cta,
    format: formatFor("offer", input.facts.formatPreference),
  };

  const strategies: [AdStrategy, AdStrategy, AdStrategy] = [proof, customer, decision];
  const recommendedId = recommend(input.facts, Boolean(offer), Boolean(earlier));
  const reason = [
    performance
      ? "Past campaign results are on file and were used in this choice."
      : "No measured campaign results are on file, so this choice comes from the brief and earlier briefs, not from ad performance.",
    recommendedId === "offer"
      ? offer
        ? `I recommend The verified offer because ${offer} is real and the goal is a concrete action.`
        : "I recommend The next step because you want a concrete action and there is no verified price to invent."
      : recommendedId === "lifestyle"
        ? "I recommend The customer's moment so this ad does not repeat the earlier one."
        : `I recommend Show the work so ${audience} can see ${subject} itself.`,
  ].join(" ");

  return { strategies, recommendedId, reason };
}

export function photographBrief(campaign: Pick<Campaign, "productName" | "offer" | "objective" | "audienceNote" | "formatPreference" | "originalPrompt" | "conceptSet">, business: Business): string {
  const selected = campaign.conceptSet?.concepts.find((item) => item.id === campaign.conceptSet?.selectedId);
  const plan = planStrategies({
    business,
    facts: {
      productName: campaign.productName,
      offer: campaign.offer,
      objective: campaign.objective,
      formatPreference: campaign.formatPreference,
      existingPhotosNote: null,
      mustAppear: null,
      audienceNote: campaign.audienceNote,
    },
    prompt: campaign.originalPrompt,
  });
  const lane = selected?.id ?? plan.recommendedId;
  return plan.strategies.find((item) => item.id === lane)?.visualConcept ?? plan.strategies[0].visualConcept;
}

export function selectedCopy(campaign: Pick<Campaign, "productName" | "offer" | "conceptSet"> & Partial<Pick<Campaign, "mustAppear" | "originalPrompt" | "objective">>, business: Pick<Business, "name" | "category" | "productsServices">): {
  headline: string;
  supportingCopy: string;
  offer: string | null;
  cta: string;
} {
  const selected = campaign.conceptSet?.concepts.find((item) => item.id === campaign.conceptSet?.selectedId);
  const requested = campaign.mustAppear?.trim() || "";
  const text = requested && !/^(?:the |my |our |brand )?(?:logo|product|photo|image|شعار)$/i.test(requested) ? requested.replace(/^["“«']|["”»']$/g, "") : "";
  const requestedCta = campaign.originalPrompt?.match(/^Call to action:\s*(.+)$/im)?.[1]?.trim();
  const oldProducts = business.productsServices.split(/[,;\n]/).map((item) => item.trim()).filter((item) => item.length >= 3 && !campaign.productName?.toLowerCase().includes(item.toLowerCase()));
  const mentionsOtherProduct = (value: string) => oldProducts.some((item) => value.toLowerCase().includes(item.toLowerCase()));
  const subject = campaign.productName || business.name;
  const headline = selected?.headline || selected?.hook || subject;
  const supporting = selected?.supportingCopy || "";
  const internalCopy = /\b(?:verified offer|nothing else is added|no verified price|does not invent|no earlier campaign|do not invent|should recognize the moment)\b/i;
  const genericAudienceHeadline = /^For (?:people|customers)\b/i.test(headline);
  const offer = verifiedOffer(campaign.offer, subject);
  const cta = selected?.cta;
  const genericCta = !cta || /^(?:Choose\s|Learn more$|اعرف المزيد$)/i.test(cta) || (!offer && /^Get this offer$/i.test(cta));
  const finalHeadline = text || (mentionsOtherProduct(headline) || genericAudienceHeadline ? subject : headline);
  const repeatsHeadline = repeatedAdCopy(supporting, business.name, subject, finalHeadline);
  let action = genericCta ? actionLine(campaign.objective || "", subject, business.name, offer) : cta;
  if (promotedService(campaign.productName, business)) {
    if (action === "Learn more") action = "Explore services";
    if (action === "اعرف المزيد") action = "تعرّف على الخدمات";
  }
  return {
    headline: finalHeadline,
    supportingCopy: repeatsHeadline || mentionsOtherProduct(supporting) || internalCopy.test(supporting) ? "" : clip(supporting, 80),
    offer,
    cta: requestedCta || action,
  };
}

function subjectOf(facts: CampaignFacts, business: Business, prompt: string): string {
  const named = facts.productName?.trim() ?? "";
  const generic = /^(the\s+)?(offer|offering|product|item|ad|advertisement)s?$/i.test(named);
  if (named && !generic) return named;
  if (isNewProductIntent(prompt)) {
    const cleaned = prompt.replace(/^(please\s+)?(i\s+want\s+to\s+)?(promote|advertise|sell)\s+/i, "").trim();
    return cleaned.slice(0, 80) || business.name;
  }
  const listed = business.productsServices.split(/[,;\n]/).map((part) => part.trim()).find((part) => part.length >= 3);
  if (listed) return listed;
  const cleaned = prompt.replace(/^(please\s+)?(i\s+want\s+to\s+)?(promote|advertise|sell)\s+/i, "").trim();
  return cleaned.slice(0, 80) || business.name;
}

function audienceOf(facts: CampaignFacts, business: Business): string {
  return facts.audienceNote?.trim() || business.targetCustomers.trim() || "the people this business already serves";
}

export function copyKey(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function repeatedAdCopy(value: string, brand: string, subject: string, headline: string): boolean {
  const key = copyKey(value);
  return [brand, subject, headline, `${brand} ${subject}`, `${brand} ${headline}`, `${brand} offers ${subject}`, `${brand} offers ${headline}`, `${brand} offers ${brand}`, `${brand} يقدم ${subject}`, `${brand} تقدم ${subject}`].some((line) => copyKey(line) === key);
}

export function businessDetail(business: Pick<Business, "name" | "description">, subject: string): string {
  const description = business.description.trim();
  if (repeatedAdCopy(description, business.name, subject, subject)) return "";
  return description;
}

export function promotedService(productName: string | null, business: Pick<Business, "name" | "category">): "beauty" | "other" | null {
  const subject = productName?.trim() || business.name;
  const isBusiness = copyKey(subject) === copyKey(business.name);
  const context = isBusiness ? `${business.name} ${business.category}` : subject;
  // A service business can also advertise a specific retail product.
  if (!isBusiness && /\b(?:bottle|cream|serum|oil|shampoo|cleanser|spray|kit|product)\b|كريم|زيت|شامبو/i.test(subject)) return null;
  if (/\b(?:spa|salon|barber(?:shop)?|facials?|massages?|manicures?|pedicures?|haircuts?)\b|سبا|صالون|تدليك|مساج/i.test(context)) return "beauty";
  if (/\b(?:service|consultation|appointment|repair|clinic|laundry|cleaning|workshop|tutoring|agency)\b|خدمات|عيادة|استشارة|تنظيف|صيانة/i.test(context)) return "other";
  return null;
}

function verifiedOffer(offer: string | null, subject: string): string | null {
  const text = offer?.trim() ?? "";
  const key = copyKey(text);
  if (!text || /^(none|n\/a|no offer|skip)$/i.test(text) || ["offer", "special offer", copyKey(`${subject} offer`), copyKey(`offer on ${subject}`), "عرض", copyKey(`عرض ${subject}`)].includes(key)) return null;
  return text;
}

function relevantEarlier(history: HistoryItem[], subject: string): HistoryItem | null {
  const needle = subject.toLowerCase();
  return history.find((item) => {
    const name = item.productName?.toLowerCase() ?? "";
    return name && (name.includes(needle) || needle.includes(name));
  }) ?? null;
}

function actionLine(objective: string, subject: string, business: string, offer: string | null): string {
  const text = objective.toLowerCase();
  if (/order|sales|طلب|مبيعات/.test(text)) return offer ? `Order now` : `Order ${clip(subject, 18)}`;
  if (/\bbook(?:ing)?\b|appoint|حجز/.test(text)) return `Book ${clip(subject, 22)}`;
  if (/inquir|lead|استفسار/.test(text)) return `Ask about ${clip(subject, 18)}`;
  if (/visit|footfall|زيار/.test(text)) return `Visit ${clip(business, 18)}`;
  const arabic = /\p{Script=Arabic}/u.test(`${subject} ${objective}`);
  if (offer) return arabic ? "اكتشف العرض" : "Explore the offer";
  return arabic ? "اعرف المزيد" : "Learn more";
}

function decisionHeadline(objective: string, subject: string): string {
  const text = objective.toLowerCase();
  if (/\bbook(?:ing)?\b|appoint|حجز/.test(text)) return `Book ${subject}`;
  if (/order|sales|طلب|مبيعات/.test(text)) return `Order ${subject}`;
  if (/visit|زيار/.test(text)) return `Come for ${subject}`;
  if (/inquir|lead|استفسار/.test(text)) return `Ask about ${subject}`;
  return subject;
}

function formatFor(lane: ConceptLane, preference: CampaignFacts["formatPreference"]): "image" | "video" {
  if (preference === "image") return "image";
  if (preference === "video" || preference === "both") return "video";
  return lane === "lifestyle" ? "video" : "image";
}

function recommend(facts: CampaignFacts, hasOffer: boolean, hasEarlier: boolean): ConceptLane {
  const objective = facts.objective ?? "";
  const wantsAction = /order|sales|\bbook(?:ing)?\b|appoint|inquir|lead|visit|طلب|مبيعات|حجز|استفسار|زيار/i.test(objective);
  if (hasOffer && wantsAction) return "offer";
  if (!hasOffer && wantsAction) return "offer";
  if (hasEarlier) return "lifestyle";
  return "appetite";
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).replace(/\s+\S*$/, "").trim() || clean.slice(0, max - 1)}…`;
}
