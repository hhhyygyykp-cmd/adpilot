import { reportConversationTurn } from "@/lib/agent/conversation-turn";
import { ChatWaitError, chatWaitResponse } from "@/lib/agent/chat-wait";
import { requireCustomer } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { publicDatabaseError } from "@/lib/db-recovery";
import { errorJson, json, readJson } from "@/lib/http";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { ensurePersonalWorkspace, findPersonalWorkspace, getActiveBusiness, getBusiness } from "@/lib/queries/businesses";
import { isProductPhoto } from "@/lib/media/brand-assets";
import { listCampaigns, startCampaign } from "@/lib/queries/campaigns";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  try {
    return json({ campaigns: await listCampaigns(auth.customer.id) });
  } catch (error) {
    const failure = publicDatabaseError(error);
    console.error("database_query_failed", failure.code || "unknown");
    return errorJson(failure.message, failure.status);
  }
}

export async function POST(request: Request) {
  return reportConversationTurn("campaign_start", async (turn) => {
    const auth = await requireCustomer(request);
    if ("error" in auth && auth.error) return auth.error;
    turn.language = auth.customer.preferredLanguage;
    const limited = await rateLimit(clientKey(request, `campaigns:${auth.customer.id}`), 30, 60 * 60 * 1000);
    if (!limited.ok) return chatWaitResponse(new ChatWaitError(limited.retryAfterSec), auth.customer.preferredLanguage);
    const body = await readJson<{ prompt?: string; businessId?: string; productPhotoAssetId?: string }>(request);
    const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
    if (prompt.length < 3) return errorJson("Tell us what you would like to advertise");
    if (body?.businessId !== undefined && body.businessId !== null && typeof body.businessId !== "string") {
      return errorJson("Invalid business", 400);
    }
    const requestedBusinessId = typeof body?.businessId === "string" ? body.businessId.trim() : "";
    let business;
    if (auth.customer.accountType === "individual") {
      if (requestedBusinessId) {
        const workspace = await findPersonalWorkspace(auth.customer.id);
        if (!workspace || workspace.id !== requestedBusinessId) {
          return errorJson("This account uses its personal workspace", 409);
        }
        business = workspace;
      } else {
        business = await ensurePersonalWorkspace(auth.customer);
      }
    } else {
      business = requestedBusinessId
        ? await getBusiness(auth.customer.id, requestedBusinessId)
        : await getActiveBusiness(auth.customer.id);
      if (!business || (!business.name.trim() && !business.personalWorkspace)) {
        return errorJson("Add a business profile first", 409);
      }
    }
    if (body?.productPhotoAssetId !== undefined && typeof body.productPhotoAssetId !== "string") return errorJson("Invalid product photo", 400);
    const productPhotoAssetId = body?.productPhotoAssetId?.trim() || null;
    if (productPhotoAssetId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productPhotoAssetId)) return errorJson("Invalid product photo", 400);
      if (!(await isProductPhoto(auth.customer.id, business.id, productPhotoAssetId))) return errorJson("Selected product photo not found", 404);
    } else if (/Creative: use the customer's uploaded product photo/i.test(prompt)) {
      return errorJson("Select and upload a product photo for this ad. Update the app if necessary.", 400);
    }
    const campaign = await startCampaign({
      customerId: auth.customer.id,
      business,
      prompt,
      language: auth.customer.preferredLanguage,
      reportTurn: turn.report,
      productPhotoAssetId,
    });
    await audit({
      actorCustomerId: auth.customer.id,
      action: "campaign.start",
      entityType: "campaign",
      entityId: campaign.id,
    });
    return json({ campaign }, 201);
  });
}
