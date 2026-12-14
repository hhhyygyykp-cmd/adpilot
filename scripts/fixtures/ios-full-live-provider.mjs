import { installFullLiveTransport } from "./ios-full-live-transport.mjs";

if (process.env.ADPILOT_LOCAL_TEST_MODE !== "full-live" || process.env.ADPILOT_LOCAL_AI_APPROVAL !== "1.00" ||
    !process.env.ADPILOT_LOCAL_FULL_LIVE_LEDGER || !process.env.OPENAI_API_KEY?.trim()) {
  throw new Error("Full live testing requires the launcher, $1.00 authorization, a ledger, and an OpenAI key.");
}
installFullLiveTransport({
  ledger: process.env.ADPILOT_LOCAL_FULL_LIVE_LEDGER,
  fetchImpl: globalThis.fetch,
});
