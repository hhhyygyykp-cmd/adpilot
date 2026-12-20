import assert from "node:assert/strict";

const base = process.env.ADPILOT_TEST_URL;
const adminEmail = process.env.ADPILOT_TEST_ADMIN_EMAIL;
const adminPassword = process.env.ADPILOT_TEST_ADMIN_PASSWORD;
const reservedEmail = process.env.ADPILOT_TEST_RESERVED_EMAIL;
if (!base || !["127.0.0.1", "localhost"].includes(new URL(base).hostname) || !adminEmail || !adminPassword || !reservedEmail) {
  throw new Error("Point this test at an isolated localhost app with an administrator fixture and a second reserved email. Start the app without a fal key.");
}

async function request(path, { method = "GET", body, session } = {}) {
  const headers = { "content-type": "application/json" };
  if (session) {
    headers.authorization = `Bearer ${session.token}`;
    headers["x-csrf-token"] = session.csrf;
  }
  const response = await fetch(new URL(path, base), { method, headers, body: JSON.stringify(body) });
  return { status: response.status, data: await response.json() };
}

const credentials = { accountType: "individual", name: "Test Customer", password: "isolated-fixture-only", language: "en" };
const reserved = await request("/api/auth/register", { method: "POST", body: { ...credentials, email: reservedEmail } });
assert.equal(reserved.status, 403);
const registered = await request("/api/auth/register", {
  method: "POST",
  body: { ...credentials, email: `approval-${Date.now()}@local.test`, inviteToken: "legacy-invite-cannot-grant-access" },
});
assert.equal(registered.status, 201);
const customer = registered.data;
assert.equal(customer.customer.isAdmin, false);
assert.equal(customer.customer.paidGenerationApproved, true);

const login = await request("/api/auth/login", { method: "POST", body: { email: adminEmail, password: adminPassword } });
assert.equal(login.status, 200);
const admin = login.data;
assert.equal(admin.customer.isAdmin, true);
const spending = "/api/admin/spending";
const customerId = customer.customer.id;
const manage = (body,session=admin) => request(spending,{method:"PATCH",session,body:{reason:"isolated test",...body}});
assert.equal((await manage({customerId,limitUsd:1},customer)).status,403);
assert.equal((await request(spending,{session:customer})).status,403);
const initial = await request(spending+"?customerId="+customerId,{session:admin});
assert.equal(initial.data.limitUsd,.25);
assert.equal(initial.data.global.limitUsd,10);
assert.equal((await manage({limitUsd:10.01})).status,400);
assert.equal((await manage({limitUsd:9})).data.global.limitUsd,9);
assert.equal((await manage({customerId,limitUsd:1.5})).data.remainingUsd,1.5);
assert.equal((await manage({customerId,paused:true})).data.availableUsd,0);
const workspace = await request("/api/account/personal-workspace",{session:customer,method:"POST",body:{unnamed:true}});
assert.equal(workspace.status,201);
const chat=await request("/api/businesses/"+workspace.data.id+"/conversation",{session:customer,method:"POST",body:{text:"Help me advertise coffee"}});
assert.equal(chat.status,200);
assert.ok(chat.data.business.onboardingState.messages.length>=2);
const resumed=await manage({customerId,paused:false});
assert.equal(resumed.data.availableUsd,1.5);
assert.equal(resumed.data.events[0].event,"resumed");
const patchPath = `/api/admin/customers/${customer.customer.id}/paid-generation`;
const approve = (session, approved) => request(patchPath, { method: "PATCH", session, body: { approved } });
const studios = ["/api/generate-image", "/api/generate-logo", "/api/generate-video"];
const generate = (path) => request(path, { method: "POST", session: customer, body: { prompt: "Studio fixture" } });
for (const path of studios) assert.equal((await generate(path)).status, 503, path);
assert.equal((await approve(customer, true)).status, 403);
assert.equal((await approve(admin, "true")).status, 400);

const business = (await request("/api/businesses", { method: "POST", session: customer, body: {} })).data.business;
await request(`/api/businesses/${business.id}/conversation`, { method: "POST", session: customer, body: { text: "Local Fixture Shop" } });
const brief = (await request("/api/campaigns", {
  method: "POST", session: customer,
  body: { businessId: business.id, prompt: "Ad title: Summer Blend\nAd brief: Promote Summer Blend coffee at the shop\nRequested format: image" },
})).data.campaign;
const campaignPath = `/api/campaigns/${brief.id}`;
await request(`${campaignPath}/concept`, { method: "POST", session: customer, body: { useRecommended: true } });
const confirmed = await request(`${campaignPath}/confirm`, { method: "POST", session: customer, body: {} });
assert.equal(confirmed.data.campaign.status, "confirmed");
const campaignGenerate = (authorizePaid) => request(`${campaignPath}/generate`, {
  method: "POST", session: customer, body: { authorizePaid },
});
assert.notEqual((await campaignGenerate(true)).status, 403);
const free = await campaignGenerate(false);
assert.equal(free.data.campaign.creatives[0].provider, "local");

const granted = await approve(admin, true);
assert.equal(granted.status, 200);
assert.equal(granted.data.paidGenerationApproved, true);
const afterApproval = await request("/api/auth/me", { session: customer });
assert.equal(afterApproval.data.customer.paidGenerationApproved, true);
for (const path of studios) assert.equal((await generate(path)).status, 503, path);
assert.equal((await campaignGenerate(true)).status, 200);
assert.equal((await approve(admin, false)).data.paidGenerationApproved, false);
assert.equal((await generate(studios[0])).status, 503);
assert.notEqual((await campaignGenerate(true)).status, 403);
console.log("PASS: Open signup, reserved admin emails, generation without per-account approval, and free previews.");
