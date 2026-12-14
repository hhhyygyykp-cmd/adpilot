import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { conversationCases } from "./fixtures/marketing-conversations.mjs";

const modelId = "gpt-6-luna";
const maxRequestBytes = 16_000;
const authorizedUsd = "0.03";
const [mode, ...rest] = process.argv.slice(2);
if (!["--plan", "--run", "--offline"].includes(mode) || rest.length) throw new Error("Use --plan, --run, or --offline.");
const offline = mode === "--offline";
const cases = offline ? conversationCases : conversationCases.filter(({ id }) => ["natural-arabic", "calendar"].includes(id));
const requireApproval = mode === "--run";
if (requireApproval && (process.env.ADPILOT_CONVERSATION_APPROVED_USD !== authorizedUsd || !process.env.OPENAI_API_KEY?.trim())) {
  throw new Error("Live execution requires explicit approval of the $0.03 reserve and OPENAI_API_KEY.");
}

console.log(JSON.stringify({
  model: modelId,
  maxProviderCalls: offline ? 0 : cases.reduce((count, scenario) => count + scenario.turns.length, 0),
  maxRequestBytes,
  maxOutputTokensPerCall: 2048,
  retries: 0,
  reserveUsd: offline ? 0 : Number(authorizedUsd),
  cases: cases.map(({ id, language, turns, review }) => ({ id, language, turns, review })),
}, null, 2));
if (mode === "--plan") process.exit(0);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { shortCircuit: true, url: "data:text/javascript,export {}" };
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/lib/")) return next(specifier + ".ts", context);
    return next(specifier, context);
  },
});
const { runMarketingTurn } = await import("../src/lib/agent/marketing-core.ts");
const { createOpenAiMarketingModel } = await import("../src/lib/agent/openai-marketing.ts");
const { campaignDraftStore, loadMarketingDraft } = await import("../src/lib/agent/draft-store.ts");
const { marketingValidationStore, registerMarketingFixture } = await import("./fixtures/marketing-validation-store.mjs");
const replay = offline ? (await import("./fixtures/marketing-live-replay.mjs")).replayMarketingResponse : null;
const maxOutputTokens = 2048;
const directory = await mkdtemp(path.join(tmpdir(), "adpilot-conversations-"));
const receipts = [];
const report = [];
const save = (name, data) => writeFile(path.join(directory, name), JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
console.log(JSON.stringify({ directory }));

function redact(value) {
  if (typeof value === "string") return value
    .replace(/(?:sk-|fal_)[a-zA-Z0-9_-]{8,}|Bearer +[^\s",]+/gi, "[redacted key]")
    .replace(/\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b/gi, "[redacted email]")
    .replace(/\+\d[\d -]{7,}\d/g, "[redacted phone]")
    .slice(0, 16000);
  if (Array.isArray(value)) return value.slice(0, 100).map(redact);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/authorization|api[-_]?key|secret|password|headers|cookie|encrypted_content/i.test(key))
      .map(([key, item]) => [key, redact(item)]));
  }
  return value;
}

