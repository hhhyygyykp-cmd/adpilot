import { requireCustomer } from "@/lib/auth";
import { sql } from "@/lib/db";
import { errorJson, json, readJson } from "@/lib/http";
import { getBusiness } from "@/lib/queries/businesses";
import { isUuid } from "@/lib/queries/catalog-validation";
import type { AssistantPreferences } from "@/lib/types";

type Context = { params: Promise<{ id: string }> };

async function access(request: Request, ctx: Context) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return { error: auth.error };
  const { id } = await ctx.params;
  const business = isUuid(id) ? await getBusiness(auth.customer.id, id) : null;
  if (!business) return { error: errorJson("Workspace not found", 404) };
  return { business, customer: auth.customer };
}

export async function GET(request: Request, ctx: Context) {
  const scope = await access(request, ctx);
  if (scope.error) return scope.error;
  return json({
    customerName: scope.customer.name, businessName: scope.business.name,
    preferences: scope.business.assistantPreferences ?? {},
  });
}

export async function PATCH(request: Request, ctx: Context) {
  const scope = await access(request, ctx);
  if (scope.error) return scope.error;
  const raw = await readJson<Record<string, unknown>>(request);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return errorJson("Invalid preferences");
  const fields = { preferredName: 80, audience: 200, objective: 200, voice: 200 } as const;
  const patch: AssistantPreferences = {};
  for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim().length > fields[key]) return errorJson("Invalid preference");
    patch[key] = value.trim();
  }
  if (raw.noOffers !== undefined) {
    if (typeof raw.noOffers !== "boolean") return errorJson("Invalid offer preference");
    patch.noOffers = raw.noOffers;
  }
  if (Object.keys(raw).some((key) => !Object.hasOwn(fields, key) && key !== "noOffers")) return errorJson("Unknown preference");
  const [saved] = await sql<{ assistant_preferences: AssistantPreferences }>(
    `update businesses set assistant_preferences = assistant_preferences || $3::jsonb
     where customer_id = $1 and id = $2 returning assistant_preferences`,
    [scope.customer.id, scope.business.id, JSON.stringify(patch)]);
  return saved ? json({ customerName: scope.customer.name, businessName: scope.business.name, preferences: saved.assistant_preferences })
    : errorJson("Workspace not found", 404);
}
