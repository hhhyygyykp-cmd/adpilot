import { companyRegistration } from "./registration-fixture.mjs";
import assert from "node:assert/strict";
import sharp from "sharp";

const base = process.env.ADPILOT_TEST_URL;
if (!base || !["127.0.0.1", "localhost", "::1"].includes(new URL(base).hostname)) {
  throw new Error("Set ADPILOT_TEST_URL to an isolated local test server.");
}

const macbookPrompt = "Ad title: MacBook\nAd brief: A silver MacBook on a desk\nRequested format: image";

function client(ip) {
  let token = "";
  let csrf = "";
  async function api(path, method = "GET", body) {
    const headers = { accept: "application/json", "x-forwarded-for": ip };
    if (token) headers.authorization = `Bearer ${token}`;
    if (csrf) headers["x-csrf-token"] = csrf;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + path, { method, headers, body: payload });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 300) }; }
    return { status: res.status, data };
  }
  return {
    api,
    use(session) {
      token = session.token;
      csrf = session.csrf;
    },
  };
}

async function register(user, body) {
  const created = await user.api("/api/auth/register", "POST", body);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(typeof created.data.token, "string");
  user.use(created.data);
  return created.data.customer;
}

const stamp = Date.now();
const octet = 20 + (stamp % 200);
const individual = client(`203.0.113.${octet}`);
const company = client(`203.0.113.${octet + 1}`);
const other = client(`203.0.113.${octet + 2}`);

const invalid = await individual.api("/api/auth/register", "POST", {
  name: "Bad Type",
  email: `bad-${stamp}@local.test`,
  password: "testpassword123",
  accountType: "personal",
});
assert.equal(invalid.status, 400);

const person = await register(individual, {
  name: "Mac Owner",
  email: `individual-${stamp}@local.test`,
  password: "testpassword123",
  language: "en",
  accountType: "individual",
});
assert.equal(person.accountType, "individual");
assert.equal(person.name, "Mac Owner");

const loggedIn = await individual.api("/api/auth/login", "POST", {
  email: `individual-${stamp}@local.test`,
  password: "testpassword123",
});
assert.equal(loggedIn.status, 200);
assert.equal(loggedIn.data.customer.accountType, "individual");
individual.use(loggedIn.data);

const me = await individual.api("/api/auth/me");
assert.equal(me.status, 200);
assert.equal(me.data.customer.accountType, "individual");

let businesses = await individual.api("/api/businesses");
assert.equal(businesses.status, 200);
assert.deepEqual(businesses.data.businesses, []);

const before = await individual.api("/api/account/personal-workspace");
assert.equal(before.status, 200);
assert.equal(before.data.id, null);

const createdWorkspace = await individual.api("/api/account/personal-workspace", "POST", {});
assert.equal(createdWorkspace.status, 201);
const workspaceId = createdWorkspace.data.id;
assert.match(workspaceId, /^[0-9a-f-]{36}$/i);

const reused = await individual.api("/api/account/personal-workspace", "POST", {});
assert.equal(reused.status, 200);
assert.equal(reused.data.id, workspaceId);

businesses = await individual.api("/api/businesses");
assert.deepEqual(businesses.data.businesses, []);

const hidden = await individual.api(`/api/businesses/${workspaceId}`);
assert.equal(hidden.status, 200);
assert.equal(hidden.data.business.name, "Mac Owner");
assert.equal(hidden.data.business.isActive, false);
assert.equal(hidden.data.business.onboardingComplete, true);

const ad = await individual.api("/api/campaigns", "POST", { prompt: macbookPrompt });
assert.equal(ad.status, 201, JSON.stringify(ad.data));
assert.equal(ad.data.campaign.businessId, workspaceId);
assert.equal(ad.data.campaign.productName, "MacBook");
businesses = await individual.api("/api/businesses");
assert.deepEqual(businesses.data.businesses, []);
const afterAd = await individual.api("/api/account/personal-workspace");
assert.equal(afterAd.data.id, workspaceId);

const named = await individual.api("/api/businesses", "POST", {});
assert.equal(named.status, 201);
assert.equal(named.data.business.isActive, true);
assert.notEqual(named.data.business.id, workspaceId);
businesses = await individual.api("/api/businesses");
assert.deepEqual(businesses.data.businesses.map((item) => item.id), [named.data.business.id]);

const stillPersonal = await individual.api("/api/campaigns", "POST", { prompt: macbookPrompt });
assert.equal(stillPersonal.status, 201);
assert.equal(stillPersonal.data.campaign.businessId, workspaceId);
const rejectedNamed = await individual.api("/api/campaigns", "POST", {
  prompt: macbookPrompt,
  businessId: named.data.business.id,
});
assert.equal(rejectedNamed.status, 409);

