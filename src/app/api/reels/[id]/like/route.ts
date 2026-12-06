import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { isUuid, setReelLike } from "@/lib/queries/showcase";
import { rateLimit } from "@/lib/rate-limit";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  if (!isUuid(id)) return errorJson("Ad not found", 404);
  const body = await readJson<{ liked?: boolean }>(request);
  if (typeof body?.liked !== "boolean") return errorJson("Choose whether to like this ad.");
  if (!(await rateLimit(`reel-like:${auth.customer.id}`, 120, 60_000)).ok) return errorJson("Try again in a minute.", 429);
  const state = await setReelLike(id, auth.customer.id, body.liked);
  return state ? json(state) : errorJson("Ad not found", 404);
}
