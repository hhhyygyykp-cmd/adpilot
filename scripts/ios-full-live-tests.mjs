import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { fullLiveBudget, reconcileAuthenticationRejection, reserveFullLiveCall, finishFullLiveCall } from "./fixtures/ios-full-live-ledger.mjs";
import { createFullLiveFetch } from "./fixtures/ios-full-live-transport.mjs";
import { lunaEndpoint, sunburstEndpoint, sunburstModel } from "./fixtures/ios-provider-requests.mjs";
import { responsesRequestBody } from "../src/lib/creative/model-request.ts";

const product = await sharp({ create: { width: 64, height: 64, channels: 3, background: "white" } }).png().toBuffer();

function luna(overrides = {}) {
  const body = responsesRequestBody({
    model: "gpt-6-luna", input: [{ role: "user", content: "Hello! مرحبا" }], instructions: "Answer naturally.",
    tools: [], maxOutputTokens: 2048, responseSchema: { type: "object", properties: {} },
  });
  return { method: "POST", redirect: "error", body: JSON.stringify({ ...body, ...overrides }) };
}

function sunburst(photo = product, changes = {}) {
  const body = new FormData();
  for (const [key, value] of Object.entries({
    model: "gpt-image-2.6-sunburst", size: "1024x1280", prompt: "An approved product reference.",
    output_format: "png", quality: "high", complexity: "medium", n: "1", ...changes,
  })) body.append(key, value);
  body.append("image[]", new Blob([photo], { type: "image/png" }), "product.png");
  return { method: "POST", redirect: "error", body };
}

async function withTempLedger(run) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "adpilot-full-live-test."));
  try { await run(path.join(folder, "budget.sqlite")); }
  finally { await rm(folder, { recursive: true, force: true }); }
}

test("both live routes settle one shared allowance and keep sanitized provider usage", async () => {
  await withTempLedger(async (ledger) => {
    const logs = [];
    const transport = createFullLiveFetch({
      ledger, log: (entry) => logs.push(JSON.parse(entry)),
      fetchImpl: async (url, options) => {
        if (String(url) === lunaEndpoint) {
          const body = JSON.parse(options.body);
          assert.equal(body.service_tier, "default");
          assert.equal(body.prompt_cache_options.ttl, "30m");
          assert.equal(body.store, false);
          return Response.json({ usage: { input_tokens: 800, output_tokens: 200 } });
        }
        assert.equal(String(url), sunburstEndpoint);
        assert.equal(options.body.get("n"), "1");
        assert.deepEqual(Buffer.from(await options.body.get("image[]").arrayBuffer()), product);
        return Response.json({ usage: {
          input_tokens: 1025, output_tokens: 1510, input_tokens_details: { text_tokens: 193, image_tokens: 832 },
          output_tokens_details: { image_tokens: 1510, text_tokens: 0 },
        } }, { headers: { "x-request-id": "img_fake_123" } });
      },
    });
    assert.equal((await transport(lunaEndpoint, luna())).status, 200);
    assert.equal((await transport(sunburstEndpoint, sunburst())).status, 200);
    assert.deepEqual(fullLiveBudget(ledger), {
      limitUsd: 1, remainingUsd: 0.946879, heldUsd: 0, estimatedSpentUsd: 0.053121, paused: false,
      providers: [
        { model: "gpt-6-luna", calls: 1, estimatedSpentUsd: 0.0002, heldUsd: 0 },
        { model: "gpt-image-2.6-sunburst", calls: 1, estimatedSpentUsd: 0.052921, heldUsd: 0 },
      ],
    });
    assert.equal(logs.length, 2);
    assert.equal(logs[1].requestId, "img_fake_123");
    assert.deepEqual(logs[0].usage, { inputTokens: 800, outputTokens: 200 });
    assert.ok(!JSON.stringify(logs).includes("An approved product reference."));
  });
});

