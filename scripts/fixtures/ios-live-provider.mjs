import { createLocalLiveFetch } from "./ios-live-budget.mjs";

if (process.env.ADPILOT_LOCAL_TEST_MODE !== "live" || process.env.ADPILOT_LOCAL_AI_APPROVAL !== "0.10" ||
    !process.env.ADPILOT_LOCAL_AI_LEDGER || !process.env.OPENAI_API_KEY?.trim()) {
  throw new Error("The isolated live AI test requires the launcher, approval, a budget ledger, and an OpenAI key.");
}
globalThis.fetch = createLocalLiveFetch({ directory: process.env.ADPILOT_LOCAL_AI_LEDGER, fetchImpl: globalThis.fetch });
