import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CUSTOMER_ADS_SQL,
  dashboardSourceFromQueryRow,
  instagramPermalink,
  measuredMetric,
  ownsDashboardSource,
  presentCustomerAd,
  publicMetricsNote,
} from "../src/lib/ads/metrics.ts";

const CUSTOMER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

function source(overrides = {}) {
  return {
    customerId: CUSTOMER,
    businessCustomerId: CUSTOMER,
    publicationCustomerId: CUSTOMER,
    campaignId: "campaign-1",
    productName: "Smash burger",
    originalPrompt: "Ad title: Smash burger\nAd brief: Lunch offer",
    campaignStatus: "confirmed",
    formatPreference: "image",
    createdAt: "2026-12-01T08:00:00.000Z",
    personalWorkspace: false,
    businessName: "Cravo Burgers",
    publicationId: "pub-1",
    publicationKind: "image",
    publishStatus: "published",
    requestedAt: "2026-12-02T08:00:00.000Z",
    approvedAt: "2026-12-02T09:00:00.000Z",
    publishedAt: "2026-12-02T10:00:00.000Z",
    permalink: "https://www.instagram.com/p/abc123/",
    insights: null,
    insightsUnavailable: null,
    hasImage: true,
    hasVideo: false,
    ...overrides,
  };
}

test("unmeasured metrics stay unavailable, including a measured zero", () => {
  assert.deepEqual(measuredMetric(undefined), { available: false });
  assert.deepEqual(measuredMetric(null), { available: false });
  assert.deepEqual(measuredMetric("12"), { available: false });
  assert.deepEqual(measuredMetric(-1), { available: false });
  assert.deepEqual(measuredMetric(1.5), { available: false });
  assert.deepEqual(measuredMetric(Number.NaN), { available: false });
  assert.deepEqual(measuredMetric(0), { available: true, value: 0 });
  assert.deepEqual(measuredMetric(18), { available: true, value: 18 });
});

test("a published photo shows stored counts and leaves clicks unavailable", () => {
  const ad = presentCustomerAd(
    source({
      insights: {
        views: 40,
        reach: 25,
        saves: 3,
        shares: 0,
        likes: 7,
        comments: 1,
        impressions: 50,
        clicks: 99,
      },
    }),
    CUSTOMER,
  );
  assert.ok(ad);
  assert.equal(ad.format, "photo");
  assert.equal(ad.status, "published");
  assert.equal(ad.workspace, "business");
  assert.equal(ad.businessName, "Cravo Burgers");
  assert.equal(ad.instagramPost, "https://www.instagram.com/p/abc123/");
  assert.deepEqual(ad.metrics.views, { available: true, value: 40 });
  assert.deepEqual(ad.metrics.reach, { available: true, value: 25 });
  assert.deepEqual(ad.metrics.saves, { available: true, value: 3 });
  assert.deepEqual(ad.metrics.shares, { available: true, value: 0 });
  assert.deepEqual(ad.metrics.clicks, { available: false });
  assert.equal("value" in ad.metrics.clicks, false);
  assert.equal(ad.clicksNote, "instagram_does_not_report_caption_username_taps");
  assert.deepEqual(ad.metrics.likes, { available: true, value: 7 });
  assert.deepEqual(ad.metrics.comments, { available: true, value: 1 });
  assert.deepEqual(ad.metrics.impressions, { available: true, value: 50 });
});

test("missing insight fields are unavailable rather than zero", () => {
  const ad = presentCustomerAd(
    source({
      insights: { reach: 4 },
      insightsUnavailable: "Some Instagram insight metrics are unavailable.",
      publicationKind: "video",
    }),
    CUSTOMER,
  );
  assert.equal(ad.format, "reel");
  assert.deepEqual(ad.metrics.views, { available: false });
  assert.deepEqual(ad.metrics.saves, { available: false });
  assert.deepEqual(ad.metrics.shares, { available: false });
  assert.deepEqual(ad.metrics.clicks, { available: false });
  assert.equal(ad.clicksNote, "instagram_does_not_report_caption_username_taps");
  assert.deepEqual(ad.metrics.reach, { available: true, value: 4 });
  assert.equal(ad.metricsNote, "Some Instagram insight metrics are unavailable.");
});

