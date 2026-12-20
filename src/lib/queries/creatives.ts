import "server-only";
import { photoDirection, subjectTitle, words } from "../creative/print-copy";

import { newId } from "../crypto";
import { isoTimestamp } from "../db-recovery";
import { parseJson, sql } from "../db";
import { selectedCopy } from "../agent/strategies";
import { norm, safeProposedCopy } from "../agent/marketing-contract";
import { advertisingThisBusiness } from "../agent/context";
import { loadBrandMedia, loadOwnedImages, realProductRequired, type BrandMedia } from "../media/brand-assets";
import { creativeDirectorMode, creativeEngineEnabled, creativeTier, visualReviewEnabled } from "../creative/flag";
import { formImagePlan, editReferenceImage, generateSunburstImage, referenceImagePrompt, referenceImageQuote, textImagePrompt, textImageQuote, REFERENCE_PREVIEW_PROVIDER, TEXT_PREVIEW_PROVIDER } from "../creative/reference-image";
import { referenceDirection, referenceLooks } from "../creative/reference-direction";
import { imageDirection, validDirection } from "../creative/art-direction";
import { SpendingError } from "../media/spending";
import { approvedFont } from "../creative/brand-type";
import { checkScene } from "../creative/visual-check";
import { renderSceneTypography } from "../creative/scene-typography";
import { rateLimit as videoLimit } from "../rate-limit";
import { reserveFalJob } from "../media/fal-jobs";
import { falKeyProblem, readFalKey } from "../media/fal-key";
import { briefFromCampaign, canvasFormatForBrief } from "../creative/director";
import { generateCreativeScene } from "../creative/fal-scene";
import { createOpenAiDirector } from "../creative/openai-director";
import { runCreativeProduction } from "../creative/pipeline";
import { createOpenAiVisualReviewer } from "../creative/visual-review";
import { DEFAULT_CREATIVE_TEXT_MODEL } from "../agent/runtime";
import { composeProductPhotoAd } from "../media/compose-still";
import { composeVideoAd } from "../media/compose-video";
import { downloadFalFile, falGenerateVideo } from "../media/fal";
import { findCompletedFalVideos } from "../media/fal-recover";
import { publicFalError } from "../media/fal-key";
import { sniff } from "../media/sniff";
import { savedInstagramCreativeNotes } from "../instagram/customer";
import { buildImagePrompt, buildVideoPrompt } from "../media/prompt";
import type { GeneratedMedia } from "../media/provider";
import {
  PAID_IMAGE_LIMIT,
  PAID_VIDEO_LIMIT,
  campaignWantsStill,
  campaignWantsVideo,
  falKeyConfigured,
  formatUsd,
} from "../media/quote";
import { readUpload, saveGenerated } from "../storage";
import { getBusiness } from "./businesses";
import type { Business, Campaign, CampaignCreative, GenerationStatus, ReferencePreviewRequest, ReferenceTypography, SavedAdPreview } from "../types";

type Row = {
  id: string;
  campaign_id: string;
  kind: "image" | "video";
  provider: string;
  prompt: string;
  mime_type: string;
  byte_size: number;
  original_name: string;
  note: string;
  fidelity_reviewed_at: string | null;
  preview_approved_at: string | null;
  created_at: string;
};

async function creativeStyle(campaign: Campaign, business: Business): Promise<string> {
  return advertisingThisBusiness({ prompt: campaign.originalPrompt, productName: campaign.productName, business })
    ? await savedInstagramCreativeNotes(campaign.customerId, campaign.businessId) : "";
}

function mapCreative(row: Row): CampaignCreative {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    kind: row.kind,
    provider: row.provider,
    prompt: row.prompt,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    originalName: row.original_name,
    note: row.note,
    fidelityReviewed: Boolean(row.fidelity_reviewed_at),
    previewApproved: Boolean(row.preview_approved_at),
    createdAt: isoTimestamp(row.created_at) ?? new Date(0).toISOString(),
  };
}

const CREATIVE_COLUMNS = `id, campaign_id, kind, provider, prompt, mime_type, byte_size, original_name, note, fidelity_reviewed_at, preview_approved_at, created_at`;

export async function listCreativesForCustomer(
  customerId: string,
  campaignIds: string[],
): Promise<Map<string, CampaignCreative[]>> {
  const map = new Map<string, CampaignCreative[]>();
  if (campaignIds.length === 0) return map;
  const rows = await sql<Row>(
    `select ${CREATIVE_COLUMNS}
     from campaign_creatives
     where customer_id = $1
     order by created_at desc`,
    [customerId],
  );
  const wanted = new Set(campaignIds);
  for (const row of rows) {
    if (!wanted.has(row.campaign_id)) continue;
    const list = map.get(row.campaign_id) ?? [];
    list.push(mapCreative(row));
    map.set(row.campaign_id, list);
  }
  return map;
}

const RECOVERED_VIDEO_NOTE = "AdPilot finished editing the saved video. No new video generation was requested.";

