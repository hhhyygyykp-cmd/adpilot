import { readFileSync } from "node:fs";

const latest = JSON.parse(readFileSync(new URL("marketing-provider-capture-ABEIOC.json", import.meta.url), "utf8"));
const saved = JSON.parse(readFileSync(new URL("marketing-live-conversation-outcomes.json", import.meta.url), "utf8")).cases;

function response(intent, reply, extra = {}) {
  return { intent, reply, brief: null, question: null, preferences: null, strategies: [], calendar: null, action: "none", ...extra };
}

// Approved application artifacts are reused. For rejected turns, response shapes are
// constructed from the observed failure and the original prompt, not attributed to Luna.
function artifact(id, index, products) {
  const { reply, brief, strategies } = saved[id][index];
  return response("create_ad", reply, { brief: { ...brief, products }, strategies });
}

function ad(name, cta, caption, artDirection, format = "image") {
  return {
    products: [name], objective: "", audience: "", concept: name, headline: name, cta, caption,
    artDirection, composition: artDirection, lighting: "Window light", format, channel: "instagram",
    aspectRatio: format === "video" ? "9:16" : "4:5",
  };
}

function month(language, revision) {
  const arabic = language === "ar";
  const data = arabic ? [
    ["الكتابة عن قرب", "التعريف بالتشكيلة", "صوّر ملمس صفحات المفكرة", "لقطة جانبية للحواف"],
    ["قلم في حركة", "زيارات الموقع", "قدّم لقطة لاستخدام القلم", "تتبّع القلم فوق الورق"],
    ["ترتيب المكتب", "الاهتمام", "اعرض طريقة لتنظيم المكتب", "تصوير علوي بسيط"],
    ["قبل الاجتماع", "التعريف بالتشكيلة", "ابدأ بلحظة الاستعداد للاجتماع", "تتابع من الحقيبة إلى الطاولة"],
  ] : [
    ["Page detail", "Awareness", "Introduce the writing surface", "Close side view"],
    ["Writing motion", "Website visits", "Invite a look at the collection", "Follow a pen in motion"],
    ["Desk routine", "Consideration", "Describe a weekday ritual", "Overhead desk layout"],
    ["What fits inside", "Website visits", "Show how you prepare for tomorrow", "Cut from bag to table"],
  ];
  const changes = arabic ? ["ضوء دافئ على الحجر", "ظل طويل قرب نافذة", "تفاصيل فوق خشب داكن", "انعكاس هادئ فوق زجاج"]
    : ["Slow push through warm reflections", "Silhouette against window light", "Overhead layout beside a textured wall", "Match cut from a notebook to a pen"];
  return {
    title: arabic ? "شهر على المكتب" : "The working desk",
    days: 30, frequency: "daily", startDate: revision ? null : "2027-01-02",
    products: ["مفكرة السطر", "قلم نون"], format: "both",
    themes: data.map(([concept, objective, copyDirection, visualDirection], index) => ({
      concept, objective, copyDirection, visualDirection: revision ? changes[index] : visualDirection,
      format: index % 2 ? "video" : "image",
    })),
  };
}

export function replayMarketingResponse(fixture, index) {
  const id = fixture.id;
  const atlas = () => artifact("revision", 0, ["Atlas Notebook"]);
  const chair = () => artifact("individual", 1, []);
  const pen = ad("Reed Pen", "See the Reed Pen", "Take a closer look at the Reed Pen and its black ink.", "Show a close view of the pen in hand.");
  const cases = {
    "natural-arabic": [
      () => artifact(id, 0, ["مفكرة السطر", "قلم نون"]),
      () => response("advice", "بلّش بمفكرة السطر بلقطة تبين ملمس الورق، وبعدين ورجي قلم نون وهو عم يكتب بالحبر الأسود."),
      () => response("create_calendar", "هاي مسودة شهر فيها لقطات للمنتجين على المكتب ودعوات للتعرّف عليهم عبر الموقع.", { calendar: month("ar", false) }),
      () => response("revise_calendar", "نخلي الطابع فخم، وننوّع بين الضوء الدافئ والخشب الداكن والتصوير القريب.", { calendar: month("ar", true), preferences: { mood: "فخم" } }),
      () => response("update_preferences", "منخلّي التركيز على المنتجات وتفاصيلها، بدون خصومات."),
    ],
    revision: [
      atlas,
      () => response("revise_ad", "I’d show the pen in hand and keep the same Instagram format.", { brief: pen }),
      () => response("consultation", saved.revision[2].reply),
      () => response("update_preferences", "The ad can send interested shoppers to your website."),
    ],
    individual: [
      () => response("clarification", "Yes. What kind of chair are you selling?", {
        question: { about: "product", text: "What kind of chair are you selling?" },
      }),
      chair,
      () => response("revise_ad", "I’d keep the photo prominent and use one short line.", {
        adEdit: { headline: "Green reading chair", supportingCopy: "", caption: "Message me about the chair." },
      }),
    ],
    restaurant: [
      () => response("advice", "Show the Roast Chicken Bowl just before lunch and send nearby office workers directly to the ordering page."),
      () => response("create_ad", "Feature the bowl in a close shot and take viewers straight to the existing lunch ordering site.", {
        brief: ad("Roast Chicken Bowl", "Order lunch on our website", "The Roast Chicken Bowl is available at lunch.", "Show the bowl on the lunch counter."),
      }),
    ],
    gym: [
      () => response("advice", saved.gym[0].reply),
      () => artifact("gym", 1, ["Intro Lift Session"]),
    ],
    retail: [
      () => response("campaign", "Show a commuter slipping their keys into the Transit Tote’s inside pocket."),
      () => artifact("retail", 1, ["Transit Tote"]),
    ],
    service: [
      () => response("advice", "خلينا نعرّف الناس بزيارة رايق داخل أبوظبي. الإعلان يوضّح الخدمة ويخلّي الاستفسار برسالة واتساب."),
      () => response("create_ad", "نركّز على زيارة رايق للأسر في أبوظبي، ونخلي الاستفسار عبر واتساب واضح.", {
        brief: ad("زيارة رايق", "راسلنا على واتساب للحجز", "زيارة رايق لخدمة التنظيف المنزلي داخل أبوظبي.", "لقطة لمنزل في ضوء الصباح"),
      }),
    ],
    calendar: [
      () => response("create_calendar", "The month alternates close catalog details with products in use.", { calendar: month("en", false) }),
      () => response("revise_calendar", "The dates stay the same. The visual direction moves between warm reflections, silhouettes, and overhead views.", {
        calendar: month("en", true),
      }),
    ],
  };
  const outputText = JSON.stringify(latest[id]?.[index + 1] ?? cases[id][index]());
  return Response.json({
    status: "completed", output_text: outputText,
    output: [{ type: "message", content: [{ type: "output_text", text: outputText }] }],
  });
}
