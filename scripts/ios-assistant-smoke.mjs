import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const url = new URL(process.env.ADPILOT_ASSISTANT_URL ?? "http://127.0.0.1:3149");
assert.equal(url.origin, "http://127.0.0.1:" + url.port, "Use an isolated loopback backend");
assert.equal((await (await fetch(new URL("/api/local-test-mode", url))).json()).mode, "workflow",
  "This script only runs with mocked media, never in a live mode.");

async function account(email) {
  let session;
  async function request(path, body, expected = 200) {
    const form = body instanceof FormData;
    const response = await fetch(new URL(path, url), {
      method: body === undefined ? "GET" : "POST", redirect: "error",
      headers: {
        ...(form || body === undefined ? {} : { "content-type": "application/json" }),
        ...(session ? { authorization: "Bearer " + session.token, "x-csrf-token": session.csrf } : {}),
      },
      ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
    });
    if (response.headers.get("content-type")?.startsWith("image/")) {
      assert.equal(response.status, expected);
      return Buffer.from(await response.arrayBuffer());
    }
    const data = await response.json();
    assert.equal(response.status, expected, path + ": " + JSON.stringify(data).slice(0, 600));
    return data;
  }
  session = await request("/api/auth/login", { email, password: "LocalDemo123!" });
  return request;
}

const company = await account("business@adpilot.test");
const individual = await account("personal@adpilot.test");
const { businesses } = await company("/api/businesses");
const business = businesses[0];
const chat = `/api/businesses/${business.id}/conversation`;
const { products } = await company(`/api/businesses/${business.id}/catalog`);
const serum = products.find(({ name }) => name === "سيروم راديانس");
assert.ok(serum?.photoAssetId);
assert.ok((await company("/api/assets/" + serum.photoAssetId)).length > 0);
await individual("/api/assets/" + serum.photoAssetId, undefined, 404);

const greeting = await company(chat, { text: "هلا" });
assert.match(greeting.business.onboardingState.messages.at(-1).text, /يا هلا/);
assert.equal(greeting.business.onboardingState.marketingDraftId, undefined);
const selected = await company(chat, { productId: serum.id });
const companyID = selected.business.onboardingState.marketingDraftId;
assert.ok(companyID);
const companyCampaignPath = "/api/campaigns/" + companyID;
assert.deepEqual((await company(companyCampaignPath)).campaign.marketingPlan.campaignPreferences.productIds, [serum.id]);
await company(chat, { text: "أريد إعلان صورة على إنستغرام لسيروم راديانس بنسبة 4:5" });
const campaignGreeting = await company(companyCampaignPath + "/message", { text: "هلا" });
assert.equal(campaignGreeting.campaign.status, "brief_ready");
assert.match(campaignGreeting.campaign.conversation.at(-1).text, /يا هلا/);
assert.equal(campaignGreeting.campaign.productPhotoAssetId, serum.photoAssetId);

const personal = await individual("/api/account/personal-workspace", {}, 201);
const personalChat = `/api/businesses/${personal.id}/conversation`;
const form = new FormData();
form.set("kind", "product_photo");
form.set("file", new Blob([await readFile(new URL("../benchmarks/creative/operator/second-product.png", import.meta.url))], { type: "image/png" }), "radiance-serum.png");
const { assetId } = await individual(`/api/businesses/${personal.id}/assets`, form, 201);
await individual(personalChat, { text: "Use this photo", productPhotoAssetId: serum.photoAssetId }, 404);
const personalized = await individual(personalChat, {
  text: "Create an image ad for Radiance Serum on Instagram. Use this reference photo.", productPhotoAssetId: assetId,
});
const personalID = personalized.business.onboardingState.marketingDraftId;
assert.ok(personalID);

async function complete(request, id, expectedPhoto) {
  const path = "/api/campaigns/" + id;
  const { campaign: draft } = await request(path);
  assert.equal(draft.status, "brief_ready", JSON.stringify(draft.marketingPlan));
  assert.equal(draft.productPhotoAssetId, expectedPhoto);
  const quote = draft.mediaQuote.referenceEdit;
  assert.equal(quote.model, "gpt-image-2.6-sunburst");
  assert.equal(quote.usd, 0.25);
  const data = { action: "generate", model: quote.model, usd: quote.usd, assetId: expectedPhoto };
  await request(path + "/generate", { authorizePaid: true, referencePreview: data }, 409);
  await request(path + "/concept", { useRecommended: true });
  assert.equal((await request(path + "/confirm", {})).campaign.status, "confirmed");
  await request(path + "/generate", { referencePreview: data }, 409);
  const stale = await request(path + "/generate", { authorizePaid: true, referencePreview: { ...data, usd: 0.01 } });
  assert.equal(stale.generation.status, "not_started");
  assert.equal(stale.campaign.paidImageCount, 0);
  const result = await request(path + "/generate", { authorizePaid: true, referencePreview: data });
  assert.equal(result.generation.status, "review_required", result.generation.note);
  const preview = result.campaign.creatives[0];
  assert.equal(preview?.provider, "reference-image-preview", result.generation.note);
  assert.equal(preview.fidelityReviewed, false);
  await request(path + "/fidelity", { creativeId: preview.id, action: "approve" }, 404);
  const approved = await request(path + "/fidelity", { creativeId: preview.id });
  assert.ok(approved.campaign.creatives.find(({ id }) => id === preview.id)?.fidelityReviewed);
  const final = await request(path + "/fidelity", { creativeId: preview.id, action: "approve" });
  assert.ok(final.campaign.creatives.find(({ id }) => id === preview.id)?.previewApproved);
  const render = await request(path + "/generate", { referencePreview: { action: "render", typography: { headline: { family: "editorial", position: "top" } } } });
  assert.equal(render.generation.status, "review_required", render.generation.note);
  assert.equal(render.campaign.paidImageCount, 1);
  assert.equal(render.campaign.creatives.length, 2, render.generation.note);
  await request(path + "/approve", { creativeId: preview.id, caption: "Draft" }, 403);
  return preview.id;
}

