import assert from "node:assert/strict";
import { isLoopback, lunaEndpoint, lunaModel, sunburstGenerationEndpoint } from "./ios-provider-requests.mjs";

import { workflowGeneratedImage, workflowTextAd } from "./ios-workflow-text-ad.mjs";

// Install below the real Full Live transport. No non-loopback request leaves this process.
const localFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (isLoopback(url)) return localFetch(input, options);
  if (url.href === sunburstGenerationEndpoint) return workflowGeneratedImage(options);
  assert.equal(url.href, lunaEndpoint);
  const payload = JSON.parse(options.body);
  assert.equal(payload.model, lunaModel);
  assert.equal(payload.service_tier, "default");
  assert.equal(payload.prompt_cache_options.ttl, "30m");
  const { context, request, language } = JSON.parse(payload.input.at(-1).content);
  if (request === "Simulate a provider outage.") return Response.json({}, { status: 503 });
  if (request === "Simulate provider throttling.") return Response.json({}, { status: 429, headers: { "retry-after": "3" } });
  if (request === "Simulate an empty response.") return Response.json({ output: [], usage: { input_tokens: 600, output_tokens: 0 } });
  const ad = workflowTextAd(request, language, payload.input.filter(({ role }) => role === "user").map(({ content }) => content).join("\n"));
  let data = ad ?? { intent: "conversation", reply: "We can work through that together." };
  if (request === "مرحبا") {
    assert.equal(context.business.name, "");
    assert.deepEqual(context.products, []);
    data.reply = "أهلاً، يسعدني الحديث معك.";
  } else if (request === "Call me Lina.") {
    assert.equal(context.customer.name, "Lina");
    data.reply = "Nice to meet you, Lina.";
  } else if (request === "What do you call me?") {
    assert.equal(context.customer.name, "Lina");
    data.reply = "You asked me to call you Lina.";
  } else if (request === "What did I tell you I sell?") {
    assert.equal(context.business.services, "handbound notebooks");
    data.reply = "You sell handbound notebooks.";
  } else if (request === "Is this an independent conversation?") {
    assert.equal(payload.input.length, 1);
    assert.equal(context.customer.name, "Lina");
    data.reply = "This is a fresh conversation, Lina.";
  } else if (request === "What information do you need?") {
    data = { intent: "clarification", reply: "We can start with the campaign goal.",
      question: { about: "objective", text: "What should the ad achieve?" } };
  } else if (request === "I want more store visits.") {
    assert.equal(context.pendingQuestion.about, "objective");
    data = { intent: "update_preferences", reply: "Then let’s give nearby customers a reason to visit." };
  } else if (request === "Products are handbound notebooks.") {
    assert.equal(context.business.name, "Example Bindery");
    data.reply = "Handbound notebooks give us a clear product to feature.";
  } else if (request === "Can you recommend an advertising idea?") {
    data = { intent: "advice", reply: "Try a short story showing when a customer reaches for a notebook." };
  } else if (request === "Create an ad for handbound notebooks.") {
    data = { intent: "create_ad", reply: "Show the notebook open at the start of a new idea.", brief: {
      products: [], objective: "Build awareness", audience: "People who keep a journal", concept: "The first page",
      artDirection: "Frame an open notebook on a wooden desk", composition: "Open notebook left with room on the right",
      lighting: "Soft window light", headline: "Start on a fresh page", caption: "What would you write on the first page?",
      cta: "Explore the notebook", format: "image", aspectRatio: "4:5", channel: "instagram",
    } };
  }
  return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(data) }] }],
    usage: { input_tokens: 600, output_tokens: 80 } }, { headers: { "x-request-id": "test-luna-dispatch" } });
};

await import("./ios-full-live-provider.mjs");
