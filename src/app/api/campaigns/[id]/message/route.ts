import { reportConversationTurn } from "@/lib/agent/conversation-turn";
import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { getBusiness } from "@/lib/queries/businesses";
import { continueCampaign, getCampaign } from "@/lib/queries/campaigns";
import { isProductPhoto } from "@/lib/media/brand-assets";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return reportConversationTurn("campaign", async (turn) => {
    const auth = await requireCustomer(request);
    if ("error" in auth && auth.error) return auth.error;
    turn.language = auth.customer.preferredLanguage;
    const { id } = await ctx.params;
    const campaign = await getCampaign(auth.customer.id, id);
    if (!campaign) return errorJson("Campaign not found", 404);
    const business = await getBusiness(auth.customer.id, campaign.businessId);
    if (!business) return errorJson("Business not found", 404);
    const body = await readJson<{ text?: string; skip?: boolean; skipRemaining?: boolean; productPhotoAssetId?: string }>(request);
    if (body?.text !== undefined && typeof body.text !== "string") return errorJson("Invalid message", 400);
    const photoId = body?.productPhotoAssetId;
    if (photoId !== undefined) {
      if (typeof photoId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(photoId)) {
        return errorJson("Invalid product photo", 400);
      }
      if (!(await isProductPhoto(auth.customer.id, business.id, photoId))) return errorJson("Selected product photo not found", 404);
    }
    const updated = await continueCampaign({
      campaign,
      business,
      text: body?.text ?? "",
      selectedPhotoAssetId: photoId,
      skip: Boolean(body?.skip),
      skipRemaining: Boolean(body?.skipRemaining),
      language: auth.customer.preferredLanguage,
      reportTurn: turn.report,
    });
    return json({ campaign: updated });
  });
}
