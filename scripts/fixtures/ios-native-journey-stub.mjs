import assert from "node:assert/strict";
import { isLoopback, lunaEndpoint, sunburstGenerationEndpoint } from "./ios-provider-requests.mjs";
import { workflowGeneratedImage } from "./ios-workflow-text-ad.mjs";

const fetchLocal = globalThis.fetch;
const usage = { input_tokens: 3500, output_tokens: 300 };

function call(name, args, id = name) {
  return Response.json({ usage, output: [
    { type: "reasoning", id: "rs_workflow", summary: [], encrypted_content: "offline-reasoning" },
    { type: "function_call", name, call_id: "call_" + id, arguments: JSON.stringify(args) },
  ] });
}

function answer(reply, intent = "conversation", showCampaign = false) {
  return Response.json({ usage, output: [{ type: "message", content: [{
    type: "output_text", text: JSON.stringify({ reply, intent, question: null, status: "complete", showCampaign }),
  }] }] });
}

const coffeeBrief = {
  subject: { name: "cardamom coffee", kind: "food", sourceName: null },
  products: [], objective: "Introduce the cafe to nearby offices", audience: "People working near the cafe",
  concept: "The first cup", artDirection: "One ceramic coffee cup at a window", composition: "Cup on the right and clear space above",
  lighting: "Soft light from the window", environment: "Cafe counter", cameraDirection: "Eye-level close-up", headline: "A pause for cardamom coffee",
  supportingCopy: "", caption: "Make time for a cup of cardamom coffee.", cta: "Learn more",
  format: "image", aspectRatio: "4:5", channel: "instagram", destinationUrl: null,
  insight: null, insightBasis: null, sellingProposition: null, message: null, mood: null, palette: ["#21201F", "#F5DDC6"],
};

const pastryBrief = {
  ...coffeeBrief, subject: { name: "morning pastries", kind: "food", sourceName: null },
  objective: "Bring commuters in before work", audience: "Morning commuters",
  concept: "The first tray", artDirection: "One tray of pastries at the counter, with space for type",
  composition: "Tray low and centered", lighting: "Warm angled morning light",
  headline: "Start with a pastry", caption: "Make the morning pastry stop part of your commute.",
};

function patch(values, preserveVisualDirection = false, id = "patch_brief") {
  return call("patch_brief", { changes: Object.entries(values).map(([field, value]) => ({ field, value })), preserveVisualDirection }, id);
}

