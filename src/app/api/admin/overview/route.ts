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
  const [jobs] = await sql<{ n: string }>("select count(*)::text as n from fal_generations");
  const [pending] = await sql<{ n: string }>(
    `select count(*)::text as n from instagram_publications
     where publish_status in ('pending_admin', 'awaiting_customer', 'awaiting_live_approval', 'scheduled', 'authorized')
       and ig_media_id is null`,
  );
  const promotionsReady = await sql<{ name: string | null }>(`select to_regclass('public.instagram_promotions') as name`);
  const [promotions] = promotionsReady[0]?.name
    ? await sql<{ n: string }>(
        `select count(*)::text as n from instagram_promotions where status in ('awaiting_payment', 'authorized') and meta_campaign_id is null`,
      )
    : [{ n: "0" }];
  return json({
    counts: {
      customers: Number(customers?.n ?? 0),
      businesses: Number(businesses?.n ?? 0),
      campaigns: Number(campaigns?.n ?? 0),
      jobs: Number(jobs.n),
      pendingPublications: Number(pending?.n ?? 0),
      promotionRequests: Number(promotions?.n ?? 0),
    },
    allowList: adminAllowList(),
  });
}
