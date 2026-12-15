import { requireCustomer } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { errorJson, json, readJson } from "@/lib/http";
import { PAID_GENERATION_APPROVAL_REQUIRED } from "@/lib/paid-generation";
import { getBusiness } from "@/lib/queries/businesses";
import { getCampaign } from "@/lib/queries/campaigns";
import type { ReferencePreviewRequest } from "@/lib/types";
import { generateCampaignMedia, generateReferencePreview } from "@/lib/queries/creatives";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const campaign = await getCampaign(auth.customer.id, id);
  if (!campaign) return errorJson("Campaign not found", 404);
  if (campaign.status !== "confirmed") {
    return errorJson("Confirm the brief and concept before generating", 409);
  }
  const business = await getBusiness(auth.customer.id, campaign.businessId);
  if (!business) return errorJson("Business not found", 404);
  const body = await readJson<{ authorizePaid?: boolean; video?: boolean; regenerateStill?: boolean; maximumCost?: number; referencePreview?: ReferencePreviewRequest }>(request);
  const authorizePaid = body?.authorizePaid === true;
  const reference = body?.referencePreview;
  const testMode = process.env.ADPILOT_LOCAL_TEST_MODE;
  if (testMode === "full-live" && body?.video === true) {
    return errorJson("Video generation is disabled in full live testing.", 403);
  }
  if (["workflow", "image", "full-live"].includes(testMode ?? "") && !reference) {
    return errorJson("Only the Assistant image workflow is enabled in this test.", 403);
  }
  if (reference) {
    if (reference.action !== "generate" && reference.action !== "render") return errorJson("Invalid reference preview action", 400);
    if (reference.action === "generate" && !authorizePaid) return errorJson("Confirm the image quote", 409);
    if (reference.action === "generate" && !auth.customer.paidGenerationApproved) {
      return errorJson(PAID_GENERATION_APPROVAL_REQUIRED, 403);
    }
    const result = await generateReferencePreview({ campaign, business, request: reference });
    const updated = await getCampaign(auth.customer.id, id);
    await audit({
      actorCustomerId: auth.customer.id, action: "campaign.generate", entityType: "campaign", entityId: id,
      metadata: { status: result.status, authorizePaid: reference.action === "generate", referencePreview: reference.action },
    });
    return json({ campaign: updated, generation: result });
  }
  if ((campaign.referenceAssetIds?.length ?? 0) > 1) {
    return errorJson("Use the product reference edit quote for an ad with multiple photos.", 409);
  }
  if (authorizePaid && campaign.creativeSource !== "photo" && !auth.customer.paidGenerationApproved) {
    return errorJson(PAID_GENERATION_APPROVAL_REQUIRED, 403);
  }
  const regenerateStill = Boolean(body?.regenerateStill);
  const currentQuote = regenerateStill ? campaign.mediaQuote.still.usd : campaign.mediaQuote.totalUsd;
  if (body?.maximumCost !== undefined &&
      (!authorizePaid || !Number.isFinite(body.maximumCost) || body.maximumCost < 0 || body.maximumCost !== currentQuote)) {
    return errorJson("The quote changed. Review the current generation cost.", 409);
  }
  if (regenerateStill && (!authorizePaid || campaign.creativeSource !== "generated")) {
    return errorJson("A new generated image requires explicit authorization for this campaign.", 400);
  }
  const result = await generateCampaignMedia({
    campaign,
    business,
    authorizePaid,
    wantVideo: Boolean(body?.video) || campaign.mediaQuote.wantsVideo,
    regenerateStill,
  });
  const updated = await getCampaign(auth.customer.id, id);
  await audit({
    actorCustomerId: auth.customer.id,
    action: "campaign.generate",
    entityType: "campaign",
    entityId: id,
    metadata: {
      status: result.status,
      note: result.note,
      authorizePaid,
      provider: authorizePaid ? "fal" : "local",
    },
  });
  return json({ campaign: updated, generation: result });
}