const companyPreview = await complete(company, companyID, serum.photoAssetId);
await individual(companyCampaignPath + "/fidelity", { creativeId: companyPreview }, 404);
await complete(individual, personalID, assetId);
const after = await company(chat, { text: "هلا" });
assert.equal(after.business.onboardingState.marketingDraftId, companyID);
assert.equal((await company(companyCampaignPath)).campaign.status, "confirmed");
console.log("Passed unified assistant workflow for both accounts, with owned photos, campaign greetings, quotes, consent, mocked Sunburst, fidelity review, layout-only revisions, and publishing blocked.");

const retrieved = await company(chat, { text: "وين الإعلان تبعي" });
const saved = retrieved.business.onboardingState.messages.at(-1).advertisements;
assert.equal(saved?.length, 1);
assert.equal(saved[0].campaignId, companyID);
assert.ok((await company("/api/creatives/" + saved[0].creativeId)).length > 0);
await individual("/api/creatives/" + saved[0].creativeId, undefined, 404);

const pair = await company(chat, { text: "بدي إعلان جديد حطلي فيه المنتجين" });
const pairID = pair.business.onboardingState.marketingDraftId;
assert.notEqual(pairID, companyID);
const pairPath = "/api/campaigns/" + pairID;
const { campaign: pairDraft } = await company(pairPath);
assert.equal(pairDraft.status, "brief_ready", JSON.stringify(pairDraft.marketingPlan));
assert.deepEqual(new Set(pairDraft.referenceAssetIds), new Set(products.map(({ photoAssetId }) => photoAssetId)));
assert.equal(pairDraft.mediaQuote.referenceEdit.usd, 0.30);
await company(pairPath + "/concept", { useRecommended: true });
await company(pairPath + "/confirm", {});
const pairRequest = {
  action: "generate", assetIds: pairDraft.referenceAssetIds, model: "gpt-image-2.6-sunburst", usd: 0.30,
};
await company(pairPath + "/generate", { referencePreview: pairRequest }, 409);
for (const quote of [{ ...pairRequest, usd: 0.25 }, { ...pairRequest, assetIds: [pairDraft.referenceAssetIds[0], assetId] }]) {
  const rejected = await company(pairPath + "/generate", { referencePreview: quote, authorizePaid: true });
  assert.equal(rejected.generation.status, "not_started");
  assert.equal(rejected.campaign.paidImageCount, 0);
}
const pairResult = await company(pairPath + "/generate", { referencePreview: pairRequest, authorizePaid: true });
assert.equal(pairResult.generation.status, "review_required", pairResult.generation.note);
assert.ok(pairResult.campaign.hasSavedReference);
const pairPreview = pairResult.campaign.creatives[0];
assert.ok((await company("/api/creatives/" + pairPreview.id)).length > 0);
await company(pairPath + "/fidelity", { creativeId: pairPreview.id, action: "approve" }, 404);
assert.equal((await company(pairPath + "/fidelity", { creativeId: pairPreview.id })).campaign.creatives[0].fidelityReviewed, true);
const renderPair = await company(pairPath + "/generate", { referencePreview: {
  action: "render", headline: "اختياران من تشكيلتنا", typography: { headline: { family: "editorial" } },
} });
assert.equal(renderPair.generation.status, "review_required", renderPair.generation.note);
assert.equal(renderPair.campaign.paidImageCount, 1);
assert.equal(renderPair.campaign.creatives.length, 2);
assert.equal(renderPair.campaign.creatives[0].fidelityReviewed, false);
assert.ok((await company("/api/creatives/" + companyPreview)).length > 0);

const previous = await company(chat, { text: "ورجيني إعلاناتي السابقة" });
const historyIDs = previous.business.onboardingState.messages.at(-1).advertisements?.map(({ campaignId }) => campaignId) ?? [];
assert.deepEqual(historyIDs.slice(0, 2), [pairID, companyID]);
assert.ok(!historyIDs.includes(personalID));
assert.equal(previous.business.onboardingState.marketingDraftId, pairID);
console.log("Passed Arabic saved-ad retrieval, separate multi-product draft, exact owned-photo quote, approval gating and text-only rendering.");