test("insufficient shared budget blocks paid dispatch across concurrent callers and restarts", async () => {
  await withTempLedger(async (ledger) => {
    const dispatched = [];
    const log = () => {};
    const fetchImpl = async (url) => { dispatched.push(String(url)); return Response.json({}); };
    const first = createFullLiveFetch({ ledger, fetchImpl, log });
    const second = createFullLiveFetch({ ledger, fetchImpl, log });
    await first(sunburstEndpoint, sunburst());
    await second(lunaEndpoint, luna());
    const replies = await Promise.all([
      ...Array.from({ length: 4 }, () => first(sunburstEndpoint, sunburst())),
      ...Array.from({ length: 300 }, () => second(lunaEndpoint, luna())),
    ]);
    assert.ok(replies.some((response) => response.status === 429));
    const certified = fullLiveBudget(ledger);
    assert.ok(certified.heldUsd <= 1 && certified.remainingUsd < 0.003524);
    assert.equal(certified.estimatedSpentUsd, 0);
    assert.equal(certified.providers.reduce((total, row) => total + row.calls, 0), dispatched.length);
    const resumed = createFullLiveFetch({ ledger, fetchImpl, log });
    const refusal = await resumed(lunaEndpoint, luna());
    assert.equal(refusal.headers.get("x-adpilot-local-error"), "local_test_budget");
    assert.equal((await resumed(sunburstEndpoint, sunburst())).status, 429);
    assert.deepEqual(fullLiveBudget(ledger), certified);
  });
});

test("timeouts retain reservations and an upper-bound anomaly suspends further paid calls", async () => {
  await withTempLedger(async (ledger) => {
    let dispatches = 0;
    const mock = async () => {
      dispatches++;
      if (dispatches === 1) throw new Error("synthetic timeout");
      return Response.json({ usage: { input_tokens: 19000, output_tokens: 9000 } });
    };
    const transport = createFullLiveFetch({ ledger, fetchImpl: mock, log: () => {} });
    await assert.rejects(transport(sunburstEndpoint, sunburst()), /synthetic timeout/);
    assert.equal(dispatches, 1);
    assert.equal(fullLiveBudget(ledger).heldUsd, 0.25);
    await transport(lunaEndpoint, luna());
    assert.equal(fullLiveBudget(ledger).paused, true);
    assert.equal(fullLiveBudget(ledger).remainingUsd, 0);
    assert.equal((await transport(sunburstEndpoint, sunburst())).status, 429);
    assert.equal(dispatches, 2);
  });
});

test("only the bounded Luna and Sunburst workflows can reserve paid requests", async () => {
  await withTempLedger(async (ledger) => {
    let dispatches = 0;
    const transport = createFullLiveFetch({
      ledger, log: () => {}, fetchImpl: async (_, options) => {
        dispatches++;
        assert.equal(options.redirect, "error");
        return Response.json({});
      },
    });
    await transport("http://127.0.0.1:3149/api/local-test-mode");
    await assert.rejects(transport("https://fal.run/video", sunburst()), /blocked/);
    await assert.rejects(transport("https://api.openai.com/v1/images/generations", sunburst()), /bounded Sunburst generation/);
    const generation = { model: sunburstModel, n: 2, size: "1024x1280", quality: "high",
      complexity: "medium", output_format: "png", prompt: "Commercial scene" };
    await assert.rejects(transport("https://api.openai.com/v1/images/generations", {
      method: "POST", redirect: "error", body: JSON.stringify(generation),
    }), /scope/);
    await assert.rejects(transport(lunaEndpoint, luna({ input: [{ role: "user", content: "Hello", previous_response_id: "other" }] })), /bounded Luna/);
    await assert.rejects(transport(lunaEndpoint, luna({ tools: [{ type: "image_generation" }] })), /bounded Luna/);
    await assert.rejects(transport(sunburstEndpoint, sunburst(product, { n: "2" })), /scope/);
    await assert.rejects(transport(sunburstEndpoint, sunburst(product, { size: "auto" })), /scope/);
    const duplicate = sunburst();
    duplicate.body.append("n", "2");
    await assert.rejects(transport(sunburstEndpoint, duplicate), /scope/);
    assert.equal(dispatches, 1);
    assert.equal(fullLiveBudget(ledger).remainingUsd, 1);
  });
});

