import { companyRegistration } from "./registration-fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { startLocalHttpTestServer } from "./local-http-test-server.mjs";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const { extractBusinessDetails, planBusinessTurn } = await import("../src/lib/conversation/business-agent.ts");

const empty = { name: "", productsServices: "", targetCustomers: "", location: "", marketingGoals: "" };

test("a short answer after the products question is remembered", () => {
  for (const previous of [
    "Which products?",
    "What products or services do you offer?",
    "What's your products?",
    "What are your products?",
    "ما المنتجات أو الخدمات التي تقدمها؟",
  ]) {
    for (const answer of ["perfume", "a 2026 Audi", "عطر", "cleaning services", "a personal watch"]) {
      const updates = extractBusinessDetails(answer, { profile: empty, previousAgentText: previous });
      assert.equal(updates.productsServices, answer, `${previous} -> ${answer}`);
    }
  }
});

test("a saved product is not asked for again by the local plan", () => {
  const first = planBusinessTurn({
    text: "perfume",
    profile: empty,
    previousAgentText: "What's your products?",
    language: "en",
  });
  assert.equal(first.updates.productsServices, "perfume");
  const second = planBusinessTurn({
    text: "make an ad for it",
    profile: { ...empty, productsServices: "perfume" },
    previousAgentText: "What products or services do you offer?",
    language: "en",
  });
  assert.equal(second.updates.productsServices, undefined);
});

const external = process.env.ADPILOT_TEST_URL;
if (external && !["127.0.0.1", "localhost", "::1"].includes(new URL(external).hostname)) {
  throw new Error("ADPILOT_TEST_URL must be a local server.");
}
const server = external ? null : await startLocalHttpTestServer({ mockAssistant: true });
const origin = external ?? server.origin;
test.after(async () => {
  await server?.stop();
});

const cases = [
  { text: "I sell perfume", expect: "perfume", follow: "Please create an advertisement." },
  { text: "نبيع عطور", expect: "عطور", follow: "سوّي إعلان" },
  { text: "I sell cars", expect: "cars", follow: "I want an ad for the car" },
  { text: "We offer home cleaning", expect: "home cleaning", follow: "advertise this service" },
  { text: "I sell a personal watch", expect: "a personal watch", follow: "make an ad, and the watch is not perfume" },
];

