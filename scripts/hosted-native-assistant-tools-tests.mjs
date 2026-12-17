import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") {
      return { shortCircuit: true, url: "data:text/javascript,export%20default%20%7B%7D" };
    }
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.includes("/src/lib/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

test("native assistant tools follow ADPILOT_NATIVE_ASSISTANT_TOOLS only", async () => {
  const { nativeAssistantToolsForTurn } = await import("../src/lib/agent/marketing-server.ts");
  const on = { ADPILOT_NATIVE_ASSISTANT_TOOLS: "1" };
  assert.equal(nativeAssistantToolsForTurn(on, true), true);
  assert.equal(nativeAssistantToolsForTurn(on, false), false);
  assert.equal(nativeAssistantToolsForTurn({}, true), false);
  assert.equal(nativeAssistantToolsForTurn({ ADPILOT_NATIVE_ASSISTANT_TOOLS: "0" }, true), false);
  assert.equal(
    nativeAssistantToolsForTurn(
      { ADPILOT_NATIVE_ASSISTANT_TOOLS: "1", ADPILOT_LOCAL_TEST_MODE: "full-live" },
      true,
    ),
    true,
  );
  assert.equal(
    nativeAssistantToolsForTurn({ ADPILOT_LOCAL_TEST_MODE: "full-live" }, true),
    false,
  );
});

test("createOpenAiMarketingModel nativeTools mirrors flag", async () => {
  const { createOpenAiMarketingModel } = await import("../src/lib/agent/openai-marketing.ts");
  assert.equal(createOpenAiMarketingModel("test-key", fetch, true).nativeTools, true);
  assert.equal(createOpenAiMarketingModel("test-key", fetch, false).nativeTools, false);
});
test("hosted OpenAI chat responds without fal or Instagram credentials", async () => {
  const { marketingRuntime } = await import("../src/lib/agent/runtime.ts");
  const { createOpenAiMarketingModel } = await import("../src/lib/agent/openai-marketing.ts");
  const env = { OPENAI_API_KEY: "local-fixture-only", ADPILOT_OPENAI_ONLY: "1", ADPILOT_RESTORE_VERIFY: "1" };
  const runtime = marketingRuntime(env);
  assert.equal(runtime.available, true);
  let calls = 0;
  const model = createOpenAiMarketingModel(env.OPENAI_API_KEY, async (url, init) => {
    calls++;
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(JSON.parse(init.body).model, runtime.model);
    return Response.json({ output_text: "أهلاً، ما هدف الإعلان؟" });
  });
  const response = await model.complete({ model: runtime.model, input: "مرحباً", instructions: "Answer in Arabic.", tools: [] });
  assert.equal(response.outputText, "أهلاً، ما هدف الإعلان؟");
  assert.equal(calls, 1);
});
