import { videoResponse } from "@/lib/media/video-response";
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
    const data = await readUpload(asset.storage_key);
    if (asset.mime_type === "video/mp4") return videoResponse(request, data, "inline");
    return new Response(new Uint8Array(data), {
      headers: { "content-type": asset.mime_type, "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  } catch {
    return errorJson("Ad media unavailable", 404);
  }
}
