import { photoDirection, PHOTO_ONLY } from "./print-copy";
import { adSubjectKinds, likenessSubjectKinds, type AdSubjectKind, type CreativeBrief } from "../agent/brief";
import { canvasFor, type AdFormatName } from "./spec";

import { maxSunburstReferences, sunburstEditReservationMicros, sunburstTextReservationMicros } from "./reference-cost";

export const OPENAI_REFERENCE_IMAGE_MODEL = "gpt-image-2.6-sunburst";
const GEMINI_MODEL = "fal-ai/nano-banana-2/edit";
export const REFERENCE_PREVIEW_PROVIDER = "reference-image-preview";

export const TEXT_PREVIEW_PROVIDER = "sunburst-text-preview";

export function textImageQuote(brief: CreativeBrief | null, env: NodeJS.ProcessEnv = process.env) {
  const subject = brief?.subject;
  if (env.ADPILOT_SUNBURST_TEXT_IMAGES !== "1" || brief?.verification !== "catalog_context"
      || !subject?.name || !adSubjectKinds.includes(subject.kind) || brief.productIds.length || brief.productAssetIds.length
      || !brief.headline || !brief.artDirection || !brief.cta || brief.format !== "image") return null;
  return textPrice(subject.kind, env);
}

function textPrice(kind: AdSubjectKind, env: NodeJS.ProcessEnv) {
  return { provider: "openai", model: OPENAI_REFERENCE_IMAGE_MODEL, label: "OpenAI Sunburst",
    usd: sunburstTextReservationMicros / 1_000_000, available: Boolean(env.OPENAI_API_KEY?.trim()),
    illustrative: likenessSubjectKinds.includes(kind) } as const;
}

// The standalone Create form has no catalog verification. Only use the
// customer's explicit title and description, never infer a product from the workspace.
export function formImagePlan(
  prompt: string,
  productName: string | null,
  env: NodeJS.ProcessEnv = process.env,
) {
  if (env.ADPILOT_SUNBURST_TEXT_IMAGES !== "1" ||
      !/^Requested format:[ \t]*image[ \t]*$/im.test(prompt)) return null;
  const title = prompt.match(/^Ad title:[ \t]*(.+)$/im)?.[1]?.trim();
  const description = prompt.match(/^Ad brief:[ \t]*(.+)$/im)?.[1]?.trim();
  if (!title || !description || !productName?.trim() || !/\p{L}/u.test(productName) ||
      productName.length > 100 || /https?:|[<>\r\n]/iu.test(productName)) return null;
  const normalized = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  const name = productName.trim();
  if (![title, description].some(value => (" " + normalized(value) + " ").includes(" " + normalized(name) + " "))) return null;
  const kind: AdSubjectKind = /\b(?:vehicle|car|sedan|suv|motorcycle|truck)\b|سيار[ةه]|مركبة/iu.test(name + " " + description)
    ? "vehicle" : "product";
  return { subject: { name, kind }, artDirection: description, quote: textPrice(kind, env) };
}

const likenessGuidance: Partial<Record<AdSubjectKind, string>> = {
  vehicle: "Photograph the specified model and year from a low three-quarter angle. Keep its grille, lights, proportions, paint and factory emblem location faithful. No license plates, guessed trim or aftermarket accessories.",
  real_estate: "Show an illustrative property scene of the described type. No street names, addresses, signage or invented amenities.",
  food: "Show appetizing illustrative food of the described type. No branded packaging or invented menu items.",
  product: "Show the specified product as the main subject. Match its model and year. If it is a vehicle, preserve its factory body shape, grille and lights. No invented labels, packaging text or brand marks.",
  person: "Do not depict a recognizable real person; use a tasteful scene that represents their work.",
};

export function textImagePrompt(subject: NonNullable<CreativeBrief["subject"]>, direction: string): string {
  return [
    "Photograph this subject in a realistic setting. Its identification is visual context only: " + subject.name + " (" + subject.kind.replace("_", " ") + ").",
    likenessGuidance[subject.kind] ?? "Use visual storytelling suited to the brief.",
    "Do not invent packaging, product photos, app screens, logos, endorsements, offers or claims.",
    "No letters or text in the surroundings. Leave one third of the frame as smooth, uninterrupted negative space.",
    "Lighting and staging: " + photoDirection(direction).slice(0, 650),
    PHOTO_ONLY,
  ].join("\n");
}

