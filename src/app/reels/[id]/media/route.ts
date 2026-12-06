import { errorJson } from "@/lib/http";
import { isUuid, publishedReelMedia } from "@/lib/queries/showcase";
import { readUpload } from "@/lib/storage";

const mediaTypes = new Set(["video/mp4", "image/jpeg", "image/png", "image/webp"]);

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const asset = isUuid(id) ? await publishedReelMedia(id) : null;
  if (!asset || !mediaTypes.has(asset.mime_type)) return errorJson("Ad not found", 404);
  let data: Buffer;
  try {
    data = await readUpload(asset.storage_key);
  } catch {
    return errorJson("Ad media unavailable", 404);
  }
  const headers = new Headers({
    "content-type": asset.mime_type,
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
    "accept-ranges": "bytes",
  });
  const range = request.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match?.[1] ? Number(match[1]) : Math.max(0, data.length - Number(match?.[2] ?? 0));
    const end = match?.[1] && match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
    if (!match || (!match[1] && !match[2]) || start >= data.length || end < start) {
      headers.set("content-range", `bytes */${data.length}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("content-range", `bytes ${start}-${end}/${data.length}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(new Uint8Array(data.subarray(start, end + 1)), { status: 206, headers });
  }
  headers.set("content-length", String(data.length));
  return new Response(new Uint8Array(data), { headers });
}
