import { requireCustomer } from "@/lib/auth";
import { customerAdsDashboard } from "@/lib/ads/dashboard";
import { errorJson, json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  try {
    const dashboard = await customerAdsDashboard(auth.customer.id, false);
    return json({ ...dashboard, refreshSkipped: false });
  } catch {
    return errorJson("Ads could not be loaded.", 500);
  }
}
