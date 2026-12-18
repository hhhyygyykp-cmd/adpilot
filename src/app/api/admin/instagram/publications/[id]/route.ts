import { requireAdmin } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import {
  approveScheduledPublication,
  authorizePublication,
  declinePublication,
  updatePublicationCaption,
  getPublicationRow,
  mapPublication,
  refreshPublicationInsights,
  revokeAuthorization,
} from "@/lib/instagram/publications";
import { localInstagramPublishBlocked } from "@/lib/instagram/distribution";
import { publishAuthorizedAd } from "@/lib/instagram/publish";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const internalReviewActions = new Set(["authorize", "revoke", "caption", "approve_schedule", "decline"]);

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const row = await getPublicationRow(id);
  if (!row) return errorJson("Publication not found", 404);
  return json({ publication: mapPublication(row) });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const body = await readJson<{ action?: string; caption?: string }>(request);
  const action = body?.action;
  // Reject combined approval + publication before it can change the review record.
  const manualPublish = action === "publish" && process.env.ADPILOT_META_PUBLISH_APPROVAL === "1";
  if (process.env.ADPILOT_OPENAI_ONLY === "1" && !manualPublish && !internalReviewActions.has(action ?? "")) {
    return errorJson("Instagram is disabled. You can review ads internally. Nothing was posted.", 503);
  }
  if (body?.caption !== undefined && typeof body.caption !== "string") return errorJson("Invalid caption", 400);
  if (action === "authorize") {
    const result = await authorizePublication({
      adminCustomerId: auth.customer.id,
      publicationId: id,
      caption: body?.caption,
    });
    if ("error" in result) return errorJson(result.error, result.status);
    return json({ publication: result });
  }
  if (action === "revoke") {
    const result = await revokeAuthorization({
      adminCustomerId: auth.customer.id,
      publicationId: id,
    });
    if ("error" in result) return errorJson(result.error, result.status);
    return json({ publication: result });
  }
  if (action === "caption") {
    const result = await updatePublicationCaption({
      adminCustomerId: auth.customer.id,
      publicationId: id,
      caption: body?.caption ?? "",
    });
    if ("error" in result) return errorJson(result.error, result.status);
    return json({ publication: result });
  }
  if (action === "approve_schedule") {
    const result = await approveScheduledPublication({
      adminCustomerId: auth.customer.id,
      publicationId: id,
    });
    if ("error" in result) return errorJson(result.error, result.status);
    return json({ publication: result });
  }
  if (action === "decline") {
    const result = await declinePublication({
      adminCustomerId: auth.customer.id,
      publicationId: id,
    });
    if ("error" in result) return errorJson(result.error, result.status);
    return json({ publication: result });
  }
  if (action === "insights") {
    const row = await getPublicationRow(id);
    if (!row) return errorJson("Publication not found", 404);
    const result = await refreshPublicationInsights(mapPublication(row));
    if (!result) return errorJson("Publication not found", 404);
    return json({ publication: result });
  }
  if (action === "publish" || action === "approve_and_publish") {
    if (localInstagramPublishBlocked()) {
      return errorJson("Live Instagram dispatch is disabled in local testing. Nothing was posted.", 409);
    }
    const limited = await rateLimit(clientKey(request, `ig-publish:${auth.customer.id}`), 20, 60 * 60 * 1000);
    if (!limited.ok) return errorJson("Too many publish attempts. Try again shortly.", 429);
    if (action === "approve_and_publish") {
      const approved = await authorizePublication({
        adminCustomerId: auth.customer.id,
        publicationId: id,
        caption: body?.caption,
      });
      if ("error" in approved) return errorJson(approved.error, approved.status);
    }
    const result = await publishAuthorizedAd({
      request,
      caption: body?.caption,
      adminCustomerId: auth.customer.id,
      publicationId: id,
    });
    if ("error" in result) return errorJson(result.error, result.status);
    return json({ publication: result });
  }
  return errorJson("Unknown action", 400);
}
