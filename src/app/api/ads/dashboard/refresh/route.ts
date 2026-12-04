import { customerAdsDashboard } from "@/lib/ads/dashboard";
import { requireCustomer } from "@/lib/auth";
import { errorJson, json } from "@/lib/http";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const limited = await rateLimit(
    clientKey(request, `ads-insights:${auth.customer.id}`),
    12,
    60 * 60 * 1000,
  );
  try {
    const dashboard = await customerAdsDashboard(auth.customer.id, limited.ok);
    return json({ ...dashboard, refreshSkipped: !limited.ok });
  } catch {
    return errorJson("Ads could not be loaded.", 500);
  }
}
