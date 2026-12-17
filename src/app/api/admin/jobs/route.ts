import { requireAdmin } from "@/lib/auth";
import { listAdminJobs } from "@/lib/admin/generation-jobs";
import { errorJson, json } from "@/lib/http";
import { isUuid } from "@/lib/queries/catalog-validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const before = new URL(request.url).searchParams.get("before");
  if (before !== null && !isUuid(before)) return errorJson("Invalid cursor", 400);
  try {
    return json(await listAdminJobs(before), 200, { "Cache-Control": "private, no-store" });
  } catch {
    return errorJson("Generation jobs could not be loaded.", 500);
  }
}