globalThis.fetch = async (input, options) => {
  const url = new URL(String(input));
  if (isLoopback(url)) return fetchLocal(input, options);
  if (url.href === sunburstGenerationEndpoint) return workflowGeneratedImage(options);
  assert.equal(url.href, lunaEndpoint, "No unauthorised requests may leave the stub.");
  const body = JSON.parse(options.body);
  assert.equal(body.store, false);
  assert.equal(body.parallel_tool_calls, false);
  assert.ok(body.tools.some(({ name }) => name === "search_conversation"));
  const { request, historySummary, language, context } = JSON.parse(body.input.findLast(({ role }) => role === "user").content);
  const previous = body.input.findLast(({ type }) => type === "function_call_output");
  const continuation = /^(?:Offline continuation|متابعة محادثة تجريبية) (\d+)$/u.exec(request);
  if (continuation) {
    if (Number(continuation[1]) % 5 === 0 && !previous) return call("inspect_workspace", {});
    if (previous) assert.equal(JSON.parse(previous.output).ok, true);
    return answer(language === "ar" ? "ردّ تجريبي" : "Offline reply");
  }
  if (request === "Hold offline reply.") {
    console.log("offline_concurrency_started");
    await new Promise((resolve) => setTimeout(resolve, 500));
    return answer("The first turn finished.");
  }
  if (previous) {
    assert.ok(body.input.some(({ type, encrypted_content }) => type === "reasoning" && encrypted_content === "offline-reasoning"));
    const result = JSON.parse(previous.output);
    if (previous.call_id === "call_search_conversation") {
      assert.ok(result.data.matches.some(({ role, text }) => role === "customer" && text.includes("اللوز")));
      assert.ok(result.data.matches.some(({ role, text }) => role === "agent" && text.includes("إعلاناً صباحياً")));
      return answer("قلت إن عندك أيضاً كعك اللوز، واقترحت إعلاناً صباحياً مع فنجان قهوة.");
    }
    if (previous.call_id === "call_save_brief") {
      assert.equal(result.ok, true, JSON.stringify(result.data));
      assert.equal(result.data.saved, true);
      assert.ok(result.data.revision);
      assert.ok(result.data.values.subject);
      return answer("The new image is already finished.", "create_ad");
    }
    if (previous.call_id === "call_bad_subject") {
      assert.equal(result.ok, false);
      assert.equal(result.data.error, "unverified_subject");
      assert.equal(result.data.field, "subject");
      assert.equal(result.data.saved, false);
      return call("save_brief", { scope: "active", brief: coffeeBrief });
    }
    if (previous.call_id === "call_locked_visual") {
      assert.equal(result.ok, false);
      assert.equal(result.data.error, "visual_direction_locked");
      return patch({ objective: "Build awareness before work" }, true, "objective_only");
    }
    if (["call_patch_brief", "call_objective_only"].includes(previous.call_id)) {
      assert.equal(result.ok, true, JSON.stringify(result.data));
      assert.ok(result.data.revision);
      if (request.includes("راسلنا")) {
        assert.deepEqual(result.data.applied, ["cta"]);
        assert.deepEqual(result.data.values, { cta: "راسلنا للتفاصيل" });
        return answer("تم تعديل الدعوة إلى «راسلنا للتفاصيل». بقية الموجز كما هي.", "revise_ad");
      }
      if (request.includes("Before the first meeting")) {
        assert.deepEqual(result.data.values, { headline: "Before the first meeting" });
        return answer("The headline is now ‘Before the first meeting.’", "revise_ad");
      }
      if (previous.call_id === "call_objective_only") {
        assert.deepEqual(result.data.applied, ["objective"]);
        assert.ok(result.data.preserved.includes("cameraDirection") && result.data.preserved.includes("palette"));
        return answer("I updated the objective to awareness and kept the visual direction.", "revise_ad");
      }
      return answer("I revised the draft for morning commuters. Review the pastry brief in the ad card below.", "revise_ad");
    }
    if (previous.call_id === "call_revise_typography") {
      assert.equal(result.ok, true);
      assert.equal(result.data.charged, false);
      return answer("I adjusted the headline layout on the saved scene.", "revise_ad");
    }
    if (previous.call_id === "call_remember_preference") {
      assert.equal(result.data.saved, true);
      return answer("I’ll use that voice from now on.", "update_preferences");
    }
    if (previous.call_id === "call_prepare_image_quote") {
      return answer("The ad is finished.", "request_production");
    }
    throw new Error("Unexpected test tool");
  }
  if (request.includes("اللوز")) {
    assert.equal(language, "ar");
    assert.ok(historySummary.earlierTurns >= 200);
    return call("search_conversation", { query: "كعك اللوز", beforeTurn: null });
  }
  if (request.includes("Gulf plant care")) {
    return call("save_brief", { scope: "new", brief: {
      ...coffeeBrief, subject: { name: "Gulf plant care", kind: "service", sourceName: null },
      audience: "Busy apartment residents", objective: "Introduce the plant care service",
      concept: "A quiet moment of care", artDirection: "Show sunlight reaching a group of houseplants",
      composition: "Group the plants on the right", lighting: "Soft late morning light",
      headline: "Room for a little green", caption: "Meet the Gulf plant care service for apartment residents.",
    } });
  }
  if (request.includes("headline smaller")) return call("revise_typography", {
    role: "headline", alignment: "right", position: "top", family: null, weight: null, size: 46,
  });
  if (request.includes("calm voice")) return call("remember_preference", { field: "voice", value: "calm",
    source: request });
  if (request.includes("راسلنا")) return patch({ cta: "راسلنا للتفاصيل" });
  if (request.includes("Before the first meeting")) return patch({ headline: "Before the first meeting" });
  if (request.includes("keep the visual direction")) {
    return patch({ objective: "Build awareness before work", lighting: "Hard midday sun" }, false, "locked_visual");
  }
  if (request.includes("morning pastries")) {
    return patch(Object.fromEntries(["subject", "objective", "audience", "concept", "artDirection", "composition", "lighting", "headline", "caption"]
      .map((field) => [field, pastryBrief[field]])));
  }
  if (request.includes("cardamom coffee")) return call("save_brief", { scope: "active", brief: {
    ...coffeeBrief, subject: { name: "Rare vintage bourbon", kind: "food", sourceName: null },
  } }, "bad_subject");
  if (request === "Generate the ad.") return call("prepare_image_quote", {});
  if (request === "وين بالضبط؟") {
    assert.equal(context.activeCampaign.stage, "approve_quote");
    assert.equal(context.activeCampaign.imageQuoteUsd, 0.25);
    return answer("بنفس المحادثة، افتح بطاقة الإعلان تحت هالرسالة واضغط «راجع تكلفة الصورة».", "conversation", true);
  }
  if (request === "Does a weekday campaign need a discount?") return answer("Start with a clear reason to visit before work. Test the timing and headline before considering an offer.", "advice");
  throw new Error("Unexpected test conversation");
};
await import("./ios-full-live-provider.mjs");
