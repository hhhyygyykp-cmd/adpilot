import { requireCustomer } from "@/lib/auth";
import { REFERENCE_PREVIEW_PROVIDER, TEXT_PREVIEW_PROVIDER } from "@/lib/creative/reference-image";
import { sql } from "@/lib/db";
import { errorJson, json, readJson } from "@/lib/http";
import { getCampaign } from "@/lib/queries/campaigns";
import { getOwnedCreative } from "@/lib/queries/creatives";
import { loadOwnedImages } from "@/lib/media/brand-assets";
import { readUpload, sniffImageMime } from "@/lib/storage";
import { isUuid } from "@/lib/queries/catalog-validation";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const { creativeId, action = "review" } = (await readJson<{ creativeId?: string; action?: string }>(request)) ?? {};
  if (!isUuid(id) || typeof creativeId !== "string" || !isUuid(creativeId)) return errorJson("Invalid preview", 400);
  if (action !== "review" && action !== "approve") return errorJson("Invalid review action", 400);
  const owner = auth.customer.id;
  const [campaign, preview] = await Promise.all([getCampaign(owner, id), getOwnedCreative(owner, creativeId)]);
  const refs = campaign?.referenceAssetIds ?? [];
  const unavailable = () => errorJson("Ad preview not found or not ready for approval", 404);
  const textPreview = preview?.provider === TEXT_PREVIEW_PROVIDER;
  if (!campaign || campaign.status !== "confirmed" || !preview || preview.campaign_id !== id ||
      (textPreview ? refs.length > 0 || action !== "approve" : preview.provider !== REFERENCE_PREVIEW_PROVIDER || !refs.length)) return unavailable();
  try {
    const [image] = await Promise.all([
      readUpload(preview.storage_key), textPreview ? [] : loadOwnedImages(owner, campaign.businessId, refs, "product_photo"),
    ]);
    if (!sniffImageMime(image)) return unavailable();
  } catch { return unavailable(); }
  const [approved] = await sql(
    `update campaign_creatives cc set fidelity_reviewed_at = case when $5 = 'review' then coalesce(fidelity_reviewed_at, now()) else fidelity_reviewed_at end,
        preview_approved_at = case when $5 = 'approve' then coalesce(preview_approved_at, now()) else preview_approved_at end
     from campaigns c
     where cc.id = $1 and cc.customer_id = $2 and cc.campaign_id = $3 and cc.provider = $4
       and c.id = cc.campaign_id and c.customer_id = cc.customer_id and c.status = 'confirmed'
       and ($5 = 'review' or cc.fidelity_reviewed_at is not null or $6::boolean)
     returning cc.id`,
    [creativeId, owner, id, preview.provider, action, textPreview],
  );
  return approved ? json({ campaign: await getCampaign(owner, id) }) : errorJson("Reviewed reference preview not found", 404);
}
