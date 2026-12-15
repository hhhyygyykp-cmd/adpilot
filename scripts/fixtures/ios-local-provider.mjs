// Loaded only into the isolated iOS fixture server. Unmatched remote requests are blocked.
import { createRequire } from "node:module";
import { open } from "node:fs/promises";
import sharp from "sharp";
import { maxSunburstReferences } from "../../src/lib/creative/reference-cost.ts";
import { sunburstEndpoint, sunburstGenerationEndpoint, sunburstReference } from "./ios-provider-requests.mjs";

import { workflowGeneratedImage, workflowTextAd } from "./ios-workflow-text-ad.mjs";

const captured = createRequire(import.meta.url)("./marketing-provider-capture-ABEIOC.json");
const localFetch = globalThis.fetch;

const mode = process.env.ADPILOT_LOCAL_TEST_MODE;

async function localImageEdit(url, options) {
  const { photo, photos, size } = sunburstReference(options, mode === "workflow" ? maxSunburstReferences : 1);
  if (mode === "workflow") {
    const [width, height] = size.split("x").map(Number);
    const slot = Math.floor(width * 0.9 / photos.length);
    const composition = await Promise.all(photos.map(async (reference, index) => {
      const image = await sharp(Buffer.from(await reference.arrayBuffer())).resize({
        width: Math.min(slot, Math.round(width * 0.52)), height: Math.round(height * 0.63), fit: "inside",
      }).png().toBuffer({ resolveWithObject: true });
      const left = photos.length === 1 ? width - image.info.width : Math.round(width * 0.05) + index * slot;
      return { input: image.data, left, top: height - image.info.height };
    }));
    const preview = await sharp({
      create: { width, height, channels: 3, background: "#EDE4D9" },
    }).composite(composition).png().toBuffer();
    return Response.json({ data: [{ b64_json: preview.toString("base64") }] }, { headers: { "x-request-id": "local-mock-image" } });
  }
  const ledger = process.env.ADPILOT_LOCAL_IMAGE_SLOT;
  if (mode !== "image" || process.env.ADPILOT_LOCAL_IMAGE_APPROVAL !== "0.25" || !ledger) {
    throw new Error("Reference image dispatch is disabled.");
  }
  const dimensions = await sharp(Buffer.from(await photo.arrayBuffer())).metadata();
  if (size !== "1024x1280" || !dimensions.width || !dimensions.height ||
      dimensions.width > 2048 || dimensions.height > 2048) {
    return Response.json({ error: { code: "image_check_requires_feed_and_bounded_reference" } }, { status: 400 });
  }
  let reservation;
  try {
    reservation = await open(ledger, "wx", 0o600);
  } catch (error) {
    if (error.code === "EEXIST") return Response.json({ error: { code: "image_test_slot_used" } }, { status: 429 });
    throw error;
  }
  try {
    await reservation.writeFile(new Date().toISOString());
    await reservation.sync();
  } finally {
    await reservation.close();
  }
  return localFetch(url, options);
}

globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return localFetch(input, options);
  if (mode === "workflow" && url.href === sunburstGenerationEndpoint) return workflowGeneratedImage(options);
  if (url.href === sunburstEndpoint) return localImageEdit(url, options);
  if (url.href !== "https://api.openai.com/v1/responses") throw new Error("External request blocked in the iOS fixture.");
  const call = JSON.parse(options.body);
  if (call.model !== "gpt-6-luna" || call.tools.length) throw new Error("Only fixture conversation requests are allowed.");
  const { context, request, language } = JSON.parse(call.input.at(-1).content);
  const textAd = mode === "workflow"
    ? workflowTextAd(request, language, call.input.filter(({ role }) => role === "user").map(({ content }) => content).join("\n"))
    : null;
  let reply;
  if (textAd) {
    reply = textAd;
  } else if (mode === "workflow" && request === "اقترح منتجاً واحداً للإعلان" && context.products.some(({ name }) => name === "سيروم راديانس")) {
    reply = { intent: "clarification", reply: "نقدر نبدأ بإعلان بسيط عن سيروم راديانس.",
      question: { about: "product", text: "نستخدم سيروم راديانس؟" } };
  } else if (mode === "workflow" && context.pendingQuestion?.about === "product" && request === "تمام" && context.selectedProducts.length === 1) {
    reply = { intent: "update_preferences", reply: "خلّينا نشتغل على هذا المنتج." };
  } else if (/^(?:hi|hello|hey|هلا|مرحبا)[!.؟ ]*$/iu.test(request)) {
    reply = { intent: "conversation", reply: language === "ar" ? "يا هلا! كيف فيني أساعدك اليوم؟" : "Hi! How can I help today?" };
  } else if (/^(?:use .+ as the campaign product|استخدم .+ كمنتج الحملة)\./iu.test(request)) {
    reply = { intent: "update_preferences", reply: language === "ar" ? "خلّينا نشتغل على هالمنتج." : "Let’s work with that product." };
  } else if (mode === "workflow" && /المنتجين|both products/iu.test(request) && context.selectedProducts.length === 2 && !/calendar|شهر/iu.test(request)) {
    const ar = language === "ar";
    reply = {
      intent: "create_ad",
      reply: ar ? "خلّينا نعرض المنتجين جنب بعض مع مساحة للعنوان وإضاءة جانبية ناعمة." : "Let’s show both products side by side with soft light and room for a headline.",
      brief: {
        products: context.selectedProducts, objective: ar ? "التعريف بالمنتجين" : "Introduce both products",
        audience: ar ? "عملاء المتجر" : "Shop customers",
        concept: ar ? "المنتجان في مشهد واحد" : "Two products in one scene",
        artDirection: "Place both reference products on an even surface with their own reflections.",
        composition: "Keep both products in the lower half and leave room for the headline above.",
        lighting: "Soft directional light",
        headline: ar ? "تعرّف على المنتجين" : "Explore the collection",
        caption: ar ? "شاهد المنتجين معاً وراسلنا إذا حاب تعرف تفاصيل أكثر." : "See the two products together and message us for details.",
        cta: ar ? "راسلنا للتفاصيل" : "Message us for details",
        format: "image", aspectRatio: "4:5", channel: "instagram",
      },
    };
  } else if ((mode === "workflow" || mode === "image") && /سيروم راديانس|Amber Oud|عطر أمبر عود|Radiance Serum/iu.test(request)) {
    const product = /عود|oud/iu.test(request) ? "عطر أمبر عود" : "سيروم راديانس";
    const shown = language === "ar" ? product : product.includes("عود") ? "Amber Oud Perfume" : "Radiance Serum";
    const ar = language === "ar";
    reply = {
      intent: "create_ad", strategies: [],
      reply: ar ? `خلّينا نخلي عبوة ${shown} هي العنصر الرئيسي، مع إضاءة جانبية ومساحة للعنوان.`
        : `Let’s put the ${shown} bottle in focus with side lighting and room for the headline.`,
      brief: {
        products: context.workspace === "individual" ? [] : [product],
        objective: ar ? `التعريف بـ${shown}` : `Introduce ${shown}`,
        audience: ar ? "محبو منتجات العناية والعطور" : "Adults interested in skincare and fragrance",
        concept: ar ? "العبوة في الضوء" : "A closer look at the bottle",
        artDirection: "Photograph the reference bottle with calm side lighting",
        composition: "Keep the bottle at right and reserve the left third for type",
        lighting: "Soft directional side light", environment: "Neutral studio",
        headline: ar ? `اكتشف ${shown}` : `Meet ${shown}`,
        supportingCopy: "", cta: ar ? "راسلنا للتفاصيل" : "Message us for details",
        caption: ar ? `تعرّف على ${shown} وراسلنا لمعرفة المزيد.` : `Get a closer look at ${shown} and message us for details.`,
        format: "image", aspectRatio: "4:5", channel: "instagram", destinationUrl: null,
      },
    };
  } else if (context.workspace === "individual") {
    reply = captured.individual[context.selectedPhoto ? context.previousAd ? 3 : 2 : 1];
  } else if (/visual approach|both products and dates/iu.test(request)) {
    reply = captured.calendar[2];
  } else if (/30 daily|content calendar|a month/iu.test(request)) {
    reply = captured.calendar[1];
  } else if (/ما بدي خصومات|بلا خصومات/u.test(request)) {
    reply = captured["natural-arabic"][5];
  } else if (/نوعلي|فخمين/u.test(request)) {
    reply = captured["natural-arabic"][4];
  } else if (/لمدة شهر|كل يوم/u.test(request)) {
    reply = captured["natural-arabic"][3];
  } else if (/شو بتنصحني/u.test(request)) {
    reply = captured["natural-arabic"][2];
  } else if (/هلا|[؀-ۿ]{3}/u.test(request)) {
    reply = captured["natural-arabic"][1];
  } else if (/advice|help|recommend/u.test(request) && !/make|create|draft/u.test(request)) {
    reply = { reply: "Start with a close view of the notebook and show the pen in use. Then invite shoppers to explore the collection.", intent: "advice", question: null };
  } else {
    reply = captured["natural-arabic"][1];
    reply = {
      ...reply, reply: "Here’s an introductory ad for the stationery collection, using the owned catalog references.",
      brief: {
        ...reply.brief, channel: "instagram", destinationUrl: "https://satr.example.test/",
        objective: "Introduce the collection", audience: "Stationery buyers in Dubai",
        headline: "A place for ideas", caption: "Explore the stationery collection from Dar Al Satr.",
        cta: "Explore the collection", supportingCopy: "", concept: "Desk details",
        composition: "A balanced desk composition", artDirection: "Use the supplied catalog product photos",
      },
    };
  }
  return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(reply) }] }] });
};