function sunburstParameters(format: AdFormatName, prompt: string) {
  const size = format === "feed" ? "1024x1280" : format === "story" ? "1008x1792" : "1024x1024";
  return { model: OPENAI_REFERENCE_IMAGE_MODEL, size, prompt, output_format: "png", quality: "high", complexity: "medium", n: 1 };
}

export function referenceImageQuote(env: NodeJS.ProcessEnv = process.env, referenceCount = 1) {
  if (env.ADPILOT_REFERENCE_IMAGE_EDITS !== "1" || referenceCount < 1 || referenceCount > maxSunburstReferences) return null;
  const provider = env.ADPILOT_REFERENCE_IMAGE_PROVIDER || "openai";
  if (provider === "openai") return {
    provider, model: OPENAI_REFERENCE_IMAGE_MODEL, label: "OpenAI Sunburst", usd: sunburstEditReservationMicros(referenceCount) / 1_000_000, available: Boolean(env.OPENAI_API_KEY?.trim()),
  } as const;
  if (provider === "gemini" && referenceCount === 1) return {
    provider, model: GEMINI_MODEL, label: "Gemini Nano Banana 2", usd: 0.08, available: Boolean(env.FAL_KEY?.trim()),
  } as const;
  return null;
}
export type ReferenceImageQuote = NonNullable<ReturnType<typeof referenceImageQuote>>;

export function referenceImagePrompt(direction: string, productNames: string[] = []): string {
  return [
    ...(productNames.length > 1 ? [
      "Create one commercial photograph featuring all reference products, using one instance of each.",
      "In reference order, preserve the distinct identity, packaging, proportions, colors, label, logo and readable text of: " + productNames.join(" / ").slice(0, 400) + ".",
      "Show each label clearly. Exclude duplicate products, unrelated products, added lettering and new product claims.",
    ] : [
    "Create one commercial photograph by editing the supplied product photo. Preserve its exact product identity, shape, label, logo, packaging and readable existing text.",
    "Show one instance only. Exclude unrelated products, props that could be mistaken for the product, added lettering and new product claims.",
    ]),
    "Reserve a calm uninterrupted region to the side or above the entire product with even light. Leave at least one-third of the frame available with even tone and no product or reflections in that area.",
    "Keep the full product visible with margins. Use natural contact shadows and reflections where appropriate.",
    "Art direction (apply only where compatible with the requirements above): " + photoDirection(direction).slice(0, 1400),
    PHOTO_ONLY,
    "Keep every existing physical mark, emblem and label on the supplied items intact. Never recreate a second copy elsewhere.",
  ].join("\n");
}

type Usage = { textIn: number; imageIn: number; imageOut: number };
type Receipt = { status: number; requestId: string | null; elapsedMs: number; usage: Usage | null; calculatedUsd: number | null };

