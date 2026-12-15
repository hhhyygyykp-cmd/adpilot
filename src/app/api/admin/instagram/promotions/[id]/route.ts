import { requireAdmin } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { approveOfficialPromotion, cancelOfficialPromotion } from "@/lib/instagram/admin-promotions";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const body = await readJson<{ action?: string }>(request);
  const action = body?.action;
  const result = action === "approve"
    ? await approveOfficialPromotion({ adminCustomerId: auth.customer.id, promotionId: id })
    : action === "cancel"
      ? await cancelOfficialPromotion({ adminCustomerId: auth.customer.id, promotionId: id })
      : { error: "Unknown action", status: 400 };
  if ("error" in result) return errorJson(result.error, result.status);
  return json({ promotion: result });
}
