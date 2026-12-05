import assert from "node:assert/strict";
import { test } from "node:test";
import { insightNumber, postedCount, selectPostLikeCount } from "../src/lib/instagram/like-count.ts";
import { presentCustomerAd } from "../src/lib/ads/metrics.ts";

test("a post like_count of 1 replaces an insights likes value of 0", () => {
  assert.equal(selectPostLikeCount({ likeCount: 1, insightLikes: 0, insightTotalLikes: 0 }), 1);
});

test("zero stays zero when every returned count is zero", () => {
  assert.equal(selectPostLikeCount({ likeCount: 0, totalLikeCount: 0, insightLikes: 0 }), 0);
  assert.equal(selectPostLikeCount({ insightLikes: 0 }), 0);
});

test("a missing like count is not turned into zero or one", () => {
  assert.equal(selectPostLikeCount({}), undefined);
  assert.equal(selectPostLikeCount({ likeCount: "1", insightLikes: null }), undefined);
  assert.equal(postedCount(1.5), undefined);
  assert.equal(postedCount(-1), undefined);
});

test("another returned like count is kept when like_count is 0", () => {
  assert.equal(selectPostLikeCount({ likeCount: 0, totalLikeCount: 1 }), 1);
  assert.equal(selectPostLikeCount({ likeCount: 0, insightLikes: 1 }), 1);
  assert.equal(selectPostLikeCount({ insightLikes: 0, insightTotalLikes: 1 }), 1);
});

test("an insight row can carry its count in total_value", () => {
  assert.equal(insightNumber({ total_value: { value: 1 } }), 1);
  assert.equal(insightNumber({ values: [{ value: 0 }], total_value: { value: 1 } }), 1);
  assert.equal(insightNumber({ values: [{ value: 0 }], total_value: { value: 0 } }), 0);
  assert.equal(insightNumber({ values: [{ value: "1" }] }), undefined);
});

test("the ads dashboard shows the stored post like count", () => {
  const ad = presentCustomerAd(
    {
      customerId: "11111111-1111-1111-1111-111111111111",
      businessCustomerId: "11111111-1111-1111-1111-111111111111",
      publicationCustomerId: "11111111-1111-1111-1111-111111111111",
      campaignId: "campaign-bmw",
      productName: "BMW",
      originalPrompt: "Ad brief: BMW",
      campaignStatus: "confirmed",
      formatPreference: "image",
      createdAt: "2026-12-04T23:00:00.000Z",
      personalWorkspace: false,
      businessName: "BMW",
      publicationId: "pub-bmw",
      publicationKind: "image",
      publishStatus: "published",
      requestedAt: "2026-12-04T23:10:00.000Z",
      approvedAt: "2026-12-04T23:20:00.000Z",
      publishedAt: "2026-12-04T23:37:53.000Z",
      permalink: "https://www.instagram.com/p/Dgi5t0oDWqd/",
      insights: { likes: selectPostLikeCount({ likeCount: 1, insightLikes: 0 }) },
      insightsUnavailable: null,
      hasImage: true,
      hasVideo: false,
    },
    "11111111-1111-1111-1111-111111111111",
  );
  assert.ok(ad);
  assert.equal(ad.title, "BMW");
  assert.equal(ad.instagramPost, "https://www.instagram.com/p/Dgi5t0oDWqd/");
  assert.deepEqual(ad.metrics.likes, { available: true, value: 1 });
});