test("clicks are only caption username taps, not profile visits or a generic clicks field", () => {
  const substituted = presentCustomerAd(
    source({
      insights: { profile_visits: 9, link_clicks: 4, follows: 2, clicks: 15 },
    }),
    CUSTOMER,
  );
  assert.deepEqual(substituted.metrics.clicks, { available: false });
  assert.equal(substituted.clicksNote, "instagram_does_not_report_caption_username_taps");

  const measured = presentCustomerAd(
    source({ insights: { captionUsernameTaps: 6, profile_visits: 9 } }),
    CUSTOMER,
  );
  assert.deepEqual(measured.metrics.clicks, { available: true, value: 6 });
  assert.equal(measured.clicksNote, null);

  const measuredZero = presentCustomerAd(
    source({ insights: { captionUsernameTaps: 0 } }),
    CUSTOMER,
  );
  assert.deepEqual(measuredZero.metrics.clicks, { available: true, value: 0 });
  assert.equal(measuredZero.clicksNote, null);
});

test("saved is accepted as the measured saves count", () => {
  const ad = presentCustomerAd(source({ insights: { saved: 2 } }), CUSTOMER);
  assert.deepEqual(ad.metrics.saves, { available: true, value: 2 });
});

test("a queued ad does not show insight numbers before it is published", () => {
  const ad = presentCustomerAd(
    source({
      publishStatus: "pending_admin",
      permalink: null,
      publishedAt: null,
      insights: { views: 8, reach: 8, clicks: 3 },
    }),
    CUSTOMER,
  );
  assert.equal(ad.status, "pending_admin");
  assert.equal(ad.instagramPost, null);
  assert.deepEqual(ad.metrics.views, { available: false });
  assert.deepEqual(ad.metrics.reach, { available: false });
  assert.deepEqual(ad.metrics.clicks, { available: false });
  assert.equal(ad.clicksNote, null);
});

test("an unpublished ad has no performance numbers and no post", () => {
  const ad = presentCustomerAd(
    source({
      publicationId: null,
      publicationCustomerId: null,
      publicationKind: null,
      publishStatus: null,
      requestedAt: null,
      approvedAt: null,
      publishedAt: null,
      permalink: "https://www.instagram.com/p/should-not-show/",
      insights: { views: 10, reach: 10, saves: 1, shares: 1 },
      hasImage: false,
      hasVideo: false,
      formatPreference: "both",
    }),
    CUSTOMER,
  );
  assert.equal(ad.id, "campaign:campaign-1");
  assert.equal(ad.status, "confirmed");
  assert.equal(ad.format, null);
  assert.equal(ad.instagramPost, null);
  assert.equal(ad.dates.publishedAt, null);
  assert.deepEqual(ad.metrics.views, { available: false });
  assert.deepEqual(ad.metrics.reach, { available: false });
  assert.equal(ad.metricsNote, null);
});

test("a personal workspace ad stays with the customer and hides the workspace name", () => {
  const ad = presentCustomerAd(
    source({
      personalWorkspace: true,
      businessName: "Hidden person",
      publicationKind: "video",
      formatPreference: "video",
    }),
    CUSTOMER,
  );
  assert.equal(ad.workspace, "personal");
  assert.equal(ad.businessName, null);
  assert.equal(ad.format, "reel");
});

test("another customer's row is dropped", () => {
  assert.equal(presentCustomerAd(source({ customerId: OTHER }), CUSTOMER), null);
  assert.equal(presentCustomerAd(source({ businessCustomerId: OTHER }), CUSTOMER), null);
  assert.equal(presentCustomerAd(source({ publicationCustomerId: OTHER }), CUSTOMER), null);
  assert.equal(ownsDashboardSource(source(), OTHER), false);
  assert.equal(ownsDashboardSource(source(), CUSTOMER), true);
});