const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#3366ff" } }).png().toBuffer();
const form = new FormData();
form.set("kind", "product_photo");
form.set("file", new Blob([png], { type: "image/png" }), "macbook.png");
const uploaded = await individual.api(`/api/businesses/${workspaceId}/assets`, "POST", form);
assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
const photoId = uploaded.data.assetId;
const photoAd = await individual.api("/api/campaigns", "POST", {
  prompt: macbookPrompt,
  productPhotoAssetId: photoId,
});
assert.equal(photoAd.status, 201, JSON.stringify(photoAd.data));
assert.equal(photoAd.data.campaign.businessId, workspaceId);
assert.equal(photoAd.data.campaign.productPhotoAssetId, photoId);
const explicit = await individual.api("/api/campaigns", "POST", {
  prompt: macbookPrompt,
  businessId: workspaceId,
  productPhotoAssetId: photoId,
});
assert.equal(explicit.status, 201);
assert.equal(explicit.data.campaign.businessId, workspaceId);

const stranger = await register(other, {
  name: "Other Person",
  email: `other-${stamp}@local.test`,
  password: "testpassword123",
  accountType: "individual",
});
assert.equal(stranger.accountType, "individual");
const peek = await other.api(`/api/businesses/${workspaceId}`);
assert.equal(peek.status, 404);
const stealBusiness = await other.api("/api/campaigns", "POST", {
  prompt: macbookPrompt,
  businessId: workspaceId,
});
assert.equal(stealBusiness.status, 409);
const otherWorkspace = await other.api("/api/account/personal-workspace");
assert.equal(otherWorkspace.data.id, null);
const stealPhoto = await other.api("/api/campaigns", "POST", {
  prompt: macbookPrompt,
  productPhotoAssetId: photoId,
});
assert.equal(stealPhoto.status, 404);
const otherList = await other.api("/api/businesses");
assert.deepEqual(otherList.data.businesses, []);

const missingType = await company.api("/api/auth/register", "POST", {
  name: "Missing Type", email: `missing-${stamp}@local.test`, password: "testpassword123",
});
assert.equal(missingType.status, 400);
const organization = await register(company, {
  ...companyRegistration,
  name: "Company Owner",
  email: `company-${stamp}@local.test`,
  password: "testpassword123",
});
assert.equal(organization.accountType, "company");
const companyMe = await company.api("/api/auth/me");
assert.equal(companyMe.data.customer.accountType, "company");
const companyAd = await company.api("/api/campaigns", "POST", { prompt: macbookPrompt });
assert.equal(companyAd.status, 409);
const companyList = await company.api("/api/businesses");
assert.deepEqual(companyList.data.businesses, []);
const companyWorkspace = await company.api("/api/account/personal-workspace");
assert.equal(companyWorkspace.status, 200);
assert.equal(companyWorkspace.data.id, null);
const companyCreate = await company.api("/api/account/personal-workspace", "POST", {});
assert.equal(companyCreate.status, 201);
assert.equal(typeof companyCreate.data.id, "string");
const badPatch = await company.api("/api/account", "PATCH", { accountType: "shop" });
assert.equal(badPatch.status, 400);
const unchanged = await company.api("/api/auth/me");
assert.equal(unchanged.data.customer.accountType, "company");
const patched = await company.api("/api/account", "PATCH", { accountType: "individual" });
assert.equal(patched.status, 200);
assert.equal(patched.data.customer.accountType, "individual");
assert.equal(patched.data.customer.id, omitted.id);
const persisted = await company.api("/api/auth/me");
assert.equal(persisted.data.customer.accountType, "individual");
const corrected = await company.api("/api/campaigns", "POST", { prompt: macbookPrompt });
assert.equal(corrected.status, 201, JSON.stringify(corrected.data));
assert.equal(corrected.data.campaign.productName, "MacBook");
const correctedList = await company.api("/api/businesses");
assert.deepEqual(correctedList.data.businesses, []);
const correctedWorkspace = await company.api("/api/account/personal-workspace");
assert.equal(correctedWorkspace.data.id, corrected.data.campaign.businessId);
const foreign = await company.api("/api/campaigns", "POST", {
  prompt: macbookPrompt,
  businessId: workspaceId,
});
assert.equal(foreign.status, 409);

const firm = client(`203.0.113.${octet + 3}`);
const firmCustomer = await register(firm, {
  ...companyRegistration,
  name: "Named Company",
  email: `firm-${stamp}@local.test`,
  password: "testpassword123",
  accountType: "company",
});
assert.equal(firmCustomer.accountType, "company");
const firmBusiness = await firm.api("/api/businesses", "POST", {});
assert.equal(firmBusiness.status, 201);
const namedId = firmBusiness.data.business.id;
await firm.api(`/api/businesses/${namedId}/conversation`, "POST", { text: "Harbor Goods" });
const firmAd = await firm.api("/api/campaigns", "POST", { businessId: namedId, prompt: macbookPrompt });
assert.equal(firmAd.status, 201, JSON.stringify(firmAd.data));
assert.equal(firmAd.data.campaign.businessId, namedId);
assert.equal(firmAd.data.campaign.productName, "MacBook");
const firmPhoto = await firm.api("/api/campaigns", "POST", {
  businessId: namedId,
  prompt: macbookPrompt,
  productPhotoAssetId: photoId,
});
assert.equal(firmPhoto.status, 404);

console.log("PASS: individual MacBook ads use a hidden personal workspace; companies require a business until they change account type.");
