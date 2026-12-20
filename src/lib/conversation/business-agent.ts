import { businessEditReply, parseBusinessEdit } from "./business-edit";

export type BusinessAgentProfile = {
  name: string; productsServices: string; targetCustomers: string; location: string; marketingGoals: string;
};

export function isHelpRequest(text: string): boolean {
  return /^(?:please\s+)?(?:help(?:\s+me)?|i\s+need\s+help|can\s+you\s+help(?:\s+me)?)[.!]?$/i.test(text.trim())
    || /^(?:ساعدني|مساعدة|احتاج مساعدة|أحتاج مساعدة)$/.test(text.trim());
}

export function isYes(text: string): boolean {
  return /^(?:yes|yeah|yep|ok|okay|sure|نعم|أيوه|ايوه|إي|ايه|موافق)[.!]?$/i.test(text.trim());
}

export function isNo(text: string): boolean {
  return /^(?:no|nope|لا|لأ)[.!]?$/i.test(text.trim());
}

export function providerNotice(language: import("../types").Language): string {
  return language === "ar"
    ? "المساعد الذكي غير متاح الآن، لذلك أعتمد فقط على ما كتبته."
    : "The smart assistant is unavailable right now, so I’m using only what you told me.";
}

/** A provider problem, with no customer text and no credentials. */
export function providerIssue(input: { status?: number; error?: unknown }): { code: string; status?: number } {
  if (typeof input.status === "number") return { code: "provider_error", status: input.status };
  if (input.error instanceof Error && input.error.name === "TimeoutError") return { code: "timeout" };
  return { code: "request_failed" };
}

