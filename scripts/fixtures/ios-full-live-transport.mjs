import { maxSunburstReferences, sunburstEditReservationMicros, sunburstTextReservationMicros } from "../../src/lib/creative/reference-cost.ts";
import sharp from "sharp";
import { finishFullLiveCall, fullLiveBudget, prepareFullLiveLedger, reserveFullLiveCall } from "./ios-full-live-ledger.mjs";
import {
  isLoopback, localBudgetExhausted, lunaEndpoint, lunaModel, lunaRequest, lunaReservationFor,
  sunburstEndpoint, sunburstGenerationEndpoint, sunburstModel, sunburstReference, sunburstTextRequest,
} from "./ios-provider-requests.mjs";

const tokens = (value) => Number.isSafeInteger(value) && value >= 0;

function usageReceipt(model, usage, textImage) {
  if (model === lunaModel) {
    const inputTokens = usage?.input_tokens;
    const outputTokens = usage?.output_tokens;
    if (!tokens(inputTokens) || !tokens(outputTokens)) return null;
    // Treat every input token as a 30-minute cache write when settling the reservation.
    return {
      usage: { inputTokens, outputTokens },
      estimatedMicros: Math.ceil(inputTokens * 0.125 + outputTokens * 0.50),
    };
  }

  const textInputTokens = usage?.input_tokens_details?.text_tokens ?? (textImage ? usage?.input_tokens : undefined);
  const imageInputTokens = usage?.input_tokens_details?.image_tokens ?? (textImage ? 0 : undefined);
  const imageOutputTokens = usage?.output_tokens_details?.image_tokens ?? (textImage ? usage?.output_tokens : undefined);
  const textOutputTokens = usage?.output_tokens_details?.text_tokens ?? 0;
  if (![textInputTokens, imageInputTokens, imageOutputTokens, textOutputTokens].every(tokens) ||
      textOutputTokens !== 0 || (textImage && imageInputTokens !== 0) ||
      usage.input_tokens !== textInputTokens + imageInputTokens ||
      usage.output_tokens !== imageOutputTokens) return null;
  return {
    usage: { textInputTokens, imageInputTokens, imageOutputTokens },
    estimatedMicros: textInputTokens * 5 + imageInputTokens * 8 + imageOutputTokens * 30,
  };
}

async function boundedImageRequest(options) {
  const { form, photos } = sunburstReference(options, maxSunburstReferences);
  const bounded = new FormData();
  for (const [key, value] of form) {
    if (key !== "image[]") bounded.set(key, value);
  }
  for (const photo of photos) {
    const input = sharp(Buffer.from(await photo.arrayBuffer()), { limitInputPixels: 48_000_000 });
    const { width, height, pages, format } = await input.metadata();
    if (!width || !height || (pages ?? 1) !== 1 || !["png", "jpeg", "webp"].includes(format)) {
      throw new Error("Choose a single PNG, JPEG, or WebP image for each product.");
    }
    if (Math.max(width, height) <= 2048) {
      bounded.append("image[]", photo);
    } else {
      const scaled = await input.rotate().resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true }).png().toBuffer();
      bounded.append("image[]", new Blob([scaled], { type: "image/png" }), "reference.png");
    }
  }
  return { ...options, body: bounded };
}

export function createFullLiveFetch({ ledger, fetchImpl, log = console.info, ceilingMicros }) {
  prepareFullLiveLedger(ledger);

  return async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (isLoopback(url)) return fetchImpl(input, { ...options, redirect: "error" });

    const chat = url.href === lunaEndpoint;
    const textImage = url.href === sunburstGenerationEndpoint;
    if (!chat && !textImage && url.href !== sunburstEndpoint) throw new Error("External request blocked by full live testing.");
    const request = chat ? lunaRequest(options) : textImage ? sunburstTextRequest(options) : await boundedImageRequest(options);
    const model = chat ? lunaModel : sunburstModel;
    const reservedMicros = chat ? lunaReservationFor(request) : textImage ? sunburstTextReservationMicros : sunburstEditReservationMicros(request.body.getAll("image[]").length);
    const id = reserveFullLiveCall(ledger, model, reservedMicros, ceilingMicros);
    if (id === null) return localBudgetExhausted();

    const started = Date.now();
    let response;
    let settled;
    let outcome = "transport_error";
    try {
      // One dispatch. A timeout or an incomplete receipt keeps the reservation.
      response = await fetchImpl(url, request);
      outcome = response.ok ? "usage_unavailable" : "provider_error";
      if (response.status === 401) {
        // The request was rejected at authentication before an inference call.
        settled = { usage: null, estimatedMicros: 0 };
        outcome = "authentication_rejected";
      } else if (response.ok) {
        try { settled = usageReceipt(model, (await response.clone().json())?.usage, textImage); } catch {}
        if (settled) outcome = settled.estimatedMicros > reservedMicros ? "above_reservation" : "settled";
      }
      return response;
    } finally {
      const rawId = response?.headers.get("x-request-id");
      const receipt = {
        estimatedMicros: settled?.estimatedMicros ?? null,
        usage: settled?.usage ?? null,
        status: response?.status ?? null,
        elapsedMs: Date.now() - started,
        requestId: rawId && /^[\w-]{1,100}$/.test(rawId) ? rawId : null,
        outcome,
      };
      finishFullLiveCall(ledger, id, receipt);
      log(JSON.stringify({ event: "local_provider_usage", id, model, operation: chat ? "conversation" : textImage ? "image_generation" : "image_edit", reservedUsd: reservedMicros / 1_000_000,
        outcome, status: receipt.status, requestId: receipt.requestId, elapsedMs: receipt.elapsedMs, usage: receipt.usage,
        estimatedUsd: settled ? settled.estimatedMicros / 1_000_000 : null, ...fullLiveBudget(ledger) }));
    }
  };
}

export function installFullLiveTransport(options) {
  const guardedFetch = createFullLiveFetch(options);
  globalThis.fetch = guardedFetch;
  Object.defineProperty(globalThis, Symbol.for("adpilot.full-live-transport"), {
    value: Object.freeze({ fetch: guardedFetch, marketingModel: lunaModel, imageModel: sunburstModel }),
  });
}