test("large owned references are downscaled without cropping and can use the existing output sizes", async () => {
  await withTempLedger(async (ledger) => {
    const photo = await sharp({ create: { width: 2400, height: 3200, channels: 3, background: "#ded6bb" } }).png().toBuffer();
    const transport = createFullLiveFetch({
      ledger, log: () => {}, fetchImpl: async (_, options) => {
        const { width, height } = await sharp(Buffer.from(await options.body.get("image[]").arrayBuffer())).metadata();
        assert.equal(width, 1536);
        assert.equal(height, 2048);
        assert.equal(options.body.get("size"), "1008x1792");
        return Response.json({});
      },
    });
    await transport(sunburstEndpoint, sunburst(photo, { size: "1008x1792" }));
    assert.equal(fullLiveBudget(ledger).heldUsd, 0.25);
  });
});

test("two reference photos reserve one edit and the additional image input in the shared ledger", async () => {
  await withTempLedger(async (ledger) => {
    const logs = [];
    let sent = 0;
    const transport = createFullLiveFetch({
      ledger, log: (entry) => logs.push(JSON.parse(entry)),
      fetchImpl: async (_url, request) => {
        sent++;
        const photos = request.body.getAll("image[]");
        assert.equal(photos.length, 2);
        assert.deepEqual(Buffer.from(await photos[0].arrayBuffer()), product);
        const bounds = await sharp(Buffer.from(await photos[1].arrayBuffer())).metadata();
        assert.equal(bounds.width, 2048);
        assert.equal(bounds.height, 1024);
        return Response.json({});
      },
    });
    const request = sunburst();
    const wide = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: "blue" } }).png().toBuffer();
    request.body.append("image[]", new Blob([wide], { type: "image/png" }), "other.png");
    for (let i = 0; i < 3; i++) assert.equal((await transport(sunburstEndpoint, request)).status, 200);
    assert.equal((await transport(sunburstEndpoint, request)).status, 429);
    assert.equal(sent, 3);
    assert.equal(logs[0].reservedUsd, 0.30);
    assert.equal(fullLiveBudget(ledger).remainingUsd, 0.10);
  });
});

test("large text reserves more, definitive 401s release the hold, and reconciliation preserves history", async () => {
  await withTempLedger(async (ledger) => {
    const receipts = [];
    const requestId = "req_unauthorized";
    const transport = createFullLiveFetch({
      ledger, log: (event) => receipts.push(JSON.parse(event)),
      fetchImpl: async () => Response.json({ error: { code: "invalid_api_key" } },
        { status: 401, headers: { "x-request-id": requestId } }),
    });
    const response = await transport(lunaEndpoint, luna({ input: [{ role: "user", content: "و".repeat(10_000) }] }));
    assert.equal(response.status, 401);
    assert.ok(receipts[0].reservedUsd > 0.003524);
    assert.equal(receipts[0].outcome, "authentication_rejected");
    assert.equal(fullLiveBudget(ledger).remainingUsd, 1);
    const old = reserveFullLiveCall(ledger, "gpt-6-luna", 3524);
    finishFullLiveCall(ledger, old, { estimatedMicros: null, status: 401, requestId, elapsedMs: 1, usage: null, outcome: "provider_error" });
    assert.equal(fullLiveBudget(ledger).heldUsd, 0.003524);
    assert.equal(reconcileAuthenticationRejection(ledger, old, "req_wrong"), 0);
    assert.equal(reconcileAuthenticationRejection(ledger, old, requestId), 3524);
    assert.equal(reconcileAuthenticationRejection(ledger, old, requestId), 0);
    assert.equal(fullLiveBudget(ledger).providers[0].calls, 2);
  });
});
