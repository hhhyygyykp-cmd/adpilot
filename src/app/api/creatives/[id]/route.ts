import { videoResponse } from "@/lib/media/video-response";
import { requireCustomer } from "@/lib/auth";
import { errorCode, isFilesystemError, publicDatabaseError } from "@/lib/db-recovery";
import { errorJson, mediaDisposition } from "@/lib/http";
import { getOwnedCreative } from "@/lib/queries/creatives";
import { readUpload } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  let owned = false;
  const missing = (reason: string) => {
    if (process.env.ADPILOT_LOCAL_TEST_MODE === "full-live") {
      console.info(JSON.stringify({ event: "creative_retrieval", status: 404, reason,
        creativeId: /^[0-9a-f-]{36}$/i.test(id) ? id : null }));
    }
    return errorJson("File not found", 404);
  };
  try {
    const asset = await getOwnedCreative(auth.customer.id, id, auth.customer.isAdmin);
    if (!asset) return missing("missing_or_not_owned");
    owned = true;
    const buffer = await readUpload(asset.storage_key);
    const download = new URL(request.url).searchParams.get("download");
    if (asset.mime_type === "video/mp4") {
      return videoResponse(request, buffer, mediaDisposition(asset.original_name, Boolean(download)));
    }
    return new Response(new Uint8Array(buffer), {
      headers: {
        "content-type": asset.mime_type,
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
        "content-disposition": mediaDisposition(asset.original_name, Boolean(download)),
      },
    });
  } catch (error) {
    const code = errorCode(error);
    if (code && !isFilesystemError(error)) {
      const failure = publicDatabaseError(error);
      console.error("database_query_failed", failure.code || "unknown");
      return errorJson(failure.message, failure.status);
    }
    return missing(owned ? "stored_media_unavailable" : "missing_or_not_owned");
  }
}
