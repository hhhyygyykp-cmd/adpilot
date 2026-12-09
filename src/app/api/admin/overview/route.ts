import { adminAllowList } from "@/lib/admin";
import { requireAdmin } from "@/lib/auth";
import { sql } from "@/lib/db";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const [customers] = await sql<{ n: string }>(`select count(*)::text as n from customers`);
  const [businesses] = await sql<{ n: string }>(`select count(*)::text as n from businesses`);
  const [campaigns] = await sql<{ n: string }>(`select count(*)::text as n from campaigns`);
  return json({
    counts: {
      customers: Number(customers?.n ?? 0),
      businesses: Number(businesses?.n ?? 0),
      campaigns: Number(campaigns?.n ?? 0),
      jobs: 0,
    },
    allowList: adminAllowList(),
  });
}
