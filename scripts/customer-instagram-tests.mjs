import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CUSTOMER_INSTAGRAM_PERMISSIONS,
  HOSTED_CUSTOMER_CALLBACK,
  analyzeConnectedAccount,
  assertCustomerInstagramLoginUrl,
  buildCustomerAuthorizationUrl,
  customerInstagramClientId,
  missingInstagramLoginSecrets,
  customerGraphReadPlan,
  customerGraphUrl,
  customerInstagramAppReturnUrl,
  customerPermissionsSafe,
  isCustomerPublishRequest,
  parseInstagramLoginMedia,
  parseInstagramLoginProfile,
  parseInstagramLoginToken,
  permissionsToStore,
} from "../src/lib/instagram/customer-oauth.ts";
import {
  HOSTED_CALLBACK,
  buildAuthorizationUrl,
  instagramAppReturnUrl,
  jsonContainsTokenLeak,
} from "../src/lib/instagram/oauth.ts";

const BASE = process.env.ADPILOT_URL ?? "http://127.0.0.1:3000";

async function api(method, path, { token, csrf, body } = {}) {
  const headers = { accept: "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (csrf && method !== "GET" && method !== "HEAD") headers["x-csrf-token"] = csrf;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 240) };
  }
  return { status: response.status, data, text, location: response.headers.get("location") ?? "" };
}

async function register(email, password, name) {
  const registered = await api("POST", "/api/auth/register", {
    body: { name, email, password, language: "en" },
  });
  if (registered.status >= 200 && registered.status < 300 && registered.data.token) return registered.data;
  const loggedIn = await api("POST", "/api/auth/login", { body: { email, password } });
  if ((loggedIn.status === 200 || loggedIn.status === 201) && loggedIn.data.token) return loggedIn.data;
  throw new Error(`auth ${email} failed`);
}

test("customer Instagram Login never requests publishing permissions", () => {
  assert.deepEqual([...CUSTOMER_INSTAGRAM_PERMISSIONS], [
    "instagram_business_basic",
    "instagram_business_manage_insights",
  ]);
  const url = new URL(
    buildCustomerAuthorizationUrl({
      clientId: "app",
      redirectUri: HOSTED_CUSTOMER_CALLBACK,
      state: "state",
    }),
  );
  assert.equal(
    buildCustomerAuthorizationUrl({
      clientId: "APP_ID",
      redirectUri: HOSTED_CUSTOMER_CALLBACK,
      state: "STATE",
    }),
    "https://www.instagram.com/oauth/authorize?client_id=APP_ID&redirect_uri=https%3A%2F%2Fadpilot.apps.grok.bot%2Fapi%2Finstagram%2Fcustomer%2Fcallback&response_type=code&scope=instagram_business_basic%2Cinstagram_business_manage_insights&state=STATE&enable_fb_login=false&force_reauth=true",
  );
  assert.equal(url.hostname, "www.instagram.com");
  assert.equal(url.pathname, "/oauth/authorize");
  assert.equal(url.searchParams.get("config_id"), null);
  assert.equal(url.searchParams.get("enable_fb_login"), "false");
  assert.throws(
    () => assertCustomerInstagramLoginUrl("https://www.facebook.com/v22.0/dialog/oauth?config_id=agency"),
    /instagram\.com/,
  );
  assert.throws(
    () => assertCustomerInstagramLoginUrl("https://business.facebook.com/business/loginpage/"),
    /instagram\.com/,
  );
  assert.equal(url.searchParams.get("force_reauth"), "true");
  assert.equal(
    url.searchParams.get("scope"),
    "instagram_business_basic,instagram_business_manage_insights",
  );
  assert.equal(url.searchParams.get("redirect_uri"), HOSTED_CUSTOMER_CALLBACK);
  assert.equal(url.toString().includes("facebook.com"), false);
  assert.equal(url.toString().includes("publish"), false);
  assert.equal(url.toString().includes("META_CONFIGURATION_ID"), false);
  assert.equal(customerPermissionsSafe(["instagram_business_basic", "instagram_business_manage_insights"]), true);
  assert.equal(customerPermissionsSafe(["instagram_content_publish"]), false);
  assert.equal(customerPermissionsSafe(["instagram_business_content_publish"]), false);
  assert.throws(
    () => permissionsToStore(["instagram_business_basic", "instagram_business_content_publish"]),
    /publishing permission/,
  );
  assert.deepEqual(permissionsToStore(["instagram_business_basic"]), ["instagram_business_basic"]);
  assert.equal(HOSTED_CUSTOMER_CALLBACK.includes("/api/admin/instagram"), false);
  const app = new URL(customerInstagramAppReturnUrl({ status: "pending", businessId: "b", state: "s" }));
  assert.equal(app.protocol, "adpilot:");
  assert.equal(app.host, "instagram-customer");
  assert.equal(customerGraphUrl("/me"), "https://graph.instagram.com/v22.0/me");
  assert.throws(() => customerGraphUrl("https://graph.facebook.com/v22.0/me"), /graph\.instagram\.com/);
  assert.throws(() => customerGraphUrl("/1784/media_publish"), /cannot publish/);
});

