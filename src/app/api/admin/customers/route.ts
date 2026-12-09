import { requireAdmin } from "@/lib/auth";
import { sql } from "@/lib/db";
import { json } from "@/lib/http";
import { isAdminEmail } from "@/lib/admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const search = new URL(request.url).searchParams.get("search")?.trim().toLowerCase().slice(0, 254) ?? "";
  const rows = await sql<{
    id: string;
    email: string;
    name: string;
    preferred_language: string;
    paid_generation_approved: boolean;
    created_at: string;
  }>(
    `select id, email, name, preferred_language, paid_generation_approved, created_at
     from customers
     where $1 = '' or strpos(lower(email), $1) > 0 or strpos(lower(name), $1) > 0
     order by created_at desc, id desc limit 200`,
    [search],
  );
  return json({
    customers: rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      preferredLanguage: row.preferred_language,
      createdAt: row.created_at,
      isAdmin: isAdminEmail(row.email),
      paidGenerationApproved: row.paid_generation_approved,
    })),
  });
}
