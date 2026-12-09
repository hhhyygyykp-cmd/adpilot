import { requireAdmin } from "@/lib/auth";
import { newId } from "@/lib/crypto";
import { sql } from "@/lib/db";
import { errorJson, json, readJson } from "@/lib/http";
import { isUuid } from "@/lib/queries/catalog-validation";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  if (!isUuid(id)) return errorJson("Customer not found", 404);
  const body = await readJson<{ approved?: unknown }>(request);
  if (typeof body?.approved !== "boolean") return errorJson("Set approval to true or false", 400);
  const approved = body.approved;
  const [changed] = await sql<{ entity_id: string }>(
    `with updated as (
       update customers set paid_generation_approved = $2, updated_at = now()
       where id = $1 returning id
     )
     insert into audit_log (id, actor_customer_id, action, entity_type, entity_id, metadata)
     select $3, $4, 'admin.paid_generation', 'customer', id, jsonb_build_object('approved', $2::boolean)
     from updated returning entity_id`,
    [id, approved, newId(), auth.customer.id],
  );
  if (!changed) return errorJson("Customer not found", 404);
  return json({ id, paidGenerationApproved: approved });
}