function check(caseId, results, snapshot, expectedProductIds, uploadId) {
  const failures = [];
  const final = results.at(-1);
  const recurring = caseId === "natural-arabic" || caseId === "calendar";
  const saved = snapshot.campaignPreferences;
  if (results.some((result) => result.mode !== "model" || !result.reply || /^[{[]/.test(result.reply.trim()))) failures.push("Invalid conversation reply");
  if (["natural-arabic", "service"].includes(caseId) && results.some((result) => !/\p{Script=Arabic}/u.test(result.reply))) failures.push("Expected Arabic replies");
  if (final.question || (recurring ? !snapshot.previousCalendar : !snapshot.previousBrief)) failures.push("Expected an actionable persisted final draft without a question");
  const owned = new Set(snapshot.assets.map(({ id }) => id));
  for (const calendar of results.map((result) => result.calendar).filter(Boolean)) {
    const entries = calendar.entries;
    const distinct = ["concept", "visualDirection", "copyDirection"].every((field) =>
      new Set(entries.map((entry) => entry[field].trim().toLowerCase())).size === entries.length);
    const linked = entries.every((entry) => entry.products.every((name) => {
      const product = snapshot.products.find((item) => item.name === name);
      return product && entry.requiredAssets.join() === (owned.has(product.photoAssetId) ? product.photoAssetId : "");
    }));
    if (!(distinct && linked)) failures.push("Calendar executions repeat or contain a mismatched reference");
  }
  if (results.some((result) => [...(result.brief?.productAssetIds ?? []),
    ...(result.plan?.campaignPreferences?.productAssetIds ?? []),
    ...(result.calendar?.entries.flatMap((entry) => entry.requiredAssets) ?? [])].some((id) => !owned.has(id)))) failures.push("Reference ownership mismatch");
  if (caseId === "individual" && (snapshot.previousBrief?.productIds.length !== 0
      || snapshot.previousBrief?.productAssetIds[0] !== uploadId || !uploadId)) failures.push("Personal photo or product selection mismatch");
  if (caseId === "revision") {
    const edits = results.map((result) => result.persisted?.preferences);
    if (!saved?.noOffers || saved.productIds.join() !== expectedProductIds.reed || saved.format !== "image" ||
      saved.aspectRatio !== "4:5" || saved.channel !== "instagram" || !/new office workers/i.test(saved.audience ?? "")
      || !/website purchases/i.test(saved.objective ?? "") || edits[1]?.productIds.join() !== expectedProductIds.reed
      || !/new office workers/i.test(edits[2]?.audience ?? "") || edits[2]?.productIds.join() !== expectedProductIds.reed
      || saved.productAssetIds[0] !== snapshot.products.find((product) => product.id === expectedProductIds.reed)?.photoAssetId) {
      failures.push("Revision lost product, reference, audience, objective, or another confirmed preference");
    }
  }
  if (recurring) {
    const calendar = snapshot.previousCalendar;
    const entries = calendar?.entries ?? [];
    const dates = entries.map((entry) => entry.date);
    const earlier = results.find((result) => result.calendar)?.calendar;
    const prior = earlier?.entries ?? [];
    if (!(caseId === "calendar" ? results[0].calendar && results[1].calendar : results[2].calendar && results[3].calendar)
        || entries.length !== 30 || new Set(dates).size !== 30 || prior.map((entry) => entry.date).join() !== dates.join()
        || new Set(entries.map((entry) => entry.concept)).size < 4 || new Set(entries.map((entry) => entry.visualDirection)).size < 4
        || new Set(entries.map((entry) => entry.copyDirection)).size < 4 || new Set(entries.map((entry) => entry.objective)).size < 2
        || (caseId === "calendar" && (new Set(entries.map((entry) => entry.format)).size < 2
          || dates[0] !== "2027-01-02" || prior.every((entry, index) => entry.visualDirection === entries[index]?.visualDirection)))
        || (caseId === "natural-arabic" && (!saved?.mood || !/فخم|راق/i.test(saved.mood)))
        || new Set(entries.flatMap((entry) => entry.products)).size !== 2
        || saved?.verifiedOffer || !saved?.noOffers || calendar?.purchasedEntitlement !== null
        || calendar?.generatesMedia !== false || entries.some((entry) => entry.approvalStatus !== "draft")) {
      failures.push("Expected a varied 30-day draft with preserved dates, products, preferences, and no entitlement");
    }
  }
  return failures;
}

const database = await marketingValidationStore(path.join(directory, "fixtures.db"));
try {
  for (const scenario of cases) {
    const { snapshot: fixture, upload, productIds } = await registerMarketingFixture(database.query, scenario.snapshot);
    const writes = campaignDraftStore(database.query, fixture.customerId, fixture.businessId);
    const filename = `${scenario.id}.json`;
    const state = { history: [], results: [], draftId: null, review: scenario.review };
    let uploadId;
    let snapshot = fixture;
    for (const [index, step] of scenario.turns.entries()) {
      const active = await loadMarketingDraft(database.query, fixture.customerId, fixture.businessId, state.draftId);
      if (step.uploadedPhoto) {
        const asset = { id: randomUUID(), kind: "product_photo" };
        await upload(asset);
        uploadId = asset.id;
        fixture.assets = [...fixture.assets, asset];
      }
      snapshot = {
        ...fixture, selectedPhotoAssetId: uploadId ?? active?.selectedPhotoAssetId,
        campaignPreferences: active?.preferences, previousBrief: active?.previousBrief,
        previousCalendar: active?.previousCalendar, draftVersion: active?.draftVersion,
        draftFacts: active?.draftFacts ?? fixture.draftFacts,
      };
      const trace = [];
      const text = typeof step === "string" ? step : step.text;
      const receipt = { case: scenario.id, turn: index + 1, model: modelId, status: null, elapsedMs: null, usage: null, calculatedUsd: null };
      receipts.push(receipt);
      await save("receipts.json", receipts);
      let dispatched = false;
      const model = createOpenAiMarketingModel(offline ? "offline-fixture" : process.env.OPENAI_API_KEY.trim(), async (url, options) => {
        const request = String(options?.body);
        const requestBytes = Buffer.byteLength(request, "utf8");
        if (dispatched || url !== "https://api.openai.com/v1/responses" || requestBytes > maxRequestBytes
            || JSON.parse(request).max_output_tokens > maxOutputTokens) {
          throw new Error("Live request exceeded its test allowance.");
        }
        dispatched = true;
        receipt.requestBytes = requestBytes;
        const start = Date.now();
        try {
          const response = replay ? replay(scenario, index) : await fetch(url, options);
          receipt.status = response.status;
          receipt.requestId = response.headers.get("x-request-id");
          const body = await response.clone().json().catch(() => null);
          await save(`${scenario.id}-${index + 1}-provider.json`, redact({
            status: body?.status, incomplete: body?.incomplete_details, output: body?.output,
            outputText: body?.output_text, error: body?.error,
          }));
          if (response.ok) {
            const usage = body?.usage;
            if (Number.isFinite(usage?.input_tokens) && Number.isFinite(usage?.output_tokens)) {
              receipt.usage = usage;
              const details = usage.input_tokens_details ?? {};
              const written = details.cache_write_tokens ?? 0;
              const cached = details.cached_tokens ?? 0;
              const fresh = Math.max(0, usage.input_tokens - cached - written);
              receipt.calculatedUsd = (fresh * 0.10 + cached * 0.01 + written * 0.125 + usage.output_tokens * 0.50) / 1e6;
            }
          }
          return response;
        } finally {
          receipt.elapsedMs = Date.now() - start;
          await save("receipts.json", receipts);
        }
      });
      const result = await runMarketingTurn({
        runtime: { available: true, model: modelId, transport: "openai-responses" }, model,
        surface: "business", campaignId: state.draftId, writes,
        language: scenario.language, customerText: text, history: state.history, snapshot,
        trace(event) { trace.push(event); },
      });
      state.draftId = result.campaignId;
      const persisted = await loadMarketingDraft(database.query, fixture.customerId, fixture.businessId, state.draftId);
      state.history.push({ role: "customer", text }, { role: "agent", text: result.reply });
      state.results.push({ ...result, persisted, trace });
      await save(filename, redact(state));
      if (!dispatched || receipt.status !== 200) {
        await save("result.json", { report, abortedAt: { case: scenario.id, turn: index + 1 }, reason: result.reason });
        throw new Error(`Provider dispatch stopped at ${scenario.id} turn ${index + 1}. See ${directory}`);
      }
    }
    const persisted = await loadMarketingDraft(database.query, fixture.customerId, fixture.businessId, state.draftId);
    snapshot = {
      ...snapshot, campaignPreferences: persisted?.preferences, previousBrief: persisted?.previousBrief,
      previousCalendar: persisted?.previousCalendar,
    };
    report.push({
      case: scenario.id, failures: check(scenario.id, state.results, snapshot, productIds, uploadId), review: scenario.review,
      calendarDiversity: state.results.flatMap(({ calendar }, index) => !calendar ? [] : [{
        turn: index + 1, days: calendar.entries.length,
        ...Object.fromEntries(["concept", "composition", "lighting", "cameraDirection", "message", "copyDirection", "visualDirection",
          "objective", "format"].map((field) => [field, new Set(calendar.entries.map((entry) => entry[field])).size])),
      }]),
    });
    await save("result.json", {
      mode: offline ? "offline_replay" : "live",
      caseResults: report,
      calculatedUsd: receipts.reduce((total, receipt) => total + (receipt.calculatedUsd ?? 0), 0),
      callsWithUsage: receipts.filter((receipt) => receipt.usage).length,
      calls: receipts.length,
    });
  }
} finally {
  await database.close();
}
process.exitCode = report.some(({ failures }) => failures.length) ? 1 : 0;
