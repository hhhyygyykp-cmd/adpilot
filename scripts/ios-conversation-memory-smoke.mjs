import assert from "node:assert/strict";

const base = new URL(process.env.ADPILOT_ASSISTANT_URL ?? "http://127.0.0.1:3149");
assert.equal(base.origin, "http://127.0.0.1:" + base.port);
assert.equal((await (await fetch(new URL("/api/local-test-mode", base))).json()).mode, "workflow",
  "Run these checks only on a workflow backend with mocked media.");

async function account(email) {
  let session;
  async function request(path, method = "GET", body, status = 200) {
    const response = await fetch(new URL(path, base), {
      method, redirect: "error",
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(session ? { authorization: "Bearer " + session.token, "x-csrf-token": session.csrf } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.headers.get("content-type")?.startsWith("image/")) {
      assert.equal(response.status, status, path);
      return Buffer.from(await response.arrayBuffer());
    }
    const result = response.status === 204 ? null : await response.json();
    assert.ok((Array.isArray(status) ? status : [status]).includes(response.status),
      path + " " + response.status + " " + JSON.stringify(result).slice(0, 300));
    return result;
  }
  session = await request("/api/auth/login", "POST", { email, password: "LocalDemo123!" });
  return request;
}

const company = await account("business@adpilot.test");
const individual = await account("personal@adpilot.test");
const { businesses } = await company("/api/businesses");
const workspace = businesses[0];
const path = "/api/businesses/" + workspace.id;
const listPath = path + "/conversations";
const { conversations } = await company(listPath);
const legacy = conversations.find(({ id }) => id === workspace.id);
if (process.env.ADPILOT_VERIFY_LIVE_MIGRATION === "1") {
  assert.ok(legacy, "The previous transcript should be imported");
  const old = (await company(listPath + "/" + legacy.id)).conversation;
  assert.deepEqual(old.messages, workspace.onboardingState.messages);
  assert.equal(old.campaignId, workspace.onboardingState.marketingDraftId);
  assert.ok(old.messages.length > 5);
  const opened = (await company(listPath, "POST", { campaignId: old.campaignId }, 201)).conversation;
  assert.equal(opened.id, legacy.id);
  console.log("Migrated the real saved transcript, campaign pointer, and saved ad cards on a database copy.");
}

const first = (await company(listPath, "POST", {}, 201)).conversation;
const second = (await company(listPath, "POST", {}, 201)).conversation;
assert.equal(first.campaignId, null);
assert.equal(second.campaignId, null);
assert.deepEqual(first.messages, []);
const { products } = await company(path + "/catalog");
const product = products.find(({ name }) => name === "سيروم راديانس");
assert.ok(product);
async function select(thread) {
  return (await company(path + "/conversation", "POST", { conversationId: thread, productId: product.id })).conversation;
}
const selected = await select(first.id);
const sameRequest = await select(second.id);
assert.ok(selected.campaignId && sameRequest.campaignId);
assert.notEqual(selected.campaignId, sameRequest.campaignId, "Identical prompts must not share a draft");
assert.match(selected.title, /راديانس/);
const searchResult = await company(listPath + "?q=" + encodeURIComponent("استخدم"));
assert.ok(searchResult.conversations.some(({ id }) => id === first.id), "Search must include message text");
assert.deepEqual((await company(listPath + "?q=%25_%25")).conversations, [], "Search treats wildcards literally");

const third = (await company(listPath, "POST", {}, 201)).conversation;
const acknowledged = (await company(path + "/conversation", "POST", { conversationId: third.id, text: "تمام" })).conversation;
assert.equal(acknowledged.campaignId, null);
assert.match(acknowledged.messages.at(-1).text, /تمام/);
const draftAck = (await company(path + "/conversation", "POST", { conversationId: first.id, text: "آه" })).conversation;
assert.equal(draftAck.campaignId, selected.campaignId);
assert.equal(acknowledged.title, third.title);
const firstDraft = (await company("/api/campaigns/" + selected.campaignId)).campaign;
assert.equal(firstDraft.paidImageCount, 0);
assert.equal(firstDraft.paidVideoCount, 0);

await company(listPath + "/" + first.id, "PATCH", { title: "إعلان العناية" });
const archived = (await company(listPath + "/" + first.id, "PATCH", { archived: true })).conversation;
assert.equal(archived.archived, true);
const archivedCampaignLink = (await company(listPath, "POST", { campaignId: selected.campaignId }, 201)).conversation;
assert.equal(archivedCampaignLink.id, first.id);
assert.equal(archivedCampaignLink.archived, true);
await company(path + "/conversation", "POST", { conversationId: first.id, text: "هلا" }, 409);
const restored = (await company(listPath + "/" + first.id, "PATCH", { archived: false })).conversation;
assert.equal(restored.title, "إعلان العناية");
assert.equal(restored.campaignId, selected.campaignId);
assert.equal(restored.messages.at(-1).text, draftAck.messages.at(-1).text);

const optionThread = (await company(listPath, "POST", {}, 201)).conversation;
const asked = (await company(path + "/conversation", "POST",
  { conversationId: optionThread.id, text: "اقترح منتجاً واحداً للإعلان" })).conversation;
assert.match(asked.pendingQuestion?.text ?? "", /نستخدم سيروم راديانس/);
const accepted = (await company(path + "/conversation", "POST", { conversationId: optionThread.id, text: "تمام" })).conversation;
assert.equal(accepted.pendingQuestion, null);
assert.deepEqual((await company("/api/campaigns/" + accepted.campaignId)).campaign.marketingPlan.campaignPreferences.productIds, [product.id]);

const { preferences } = await company(path + "/memory", "PATCH", { preferredName: "ليان", voice: "هادئ ومباشر", noOffers: true, audience: "المتسوقون في دبي" });
const editedMemory = await company(path + "/memory", "PATCH", { voice: "مختصر ودافئ" });
assert.equal(editedMemory.preferences.preferredName, preferences.preferredName);
assert.equal(editedMemory.preferences.voice, "مختصر ودافئ");
assert.equal((await company(path + "/memory")).preferences.noOffers, true);
await company(path + "/memory", "PATCH", { sourceCampaignId: selected.campaignId }, 400);

const saved = (await company(path + "/conversation", "POST", { conversationId: third.id, text: "وين الإعلان تبعي" })).conversation;
assert.equal(saved.campaignId, null, "Looking up an ad does not attach its campaign to a new conversation");
const preview = saved.messages.at(-1).advertisements[0];
assert.ok((await company("/api/creatives/" + preview.creativeId)).byteLength > 0);

const personal = await individual("/api/account/personal-workspace", "POST", {}, [200, 201]);
const personalPath = "/api/businesses/" + personal.id;
const personalThread = (await individual(personalPath + "/conversations", "POST", {}, 201)).conversation;
await individual(listPath + "/" + first.id, "GET", undefined, 404);
await individual(listPath + "?q=" + encodeURIComponent("استخدم"), "GET", undefined, 404);
await individual(path + "/memory", "GET", undefined, 404);
await individual(personalPath + "/conversations/" + first.id, "DELETE", undefined, 404);
await individual(personalPath + "/conversation", "POST", { conversationId: first.id, text: "hello" }, 404);
await individual("/api/creatives/" + preview.creativeId, "GET", undefined, 404);
assert.deepEqual((await individual(personalPath + "/memory")).preferences, {});
assert.equal((await individual(personalPath + "/conversations/" + personalThread.id)).conversation.campaignId, null);

let catalog = await company(path + "/catalog");
if (!catalog.products.some(({ name }) => name === "قلم نون")) {
  catalog = await company(path + "/catalog", "POST", { action: "add", name: "قلم نون", description: "قلم للكتابة" });
}
const pen = catalog.products.find(({ name }) => name === "قلم نون");
assert.ok(pen);
const alias = (await company(path + "/conversation", "POST", { conversationId: first.id, text: "القلم" })).conversation;
assert.equal(alias.campaignId, selected.campaignId);
assert.deepEqual((await company("/api/campaigns/" + alias.campaignId)).campaign.marketingPlan.campaignPreferences.productIds, [pen.id]);

await company(listPath + "/" + second.id, "DELETE", undefined, 204);
await company(listPath + "/" + second.id, "GET", undefined, 404);
assert.equal((await company("/api/campaigns/" + sameRequest.campaignId)).campaign.id, sameRequest.campaignId);
assert.equal((await company(listPath + "/" + first.id)).conversation.campaignId, selected.campaignId);
console.log("Passed scoped drafts, saved preferences, short acknowledgments, history, lifecycle, and ownership checks.");
