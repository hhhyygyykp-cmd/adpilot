import { businessDetail, copyKey, promotedService, selectedCopy } from "../agent/strategies";
import type { Business, Campaign } from "../types";

export function draftInstagramCaption(campaign: Campaign, business: Pick<Business, "name" | "category" | "description" | "productsServices" | "preferredLanguage">): string {
  const contact = campaign.marketingPlan?.adContact;
  if (contact) {
    const brief = campaign.marketingPlan?.creativeBrief;
    const subject = campaign.productName?.trim() || business.name;
    const caption = (brief?.caption || subject).split(/(?<=[.!?؟])\s+|[\r\n]+/u)
      .filter(line => !/(?:\b(?:dm|message|whats\s?app|call|contact|inbox|visit|website)\b|راسل|واتس|اتصل|تواصل|الخاص|للاستفسار|للحجز|للطلب|https?:|www\.|[\p{N}][\p{N} ()+-]{6,})/iu.test(line))
      .join(" ").trim() || subject;
    return [caption.slice(0, 2050), contact.line].filter(Boolean).join("\n\n");
  }
  const requested = campaign.originalPrompt.match(/^Instagram caption:[ \t]*(.+)$/im)?.[1]?.trim();
  if (requested) return requested.slice(0, 2200);
  const approvedBrief = campaign.marketingPlan?.creativeBrief;
  if (approvedBrief?.verification === "catalog_context" && approvedBrief.caption) return approvedBrief.caption.slice(0, 2200);
  const name = business.name.trim();
  const subject = campaign.productName?.trim() || name;
  const brandAd = copyKey(subject) === copyKey(name);
  const arabic = business.preferredLanguage === "ar";
  const service = promotedService(campaign.productName, business);
  const { offer } = selectedCopy(campaign, business);
  const description = businessDetail(business, subject).replace(/\s+/g, " ");
  const relevantDescription = description && (brandAd || copyKey(description).includes(copyKey(subject))) && description.length <= 260
    ? sentence(description)
    : "";
  const listedServices = business.productsServices.split(/[,;،\n]/).map((item) => item.trim())
    .filter((item) => item && item.length <= 64 && ![name, subject, business.category].some((text) => copyKey(text) === copyKey(item)))
    .slice(0, 3);
  const serviceList = brandAd && service && listedServices.length && !relevantDescription
    ? `${arabic ? "تعرّف على" : "Explore"} ${new Intl.ListFormat(arabic ? "ar" : "en").format(listedServices)}.`
    : "";

  let opening = arabic ? `اكتشف ${subject} عن قرب.` : `Take a closer look at ${subject}.`;
  if (service === "beauty" && brandAd) {
    opening = arabic ? `لحظة عناية لنفسك في ${name}.` : `Make time for a little care at ${name}.`;
  } else if (service) {
    opening = arabic ? `تخطط لموعد قريب؟ تعرّف على ${subject}.` : `Planning your next appointment? Explore ${subject}.`;
  }

  const objective = campaign.objective ?? "";
  const customAction = campaign.originalPrompt.match(/^Call to action:[ \t]*(.+)$/im)?.[1]?.trim();
  let action = arabic ? "اسأل عن التفاصيل والتوفّر." : "Ask about details and availability.";
  if (brandAd && service) {
    action = arabic ? "تواصل للاستفسار عن الخدمات والمواعيد المتاحة." : "Ask about available services and appointments when you plan your visit.";
  } else if (/book|appointment|حجز|موعد/i.test(objective)) {
    action = arabic ? "استفسر عن المواعيد المتاحة وطريقة الحجز." : "Ask about availability and how to book.";
  } else if (/order|purchase|sales|طلب|شراء|مبيعات/i.test(objective)) {
    action = arabic ? "اسأل عن التوفّر وطريقة الطلب." : "Ask about availability and how to order.";
  } else if (/visit|زيار/i.test(objective)) {
    action = arabic ? "تواصل للاستفسار عن أوقات الزيارة." : "Get in touch to plan your visit.";
  }

  const terms = offer ? sentence(`${arabic ? "العرض" : "Offer"} — ${offer}`) : "";
  return [opening, relevantDescription || serviceList, terms, customAction || action].filter(Boolean).join("\n\n").slice(0, 2200);
}

function sentence(text: string): string {
  return /[.!?؟…]$/.test(text) ? text : `${text}.`;
}
