import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { getBusiness } from "@/lib/queries/businesses";
import { deleteAssistantConversation, readAssistantConversation, updateAssistantConversation } from "@/lib/queries/conversations";
import { isUuid } from "@/lib/queries/catalog-validation";

type Context = { params: Promise<{ id: string; conversationId: string }> };

async function access(request: Request, ctx: Context) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return { error: auth.error };
  const { id, conversationId } = await ctx.params;
  const business = isUuid(id) && isUuid(conversationId) ? await getBusiness(auth.customer.id, id) : null;
  if (!business) return { error: errorJson("Conversation not found", 404) };
  return { business, conversationId };
}

export async function GET(request: Request, ctx: Context) {
  const scope = await access(request, ctx);
  if (scope.error) return scope.error;
  const conversation = await readAssistantConversation(scope.business, scope.conversationId);
  return conversation ? json({ conversation }) : errorJson("Conversation not found", 404);
}

export async function PATCH(request: Request, ctx: Context) {
  const scope = await access(request, ctx);
  if (scope.error) return scope.error;
  const edit = await readJson<{ title?: unknown; archived?: unknown }>(request);
  if (!edit || (edit.title === undefined && edit.archived === undefined) ||
      (edit.title !== undefined && (typeof edit.title !== "string" || !edit.title.trim() || edit.title.trim().length > 80)) ||
      (edit.archived !== undefined && typeof edit.archived !== "boolean")) return errorJson("Invalid conversation change");
  const conversation = await updateAssistantConversation(scope.business, scope.conversationId, {
    title: typeof edit.title === "string" ? edit.title.trim() : undefined,
    archived: typeof edit.archived === "boolean" ? edit.archived : undefined,
  });
  return conversation ? json({ conversation }) : errorJson("Conversation unavailable", 404);
}

export async function DELETE(request: Request, ctx: Context) {
  const scope = await access(request, ctx);
  if (scope.error) return scope.error;
  return await deleteAssistantConversation(scope.business, scope.conversationId)
    ? new Response(null, { status: 204 }) : errorJson("Conversation unavailable", 404);
}