test("customer Instagram Login does not send the Facebook app id", () => {
  assert.deepEqual(
    missingInstagramLoginSecrets({ META_APP_ID: "fb-app", META_APP_SECRET: "fb-secret" }),
    ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET"],
  );
  assert.throws(() => customerInstagramClientId({ META_APP_ID: "fb-app" }), /INSTAGRAM_APP_ID/);
  assert.equal(
    customerInstagramClientId({ INSTAGRAM_APP_ID: "ig-app", META_APP_ID: "fb-app" }),
    "ig-app",
  );
  const url = new URL(
    buildCustomerAuthorizationUrl({
      clientId: customerInstagramClientId({ INSTAGRAM_APP_ID: "ig-app", META_APP_ID: "fb-app" }),
      redirectUri: HOSTED_CUSTOMER_CALLBACK,
      state: "STATE",
    }),
  );
  assert.equal(url.searchParams.get("client_id"), "ig-app");
  assert.equal(url.searchParams.get("client_id") === "fb-app", false);
  assert.equal(url.hostname, "www.instagram.com");
  assert.equal(url.searchParams.get("enable_fb_login"), "false");
  assert.equal(url.searchParams.has("config_id"), false);
  assert.equal(String(url.searchParams.get("scope")).includes("publish"), false);
});

test("analysis still runs from the connected account and cannot publish", () => {
  const igUserId = "17841400000000001";
  const plan = customerGraphReadPlan(igUserId);
  assert.equal(plan.length, 3);
  for (const step of plan) {
    assert.equal(step.method, "GET");
    const parsed = new URL(step.url);
    assert.equal(parsed.hostname, "graph.instagram.com");
    assert.equal(isCustomerPublishRequest(step.url), false);
    assert.equal(parsed.hostname === "graph.facebook.com", false);
  }
  assert.equal(plan.some((step) => step.url.endsWith(`/${igUserId}/media`)), true);

  const profile = parseInstagramLoginProfile({
    user_id: igUserId,
    username: "bakery.dubai",
    name: "Night Bakery",
    biography: "Sourdough loaves in Dubai",
    account_type: "BUSINESS",
    followers_count: 120,
    media_count: 2,
  });
  assert.equal(profile.userId, igUserId);
  assert.equal(profile.username, "bakery.dubai");
  const media = parseInstagramLoginMedia({
    data: [
      { id: "m1", caption: "Friday sourdough loaf", media_type: "IMAGE", timestamp: "2026-11-01T08:00:00+0000" },
      { id: "m2", caption: "Weekend buns", media_type: "CAROUSEL_ALBUM" },
    ],
  });
  assert.equal(media.items.length, 2);
  const analysis = analyzeConnectedAccount({
    username: profile.username,
    name: profile.name,
    biography: profile.biography,
    posts: media.items.map((item) => ({ caption: item.caption, mediaType: item.mediaType })),
  });
  assert.match(analysis.overview, /Night Bakery/);
  assert.match(analysis.overview, /Sourdough loaves in Dubai/);
  assert.match(analysis.productsServices, /Friday sourdough loaf/);
  assert.match(analysis.contentThemes, /@bakery\.dubai/);
  assert.match(analysis.contentThemes, /image: 1/);
  assert.equal(analysis.source, "connected-instagram");
  assert.equal(analysis.canPublish, false);

  assert.throws(
    () =>
      parseInstagramLoginToken({
        access_token: "not-printed",
        user_id: igUserId,
        permissions: "instagram_business_basic,instagram_business_content_publish",
      }),
    /publishing permission/,
  );
  const safe = parseInstagramLoginToken({
    data: [
      {
        access_token: "not-printed",
        user_id: igUserId,
        permissions: "instagram_business_basic,instagram_business_manage_insights",
      },
    ],
  });
  assert.equal(safe.userId, igUserId);
  assert.deepEqual(safe.permissions, [
    "instagram_business_basic",
    "instagram_business_manage_insights",
  ]);
  assert.equal(safe.accessToken.length > 0, true);
  assert.equal(JSON.stringify(safe.permissions).includes("publish"), false);
});

