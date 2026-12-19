import assert from "node:assert/strict";
import { isLoopback, lunaEndpoint, lunaModel, sunburstGenerationEndpoint } from "./ios-provider-requests.mjs";
import { workflowGeneratedImage } from "./ios-workflow-text-ad.mjs";

const brief = (fields) => ({
  products: [], format: "image", aspectRatio: "4:5", channel: "instagram", destinationUrl: null,
  insight: null, insightBasis: null, sellingProposition: null, message: null, mood: null, palette: [],
  supportingCopy: "", environment: "", ...fields,
});

const car = brief({
  subject: { name: "2026 Audi", kind: "vehicle" },
  objective: "Find a buyer", audience: "Local drivers looking for a premium car", concept: "Ready for its next driver",
  artDirection: "A sleek dark sedan on a quiet street at dusk, photographed like a premium automotive campaign.",
  composition: "Car across the lower two thirds with calm space at the top for the headline",
  lighting: "Warm dusk light with soft reflections", headline: "2026 Audi for Sale",
  caption: "My 2026 Audi is looking for its next driver. Send me a message for the details.", cta: "Send Message",
});

const apartment = brief({
  subject: { name: "شقتي في عمان", kind: "real_estate" },
  objective: "إيجاد مشترٍ", audience: "عائلات تبحث عن سكن في عمان", concept: "بيتك الجاي",
  artDirection: "غرفة جلوس مضيئة بإطلالة على المدينة وقت الغروب، بأسلوب تصوير عقاري فاخر.",
  composition: "المساحة الهادئة في الثلث العلوي للعنوان", lighting: "ضوء غروب دافئ",
  headline: "شقة للبيع في عمان", caption: "شقتي في عمان جاهزة لأهلها الجدد. راسلني لمعرفة التفاصيل.", cta: "راسلنا للتفاصيل",
});

const bike = brief({
  subject: { name: "Ferrari F8", kind: "vehicle" },
  objective: "Find a buyer", audience: "Weekend riders", concept: "Ride further",
  artDirection: "A road bike leaning on a sunlit wall.", composition: "Bike right, calm space left for the headline",
  lighting: "Bright morning light", headline: "Ready to ride", caption: "My bike is ready for a new rider. Send me a message.",
  cta: "Send Message",
});

const turns = {
  "بدي اعلان لنظاراتي": { status:"question", tool:"none", intent:"conversation", reply:"نظاراتك شمسية ولا طبية؟", question:{about:"product",text:"نظاراتك شمسية ولا طبية؟"} },
  "شمسيه": { tool:"save_brief",status:"working",intent:"create_ad", reply:"الفكرة تبرز النظارات كلمسة تعبر عن أسلوبك.", action:"save_draft",
    brief:brief({subject:null,objective:"زيادة الوعي والتفاعل",audience:"everyone",concept:"اختيار النظارات كلمسة تعبّر عن أسلوبك",
      artDirection:"صورة تبرز النظارات في ضوء طبيعي",composition:"لقطة قريبة للنظارات",lighting:"ضوء طبيعي",
      headline:"إطلالتك على ذوقك",caption:"أي ستايل يمثلك اليوم؟",cta:"راسلنا"})},
  "I’d like to create an advertisement.": { intent: "conversation", reply: "Happy to help. What would you like to advertise?" },
  "my car": { intent: "conversation", reply: "Nice. Are you selling it, and what make and year is it?" },
  "selling it, it's an audi ٢٠٢٦": { intent: "conversation", reply: "Got it, a 2026 Audi for sale. Anything else to include?" },
  "do ad": { intent: "create_ad", reply: "I’ll create a simple sale ad for your 2026 Audi.", brief: car, action: "save_draft" },
  "بدي اعلان لبيع شقتي في عمان": { intent: "create_ad", reply: "فكرة حلوة، خلّينا نخلي الناس يتخيلوا حياتهم فيها.", brief: apartment, action: "save_draft" },
  "Create an ad for my bike": { intent: "create_ad", reply: "Let’s show it ready for the road.", brief: bike, action: "save_draft" },
};

const localFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (isLoopback(url)) return localFetch(input, options);
  if (url.href === sunburstGenerationEndpoint) {
    const { prompt } = JSON.parse(options.body);
    if (/\b(?:2026 Audi|Audi 2026)\b/i.test(prompt)) {
      assert.match(prompt, /\(vehicle\)/);
      assert.match(prompt, /No license plates/);
    }
    const delay = Number(process.env.ADPILOT_STUB_IMAGE_DELAY_MS) || 0;
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    return workflowGeneratedImage(options);
  }
  assert.equal(url.href, lunaEndpoint);
  const payload = JSON.parse(options.body);
  assert.equal(payload.model, lunaModel);
  const { context, request, toolResult } = JSON.parse(payload.input.at(-1).content);
  let data = turns[request] ?? { intent: "conversation", reply: "We can work through that together." };
  if(toolResult) data={tool:"none",status:"complete",intent:"create_ad",reply:"راجع المسودة من البطاقة."};
  if (request === "do ad" && context.products.some(({ name }) => name === "Amber Oud")) {
    assert.equal(context.business.audience, "Fragrance enthusiasts in the UAE");
    assert.equal(context.customerPreferences.audience, null, "Workspace defaults are not confirmed directions for this conversation");
    data = { ...data, brief: { ...car, subject: { name: "أودي ٢٠٢٦", kind: "vehicle", sourceName: "Audi 2026" }, products: ["Amber Oud"] } };
  }
  if (request === "So what happens now with my Audi ad?") {
    assert.ok(context.activeCampaign, "Luna receives the active campaign state");
    assert.equal(context.activeCampaign.headline, "2026 Audi for Sale");
    assert.equal(context.activeCampaign.subject, "2026 Audi");
    // A model reply that overstates progress must never reach the customer.
    data = { intent: "conversation", reply: "Your Audi ad image is ready!", action: "show_campaign" };
  }
  return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(data) }] }],
    usage: { input_tokens: 600, output_tokens: 80 } }, { headers: { "x-request-id": "test-luna-ad-workflow" } });
};

await import("./ios-full-live-provider.mjs");
