import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { runMarketingTurn } from "../agent/marketing-core";
import { DEFAULT_CREATIVE_TEXT_MODEL, marketingRuntime } from "../agent/runtime";
import { parseResponsesBody } from "../agent/responses-parse";
import { composeStillAd } from "../media/compose-still";
import { runControlledComparison, inspectBenchmarkImage, type BenchmarkPlan } from "./benchmark";
import { SpendingLedger } from "./benchmark-ledger";
import { sanitizeForDiagnostic } from "./diagnostic";
import { createOpenAiDirector } from "./openai-director";
import { AGENT_MAX_OUTPUT_TOKENS, agentTurnCeilingUsd, responsesRequestBody } from "./model-request";
import { runCreativeProduction } from "./pipeline";
import { createOpenAiVisualReviewer } from "./visual-review";

export const PERFUME_AGENT_TEXT = "بدي إعلان فخم لعطر Amber Oud، الهدف التعريف بالمنتج، بدون خصومات.";

type FalClient = {
  subscribe: (modelId: string, options: { input: Record<string, unknown>; logs?: boolean }) => Promise<{ data?: { images?: Array<{ url?: string }> } }>;
};

export async function runAuthorizedBenchmark(input: {
  plan: BenchmarkPlan;
  files: Record<string, Buffer | undefined>;
  retries: number;
  apiKey: string;
  ledger: SpendingLedger;
  fetchImpl: typeof fetch;
  falClient: FalClient;
  outputDir: string;
}): Promise<{ ledger: ReturnType<SpendingLedger["summary"]>; comparison: Awaited<ReturnType<typeof runControlledComparison>>; agentReply: string | null }> {
  await mkdir(input.outputDir, { recursive: true });
  const usage: Array<{ inputTokens: number | null; outputTokens: number | null }> = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const response = await input.fetchImpl(url, init);
    const body = await response.clone().json().catch(() => null) as { usage?: { prompt_tokens?: number; input_tokens?: number; completion_tokens?: number; output_tokens?: number } } | null;
    usage.push({
      inputTokens: body?.usage?.prompt_tokens ?? body?.usage?.input_tokens ?? null,
      outputTokens: body?.usage?.completion_tokens ?? body?.usage?.output_tokens ?? null,
    });
    return response;
  };
  const director = createOpenAiDirector({ apiKey: input.apiKey, fetchImpl });
  const reviewer = createOpenAiVisualReviewer({ apiKey: input.apiKey, fetchImpl });
  console.error("benchmark: Arabic marketing agent");
  const reservation = input.ledger.reserve({ id: "perfume", label: "Arabic marketing turn", maximumUsd: agentTurnCeilingUsd() });
  if (!reservation.ok) throw new Error(reservation.error);
  const perfume = input.plan.cases.find((item) => item.id === "perfume");
  const agentMemory: { brief: unknown; strategies: unknown } = { brief: null, strategies: null };
  let agentReply: string | null = null;
  let agentMode: "model" | "degraded" | null = null;
  let agentReason: string | null = null;
  try {
    if (!perfume) throw new Error("The perfume case is missing.");
    // Keep the historical comparison pinned to the model priced by its ledger.
    const runtime = marketingRuntime({ OPENAI_API_KEY: input.apiKey, OPENAI_AGENT_MODEL: DEFAULT_CREATIVE_TEXT_MODEL });
    const turn = await runMarketingTurn({
      runtime,
      model: {
        async complete(request) {
          const response = await fetchImpl("https://api.openai.com/v1/responses", {
            method: "POST",
            signal: AbortSignal.timeout(20000),
            headers: { authorization: `Bearer ${input.apiKey}`, "content-type": "application/json" },
            body: JSON.stringify(responsesRequestBody({
              model: request.model,
              instructions: request.instructions,
              input: request.input,
              tools: request.tools,
              maxOutputTokens: AGENT_MAX_OUTPUT_TOKENS,
            })),
          });
          if (!response.ok) throw new Error("Marketing agent request failed.");
          const parsed = parseResponsesBody(await response.json());
          return { outputText: parsed.outputText, toolCalls: parsed.toolCalls, incompleteReason: parsed.incompleteReason };
        },
      },
      surface: "business",
      campaignId: null,
      language: "ar",
      customerText: PERFUME_AGENT_TEXT,
      history: [],
      snapshot: {
        customerId: "benchmark",
        businessId: "veloris",
        name: perfume.businessName,
        category: "Luxury fragrances",
        description: "Fictional fixture. Eau de Parfum, 100 ml, amber-colored liquid, rectangular glass bottle, crystal cap.",
        productsServices: "Amber Oud",
        targetCustomers: perfume.audience ?? "",
        location: "UAE",
        website: "",
        brandPersonality: "Luxury",
        marketingGoals: perfume.objective,
        brandColors: perfume.brandColors ?? {},
        assets: [],
        products: [{ id: "amber-oud", name: "Amber Oud", description: "Eau de Parfum, 100 ml, amber-colored liquid, rectangular glass bottle, crystal cap.", createdAt: "2026-12-09T00:00:00.000Z" }],
        campaigns: [],
        paidImageCount: 0,
        paidVideoCount: 0,
        imageLimit: 3,
        videoLimit: 2,
        paidGenerationApproved: false,
        draftFacts: { productName: "Amber Oud", offer: null, objective: perfume.objective, audience: perfume.audience ?? null, format: "image" },
      },
      writes: {
        createDraft: async () => ({ id: "benchmark-draft", created: true }),
        updateDraft: async () => ({ ok: true }),
        savePlan: async (_id, saved) => { agentMemory.brief = saved.brief; agentMemory.strategies = saved.strategies; },
      },
    });
    agentReply = turn.reply;
    agentMode = turn.mode;
    agentReason = turn.reason;
    input.ledger.reconcile(reservation.reservationId, {
      measuredUsd: null,
      inputTokens: usage.reduce((sum, call) => sum + (call.inputTokens ?? 0), 0) || null,
      outputTokens: usage.reduce((sum, call) => sum + (call.outputTokens ?? 0), 0) || null,
      note: "Token counts only. OpenAI did not return a dollar amount, so this ceiling is not an invoice.",
    });
  } catch (error) {
    input.ledger.reconcile(reservation.reservationId, {
      measuredUsd: null,
      note: `${error instanceof Error ? error.message : "Marketing agent failed."} Reservation kept because it is not confirmed that the provider did not charge.`,
    });
    throw error;
  }
  await writeFile(path.join(input.outputDir, "perfume-agent.json"), JSON.stringify({
    customerText: PERFUME_AGENT_TEXT,
    reply: agentReply,
    brief: agentMemory.brief,
    strategies: agentMemory.strategies,
    reason: agentReason,
    mode: agentMode,
    note: agentMode === "degraded" ? "The marketing turn ended without a customer reply." : "In-memory fixture turn. No customer campaign row was written.",
  }, null, 2));
  const comparison = await runControlledComparison({
    plan: input.plan,
    files: input.files,
    ledger: input.ledger,
    produce: async (item, pipeline, reference) => {
      const started = Date.now();
      const before = usage.length;
      console.error(`benchmark: ${item.id} ${pipeline}`);
      const finishedPath = path.join(input.outputDir, `${item.id}-${pipeline}.jpg`);
      const reused = await reusableAdvertisement(finishedPath, {
        referenceSha256: createHash("sha256").update(reference).digest("hex"),
        pipeline,
        caseId: item.id,
        headline: item.headline,
        cta: item.cta,
        format: item.format,
        tier: item.tier ?? "standard",
      });
      if (reused) {
        console.error(`benchmark: ${item.id} ${pipeline} reused`);
        const inspected = await inspectBenchmarkImage(reused);
        return { id: item.id, pipeline, modelId: "reused", width: inspected.width, height: inspected.height, milliseconds: Date.now() - started, measuredUsd: null, inputTokens: null, outputTokens: null, error: null, providerCalled: false };
      }
      try {
        let bytes: Buffer;
        let modelId: string;
        if (pipeline === "legacy") {
          const result = await input.falClient.subscribe("fal-ai/flux/schnell", {
            input: {
              prompt: `${item.headline}. ${item.objective}. No letters, no logo.`,
              image_size: item.format === "square" ? "square_hd" : "portrait_4_3",
              num_images: 1,
              num_inference_steps: 4,
              output_format: "jpeg",
              enable_safety_checker: true,
            },
            logs: false,
          });
          const url = result.data?.images?.[0]?.url;
          if (!url) throw new Error("Legacy still returned no image.");
          const source = Buffer.from(await (await fetchImpl(url)).arrayBuffer());
          bytes = await composeStillAd({
            photo: source,
            logo: null,
            businessName: item.businessName,
            headline: item.headline,
            supportingCopy: "",
            offer: null,
            cta: item.cta,
            accentColor: item.brandColors?.accent,
          });
          modelId = "fal-ai/flux/schnell";
        } else {
          const sniffed = reference[0] === 0xff ? "image/jpeg" : "image/png";
          const dataUri = `data:${sniffed};base64,${reference.toString("base64")}`;
          const run = await runCreativeProduction({
            brief: item.brief,
            evidence: [item.headline, item.cta, item.productName, ...(item.verifiedFacts ?? [])].join("\n"),
            businessName: item.businessName,
            productName: item.productName,
            tier: item.tier ?? "standard",
            products: [reference],
            productDataUris: [dataUri],
            logo: item.logoPath ? input.files[item.logoPath] ?? null : null,
            accent: item.brandColors?.accent || "#111111",
            authorizedUsd: input.plan.maxUsd,
          retries: input.retries,
          canvasFormat: item.format,
          directorMode: "model",
            model: director,
            visualReviewer: reviewer,
            scene: async (call) => {
              const result = await input.falClient.subscribe(call.modelId, {
                input: {
                  prompt: call.prompt,
                  image_size: call.imageSize as { width: number; height: number } | string,
                  num_images: 1,
                  output_format: "jpeg",
                  enable_safety_checker: true,
                },
                logs: false,
              });
              const url = result.data?.images?.[0]?.url;
              if (!url) throw new Error("Creative scene returned no image.");
              return Buffer.from(await (await fetchImpl(url)).arrayBuffer());
            },
          });
          if (!run.buffer) {
            if (run.diagnostic) await writeDiagnostic(input.outputDir, `${item.id}-${pipeline}-director.json`, run.diagnostic);
            const failure = new Error(run.note) as Error & { imageRequested?: boolean };
            failure.imageRequested = run.imageRequested;
            throw failure;
          }
          bytes = run.buffer;
          modelId = run.providerId ?? "unassigned";
        }
        const inspected = await inspectBenchmarkImage(bytes);
        const filePath = finishedPath;
        await writeFile(filePath, bytes);
        await writeFile(`${filePath}.manifest.json`, JSON.stringify({
          sha256: inspected.sha256,
          referenceSha256: createHash("sha256").update(reference).digest("hex"),
          pipeline,
          caseId: item.id,
          headline: item.headline,
          cta: item.cta,
          format: item.format,
          tier: item.tier ?? "standard",
        }));
        const calls = usage.slice(before);
        return {
          id: item.id,
          pipeline,
          modelId,
          width: inspected.width,
          height: inspected.height,
          milliseconds: Date.now() - started,
          measuredUsd: null,
          inputTokens: calls.reduce((sum, call) => sum + (call.inputTokens ?? 0), 0) || null,
          outputTokens: calls.reduce((sum, call) => sum + (call.outputTokens ?? 0), 0) || null,
          error: null,
        };
      } catch (error) {
        const requested = error instanceof Error && "imageRequested" in error ? (error as { imageRequested?: boolean }).imageRequested : undefined;
        return {
          id: item.id,
          pipeline,
          modelId: "",
          width: 0,
          height: 0,
          milliseconds: Date.now() - started,
          measuredUsd: null,
          inputTokens: usage.slice(before).reduce((sum, call) => sum + (call.inputTokens ?? 0), 0) || null,
          outputTokens: usage.slice(before).reduce((sum, call) => sum + (call.outputTokens ?? 0), 0) || null,
          error: error instanceof Error ? error.message : "Benchmark image failed.",
          imageRequested: requested,
        };
      }
    },
  });
  return { ledger: input.ledger.summary(), comparison, agentReply };
}

async function reusableAdvertisement(filePath: string, expected: {
  referenceSha256: string;
  pipeline: "legacy" | "engine";
  caseId: string;
  headline: string;
  cta: string;
  format: string;
  tier: string;
}): Promise<Buffer | null> {
  try {
    const [bytes, manifestText] = await Promise.all([readFile(filePath), readFile(`${filePath}.manifest.json`, "utf8")]);
    const manifest = JSON.parse(manifestText) as typeof expected & { sha256?: string };
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const same = manifest.sha256 === sha256
      && manifest.referenceSha256 === expected.referenceSha256
      && manifest.pipeline === expected.pipeline
      && manifest.caseId === expected.caseId
      && manifest.headline === expected.headline
      && manifest.cta === expected.cta
      && manifest.format === expected.format
      && manifest.tier === expected.tier;
    return same ? bytes : null;
  } catch {
    return null;
  }
}

async function writeDiagnostic(outputDir: string, name: string, value: unknown) {
  const dir = path.join(outputDir, "diagnostics");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), JSON.stringify(sanitizeForDiagnostic(value), null, 2));
}