test("agency publishing login is unchanged", () => {
  const agency = new URL(
    buildAuthorizationUrl({
      clientId: "app",
      configId: "agency-config",
      redirectUri: HOSTED_CALLBACK,
      state: "state",
    }),
  );
  assert.equal(agency.origin + agency.pathname, "https://www.facebook.com/v22.0/dialog/oauth");
  assert.equal(agency.searchParams.get("config_id"), "agency-config");
  assert.equal(agency.searchParams.get("redirect_uri"), "https://adpilot.apps.grok.bot/api/admin/instagram/callback");
  assert.equal(agency.searchParams.has("scope"), false);
  const back = new URL(instagramAppReturnUrl({ status: "pending", state: "s" }));
  assert.equal(back.protocol, "adpilot:");
  assert.equal(back.host, "instagram");

  const customer = new URL(
    buildCustomerAuthorizationUrl({
      clientId: "app",
      redirectUri: HOSTED_CUSTOMER_CALLBACK,
      state: "state",
    }),
  );
  assert.equal(customer.searchParams.get("config_id"), null);
  assert.notEqual(customer.searchParams.get("redirect_uri"), agency.searchParams.get("redirect_uri"));
  assert.equal(customer.hostname, "www.instagram.com");
});

test("customer Instagram routes stay owned and cannot publish", async () => {
  const a = await register("customer-ig@adpilot.local", "CustomerPass123", "Customer");
  const b = await register("demo@adpilot.local", "DemoPass123", "Demo Owner");
  const started = await api("POST", "/api/businesses", { token: a.token, csrf: a.csrf, body: {} });
  assert.ok(started.status === 200 || started.status === 201);
  const businessId = started.data.business.id;
  const other = await api("POST", "/api/businesses", { token: b.token, csrf: b.csrf, body: {} });
  const otherId = other.data.business.id;

  const unauth = await api("GET", `/api/businesses/${businessId}/instagram`);
  assert.equal(unauth.status, 401);

  const cross = await api("GET", `/api/businesses/${businessId}/instagram`, {
    token: b.token,
    csrf: b.csrf,
  });
  assert.equal(cross.status, 404);

  const mine = await api("GET", `/api/businesses/${businessId}/instagram`, {
    token: a.token,
    csrf: a.csrf,
  });
  assert.equal(mine.status, 200);
  assert.equal(mine.data.instagram.canPublish, false);
  assert.equal(mine.data.instagram.login, "instagram");
  assert.deepEqual(jsonContainsTokenLeak(mine.data), []);
  assert.equal(JSON.stringify(mine.data).includes("token_ciphertext"), false);
  assert.equal(JSON.stringify(mine.data.instagram.permissions).includes("publish"), false);

  const connect = await api("POST", `/api/businesses/${businessId}/instagram/connect`, {
    token: a.token,
    csrf: a.csrf,
    body: {},
  });
  if (connect.status === 200) {
    const login = new URL(connect.data.url);
    assert.equal(login.protocol, "https:");
    assert.equal(login.hostname, "www.instagram.com");
    assert.equal(login.pathname, "/oauth/authorize");
    assert.equal(String(connect.data.url).toLowerCase().includes("facebook.com"), false);
    assert.equal(login.searchParams.get("enable_fb_login"), "false");
    assert.equal(login.searchParams.has("config_id"), false);
    assert.equal(String(login.searchParams.get("scope")).includes("publish"), false);
    assert.equal(login.searchParams.get("redirect_uri"), HOSTED_CUSTOMER_CALLBACK);
  } else {
    assert.equal(connect.status, 409);
    assert.match(connect.data.error || "", /instagram\/customer\/callback/i);
    assert.match(connect.data.error || "", /INSTAGRAM_APP_ID/);
    assert.equal(String(connect.data.error || "").includes("META_CUSTOMER_CONFIGURATION_ID"), false);
  }

  const publish = await api("POST", "/api/admin/instagram/publications/not-a-real-id", {
    token: a.token,
    csrf: a.csrf,
    body: { action: "publish" },
  });
  assert.ok(publish.status === 401 || publish.status === 403);

  const complete = await api("POST", `/api/businesses/${businessId}/instagram/complete`, {
    body: { state: "x" },
  });
  assert.equal(complete.status, 401);

  const analyze = await api("POST", `/api/businesses/${businessId}/instagram`, {
    token: a.token,
    csrf: a.csrf,
    body: { action: "analyze" },
  });
  assert.ok(analyze.status === 409 || analyze.status === 429);

  const stolen = "steal-customer-code";
  const callback = await api("GET", `/api/instagram/customer/callback?code=${stolen}&state=not-stored`);
  assert.equal(callback.status, 302);
  assert.match(callback.location, /^adpilot:\/\/instagram-customer/);
  assert.equal(callback.location.includes(stolen), false);
  assert.equal(callback.location.includes("/business/"), false);
  assert.equal(callback.text.includes("/admin/instagram"), false);

  const still = await api("GET", `/api/businesses/${otherId}/instagram`, { token: b.token, csrf: b.csrf });
  assert.equal(still.data.instagram.status === "connected", false);
});