test("instagram links are only the published post", () => {
  assert.equal(
    instagramPermalink("published", "https://www.instagram.com/reel/xyz/"),
    "https://www.instagram.com/reel/xyz/",
  );
  assert.equal(instagramPermalink("pending_admin", "https://www.instagram.com/p/abc/"), null);
  assert.equal(instagramPermalink("published", "http://www.instagram.com/p/abc/"), null);
  assert.equal(instagramPermalink("published", "https://example.com/p/abc/"), null);
  assert.equal(instagramPermalink("published", null), null);
});

test("metric notes do not pass through secrets", () => {
  assert.equal(
    publicMetricsNote("access_token=secret-value"),
    "Instagram insights could not be loaded.",
  );
  assert.equal(publicMetricsNote("Instagram did not return insights for this post."), "Instagram did not return insights for this post.");
});

test("the dashboard query is scoped to one customer and keeps the personal workspace", () => {
  assert.match(CUSTOMER_ADS_SQL, /where c\.customer_id = \$1/);
  assert.match(CUSTOMER_ADS_SQL, /b\.customer_id = c\.customer_id/);
  assert.match(CUSTOMER_ADS_SQL, /p\.customer_id = c\.customer_id/);
  assert.match(CUSTOMER_ADS_SQL, /campaign_creatives[\s\S]*customer_id = c\.customer_id/);
  assert.match(CUSTOMER_ADS_SQL, /b\.personal_workspace/);
  assert.doesNotMatch(CUSTOMER_ADS_SQL, /personal_workspace = false/);
  assert.doesNotMatch(CUSTOMER_ADS_SQL, /customer_instagram/);
});

