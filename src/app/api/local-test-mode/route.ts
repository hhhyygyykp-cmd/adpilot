import { FULL_LIVE_ASSISTANT_PROTOCOL, fullLiveRuntime } from "@/lib/agent/full-live-runtime";

export const dynamic = "force-dynamic";

export async function GET() {
  const mode = process.env.ADPILOT_LOCAL_TEST_MODE;
  if (!mode || !["fixture", "live", "workflow", "image", "full-live"].includes(mode)) {
    return new Response(null, { status: 404 });
  }
  const headers = { "cache-control": "no-store" };
  if (mode !== "full-live") return Response.json({ mode }, { headers });
  const ledger = process.env.ADPILOT_LOCAL_FULL_LIVE_LEDGER;
  const runtime = fullLiveRuntime();
  let budget = null;
  if (ledger) {
    try {
      const { fullLiveBudget } = await import("../../../../scripts/fixtures/ios-full-live-ledger.mjs");
      budget = fullLiveBudget(ledger);
    } catch {
      // An unavailable ledger makes the Full Live runtime unavailable.
    }
  }
  return Response.json({
    mode,
    budget,
    runtime: {
      assistantProtocol: FULL_LIVE_ASSISTANT_PROTOCOL,
      configured: runtime.ready && budget?.limitUsd === 1,
      marketingModel: runtime.marketingModel,
      imageModel: runtime.imageModel,
      conversationBurst: runtime.conversationBurst,
      sourceRevision: process.env.ADPILOT_LOCAL_SOURCE_REVISION ?? null,
    },
  }, { headers });
}
