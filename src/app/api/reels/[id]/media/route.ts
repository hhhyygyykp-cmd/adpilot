import { requireCustomer } from "@/lib/auth";
import { errorJson } from "@/lib/http";
import { isUuid, publishedReelMedia } from "@/lib/queries/showcase";
import { readUpload } from "@/lib/storage";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  const asset = isUuid(id) ? await publishedReelMedia(id) : null;
  if (!asset) return errorJson("Ad not found", 404);
  try {
    return new Response(new Uint8Array(await readUpload(asset.storage_key)), {
      headers: { "content-type": asset.mime_type, "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  } catch {
    return errorJson("Ad media unavailable", 404);
  }
}
