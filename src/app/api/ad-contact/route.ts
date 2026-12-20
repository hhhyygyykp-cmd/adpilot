import { requireCustomer } from "@/lib/auth";
import { json, errorJson } from "@/lib/http";
import { uuid } from "@/lib/media/video-options";
import { contactDefaults } from "@/lib/queries/ad-contact";

export async function GET(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const businessId = new URL(request.url).searchParams.get("businessId");
  if (!uuid(businessId)) return errorJson("Invalid workspace", 400);
  const options = await contactDefaults(auth.customer.id, businessId);
  return options ? json(options) : errorJson("Workspace unavailable", 404);
}
