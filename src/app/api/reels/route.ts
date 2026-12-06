import { requireCustomer } from "@/lib/auth";
import { errorJson, json } from "@/lib/http";
import { isUuid, listReels } from "@/lib/queries/showcase";

export async function GET(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const params = new URL(request.url).searchParams;
  const advertiser = params.get("advertiser");
  const before = params.get("before");
  if ([advertiser, before].some((id) => id !== null && !isUuid(id))) return errorJson("Invalid feed filter");
  return json(await listReels(advertiser, before, auth.customer.id));
}