test("five new customers keep the product they already named", async () => {
  let octet = 80;
  for (const item of cases) {
    const session = await register(octet++);
    const workspace = await api(session, "POST", "/api/account/personal-workspace", { unnamed: true });
    assert.equal(workspace.status, 201, JSON.stringify(workspace.data));
    const again = await api(session, "POST", "/api/account/personal-workspace", { unnamed: true });
    assert.equal(again.data.id, workspace.data.id);
    const thread = await api(session, "POST", `/api/businesses/${workspace.data.id}/conversations`, {});
    await api(session, "POST", `/api/businesses/${workspace.data.id}/conversation`, {
      text: item.text, conversationId: thread.data.conversation.id,
    });
    const saved = await api(session, "GET", `/api/businesses/${workspace.data.id}`);
    assert.equal(saved.data.business.productsServices, item.expect);
    const next = await api(session, "POST", `/api/businesses/${workspace.data.id}/conversation`, {
      text: item.follow, conversationId: thread.data.conversation.id,
    });
    const reply = next.data.conversation.messages.at(-1).text;
    assert.doesNotMatch(reply, /What products or services do you offer\?|What's your products\?/);
    const still = await api(session, "GET", `/api/businesses/${workspace.data.id}`);
    assert.equal(still.data.business.productsServices, item.expect);
  }
});

test("signing out and back in keeps the conversation and hides it from another customer", async () => {
  const email = `continuity-${Date.now()}@local.test`;
  const password = "testpassword123";
  const created = await api({ ip: "203.0.113.90" }, "POST", "/api/auth/register", {
    name: "Continuity", email, password, ...companyRegistration, language: "en",
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  let session = { ip: "203.0.113.90", token: created.data.token, csrf: created.data.csrf };
  const workspace = await api(session, "POST", "/api/account/personal-workspace", { unnamed: true });
  assert.equal(workspace.status, 201);
  const thread = await api(session, "POST", `/api/businesses/${workspace.data.id}/conversations`, {});
  const conversationId = thread.data.conversation.id;
  await api(session, "POST", `/api/businesses/${workspace.data.id}/conversation`, {
    text: "I sell perfume", conversationId,
  });
  const loggedOut = await api(session, "POST", "/api/auth/logout", {});
  assert.equal(loggedOut.status, 200);
  assert.equal((await api(session, "GET", `/api/businesses/${workspace.data.id}`)).status, 401);
  const loggedIn = await api({ ip: "203.0.113.90" }, "POST", "/api/auth/login", { email, password });
  assert.equal(loggedIn.status, 200);
  session = { ip: "203.0.113.90", token: loggedIn.data.token, csrf: loggedIn.data.csrf };
  const saved = await api(session, "GET", `/api/businesses/${workspace.data.id}`);
  assert.equal(saved.data.business.productsServices, "perfume");
  const history = await api(session, "GET", `/api/businesses/${workspace.data.id}/conversations/${conversationId}`);
  assert.equal(history.status, 200);
  assert.match(JSON.stringify(history.data), /I sell perfume/);
  const other = await register(91);
  assert.equal((await api(other, "GET", `/api/businesses/${workspace.data.id}`)).status, 404);
  assert.equal((await api(other, "GET", `/api/businesses/${workspace.data.id}/conversations/${conversationId}`)).status, 404);
});

test("hosted iOS turns keep short answers and a new ad uses only its own thread", { skip: Boolean(external) }, async () => {
  const session = await register(92, "individual");
  const workspace = await api(session, "POST", "/api/account/personal-workspace", { unnamed: true });
  const path = "/api/businesses/" + workspace.data.id;
  const create = async () => (await api(session, "POST", path + "/conversations", {})).data.conversation.id;
  const send = async (conversationId, text) => {
    const turn = await api(session, "POST", path + "/conversation", { conversationId, text });
    assert.equal(turn.status, 200, JSON.stringify(turn.data));
    assert.equal(turn.source, "provider", turn.data.conversation.messages.at(-1).text);
    const saved = (await api(session, "GET", path + "/conversations/" + conversationId)).data.conversation;
    assert.deepEqual(saved.messages, turn.data.conversation.messages);
    assert.equal(saved.id, conversationId);
    assert.equal(saved.messages.at(-2).text, text);
    return saved.messages.at(-1).text;
  };
  const watch = await create();
  await send(watch, "Advertise my products");
  const answer = await send(watch, "A personal watch");
  assert.match(answer, /design/);
  assert.doesNotMatch(answer, /which products|what products or services/i);
  assert.match(await send(watch, "Yes"), /watch face/);
  assert.equal((await api(session, "GET", path)).data.business.productsServices, "");
  const bike = await create();
  await send(bike, "بدي بيع دراجتي الحمراء المستعملة بـ ٣٠٠ درهم");
  await send(bike, "Make a new ad for it");
  const draft = (await api(session, "GET", path + "/conversations/" + bike)).data.conversation;
  assert.ok(draft.campaignId);
  assert.equal(draft.messages.at(-1).reviewCampaignId, draft.campaignId);
  const campaign = (await api(session, "GET", "/api/campaigns/" + draft.campaignId)).data.campaign;
  assert.match(campaign.marketingPlan.creativeBrief.subject.name, /دراجتي الحمراء|Red bicycle/);
  assert.equal(campaign.paidImageCount, 0);
  const error = await api(session, "POST", path + "/conversation", { conversationId: bike, text: "Provider offline" });
  assert.equal(error.status, 503);
  assert.equal(error.source, "provider_failure");
  assert.equal((await api(session, "GET", path + "/conversations/" + bike)).data.conversation.messages.length, 4);
});

async function register(octet, accountType = "company") {
  const email = `memory-${Date.now()}-${octet}@local.test`;
  const created = await api({ ip: `203.0.113.${octet}` }, "POST", "/api/auth/register", {
    name: "Memory Test", email, password: "testpassword123", ...(accountType === "company" ? companyRegistration : {accountType}), language: "en",
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  return { ip: `203.0.113.${octet}`, token: created.data.token, csrf: created.data.csrf };
}

async function api(session, method, path, body) {
  const headers = { accept: "application/json", "x-forwarded-for": session.ip };
  if (session.token) headers.authorization = `Bearer ${session.token}`;
  if (session.csrf && method !== "GET") headers["x-csrf-token"] = session.csrf;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(origin + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 300) }; }
  return { status: response.status, data, source: response.headers.get("x-adpilot-turn-source") };
}
