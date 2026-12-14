import { reportConversationTurn } from "@/lib/agent/conversation-turn";
import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { readCatalog } from "@/lib/queries/catalog";
import { isUuid } from "@/lib/queries/catalog-validation";
import { sql } from "@/lib/db";
import { isProductPhoto } from "@/lib/media/brand-assets";
import { continueBusinessOnboarding, getBusiness, replyAsBusinessAgent } from "@/lib/queries/businesses";

import { readAssistantConversation, releaseAssistantTurn, saveAssistantTurn, startAssistantTurn } from "@/lib/queries/conversations";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return reportConversationTurn("business", async (turn) => {
    const auth = await requireCustomer(request);
    if ("error" in auth && auth.error) return auth.error;
    turn.language = auth.customer.preferredLanguage;
    const { id } = await ctx.params;
    if (!isUuid(id)) return errorJson("Business not found", 404);
    const business = await getBusiness(auth.customer.id, id);
    if (!business) return errorJson("Business not found", 404);
    const body = await readJson<{ text?: string; skip?: boolean; skipRemaining?: boolean; productId?: string; productPhotoAssetId?: string; campaignId?: string; conversationId?: string }>(
      request,
    );
    if (!body || typeof body !== "object" || Array.isArray(body)) return errorJson("Invalid conversation request");
    if (body.text !== undefined && typeof body.text !== "string") return errorJson("Invalid message", 400);
    const conversationId = body?.conversationId;
    if (conversationId !== undefined && (typeof conversationId !== "string" || !isUuid(conversationId) ||
        body?.campaignId !== undefined || body?.skip || body?.skipRemaining)) return errorJson("Invalid conversation request");
    let text = body?.text?.trim() ?? "";
    const ar = auth.customer.preferredLanguage === "ar";
    const photo = body?.productPhotoAssetId;
    if (body?.campaignId !== undefined) {
      if (typeof body.campaignId !== "string" || !isUuid(body.campaignId) ||
          photo || text || body.productId || body.skip || body.skipRemaining) {
        return errorJson("Choose one saved campaign", 400);
      }
      const [matched] = await sql(
        `update businesses b set onboarding_state = jsonb_set(b.onboarding_state, '{marketingDraftId}', to_jsonb(c.id::text)),
           updated_at = now()
         from campaigns c where b.id = $1 and b.customer_id = $2 and c.business_id = b.id
           and c.customer_id = b.customer_id and c.id = $3
         returning b.id`, [id, auth.customer.id, body.campaignId]);
      turn.report("local_action", "open_saved_campaign");
      return matched ? json({ business: await getBusiness(auth.customer.id, id) }) : errorJson("Campaign not found", 404);
    }
    if (photo !== undefined && (typeof photo !== "string" || !isUuid(photo) || !(await isProductPhoto(auth.customer.id, id, photo)))) {
      return errorJson("Selected product photo not found", 404);
    }
    if (body?.productId !== undefined) {
      if (typeof body.productId !== "string" || !isUuid(body.productId) || photo || text || body.skip || body.skipRemaining) {
        return errorJson("Choose one catalog product", 400);
      }
      const catalog = await readCatalog(auth.customer.id, id);
      const product = catalog?.products.find(({ id }) => id === body.productId);
      if (!product) return errorJson("Catalog product not found", 404);
      text = ar ? `استخدم ${product.name} كمنتج الحملة.` : `Use ${product.name} as the campaign product.`;
    }
    if (photo && !text) text = ar ? "استخدم هذه الصورة للمنتج." : "Use this photo as the product reference.";
    if (conversationId) {
      if (!text || text.length > 4000) return errorJson(ar ? "اكتب رسالة قصيرة للمتابعة." : "Enter a message up to 4,000 characters.");
      const lease = await startAssistantTurn(business, conversationId);
      if (!lease) {
        const existing = await readAssistantConversation(business, conversationId);
        return existing
          ? errorJson(ar ? "افتح المحادثة أو انتظر الرد الحالي." : "Restore the conversation or wait for the current reply.", 409)
          : errorJson("Conversation not found", 404);
      }
      try {
        const { conversation, token } = lease;
        const scopedBusiness = { ...business, onboardingState: {
          messages: conversation.messages, awaiting: null, marketingDraftId: conversation.campaignId,
          pendingQuestion: conversation.pendingQuestion,
        }};
        const reply = await replyAsBusinessAgent({
          business: scopedBusiness, messages: conversation.messages, text, conversationId,
          customerName: auth.customer.name, language: auth.customer.preferredLanguage,
          selectedPhotoAssetId: photo, selectedCatalogProductId: body?.productId, reportTurn: turn.report,
        });
        const preferredName = reply.assistantPreferences?.preferredName;
        const saved = await saveAssistantTurn(business, conversationId, token, text, {
          messages: reply.onboardingState.messages, campaignId: reply.onboardingState.marketingDraftId,
          pendingQuestion: reply.onboardingState.pendingQuestion,
          preferredName: preferredName !== business.assistantPreferences?.preferredName ? preferredName : undefined,
        });
        return saved ? json({ conversation: saved }) : errorJson("Conversation changed. Reopen it and try again.", 409);
      } finally {
        await releaseAssistantTurn(business, conversationId, lease.token);
      }
    }
    if (text.length > 4000 || (!text && !body.skip && !body.skipRemaining)) return errorJson(
      ar ? "اكتب رسالة قصيرة للمتابعة." : "Enter a message up to 4,000 characters.");
    const updated = await continueBusinessOnboarding({
      business,
      text,
      selectedPhotoAssetId: photo,
      selectedCatalogProductId: body.productId,
      skip: Boolean(body.skip),
      skipRemaining: Boolean(body.skipRemaining),
      language: auth.customer.preferredLanguage,
      customerName: auth.customer.name,
      reportTurn: turn.report,
    });
    return json({ business: updated });
  });
}
