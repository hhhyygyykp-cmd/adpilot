// Exercise the real hosted dispatcher and Responses payload, without external requests.
import assert from "node:assert/strict";
const local = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input.url ?? input);
  if (["localhost", "127.0.0.1"].includes(url.hostname)) return local(input, init);
  assert.equal(url.href, "https://api.openai.com/v1/responses");
  const payload = JSON.parse(init.body);
  const { request, context, language } = JSON.parse(payload.input.at(-1).content);
  const prior = payload.input.slice(0, -1).filter(item => item.role === "user").map(item => item.content);
  let result = { intent: "conversation", reply: "Let's work on the ad together." };
  if (request === "Provider offline") return new Response(null, { status: 500 });
  if (request === "Advertise my products") {
    result = { intent: "clarification", reply: "Which products?", question: { about: "product", text: "Which products?" } };
  }
  if (request === "A personal watch") {
    assert.equal(context.pendingQuestion?.about, "product");
    assert.equal(context.business.services, "A personal watch");
    result.reply = "A personal watch. Shall we emphasize the design?";
    // A stale generic question must not be appended after the subject was supplied.
    result.question = { about: "product", text: "What products or services do you offer?" };
  }
  if (request === "Yes") {
    assert.equal(context.pendingQuestion, null);
    assert.equal(prior.at(-1), "A personal watch");
    result.reply = "I suggest a close-up of the watch face.";
  }
  if (request === "بدي بيع دراجتي الحمراء المستعملة بـ ٣٠٠ درهم") {
    assert.equal(language, "ar");
    assert.deepEqual(prior, []);
    result.reply = "خلينا نبرز اللون الأحمر والسعر.";
  }
  if (request === "Make a new ad for it") {
    assert.deepEqual(prior, ["بدي بيع دراجتي الحمراء المستعملة بـ ٣٠٠ درهم"]);
    result = { intent: "create_ad", action: "save_draft", reply: "Red bicycle for sale. Message me for details.",
      brief: {
        subject: { name: "Red bicycle", sourceName: "دراجتي الحمراء", kind: "vehicle" }, products: [],
        objective: "Find a buyer", audience: "Local riders", concept: "Ride further",
        artDirection: "A red bicycle in a quiet street", composition: "Bike across the lower half",
        lighting: "Daylight", environment: "Quiet street", headline: "Red bicycle for sale",
        supportingCopy: "", caption: "My red bicycle is for sale. Message me for details.",
        cta: "Send Message", format: "image", aspectRatio: "4:5", channel: "instagram",
      } };
  }
  return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(result) }] }] });
};
