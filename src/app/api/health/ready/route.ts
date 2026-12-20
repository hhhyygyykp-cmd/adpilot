import { transaction } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    const [row] = await transaction(sql => sql<{ ready: boolean }>(
      `select exists(select 1 from schema_migrations where name = '028_customer_media_balances.sql')
       and exists(select 1 from media_spending_policy where id = 1 and (ceiling is null or ceiling=0))
       and current_schema() = $1
       and to_regclass('media_objects') is not null
       and to_regclass('video_studio_jobs') is not null
       and to_regclass('fal_generations') is not null as ready`,
      [process.env.ADPILOT_TRIAL_PREVIEW === "1" ? "adpilot_trial" : "public"],
    ));
    if (row?.ready) return Response.json({ ready: true }, { headers });
  } catch {
    // Never expose connection details or schema errors to the health checker.
  }
  return Response.json({ ready: false }, { status: 503, headers });
}