export async function importMissingFalVideo(campaign: Campaign): Promise<boolean> {
  if (campaign.creatives.some((item) => item.kind === "video")) return false;
  if (!campaignWantsVideo(campaign)) return false;
  const business = await getBusiness(campaign.customerId, campaign.businessId);
  if (!business) return false;
  const saved = await readSource(campaign, "video").catch(() => null);
  if (saved && sniff(saved) === "video/mp4") {
    try {
      await finishRecoveredVideo(campaign, business, saved);
      return true;
    } catch {
      return false;
    }
  }
  const candidates = await findCompletedFalVideos(campaign.customerId, campaign.id);
  for (const candidate of candidates) {
    const taken = await sql<{ id: string }>(
      `select id from campaign_creatives where customer_id = $1 and note like $2 limit 1`,
      [campaign.customerId, `%${candidate.requestId}%`],
    );
    if (taken.length) continue;
    try {
      const buffer = await downloadFalFile(candidate.url);
      if (sniff(buffer) !== "video/mp4") continue;
      await saveSource(campaign, "video", buffer, "video/mp4");
      await finishRecoveredVideo(campaign, business, buffer, candidate.requestId);
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

async function finishRecoveredVideo(campaign: Campaign, business: Business, footage: Buffer, requestId?: string) {
  const brand = await loadBrandMedia(campaign.customerId, campaign.businessId);
  const edited = await composeVideoAd({ footage, logo: brand.logo, businessName: business.name, accentColor: business.brandColors.accent || business.brandColors.primary, ...selectedCopy(campaign, business) });
  await storeCreative({
    campaign,
    media: { buffer: edited, mimeType: "video/mp4", provider: "fal", kind: "video" },
    prompt: buildVideoPrompt(campaign, business, await creativeStyle(campaign, business)),
    filename: `${campaign.productName || "ad"}.mp4`,
    note: requestId ? `${RECOVERED_VIDEO_NOTE} ${requestId}` : RECOVERED_VIDEO_NOTE,
  });
  await sql(
    `update campaigns set paid_video_count = greatest(paid_video_count, 1), updated_at = now()
     where id = $1 and customer_id = $2`,
    [campaign.id, campaign.customerId],
  );
  await finish(campaign, "ready", RECOVERED_VIDEO_NOTE);
}

async function saveSource(campaign: Campaign, kind: "image" | "video", buffer: Buffer, mimeType: string) {
  const stored = await saveGenerated({ customerId: campaign.customerId, buffer, mimeType });
  await sql(`insert into campaign_media_sources (campaign_id, customer_id, kind, storage_key)
    values ($1, $2, $3, $4) on conflict (campaign_id, kind) do update set storage_key = excluded.storage_key`,
    [campaign.id, campaign.customerId, kind, stored.storageKey]);
}

async function readSource(campaign: Campaign, kind: "image" | "video"): Promise<Buffer | null> {
  const rows = await sql<{ storage_key: string }>(`select storage_key from campaign_media_sources where campaign_id = $1 and customer_id = $2 and kind = $3`, [campaign.id, campaign.customerId, kind]);
  return rows[0] ? readUpload(rows[0].storage_key) : null;
}


export async function listCreatives(customerId: string, campaignId: string): Promise<CampaignCreative[]> {
  const rows = await sql<Row>(
    `select ${CREATIVE_COLUMNS}
     from campaign_creatives
     where customer_id = $1 and campaign_id = $2
     order by created_at desc`,
    [customerId, campaignId],
  );
  return rows.map(mapCreative);
}

export async function findSavedAdPreviews(customerId: string, businessId: string, limit: number, campaignId?: string): Promise<SavedAdPreview[]> {
  const rows = await sql<{ id: string; campaign_id: string; storage_key: string; mime_type: string }>(
    `select cc.id, cc.campaign_id, cc.storage_key, cc.mime_type
     from campaign_creatives cc join campaigns c on c.id = cc.campaign_id and c.customer_id = cc.customer_id
     where c.customer_id = $1 and c.business_id = $2 and c.status = 'confirmed'
       and ($3::uuid is null or c.id = $3::uuid)
       and cc.kind = 'image' and cc.provider <> 'local' and cc.mime_type in ('image/jpeg', 'image/png', 'image/webp')
     order by cc.created_at desc, cc.id desc limit 48`,
    [customerId, businessId, campaignId ?? null],
  );
  const saved: SavedAdPreview[] = [];
  for (const row of rows) {
    if (saved.some(({ campaignId }) => campaignId === row.campaign_id)) continue;
    const bytes = await readUpload(row.storage_key).catch(() => null);
    if (!bytes || sniff(bytes) !== row.mime_type) continue;
    saved.push({ campaignId: row.campaign_id, creativeId: row.id });
    if (saved.length >= limit) break;
  }
  return saved;
}

export async function getOwnedCreative(customerId: string, id: string, isAdmin = false) {
  const rows = await sql<Row & { storage_key: string; customer_id: string; campaign_id: string }>(
    isAdmin
      ? `select * from campaign_creatives where id = $1 limit 1`
      : `select * from campaign_creatives where id = $1 and customer_id = $2 limit 1`,
    isAdmin ? [id] : [id, customerId],
  );
  return rows[0] ?? null;
}

async function storeCreative(input: {
  campaign: Campaign;
  media: GeneratedMedia;
  prompt: string;
  note: string;
  filename: string;
}): Promise<void> {
  const stored = await saveGenerated({
    customerId: input.campaign.customerId,
    buffer: input.media.buffer,
    mimeType: input.media.mimeType,
  });
  await sql(
    `insert into campaign_creatives (
       id, customer_id, campaign_id, kind, provider, prompt, mime_type, byte_size, storage_key, original_name, note
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      newId(),
      input.campaign.customerId,
      input.campaign.id,
      input.media.kind,
      input.media.provider,
      input.prompt,
      stored.mimeType,
      input.media.buffer.byteLength,
      stored.storageKey,
      input.filename,
      input.note,
    ],
  );
}

async function finish(campaign: Campaign, status: GenerationStatus, note: string,
  referenceCopy?: NonNullable<Campaign["marketingPlan"]>["referenceRenderCopy"]) {
  await sql(
    `update campaigns set generation_status = $3, generation_note = $4, updated_at = now(),
       marketing_plan = case when $5::jsonb is null then marketing_plan
         else coalesce(marketing_plan, '{}'::jsonb) || jsonb_build_object('referenceRenderCopy', $5::jsonb) end
     where id = $1 and customer_id = $2`,
    [campaign.id, campaign.customerId, status, note, referenceCopy ? JSON.stringify(referenceCopy) : null],
  );
}

export async function addFinishedArtwork(campaign: Campaign, jpeg: Buffer) {
  const note = "Finished artwork uploaded for review.";
  await storeCreative({
    campaign,
    media: { buffer: jpeg, mimeType: "image/jpeg", provider: "customer-artwork", kind: "image" },
    prompt: "",
    note,
    filename: "finished-artwork.jpg",
  });
  await sql(
    `update campaigns set generation_status = 'ready', generation_note = $3, updated_at = now()
     where id = $1 and customer_id = $2 and generation_status <> 'generating'`,
    [campaign.id, campaign.customerId, note],
  );
}

export async function generateCampaignMedia(input: {
  campaign: Campaign;
  business: Business;
  authorizePaid: boolean;
  wantVideo: boolean;
  regenerateStill?: boolean;
}): Promise<{ status: GenerationStatus; note: string }> {
  const campaign = input.campaign;
  const visualStyle = await creativeStyle(campaign, input.business);
  const prompt = buildImagePrompt(campaign, input.business, visualStyle);
  const videoPrompt = buildVideoPrompt(campaign, input.business, visualStyle);
  const wantsVideo = input.wantVideo || campaignWantsVideo(campaign);
  const keyReady = falKeyConfigured();

  const started = await sql<{ id: string }>(
    `update campaigns set generation_status = 'generating', generation_note = '', updated_at = now()
     where id = $1 and customer_id = $2
       and status='confirmed' and date_trunc('milliseconds',updated_at)=$3::timestamptz
       and (generation_status <> 'generating' or updated_at < now() - interval '15 minutes')
     returning id`,
    [campaign.id, campaign.customerId, campaign.updatedAt],
  );
  if (started.length === 0) return { status: "generating", note: "This ad is already being edited." };

  try {
    if (campaign.mediaQuote.canRecoverVideo && !input.regenerateStill && !campaign.creatives.some((item) => item.kind === "video")) {
      if (await importMissingFalVideo(campaign)) return { status: "ready", note: RECOVERED_VIDEO_NOTE };
      const note = "AdPilot could not finish editing the saved video. Try again to finish the same clip.";
      await finish(campaign, "failed", note);
      return { status: "failed", note };
    }
    if (campaign.creativeSource === "photo" && !campaign.productPhotoAssetId) {
      throw new Error("This older ad does not have a selected product photo. Create a new ad and select the correct photo.");
    }
    const brand = await loadBrandMedia(campaign.customerId, campaign.businessId, campaign.productPhotoAssetId);
    if (realProductRequired(campaign.existingPhotosNote, campaign.mustAppear, Boolean(brand.product)) && !brand.product) {
      const note = "Upload the real product photo before a paid ad. AdPilot will not invent a different-looking product.";
      await finish(campaign, "failed", note);
      return { status: "failed", note };
    }
    if (brand.product) {
      return await generateReferenceAd({ campaign, business: input.business, wantsVideo, brand });
    }
    if (creativeEngineEnabled() && campaignWantsStill(campaign) && !input.authorizePaid) {
      const note = keyReady
        ? "The creative engine is on. Confirm the quote before a scene is generated. No paid call was made."
        : "The creative engine is on. FAL_KEY is missing, so no scene was generated.";
      await finish(campaign, "not_started", note);
      return { status: "not_started", note };
    }
    if (input.authorizePaid) {
      return await generatePaid({ campaign, business: input.business, prompt, videoPrompt, wantsVideo, keyReady, brand, regenerateStill: Boolean(input.regenerateStill) });
    }
    if (keyReady) {
      const note =
        "fal.ai is configured. Review the estimate and authorize the spend before a paid still or video is generated. No paid call was made.";
      await finish(campaign, "not_started", note);
      return { status: "not_started", note };
    }
    if (!campaignWantsStill(campaign)) {
      const note =
        "This brief is a video. No still was stored in its place. Kling runs after FAL_KEY is set and you authorize the estimate.";
      await finish(campaign, "not_started", note);
      return { status: "not_started", note };
    }
    const note = "Review the image quote or select a product photo. No image was generated.";
    await finish(campaign, "not_started", note);
    return { status: "not_started", note };
  } catch (error) {
    const message = publicFalError(error, "Generation failed");
    const existing = await listCreatives(campaign.customerId, campaign.id);
    const images = existing.filter((item) => item.kind === "image");
    if (images.some((item) => item.provider === "fal")) {
      const note = `A later generate call failed (${message}). The paid image already saved is still on file.`;
      await finish(campaign, "ready", note);
      return { status: "ready", note };
    }
    if (images.length > 0) {
      const note = `${message} The picture on screen is still the local preview. No paid image was saved.`;
      await finish(campaign, "ready", note);
      return { status: "ready", note };
    }
    await finish(campaign, "failed", message);
    return { status: "failed", note: message };
  }
}

/** Reference edits remain private previews pending independent product verification. */
export async function generateReferencePreview(input: {
  campaign: Campaign;
  business: Business;
  request: ReferencePreviewRequest;
}): Promise<{ status: GenerationStatus; note: string }> {
  const { campaign, business, request } = input;
  if (!validDirection(request)) throw new SpendingError("Invalid image direction.",400);
  const assetIds = campaign.referenceAssetIds ?? (campaign.productPhotoAssetId ? [campaign.productPhotoAssetId] : []);
  const form = !assetIds.length && campaign.mediaQuote.textImage && !campaign.marketingPlan?.creativeBrief
    ? formImagePlan(campaign.originalPrompt, campaign.productName) : null;
  const brief = briefFromCampaign(campaign);
  if (form) {
    brief.subject = form.subject;
    brief.artDirection = form.artDirection;
  }
  if (request.action === "render" && campaign.marketingPlan?.campaignPreferences?.pendingVisualRevision) {
    return { status: "not_started", note: "Approve the revised image quote before editing its layout." };
  }
  const textMode = assetIds.length === 0;
  const quote = textMode ? (form?.quote ?? textImageQuote(brief)) : referenceImageQuote(process.env, assetIds.length);
  if (!quote || !campaignWantsStill(campaign)) {
    return { status: "not_started", note: "Choose a supported ad subject or attach the original product photo." };
  }
  if (request.action === "generate" && request.campaignRevision !== undefined && request.campaignRevision !== campaign.updatedAt) {
    return { status: "not_started", note: "The ad changed after you opened the quote. Review the latest brief and quote." };
  }
  const expectedAssets = request.action === "generate"
    ? request.assetIds ?? (typeof request.assetId === "string" ? [request.assetId] : []) : [];
  if (request.action === "generate" && ((request.imageMode ?? "reference") !== (textMode ? "text" : "reference") || !quote.available || request.model !== quote.model || request.usd !== quote.usd
      || !Array.isArray(expectedAssets) || expectedAssets.length !== assetIds.length || !assetIds.every((id, i) => id === expectedAssets[i])
      || (request.assetId !== undefined && (assetIds.length !== 1 || request.assetId !== assetIds[0])))) {
    return { status: "not_started", note: "The image quote changed. Review the displayed quote before trying again." };
  }
  const key = quote.provider === "openai" ? process.env.OPENAI_API_KEY?.trim() : readFalKey();
  if (request.action === "generate" && (!key || (quote.provider === "gemini" && falKeyProblem(key)))) {
    return { status: "not_started", note: "The selected image provider is unavailable." };
  }
  const savedCopy = brief.verification === "catalog_context" && brief.headline && brief.cta
    ? { headline: brief.headline, supportingCopy: brief.supportingCopy, cta: brief.cta }
    : selectedCopy(campaign, business);
  const currentText = request.action === "render" ? campaign.marketingPlan?.referenceRenderCopy : null;
  const copy = { ...savedCopy, headline: currentText?.headline ?? savedCopy.headline,
    supportingCopy: currentText?.supportingCopy ?? savedCopy.supportingCopy };
  if (textMode && (!currentText || currentText.headline === savedCopy.headline)) copy.headline = subjectTitle(copy.headline, brief.subject!.name);
  const contact = campaign.marketingPlan?.adContact;
  if (contact) copy.cta = contact.line;
  const artStyle = request.artStyle ?? currentText?.artStyle ?? "auto";
  const backdrop = request.backdrop ?? currentText?.backdrop ?? "auto";
  const selectedFont = (request.action === "render" && request.typography?.headline?.family)
    || request.brandFont || currentText?.brandFont || "auto";
  const brandFont = selectedFont === "auto" && !business.personalWorkspace
    ? await approvedFont(campaign.customerId, campaign.businessId) ?? "auto" : selectedFont;
  const art = imageDirection(artStyle, Object.values(business.brandColors));
  const requestedLook = request.action === "render" ? request.look ?? currentText?.look : art.look;
  const look = requestedLook === "auto" ? undefined : requestedLook;
  if (look !== undefined && !referenceLooks.includes(look)) return { status: "not_started", note: "Choose an available typography style." };
  const direction = referenceDirection({ ...brief, mood: brief.mood || business.brandPersonality }, business.brandColors, look);
  const elements = { ...(currentText?.elements ?? direction.elements) };
  // A standalone hook still needs a subject. Use the existing support
  // control, so the customer can remove or edit it on a saved layout.
  if (textMode && !currentText && !elements.support
      && !words(brief.subject!.name).some(token => words(copy.headline).includes(token))) {
    copy.supportingCopy = brief.subject!.name;
    elements.support = true;
  }
  if (contact && !currentText) elements.cta = Boolean(contact.line);
  if (request.action === "render" && request.elements !== undefined) {
    if (!request.elements || typeof request.elements !== "object" || Array.isArray(request.elements)
        || Object.entries(request.elements).some(([key, value]) => !Object.hasOwn(elements, key) || typeof value !== "boolean")) {
      return { status: "not_started", note: "Choose which text elements to display." };
    }
    Object.assign(elements, request.elements);
  }
  if (request.action === "render") {
    const facts = campaign.marketingPlan?.verifiedFacts?.map(({ fact }) => fact) ?? [];
    for (const key of ["headline", "supportingCopy"] as const) {
      const value = request[key];
      if (value === undefined) continue;
      if (typeof value !== "string" || value.length > (key === "headline" ? 100 : 160)
          || (key === "headline" && !value.trim()) || /https?:\/\//iu.test(value)
          || !safeProposedCopy(value, brief.verifiedOffer, facts, Boolean(brief.noOffers))) {
        return { status: "not_started", note: "Use short ad text that matches the verified product facts and offer." };
      }
      copy[key] = value.trim();
    }
  }
  const started = await sql<{ id: string }>(
    `update campaigns set generation_status = 'generating', generation_note = '', updated_at = now()
     where id = $1 and customer_id = $2 and status = 'confirmed'
       and ($5::timestamptz is null or date_trunc('milliseconds', updated_at) = $5::timestamptz)
       and (generation_status <> 'generating' or updated_at < now() - interval '15 minutes')
       and (not $3::boolean or $4::boolean or not exists (
         select 1 from fal_generations where campaign_id = $1 and customer_id = $2 and kind = 'image'
           and settings->>'imageMode' = 'text'
           and (status = 'completed' or settings->>'chargeUncertain' = 'true')
       ))
     returning id`, [campaign.id, campaign.customerId, textMode && request.action === "generate",
      campaign.marketingPlan?.campaignPreferences?.pendingVisualRevision === true,
      request.action === "generate" ? request.campaignRevision ?? campaign.updatedAt : null],
  );
  if (!started.length) return { status: campaign.generationStatus, note: "This image is already saved, being generated, or awaiting a provider receipt." };
  let jobId: string | null = null;
  let claimed = false;
  let providerStarted = false;
  let rawSaved = false;
  let providerStatus: number | null = null;
  const frame = request.frame ?? currentText?.frame ?? "auto";
  const format = frame === "auto" ? canvasFormatForBrief(brief) : frame;
  const plannedDirection = [brief.artDirection, brief.composition, brief.lighting, brief.environment, brief.cameraDirection].filter(Boolean).join("; ");
  const productNames = assetIds.length > 1 ? (campaign.productName ?? "").split(" / ").filter(Boolean) : [];
  const artPrompt = [art.art, direction.negativeSpace, photoDirection(plannedDirection,
    [savedCopy.headline, copy.headline, savedCopy.supportingCopy ?? "", copy.cta])].join(" ");
  let prompt = textMode ? textImagePrompt(brief.subject!, artPrompt) : referenceImagePrompt(artPrompt, productNames);
  try {
    const [brand, photos] = await Promise.all([
      loadBrandMedia(campaign.customerId, campaign.businessId),
      loadOwnedImages(campaign.customerId, campaign.businessId, assetIds, "product_photo"),
    ]);
    const [reference, ...additionalPhotos] = photos.map((photo) => ({ photo, mime: sniff(photo)! }));
    let scene: Buffer;
    if (request.action === "render") {
      const rows = await sql<{ storage_key: string; prompt: string }>(
        `select settings->>'rawStorageKey' as storage_key, prompt from fal_generations
         where customer_id = $1 and campaign_id = $2 and kind = 'image' and status = 'completed'
           and (($5::boolean and settings->>'imageMode' = 'text') or
                 (not $5::boolean and (settings->>'assetId' = $3 or settings->'assetIds' = $4::jsonb)))
           and settings ? 'rawStorageKey'
         order by created_at desc limit 1`, [campaign.customerId, campaign.id, assetIds.length === 1 ? assetIds[0] : null, JSON.stringify(assetIds), textMode],
      );
      if (!rows[0]?.storage_key) throw new Error("There is no saved image for this brief.");
      const saved = await readUpload(rows[0].storage_key);
      if (!saved) throw new Error("The saved image is unavailable.");
      scene = saved;
      prompt = rows[0].prompt;
      rawSaved = true;
    } else {
      claimed = await claimPaidSlot(campaign, "image", PAID_IMAGE_LIMIT);
      if (!claimed) throw new Error("Paid image limit reached.");
      const job = await reserveFalJob({
        customerId: campaign.customerId, campaignId: campaign.id, modelId: quote.model, kind: "image", prompt,
        costUsd: quote.usd, settings: { provider: quote.provider, imageMode: textMode ? "text" : "reference", assetIds, ...(assetIds.length === 1 ? { assetId: assetIds[0] } : {}), format, artStyle, brandFont, estimatedUsd: quote.usd, chargeUncertain: true },
      });
      if (!job) throw new Error("Testing budget reached.");
      jobId = job.id;
      providerStarted = true;
      const receipt: Parameters<typeof generateSunburstImage>[0]["receipt"] = async (receipt) => {
        providerStatus = receipt.status;
        // Never debit the customer above the authorized price. Retain the
        // receipt and freeze further purchases on unexpected provider pricing.
        if (receipt.calculatedUsd !== null && receipt.calculatedUsd > quote.usd) {
          await sql("update media_spending_policy set ceiling=0 where id=1");
        }
        await sql(
          `update fal_generations set request_id = $2, settings = settings || $3::jsonb,
             cost_usd = least(cost_usd,coalesce($4::numeric, cost_usd)), updated_at = now() where id = $1`,
          [job.id, receipt.requestId, JSON.stringify(receipt), receipt.calculatedUsd],
        );
      };
      scene = textMode
        ? await generateSunburstImage({ prompt, format, key: key!, receipt })
        : await editReferenceImage({ quote, ...reference, additionalPhotos, prompt, format, key: key!, download: downloadFalFile, receipt });
      const sceneMime = sniff(scene);
      if (!sceneMime?.startsWith("image/")) throw new Error("The provider did not return a valid image.");
      const stored = await saveGenerated({ customerId: campaign.customerId, buffer: scene, mimeType: sceneMime });
      await sql(
        `update fal_generations set status = 'completed', settings = settings || $2::jsonb, updated_at = now() where id = $1`,
        [job.id, JSON.stringify({ rawStorageKey: stored.storageKey, chargeUncertain: false })],
      );
      rawSaved = true;
    }
    await checkScene(scene);
    const styles = { ...direction.styles };

    const typography: ReferenceTypography = {};
    if (request.action === "render") {
      for (const role of ["headline", "support", "cta"] as const) {
        typography[role] = { ...currentText?.typography?.[role], ...request.typography?.[role] };
        styles[role] = { ...styles[role], ...typography[role] };
      }
    }
    if (brandFont !== "auto") {
      styles.headline = { ...styles.headline, family: brandFont };
      typography.headline = { ...typography.headline, family: brandFont };
    }
    const brandColor = business.brandColors.primary || business.brandColors.accent || "";
    const rendered = await renderSceneTypography({
      backing: backdrop === "brand" ? (/^#[a-f0-9]{6}$/i.test(brandColor) ? brandColor : "#162030")
        : backdrop === "dark" ? "#15171a" : backdrop === "light" ? "#f6f4ef" : undefined,
      scene, brandName: business.name, logo: !textMode || norm(brief.subject!.name) === norm(business.name) ? brand.logo : null,
      subjectName: brief.subject?.name || campaign.productName || undefined, reference: !textMode, styles,
      spec: {
        format, headline: elements.headline ? copy.headline : "",
        supportingCopy: elements.support ? copy.supportingCopy || "" : "", cta: elements.cta ? copy.cta : "",
        layout: [],
      },
    });
    const note = textMode ? "Ad preview saved for approval. Text placement and contrast checks passed."
      : "Reference preview saved for separate product fidelity review. Text placement and contrast checks passed.";
    await storeCreative({
      campaign, media: { buffer: rendered.buffer, mimeType: "image/jpeg", provider: textMode ? TEXT_PREVIEW_PROVIDER : REFERENCE_PREVIEW_PROVIDER, kind: "image" },
      prompt, note, filename: `${campaign.productName || "ad"}-preview.jpg`,
    });
    await finish(campaign, "review_required", note, { headline: copy.headline, supportingCopy: copy.supportingCopy || "", elements, look: direction.look, typography, artStyle, frame, brandFont, backdrop });
    if (request.action === "generate") {
      await sql(
        `update campaigns set marketing_plan = coalesce(marketing_plan, '{}'::jsonb) || jsonb_build_object(
           'campaignPreferences', coalesce(marketing_plan->'campaignPreferences', '{}'::jsonb) || '{"pendingVisualRevision":false}'::jsonb
         ) where id = $1 and customer_id = $2`,
        [campaign.id, campaign.customerId],
      );
    }
    return { status: "review_required", note };
  } catch (error) {
    const message = publicFalError(error, "Reference preview failed.");
    const rejected = !providerStarted || (providerStatus !== null && [400, 401, 403, 404, 413, 422, 429].includes(providerStatus));
    if (jobId && !rawSaved) {
      await sql(
        `update fal_generations set status = 'failed', error = $2,
           cost_usd = case when $3 then 0 else cost_usd end,
           settings = settings || jsonb_build_object('chargeUncertain', not $3::boolean), updated_at = now() where id = $1`,
        [jobId, message, rejected],
      );
    }
    if (claimed && rejected) await releasePaidSlot(campaign, "image");
    const status = rawSaved ? "review_required" : "failed";
    const note = rawSaved ? `${message} The raw image is saved for layout revision.` : message;
    await finish(campaign, status, note);
    return { status, note };
  }
}

async function claimPaidSlot(
  campaign: Campaign,
  kind: "image" | "video",
  limit: number,
): Promise<boolean> {
  const column = kind === "image" ? "paid_image_count" : "paid_video_count";
  const rows = await sql<{ id: string }>(
    `update campaigns
     set ${column} = ${column} + 1, updated_at = now()
     where id = $1 and customer_id = $2 and ${column} < $3
     returning id`,
    [campaign.id, campaign.customerId, limit],
  );
  return rows.length > 0;
}

async function releasePaidSlot(campaign: Campaign, kind: "image" | "video") {
  const column = kind === "image" ? "paid_image_count" : "paid_video_count";
  await sql(
    `update campaigns
     set ${column} = greatest(${column} - 1, 0), updated_at = now()
     where id = $1 and customer_id = $2`,
    [campaign.id, campaign.customerId],
  );
}

async function generateReferenceAd(input: {
  campaign: Campaign;
  business: Business;
  wantsVideo: boolean;
  brand: BrandMedia;
}): Promise<{ status: GenerationStatus; note: string }> {
  const copy = selectedCopy(input.campaign, input.business);
  const photo = input.brand.product;
  if (!photo) throw new Error("The product photograph disappeared.");
  const layout = {
    logo: input.brand.logo,
    businessName: input.business.name,
    accentColor: input.business.brandColors.accent || input.business.brandColors.primary,
    ...copy,
  };
  const notes: string[] = [];
  if (campaignWantsStill(input.campaign)) {
    const still = await composeProductPhotoAd({ photo, ...layout });
    const note = "Finished still using your selected product photograph.";
    await storeCreative({
      campaign: input.campaign,
      media: { buffer: still, mimeType: "image/jpeg", provider: "customer-photo", kind: "image" },
      prompt: "Customer product photograph with the marketing layout.",
      filename: `${input.campaign.productName || "ad"}.jpg`,
      note,
    });
    notes.push(note);
  }
  if (input.wantsVideo) {
    if (!(await videoLimit("video:basic:"+input.campaign.customerId,5,3600000)).ok) {
      const note="Hourly video limit reached.";
      await finish(input.campaign,"failed",note);
      return {status:"failed",note};
    }
    const video = await composeVideoAd({ footage: photo, ...layout });
    await storeCreative({
      campaign: input.campaign,
      media: { buffer: video, mimeType: "video/mp4", provider: "customer-photo", kind: "video" },
      prompt: "Edited advertisement from the customer photograph.",
      filename: `${input.campaign.productName || "ad"}.mp4`,
      note: "Edited advertisement from your photograph: title, offer, and call to action. No fal video charge.",
    });
    notes.push("Edited video from your photograph. No fal video charge.");
  }
  const note = notes.join(" ");
  await finish(input.campaign, "ready", note);
  return { status: "ready", note };
}

async function runFlaggedCreative(input: {
  campaign: Campaign;
  business: Business;
  brand: BrandMedia;
}): Promise<Awaited<ReturnType<typeof runCreativeProduction>>> {
  const brief = briefFromCampaign(input.campaign);
  const ids = [...new Set([...(brief.productAssetIds ?? []), input.campaign.productPhotoAssetId].filter((id): id is string => Boolean(id)))];
  const products = ids.length
    ? await loadOwnedImages(input.campaign.customerId, input.campaign.businessId, ids, "product_photo")
    : [];
  const directorMode = creativeDirectorMode();
  const apiKey = process.env.OPENAI_API_KEY?.trim() || "";
  const modelName = process.env.OPENAI_CREATIVE_MODEL?.trim() || process.env.OPENAI_MODEL?.trim() || DEFAULT_CREATIVE_TEXT_MODEL;
  const evidence = [
    input.campaign.offer ?? "",
    input.campaign.productName ?? "",
    input.business.name,
    brief.verifiedOffer ?? "",
    ...(input.campaign.marketingPlan?.verifiedFacts ?? []).map((fact) => `${fact.fact} ${fact.source}`),
  ].join("\n");
  return runCreativeProduction({
    brief,
    evidence,
    businessName: input.business.name,
    productName: input.campaign.productName || input.business.name,
    contactLine: input.campaign.marketingPlan?.adContact?.line,
    tier: creativeTier(),
    products,
    productDataUris: products.map((buffer) => `data:${sniff(buffer) ?? "image/jpeg"};base64,${buffer.toString("base64")}`),
    logo: input.brand.logo,
    accent: input.business.brandColors.accent || input.business.brandColors.primary || "#e6c27a",
    authorizedUsd: input.campaign.mediaQuote.still.usd,
    retries: 0,
    directorMode,
    model: directorMode === "model" ? createOpenAiDirector({ apiKey, model: modelName }) : undefined,
    visualReviewer: visualReviewEnabled() && apiKey ? createOpenAiVisualReviewer({ apiKey, model: modelName }) : undefined,
    logoDataUri: input.brand.logo ? `data:${sniff(input.brand.logo) ?? "image/png"};base64,${input.brand.logo.toString("base64")}` : null,
    scene: (call) => generateCreativeScene(call, input.campaign.customerId, input.campaign.id),
  });
}

async function generatePaid(input: {
  campaign: Campaign;
  business: Business;
  prompt: string;
  videoPrompt: string;
  wantsVideo: boolean;
  keyReady: boolean;
  brand: BrandMedia;
  regenerateStill: boolean;
}): Promise<{ status: GenerationStatus; note: string }> {
  const { campaign, prompt, videoPrompt, wantsVideo, keyReady } = input;
  const quote = campaign.mediaQuote;
  const wantsStill = campaignWantsStill(campaign);
  if (!keyReady) {
    const parts = [
      wantsStill && quote.chargesStill ? `${quote.still.label} ${formatUsd(quote.still.usd)}` : "",
      quote.video ? `Kling ${formatUsd(quote.video.usd)}` : "",
    ].filter(Boolean);
    const note = `Waiting for FAL_KEY. Estimated ${formatUsd(quote.totalUsd)}${parts.length ? ` (${parts.join(", ")})` : ""}. No paid still or video was generated.`;
    await finish(campaign, "not_started", note);
    return { status: "not_started", note };
  }

  const notes: string[] = [];
  const alreadyHasStill = (campaign.paidImageCount ?? 0) > 0;

  if (!wantsStill && input.regenerateStill) {
    const note = "This brief is a video. A replacement image was not generated.";
    await finish(campaign, "ready", note);
    return { status: "ready", note };
  }

  if (wantsStill && alreadyHasStill && !input.regenerateStill) {
    notes.push("The existing still is saved. Use the reference preview tools to revise typography on newly edited product images.");
  }

  if (wantsStill && (!alreadyHasStill || input.regenerateStill)) {
    if (creativeEngineEnabled()) {
      const claimedCreative = await claimPaidSlot(campaign, "image", PAID_IMAGE_LIMIT);
      if (!claimedCreative) {
        const note = `Paid still limit reached (${PAID_IMAGE_LIMIT} per campaign). No extra image was requested.`;
        await finish(campaign, "failed", note);
        return { status: "failed", note };
      }
      try {
        const creative = await runFlaggedCreative(input);
        if (creative.requests.length === 0) {
          await releasePaidSlot(campaign, "image");
          await finish(campaign, creative.status, creative.note);
          return { status: creative.status, note: creative.note };
        }
        if (creative.status !== "ready" || !creative.buffer) {
          await finish(campaign, creative.status, creative.note);
          return { status: creative.status, note: creative.note };
        }
        await storeCreative({
          campaign,
          media: { buffer: creative.buffer, mimeType: "image/jpeg", provider: "fal", kind: "image" },
          prompt: creative.spec?.generationPrompt ?? prompt,
          filename: `${campaign.productName || "ad"}.jpg`,
          note: creative.note,
        });
        notes.push(creative.note);
      } catch (error) {
        await releasePaidSlot(campaign, "image");
        throw error;
      }
    } else {
      const note = "Commercial stills require a selected product photograph or an enabled creative engine.";
      if (input.regenerateStill || !wantsVideo) {
        await finish(campaign, "not_started", note);
        return { status: "not_started", note };
      }
      notes.push(note);
    }
  }

  if (input.regenerateStill) {
    const note = `${notes.join(" ")} Existing videos were not changed.`.trim();
    await finish(campaign, "ready", note);
    return { status: "ready", note };
  }

  if (wantsVideo && campaign.creatives.some((item) => item.kind === "video")) {
    const source = await readSource(campaign, "video");
    if (source) {
      const edited = await composeVideoAd({ footage: source, logo: input.brand.logo, businessName: input.business.name, accentColor: input.business.brandColors.accent || input.business.brandColors.primary, ...selectedCopy(campaign, input.business) });
      await storeCreative({ campaign, media: { buffer: edited, mimeType: "video/mp4", provider: "fal", kind: "video" }, prompt: videoPrompt, filename: `${campaign.productName || "ad"}.mp4`, note: "Updated ad using the existing video. No new video was charged." });
      notes.push("Updated the video using the existing clip. No new video was charged.");
    } else {
      notes.push("The original video for this older ad was not retained, so it cannot be refreshed without a new generation.");
    }
  }
  if (!wantsVideo || campaign.creatives.some((item) => item.kind === "video")) {
    const note = campaign.creatives.some((item) => item.kind === "video")
      ? `${notes.join(" ")} The video is already in AdPilot. No new fal video was requested.`.trim()
      : notes.join(" ");
    await finish(campaign, "ready", note);
    return { status: "ready", note };
  }
  const claimedVideo = await claimPaidSlot(campaign, "video", PAID_VIDEO_LIMIT);
  if (!claimedVideo) {
    const note = `${notes.join(" ")} Paid video limit reached (${PAID_VIDEO_LIMIT} per campaign). No Kling call was made.`.trim();
    const status = notes.length > 0 || alreadyHasStill ? "ready" : "failed";
    await finish(campaign, status, note);
    return { status, note };
  }

  let video: GeneratedMedia;
  try {
    video = await falGenerateVideo(videoPrompt, campaign.customerId, campaign.id, { aspectRatio: "9:16" });
  } catch (error) {
    await releasePaidSlot(campaign, "video");
    const reason = publicFalError(error, "The video service did not return a file.");
    const note = `${notes.join(" ")} The video was not created, so the video price was not charged. ${reason}`.trim();
    await finish(campaign, notes.length > 0 || alreadyHasStill ? "ready" : "failed", note);
    return { status: notes.length > 0 || alreadyHasStill ? "ready" : "failed", note };
  }
  if (!("kind" in video) || video.kind !== "video" || video.mimeType !== "video/mp4") {
    await releasePaidSlot(campaign, "video");
    const note = `${notes.join(" ")} The video file was not a moving mp4, so it was not saved and the video price was not charged.`.trim();
    const status = notes.length > 0 || alreadyHasStill ? "ready" : "failed";
    await finish(campaign, status, note);
    return { status, note };
  }
  let edited: Buffer;
  try {
    await saveSource(campaign, "video", video.buffer, video.mimeType);
    const copy = selectedCopy(campaign, input.business);
    edited = await composeVideoAd({
      footage: video.buffer,
      logo: input.brand.logo,
      businessName: input.business.name,
      accentColor: input.business.brandColors.accent || input.business.brandColors.primary,
      ...copy,
    });
  } catch (error) {
    await releasePaidSlot(campaign, "video");
    const reason = publicFalError(error, "The advertisement edit failed.");
    const note = `${notes.join(" ")} Kling created the clip. AdPilot could not finish the title and call-to-action edit. Try again to edit the saved clip. ${reason}`.trim();
    const status = notes.length > 0 || alreadyHasStill ? "ready" : "failed";
    await finish(campaign, status, note);
    return { status, note };
  }
  await storeCreative({
    campaign,
    media: { buffer: edited, mimeType: "video/mp4", provider: "fal", kind: "video" },
    prompt: videoPrompt,
    filename: `${campaign.productName || "ad"}.mp4`,
    note: `Finished Reel. Motion: Kling 2.5 Turbo Pro, 5s, 9:16 (${quote.video ? formatUsd(quote.video.usd) : ""}). AdPilot added the headline and call to action over the footage.`,
  });
  notes.push(`Finished video: Kling motion plus title, offer, and call to action (${quote.video ? formatUsd(quote.video.usd) : ""}).`);
  const note = notes.join(" ");
  await finish(campaign, "ready", note);
  return { status: "ready", note };
}

export { parseJson };
