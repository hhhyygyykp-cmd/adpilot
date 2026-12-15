import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { getBusiness } from "@/lib/queries/businesses";
import { getCampaign } from "@/lib/queries/campaigns";
import { confirmOfficialPost, confirmOfficialPromotion, prepareOfficialPost } from "@/lib/instagram/distribution";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const campaign = await getCampaign(auth.customer.id, id);
  if (!campaign) return errorJson("Campaign not found", 404);
  const business = await getBusiness(auth.customer.id, campaign.businessId);
  if (!business) return errorJson("Business not found", 404);
  const body = await readJson<{
    action?: string;
    creativeId?: string;
    caption?: string;
    scheduledFor?: string;
    timeZone?: string;
    objective?: string;
    geo?: string;
    durationDays?: number;
    budgetAmount?: number;
    budgetMode?: "daily" | "lifetime";
    confirm?: boolean;
  }>(request);
  const creative = campaign.creatives.find((item) => item.id === body?.creativeId);
  if (!creative) return errorJson("Choose one approved advertisement.", 404);
  const action = body?.action;
  if (action !== "publish" && action !== "schedule" && action !== "promote") return errorJson("Unknown action", 400);
  const prepared = await prepareOfficialPost({
    customerId: auth.customer.id,
    campaign,
    business,
    creative,
    action,
    caption: body?.caption,
    scheduledFor: body?.scheduledFor,
    timeZone: body?.timeZone,
    objective: body?.objective,
    geo: body?.geo,
    durationDays: body?.durationDays,
    budgetAmount: body?.budgetAmount,
    budgetMode: body?.budgetMode,
  });
  if ("error" in prepared) return errorJson(prepared.error, prepared.status);
  if (!body?.confirm) {
    const preview = await getCampaign(auth.customer.id, id);
    return json({ campaign: preview, distribution: prepared });
  }
  const saved = action === "promote"
    ? await confirmOfficialPromotion({ customerId: auth.customer.id, campaign, creative, card: prepared })
    : await confirmOfficialPost({
      customerId: auth.customer.id, campaign, business, creative, caption: prepared.caption,
      scheduledFor: prepared.scheduledFor, timeZone: prepared.timeZone,
    });
  if ("error" in saved) return errorJson(saved.error, saved.status);
  const updated = await getCampaign(auth.customer.id, id);
  return json({ campaign: updated, distribution: saved });
}
