import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { addReelComment, isUuid, listReelComments } from "@/lib/queries/showcase";
import { rateLimit } from "@/lib/rate-limit";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  if (!isUuid(id)) return errorJson("Ad not found", 404);
  const before = new URL(request.url).searchParams.get("before");
  if (before !== null && !isUuid(before)) return errorJson("Invalid comment filter");
  const page = await listReelComments(id, before);
  return page ? json(page) : errorJson("Ad not found", 404);
}

export async function POST(request: Request, { params }: Context) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  if (!isUuid(id)) return errorJson("Ad not found", 404);
  const input = await readJson<{ text?: string; commentId?: string }>(request);
  const comment = typeof input?.text === "string" ? input.text.trim() : "";
  if (!comment || comment.length > 500 || comment.includes("\0")) return errorJson("Write a comment up to 500 characters.");
  const commentId = input?.commentId;
  if (typeof commentId !== "string" || !isUuid(commentId)) return errorJson("Invalid comment ID");
  if (!(await rateLimit(`reel-comment:${auth.customer.id}`, 20, 60_000)).ok) return errorJson("Try again in a minute.", 429);
  const page = await addReelComment(id, auth.customer.id, commentId, comment);
  return page ? json(page) : errorJson("Ad not found", 404);
}
