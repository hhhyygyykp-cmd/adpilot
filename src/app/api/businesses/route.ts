import { requireCustomer } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { publicDatabaseError } from "@/lib/db-recovery";
import { errorJson, json } from "@/lib/http";
import { listBusinesses, startBusiness } from "@/lib/queries/businesses";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  try {
    const businesses = await listBusinesses(auth.customer.id);
    return json({ businesses });
  } catch (error) {
    const failure = publicDatabaseError(error);
    console.error("database_query_failed", failure.code || "unknown");
    return errorJson(failure.message, failure.status);
  }
}

export async function POST(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const business = await startBusiness(auth.customer.id, auth.customer.preferredLanguage);
  await audit({
    actorCustomerId: auth.customer.id,
    action: "business.start",
    entityType: "business",
    entityId: business.id,
  });
  return json({ business }, 201);
}