/** Conservative fallback: only save values literally supplied by the customer. */
export function extractBusinessDetails(text: string, context?: { profile: BusinessAgentProfile; previousAgentText: string }): Record<string, string> {
  const updates: Record<string, string> = {};
  if (/\?/.test(text) || isHelpRequest(text)) return updates;
  const compound = text.match(/^(.+?),\s*(?:it(?:'s|s| is)|we(?:'re| are)|located|based)\s+(?:in|on|at)\s+([^,.!?]+)[.!]?$/i);
  if (compound && context && !context.profile.productsServices && /(?:tell me about|what (?:do you|are your)|products|offer|business in your own words)/i.test(context.previousAgentText)) {
    updates.productsServices = compound[1].trim();
    updates.location = compound[2].trim();
    return updates;
  }
  const parts = text.split(/(?:[\n;.!?،]|\s+and\s+(?=(?:we|our|i|my)\b))/i);
  for (const part of parts) {
    const clause = part.trim().replace(/^[,\s]+|[,\s]+$/g, "");
    if (!clause || /\?/.test(clause)) continue;
    const edit = parseBusinessEdit(clause);
    if (edit) { updates[edit.key] = edit.value; continue; }
    const patterns: Array<[string, RegExp]> = [
      ["name", /^(?:my|our) business (?:is (?:called|named)|name is)\s+(.+)$/i],
      ["productsServices", /^(?:we|i)\s+(?:sell|offer|provide|make)\s+(.+)$/i],
      ["targetCustomers", /^(?:we|i)\s+(?:serve|target)\s+(.+)$/i],
      ["marketingGoals", /^(?:we|i)\s+(?:want|need)\s+(?!help\b)(.+)$/i],
      ["productsServices", /^(?:نبيع|نقدم|نصنع)\s+(.+)$/],
      ["location", /^(?:نحن\s+)?(?:في|مقرنا في)\s+(.+)$/],
      ["name", /^(?:اسم (?:العمل|المشروع)|اسمنا)\s+(?:هو\s+)?(.+)$/],
    ];
    for (const [key, pattern] of patterns) {
      const found = clause.match(pattern)?.[1]?.trim();
      if (found) { updates[key] = found.slice(0, 500); break; }
    }
  }
  // A short answer after the business prompt can be the product, including one word such as Chocolate.
  // Never replace products that are already saved, and never store yes, no, or a request for help.
  if (!Object.keys(updates).length && context && !context.profile.productsServices) {
    const phrase = text.trim();
    const asked = /(?:which (?:of your )?(?:products?|services?|items?)|أي (?:منتج|خدمة)|شو (?:المنتج|الخدمة)|what(?:['’]s| is| are)? (?:your |the )?(?:products?|services?)|what do you (?:sell|offer)|tell me about (?:the |your )?business in your own words|what products|products or services|شو منتجات|ما المنتجات|ماذا تبيع|ماذا تقدم|حدّثني عن العمل|بكلامك)/i.test(context.previousAgentText);
    if (asked && isProductPhrase(phrase)) updates.productsServices = phrase;
  }
  return updates;
}

function isProductPhrase(phrase: string): boolean {
  if (!phrase || isHelpRequest(phrase) || isYes(phrase) || isNo(phrase)) return false;
  if (/^(?:hi|hello|hey|thanks|thank you|مرحبا|مرحباً|السلام|شكرا|شكراً)$/i.test(phrase)) return false;
  const cleaned = phrase.replace(/[.!?؟]+$/u, "").trim();
  return /^[\p{L}\p{N}\s,&'’-]+$/u.test(cleaned) && cleaned.length >= 2 && cleaned.length <= 160;
}

export function pendingProductAddition(previousAgentText: string): string | null {
  const match = previousAgentText.match(/Should I add “([^”]+)” to your products/i)
    || previousAgentText.match(/Should I add "([^"]+)" to your products/i)
    || previousAgentText.match(/إضافة «([^»]+)» إلى منتجاتك/);
  const raw = match?.[1]?.trim() ?? "";
  const item = raw.replace(/^(?:also|and also|plus|and|أيضاً|ايضا|كمان|أضف|اضف)\s+/i, "").trim();
  if (!item || !isProductPhrase(item)) return null;
  return item;
}

export function mergeProducts(existing: string, addition: string): string {
  const item = addition.trim();
  if (!item) return existing;
  const parts = existing.split(/\s*,\s*|\s+and\s+/i).map((part) => part.trim()).filter(Boolean);
  if (parts.some((part) => part.toLocaleLowerCase() === item.toLocaleLowerCase())) return existing;
  return existing.trim() ? `${existing.trim()}, ${item}` : item;
}

export type BusinessTurn = {
  updates: Record<string, string>;
  reply?: string;
  decisive: boolean;
};

/** Deterministic reading of one customer line, including yes/no against the previous question. */
export function planBusinessTurn(input: {
  text: string;
  profile: BusinessAgentProfile;
  previousAgentText: string;
  language: import("../types").Language;
}): BusinessTurn {
  const text = input.text.trim();
  const pending = pendingProductAddition(input.previousAgentText);
  if (pending && isYes(text)) {
    const productsServices = mergeProducts(input.profile.productsServices, pending);
    return {
      decisive: true,
      updates: { productsServices },
      reply: input.language === "ar"
        ? `أضفت ${pending}. المنتجات الآن: ${productsServices}.`
        : `Added ${pending}. You now sell ${productsServices}.`,
    };
  }
  if (pending && isNo(text)) {
    const kept = input.profile.productsServices || (input.language === "ar" ? "ما هو محفوظ" : "what is already saved");
    return {
      decisive: true,
      updates: {},
      reply: input.language === "ar" ? `حسناً، سأبقي ${kept}.` : `Okay, I’ll keep ${kept}.`,
    };
  }
  if (isYes(text) || isNo(text)) return { decisive: true, updates: {}, reply: input.language === "ar" ? "لا يوجد تغيير بانتظار التأكيد." : "There isn’t a change waiting for confirmation." };
  const addition = text.match(/^(?:also|and also|plus|add|and)\s+(.+)$/i)?.[1]
    || text.match(/^(?:أيضاً|ايضاً|ايضا|كمان|أضف|اضف)\s+(.+)$/)?.[1];
  if (addition && isProductPhrase(addition.trim())) {
    const productsServices = mergeProducts(input.profile.productsServices, addition.trim());
    return {
      decisive: true,
      updates: { productsServices },
      reply: input.language === "ar"
        ? `أضفت ${addition.trim()}. المنتجات الآن: ${productsServices}.`
        : `Added ${addition.trim()}. You now sell ${productsServices}.`,
    };
  }
  const updates = extractBusinessDetails(text, { profile: input.profile, previousAgentText: input.previousAgentText });
  if (updates.productsServices && input.profile.productsServices && !/\bproducts?\b|\bالمنتجات\b/i.test(text)) {
    delete updates.productsServices;
  }
  return { decisive: false, updates };
}

export function recoverMissedFacts(input: {
  profile: BusinessAgentProfile;
  messages: Array<{ role: string; text: string; field?: string | null; skipped?: boolean }>;
}): Record<string, string> {
  const updates: Record<string, string> = {};
  const profile: BusinessAgentProfile = { ...input.profile };
  let previous = "";
  for (const item of input.messages.slice(-20)) {
    if (item.role === "agent") {
      previous = item.text;
      continue;
    }
    if (item.role !== "customer" || item.field === "name" || item.skipped) continue;
    const recovered = planBusinessTurn({ text: item.text, profile, previousAgentText: previous, language: "en" }).updates;
    for (const [key, value] of Object.entries(recovered)) {
      const current = profile[key as keyof BusinessAgentProfile] ?? "";
      if (!String(current).trim() && !updates[key]) {
        updates[key] = value;
        profile[key as keyof BusinessAgentProfile] = value;
      }
    }
  }
  return updates;
}

export function isMarketingRequest(text: string): boolean {
  return /\b(?:ad(?:vertis(?:e|ing|ement))?s?|campaigns?|marketing|promot(?:e|ion)|more (?:orders|sales|customers)|grow (?:my|our|the) business)\b|إعلان|اعلان|تسويق|حملة|حملات|ترويج|مبيعات/i.test(text);
}

export function fallbackBusinessReply(input: { text: string; profile: BusinessAgentProfile; updates: Record<string, string>; language: import("../types").Language }): string {
  const edits = Object.entries(input.updates);
  if (edits.length === 1) return businessEditReply({ key: edits[0][0], value: edits[0][1], language: input.language });
  if (edits.length > 1) {
    const values = edits.map(([, value]) => value).join(" · ");
    return input.language === "ar" ? `حفظت التفاصيل التي ذكرتها: ${values}. يمكننا تعديلها أو التخطيط للإعلان.` : `I saved the details you shared: ${values}. We can refine them or plan an ad.`;
  }
  if (/\b(?:what|which) (?:do you know|have you saved|is my business|details)\b|\bhow do you (?:see|seem|view) my business\b|ماذا تعرف|ما الذي حفظت/i.test(input.text)) {
    const known = [input.profile.name, input.profile.productsServices, input.profile.location, input.profile.targetCustomers, input.profile.marketingGoals].filter(Boolean).join(" · ");
    return input.language === "ar" ? `المحفوظ حالياً: ${known || "لا توجد تفاصيل بعد"}. يمكننا البدء بعرض المنتجات بوضوح ومعرفة العملاء المستهدفين.` : `From what you've shared: ${known || "I don't have enough details yet"}. A useful starting point is to show your products clearly and identify who you want to reach. I can't judge sales or performance without that information.`;
  }
  if (isHelpRequest(input.text)) {
    const name = input.profile.name.trim();
    const products = input.profile.productsServices.trim();
    if (input.language === "ar") {
      if (name && products) {
        return `أقدر أساعد ${name}. تبيع ${products}. إعلان مناسب يعرض هذه المنتجات بوضوح ويوضح طريقة الطلب. إذا عندك عرض حقيقي، اكتبه كما هو ولن أخترع سعراً.`;
      }
      return name
        ? `أقدر أساعد ${name}. ما الذي تبيعه حتى أقترح إعلاناً واحداً يعرضه؟`
        : "أقدر أساعدك. ما اسم العمل، وما الذي تبيعه؟";
    }
    if (name && products) {
      return `I can help ${name}. You sell ${products}. A useful next ad shows those products clearly and tells people how to order. If you have a real offer, tell me the exact words and I will not invent a price.`;
    }
    return name
      ? `I can help ${name}. What do you sell? Then I can suggest one ad that shows it.`
      : "I can help. What is the business called, and what do you sell?";
  }
  if (/\?$|كيف|لماذا|what|how|why/i.test(input.text)) {
    return input.language === "ar" ? "يمكنني مساعدتك في صياغة فكرة إعلان أو تحديث ملف عملك. أخبرني ما الذي تريد تحقيقه وسأقترح خطوة مناسبة." : "I can help shape an ad or update your business profile. Tell me what you want to achieve and I’ll suggest a practical next step.";
  }
  if (input.profile.productsServices) return input.language === "ar" ? `هل تقصد إضافة «${input.text}» إلى منتجاتك أم تغييرها؟` : `Should I add “${input.text}” to your products, or is this a different request?`;
  return input.language === "ar" ? "ما المنتجات أو الخدمات التي تقدمها؟" : "What products or services do you offer?";
}
