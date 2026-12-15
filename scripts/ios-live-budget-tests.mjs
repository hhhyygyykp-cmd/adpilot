import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ChatWaitError, chatWaitResponse, providerRetryAfterSeconds } from "../src/lib/agent/chat-wait.ts";
import { responsesRequestBody } from "../src/lib/creative/model-request.ts";
import { createLocalLiveFetch } from "./fixtures/ios-live-budget.mjs";

const endpoint = "https://api.openai.com/v1/responses";

function request(overrides = {}) {
  const body = responsesRequestBody({
    model: "gpt-6-luna", instructions: "Answer naturally.",
    input: [{ role: "user", content: "مرحبا" }], tools: [],
    maxOutputTokens: 2048, responseSchema: { type: "object", properties: {} },
  });
  return { method: "POST", redirect: "error", body: JSON.stringify({ ...body, ...overrides }) };
}

test("local Luna transport allows only bounded text or loopback, before reserving budget", async () => {
  let dispatches = 0;
  const local = createLocalLiveFetch({ directory: "/unused", fetchImpl: async () => { dispatches++; return Response.json({}); } });
  await local("http://127.0.0.1:3149/api/local-test-mode");
  await assert.rejects(local("https://fal.run/image", request()), /blocked/);
  await assert.rejects(local("https://api.openai.com/v1/images/edits", request()), /blocked/);
  await assert.rejects(local(endpoint, request({ model: "other" })), /bounded Luna/);
  await assert.rejects(local(endpoint, request({ tools: [{ name: "publish" }] })), /bounded Luna/);
  await assert.rejects(local(endpoint, request({ service_tier: "priority" })), /bounded Luna/);
  await assert.rejects(local(endpoint, request({ prompt_cache_options: { ttl: "12h" } })), /bounded Luna/);
  await assert.rejects(local(endpoint, request({ previous_response_id: "resp_outside_fixture" })), /bounded Luna/);
  await assert.rejects(local(endpoint, request({ instructions: "X".repeat(16000) })), /blocked/);
  assert.equal(dispatches, 1);
});

test("concurrent calls and timeouts consume persistent reservations below $0.10", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "adpilot-luna-budget."));
  try {
    let paidDispatches = 0;
    const requestRates = [];
    const fetchImpl = async (_, options) => {
      paidDispatches++;
      const { service_tier, prompt_cache_options } = JSON.parse(options.body);
      requestRates.push([service_tier, prompt_cache_options.ttl]);
      throw new Error("Test transport timeout");
    };
    const local = createLocalLiveFetch({ directory, fetchImpl });
    const outcomes = await Promise.allSettled(Array.from({ length: 35 }, () => local(endpoint, request())));
    assert.equal(outcomes.filter((result) => result.status === "rejected").length, 28);
    assert.ok(outcomes.filter((result) => result.status === "fulfilled").every(({ value }) => value.status === 429));
    const reservations = await Promise.all((await readdir(directory)).map(async (name) =>
      JSON.parse(await readFile(path.join(directory, name), "utf8"))));
    assert.equal(reservations.reduce((sum, item) => sum + item.reservedMicroUsd, 0), 98672);
    const restarted = createLocalLiveFetch({ directory, fetchImpl });
    const response = await restarted(endpoint, request());
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("x-adpilot-local-error"), "local_test_budget");
    assert.equal(paidDispatches, 28);
    assert.deepEqual(requestRates, Array.from({ length: 28 }, () => ["default", "30m"]));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rate limiting has a localized retry window while budget exhaustion has no retry timer", async () => {
  const wait = chatWaitResponse(new ChatWaitError(25), "ar");
  assert.equal(wait.status, 429);
  assert.equal(wait.headers.get("Retry-After"), "25");
  assert.match((await wait.json()).error, /\p{Script=Arabic}/u);
  const exhausted = chatWaitResponse(new ChatWaitError(null, "local_test_budget"), "en");
  assert.equal(exhausted.status, 429);
  assert.equal(exhausted.headers.get("Retry-After"), null);
  assert.deepEqual(await exhausted.json(), {
    code: "local_test_budget", error: "The live AI test has reached its approved budget.", retryAfterSec: null,
  });
  const provider = chatWaitResponse(new ChatWaitError(17, "provider_rate_limit"), "en");
  assert.equal(provider.headers.get("Retry-After"), "17");
  assert.equal((await provider.json()).code, "provider_rate_limit");
  const burst = chatWaitResponse(new ChatWaitError(1, "chat_burst_limit"), "en");
  assert.equal((await burst.json()).code, "chat_burst_limit");
  assert.equal(providerRetryAfterSeconds("17"), 17);
  assert.equal(providerRetryAfterSeconds("Mon, 14 Dec 2026 12:00:17 GMT", Date.parse("2026-12-14T12:00:00.200Z")), 17);
  assert.equal(providerRetryAfterSeconds("Mon, 14 Dec 2026 12:00:00 GMT", Date.parse("2026-12-14T12:00:02Z")), 1);
  assert.equal(providerRetryAfterSeconds("1.5"), 30);
});
