import "server-only";

import { DEFAULT_MARKETING_MODEL, selectMarketingModel } from "./runtime";
import { OPENAI_REFERENCE_IMAGE_MODEL, referenceImageQuote } from "../creative/reference-image";

type GuardedTransport = {
  marketingModel: string;
  imageModel: string;
  fetch: typeof fetch;
};

export const FULL_LIVE_ASSISTANT_PROTOCOL = 1;
const localChatBurst = { maxTurns: 20, windowMs: 1_000 } as const;

export function fullLiveRuntime() {
  const env = process.env;
  const transport: GuardedTransport | undefined = Reflect.get(globalThis, Symbol.for("adpilot.full-live-transport"));
  const marketingModel = selectMarketingModel(env);
  const planningModel = selectMarketingModel(env, true);
  const image = referenceImageQuote(env);
  const key = env.OPENAI_API_KEY?.trim();
  const ready = env.ADPILOT_LOCAL_TEST_MODE === "full-live" && env.ADPILOT_LOCAL_AI_APPROVAL === "1.00" &&
    Boolean(key && key !== "local-fixture-only" && env.ADPILOT_LOCAL_FULL_LIVE_LEDGER) &&
    marketingModel === DEFAULT_MARKETING_MODEL && planningModel === marketingModel &&
    image?.model === OPENAI_REFERENCE_IMAGE_MODEL && typeof transport?.fetch === "function" &&
    transport.marketingModel === marketingModel && transport.imageModel === image.model;
  return { ready, marketingModel, imageModel: image?.model ?? null, fetch: ready ? transport.fetch : undefined,
    conversationBurst: ready && env.NODE_ENV === "development" ? localChatBurst : null };
}
