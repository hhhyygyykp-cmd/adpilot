import { requireCustomer } from "@/lib/auth";
import { errorJson, json } from "@/lib/http";
import { advertiserProfile, isUuid, listReels } from "@/lib/queries/showcase";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  const profile = isUuid(id) ? await advertiserProfile(id) : null;
  if (!profile) return errorJson("Advertiser not found", 404);
  return json({ ...profile, ...(await listReels(id, null, auth.customer.id)) });
}
