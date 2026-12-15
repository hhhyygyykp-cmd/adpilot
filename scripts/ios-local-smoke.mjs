import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const fixtureImage = await readFile(new URL("../benchmarks/creative/operator/second-product.png", import.meta.url));
const base = "http://127.0.0.1:3149";

async function signIn(email) {
  let session;
  const request = async (path, body) => {
    const form = body instanceof FormData;
    const response = await fetch(base + path, {
      redirect: "error",
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(form || body === undefined ? {} : { "content-type": "application/json" }),
        ...(session ? { authorization: "Bearer " + session.token, "x-csrf-token": session.csrf } : {}),
      },
      ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
    });
    return response;
  };
  async function json(path, body, status = 200) {
    const response = await request(path, body);
    const raw = await response.text();
    assert.equal(response.status, status, `${path}: ${raw.slice(0, 450)}`);
    return JSON.parse(raw);
  }
  session = await json("/api/auth/login", { email, password: "LocalDemo123!" });
  return { json, request, customer: session.customer };
}

const company = await signIn("business@adpilot.test");
const personal = await signIn("personal@adpilot.test");
assert.equal(company.customer.accountType, "company");
assert.equal(personal.customer.accountType, "individual");
const { businesses } = await company.json("/api/businesses");
const business = businesses.find((item) => item.name === "دار السطر");
assert.ok(business);
const catalogPath = `/api/businesses/${business.id}/catalog`;
const { products } = await company.json(catalogPath);
assert.equal(products.length, 2);
assert.ok(products.every((product) => product.photoAssetId && product.verifiedFacts.length));
await personal.json(catalogPath, undefined, 404);

const conversation = `/api/businesses/${business.id}/conversation`;
let active;
for (const text of [
  "هلا، عندي منتجات جديدة وبدي أعلن عنها", "شو بتنصحني؟", "بدي كل يوم إعلان لمدة شهر",
  "نوعلي بينهم وخليهم فخمين", "ما بدي خصومات",
]) {
  const { business: updated } = await company.json(conversation, { text });
  const draft = updated.onboardingState.marketingDraftId;
  if (active) assert.equal(draft, active);
  active = draft;
  assert.match(updated.onboardingState.messages.at(-1).text, /\p{Script=Arabic}/u);
  assert.doesNotMatch(updated.onboardingState.messages.at(-1).text, /ما اكتمل موجز/);
}
assert.ok(active);
const campaignPath = `/api/campaigns/${active}`;
const { campaign } = await company.json(campaignPath);
assert.equal(campaign.status, "drafting");
const days = campaign.marketingPlan.contentCalendar.entries;
assert.equal(days.length, 30);
assert.equal(new Set(days.map((entry) => entry.visualDirection)).size, 30);
assert.equal(new Set(days.map((entry) => entry.copyDirection)).size, 30);
for (const day of days) {
  const product = products.find((item) => item.name === day.products[0]);
  assert.deepEqual(day.requiredAssets, [product.photoAssetId]);
}
assert.equal(campaign.marketingPlan.campaignPreferences.noOffers, true);
await company.json(campaignPath + "/confirm", {}, 400);
const { campaign: revised } = await company.json(campaignPath + "/message", { text: "نوعلي بينهم وخليهم فخمين" });
assert.deepEqual(revised.marketingPlan.contentCalendar.entries.map((entry) => entry.date), days.map((entry) => entry.date));
assert.notEqual(revised.marketingPlan.contentCalendar.entries[0].visualDirection, days[0].visualDirection);
assert.deepEqual(revised.marketingPlan.campaignPreferences.productIds, campaign.marketingPlan.campaignPreferences.productIds);
assert.equal(revised.marketingPlan.contentCalendar.purchasedEntitlement, null);

const started = await personal.json("/api/campaigns", { prompt: "Hi, I’m selling a chair. Can you help me advertise it?" }, 201);
assert.equal(started.campaign.status, "drafting");
const workspace = started.campaign.businessId;
const personalPath = `/api/campaigns/${started.campaign.id}`;
const form = new FormData();
form.set("kind", "product_photo");
form.set("file", new Blob([fixtureImage], { type: "image/png" }), "local-chair-reference.png");
const { assetId } = await personal.json(`/api/businesses/${workspace}/assets`, form, 201);
await company.json(personalPath, undefined, 404);
assert.equal((await company.request("/api/assets/" + assetId)).status, 404);
const { campaign: personalDraft } = await personal.json(personalPath + "/message", {
  text: "It’s a green reading chair. Use the photo I just uploaded. I want local buyers to message me on Instagram.",
  productPhotoAssetId: assetId,
});
assert.equal(personalDraft.productPhotoAssetId, assetId);
assert.equal(personalDraft.status, "brief_ready");
assert.match(personalDraft.conversation.map(({text}) => text).join(" "), /chair/i);
await personal.json(personalPath + "/concept", { useRecommended: true });
assert.equal((await personal.json(personalPath + "/confirm", {})).campaign.status, "confirmed");
const reference = { action: "generate", model: "gpt-image-2.6-sunburst", usd: 1, assetId };
await personal.json(personalPath + "/generate", { referencePreview: reference }, 409);
await personal.json(personalPath + "/generate", { authorizePaid: true, referencePreview: reference }, 403);
assert.equal((await personal.json(personalPath)).campaign.creatives.length, 0);

const { campaigns } = await company.json("/api/campaigns");
const preview = campaigns.find((item) => item.productName === "Saved image preview");
const { campaign: savedPreview } = await company.json(`/api/campaigns/${preview.id}`);
const asset = savedPreview.creatives[0];
assert.equal(asset.provider, "local");
const image = await company.request(`/api/creatives/${asset.id}`);
assert.equal(image.status, 200);
assert.deepEqual(Buffer.from(await image.arrayBuffer()), fixtureImage);
assert.equal((await personal.request(`/api/creatives/${asset.id}`)).status, 404);
console.log("Passed local iOS API smoke: company and individual sessions, catalog, photo upload and ownership, Arabic and English, persistent drafts, calendar revision, brief confirmation, saved preview, and consent/spending gates.");