test("the database returns only that customer's measured ads", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite();
  const files = (await readdir("migrations")).filter((file) => file.endsWith(".sql")).sort();
  for (const file of files) {
    await db.exec(await readFile(path.join("migrations", file), "utf8"));
  }

  const customerA = "11111111-1111-4111-8111-111111111111";
  const customerB = "22222222-2222-4222-8222-222222222222";
  const businessA = "33333333-3333-4333-8333-333333333333";
  const personalA = "44444444-4444-4444-8444-444444444444";
  const businessB = "55555555-5555-4555-8555-555555555555";
  const campaignPhoto = "66666666-6666-4666-8666-666666666666";
  const campaignPersonal = "77777777-7777-4777-8777-777777777777";
  const campaignOther = "88888888-8888-4888-8888-888888888888";
  const creativePhoto = "99999999-9999-4999-8999-999999999999";
  const creativePersonal = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const creativeOther = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const publicationPhoto = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const publicationPersonal = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const publicationOther = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const creativeLeaked = "12121212-1212-4212-8212-121212121212";
  const leaked = "ffffffff-ffff-4fff-8fff-ffffffffffff";

  async function customer(id, email) {
    await db.query(
      `insert into customers (id, email, password_hash, name) values ($1, $2, 'hash', 'Customer')`,
      [id, email],
    );
  }
  await customer(customerA, "a@example.com");
  await customer(customerB, "b@example.com");
  await db.query(
    `insert into businesses (id, customer_id, name, personal_workspace) values
      ($1, $3, 'Cravo Burgers', false),
      ($2, $3, 'Hidden person', true),
      ($4, $5, 'Other Cafe', false)`,
    [businessA, personalA, customerA, businessB, customerB],
  );
  await db.query(
    `insert into campaigns (id, customer_id, business_id, status, original_prompt, product_name, format_preference)
     values
      ($1, $4, $5, 'confirmed', 'photo brief', 'Smash burger', 'image'),
      ($2, $4, $6, 'confirmed', 'reel brief', 'Personal reel', 'video'),
      ($3, $7, $8, 'confirmed', 'other brief', 'Other ad', 'image')`,
    [campaignPhoto, campaignPersonal, campaignOther, customerA, businessA, personalA, customerB, businessB],
  );
  await db.query(
    `insert into campaign_creatives (
       id, customer_id, campaign_id, kind, provider, prompt, mime_type, byte_size, storage_key, original_name
     ) values
      ($1, $4, $5, 'image', 'fal', 'p', 'image/png', 10, 'k1', 'a.png'),
      ($2, $4, $6, 'video', 'fal', 'p', 'video/mp4', 10, 'k2', 'a.mp4'),
      ($3, $7, $8, 'image', 'fal', 'p', 'image/png', 10, 'k3', 'b.png'),
      ($9, $7, $5, 'image', 'fal', 'p', 'image/png', 10, 'k4', 'leak.png')`,
    [creativePhoto, creativePersonal, creativeOther, customerA, campaignPhoto, campaignPersonal, customerB, campaignOther, creativeLeaked],
  );
  await db.query(
    `insert into instagram_publications (
       id, customer_id, business_id, campaign_id, creative_id, kind, publish_status, permalink, published_at, insights
     ) values
      ($1, $4, $5, $6, $7, 'image', 'published', 'https://www.instagram.com/p/customer-a/', now(), '{"views":40,"reach":25,"saves":3,"shares":0,"clicks":99}'::jsonb),
      ($2, $4, $8, $9, $10, 'video', 'published', 'https://www.instagram.com/reel/personal-a/', now(), '{"reach":2}'::jsonb),
      ($3, $11, $12, $13, $14, 'image', 'published', 'https://www.instagram.com/p/customer-b/', now(), '{"views":1000,"reach":1000}'::jsonb)`,
    [
      publicationPhoto, publicationPersonal, publicationOther,
      customerA, businessA, campaignPhoto, creativePhoto,
      personalA, campaignPersonal, creativePersonal,
      customerB, businessB, campaignOther, creativeOther,
    ],
  );
  await db.query(
    `insert into instagram_publications (
       id, customer_id, business_id, campaign_id, creative_id, kind, publish_status, insights
     ) values ($1, $2, $3, $4, $5, 'image', 'published', '{"views":777}'::jsonb)`,
    [leaked, customerB, businessA, campaignPhoto, creativeLeaked],
  );

  const result = await db.query(CUSTOMER_ADS_SQL, [customerA]);
  const ads = result.rows
    .map((row) => presentCustomerAd(dashboardSourceFromQueryRow(row), customerA))
    .filter(Boolean);

  assert.equal(ads.length, 2);
  const photo = ads.find((item) => item.campaignId === campaignPhoto);
  const personal = ads.find((item) => item.campaignId === campaignPersonal);
  assert.equal(photo.businessName, "Cravo Burgers");
  assert.equal(photo.format, "photo");
  assert.equal(photo.instagramPost, "https://www.instagram.com/p/customer-a/");
  assert.deepEqual(photo.metrics.views, { available: true, value: 40 });
  assert.deepEqual(photo.metrics.reach, { available: true, value: 25 });
  assert.deepEqual(photo.metrics.saves, { available: true, value: 3 });
  assert.deepEqual(photo.metrics.shares, { available: true, value: 0 });
  assert.deepEqual(photo.metrics.clicks, { available: false });
  assert.equal(photo.clicksNote, "instagram_does_not_report_caption_username_taps");
  assert.equal(personal.workspace, "personal");
  assert.equal(personal.businessName, null);
  assert.equal(personal.format, "reel");
  assert.deepEqual(personal.metrics.views, { available: false });
  assert.deepEqual(personal.metrics.reach, { available: true, value: 2 });
  assert.equal(ads.some((item) => item.title === "Other ad"), false);
  assert.equal(ads.some((item) => item.metrics.views.value === 1000), false);
  assert.equal(ads.some((item) => item.metrics.views.value === 777), false);
  await db.close();
});