export async function editReferenceImage(input: {
  quote: ReferenceImageQuote;
  photo: Buffer;
  mime: string;
  additionalPhotos?: { photo: Buffer; mime: string }[];
  prompt: string;
  format: AdFormatName;
  key: string;
  download: (url: string) => Promise<Buffer>;
  receipt: (receipt: Receipt) => Promise<void>;
  fetchImpl?: typeof fetch;
}): Promise<Buffer> {
  const { quote, photo, mime, prompt, format, key } = input;
  const { aspectRatio } = canvasFor(format);
  const isOpenAi = quote.provider === "openai";
  const photos = [{ photo, mime }, ...(input.additionalPhotos ?? [])];
  if (photos.length > (isOpenAi ? maxSunburstReferences : 1)) throw new Error("The provider cannot edit this many product photos.");
  const url = isOpenAi ? "https://api.openai.com/v1/images/edits" : "https://fal.run/" + GEMINI_MODEL;
  const headers: Record<string, string> = { authorization: (isOpenAi ? "Bearer " : "Key ") + key };
  let body: BodyInit;
  if (isOpenAi) {
    const form = new FormData();
    for (const [name, value] of Object.entries(sunburstParameters(format, prompt))) form.append(name, String(value));
    for (const [index, reference] of photos.entries()) {
      form.append("image[]", new Blob([new Uint8Array(reference.photo)], { type: reference.mime }), `product-${index + 1}.${reference.mime.split("/")[1]}`);
    }
    body = form;
  } else {
    headers["content-type"] = "application/json";
    body = JSON.stringify({
      prompt, image_urls: [`data:${mime};base64,${photo.toString("base64")}`], aspect_ratio: aspectRatio,
      resolution: "1K", num_images: 1, output_format: "png", limit_generations: true,
      enable_web_search: false, enable_image_search: false,
    });
  }
  const start = Date.now();
  const response = await (input.fetchImpl ?? fetch)(url, {
    method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(180_000),
  });
  const record: Receipt = {
    status: response.status, requestId: response.headers.get("x-request-id") ?? response.headers.get("x-fal-request-id"),
    elapsedMs: Date.now() - start, usage: null, calculatedUsd: null,
  };
  await input.receipt(record);
  if (response.headers.get("x-adpilot-local-error") === "local_test_budget" && process.env.ADPILOT_LOCAL_TEST_MODE === "full-live") {
    throw new Error("The shared $1.00 test budget is too low to reserve this image edit.");
  }
  if (!response.ok) throw new Error(`${quote.label} returned HTTP ${response.status}.`);
  const result = await response.json();
  if (isOpenAi) {
    return readSunburstImage(result, record, input.receipt, false);
  }
  const imageUrl = result.images?.[0]?.url;
  if (typeof imageUrl !== "string" || !imageUrl) throw new Error("Gemini did not return an image.");
  return input.download(imageUrl);
}


type ImageResponse = {
  data?: { b64_json?:string }[];
  usage?: {
    input_tokens?:number; output_tokens?:number;
    input_tokens_details?: {text_tokens?:number;image_tokens?:number};
    output_tokens_details?: {text_tokens?:number;image_tokens?:number};
  };
};
async function readSunburstImage(result: ImageResponse, receipt: Receipt, save: (receipt: Receipt) => Promise<void>, textOnly: boolean) {
  const usage = result.usage;
  const textIn = usage?.input_tokens_details?.text_tokens ?? (textOnly ? usage?.input_tokens : undefined);
  const imageIn = usage?.input_tokens_details?.image_tokens ?? (textOnly ? 0 : undefined);
  const imageOut = usage?.output_tokens_details?.image_tokens ?? (textOnly ? usage?.output_tokens : undefined);
  if (textIn !== undefined && imageIn !== undefined && imageOut !== undefined && [textIn, imageIn, imageOut].every((value) => Number.isSafeInteger(value) && value >= 0)
      && (!textOnly || (imageIn === 0 && (usage?.output_tokens_details?.text_tokens ?? 0) === 0
        && usage?.input_tokens === textIn && usage?.output_tokens === imageOut))) {
    await save({ ...receipt, usage: { textIn, imageIn, imageOut },
      calculatedUsd: (textIn * 5 + imageIn * 8 + imageOut * 30) / 1_000_000 });
  }
  const encoded = result.data?.[0]?.b64_json;
  if (typeof encoded !== "string" || !encoded) throw new Error("OpenAI did not return an image.");
  return Buffer.from(encoded, "base64");
}

export async function generateSunburstImage(input: {
  prompt: string; format: AdFormatName; key: string; receipt: (receipt: Receipt) => Promise<void>;
}): Promise<Buffer> {
  const started = Date.now();
  const response = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(180_000),
    headers: { authorization: "Bearer " + input.key, "content-type": "application/json" },
    body: JSON.stringify(sunburstParameters(input.format, input.prompt)),
  });
  const receipt: Receipt = { status: response.status, requestId: response.headers.get("x-request-id"),
    elapsedMs: Date.now() - started, usage: null, calculatedUsd: null };
  await input.receipt(receipt);
  if (response.headers.get("x-adpilot-local-error") === "local_test_budget" && process.env.ADPILOT_LOCAL_TEST_MODE === "full-live") {
    throw new Error("The shared test budget is too low to reserve this image.");
  }
  if (!response.ok) throw new Error(`OpenAI Sunburst returned HTTP ${response.status}.`);
  return readSunburstImage(await response.json(), receipt, input.receipt, true);
}
