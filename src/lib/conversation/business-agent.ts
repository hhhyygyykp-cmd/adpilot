import { businessEditReply, parseBusinessEdit } from "./business-edit";

export type BusinessAgentProfile = {
  name: string; productsServices: string; targetCustomers: string; location: string; marketingGoals: string;
};

/** Conservative fallback: only save values literally supplied by the customer. */
export function extractBusinessDetails(text: string, context?: { profile: BusinessAgentProfile; previousAgentText: string }): Record<string, string> {
  const updates: Record<string, string> = {};
  if (/\?/.test(text)) return updates;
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
      ["marketingGoals", /^(?:we|i)\s+(?:want|need)\s+(.+)$/i],
      ["productsServices", /^(?:نبيع|نقدم|نصنع)\s+(.+)$/],
      ["location", /^(?:نحن\s+)?(?:في|مقرنا في)\s+(.+)$/],
      ["name", /^(?:اسم (?:العمل|المشروع)|اسمنا)\s+(?:هو\s+)?(.+)$/],
    ];
    for (const [key, pattern] of patterns) {
      const found = clause.match(pattern)?.[1]?.trim();
      if (found) { updates[key] = found.slice(0, 500); break; }
    }
  }
  // A short answer to an explicit product question may be a product list, but
  // do not silently replace an existing product list with an ambiguous reply.
  if (!Object.keys(updates).length && context && !context.profile.productsServices &&
      /(?:what (?:do you (?:sell|offer)|products)|what products|ماذا تبيع)/i.test(context.previousAgentText) &&
      /^[\p{L}\p{N}\s,&-]{2,80}$/u.test(text.trim())) updates.productsServices = text.trim();
  return updates;
}

export function isMarketingRequest(text: string): boolean {
  return /\b(?:ad(?:vertis(?:e|ing|ement))?s?|campaigns?|marketing|promot(?:e|ion)|more (?:orders|sales|customers)|grow (?:my|our|the) business)\b|إعلان|اعلان|تسويق|حملة|حملات|ترويج|مبيعات/i.test(text);
}

export function fallbackBusinessReply(input: { text: string; profile: BusinessAgentProfile; updates: Record<string, string>; language: "en" | "ar" }): string {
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
  if (/\?$|كيف|لماذا|what|how|why/i.test(input.text)) {
    return input.language === "ar" ? "يمكنني مساعدتك في صياغة فكرة إعلان أو تحديث ملف عملك. أخبرني ما الذي تريد تحقيقه وسأقترح خطوة مناسبة." : "I can help shape an ad or update your business profile. Tell me what you want to achieve and I’ll suggest a practical next step.";
  }
  if (input.profile.productsServices) return input.language === "ar" ? `هل تقصد إضافة «${input.text}» إلى منتجاتك أم تغييرها؟` : `Should I add “${input.text}” to your products, or is this a different request?`;
  return input.language === "ar" ? "ما المنتجات أو الخدمات التي تقدمها؟" : "What products or services do you offer?";
}
