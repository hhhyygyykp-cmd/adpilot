import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { getBusiness } from "@/lib/queries/businesses";
import { createAssistantConversation, listAssistantConversations } from "@/lib/queries/conversations";
import { isUuid } from "@/lib/queries/catalog-validation";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const business = isUuid(id) ? await getBusiness(auth.customer.id, id) : null;
  if (!business) return errorJson("Workspace not found", 404);
  const search = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (search.length > 120) return errorJson("Search up to 120 characters");
  return json({ conversations: await listAssistantConversations(business, search) });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const business = isUuid(id) ? await getBusiness(auth.customer.id, id) : null;
  if (!business) return errorJson("Workspace not found", 404);
  const body = await readJson<{ campaignId?: unknown }>(request);
  if (!body || (body.campaignId !== undefined && (typeof body.campaignId !== "string" || !isUuid(body.campaignId)))) {
    return errorJson("Invalid conversation request");
  }
  const conversation = await createAssistantConversation(
    business, auth.customer.preferredLanguage, body.campaignId as string | undefined,
  );
  return conversation ? json({ conversation }, 201) : errorJson("Campaign not found", 404);
}
