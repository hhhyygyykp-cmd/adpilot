import { requireCustomer } from "@/lib/auth";
import { errorCode, isFilesystemError, publicDatabaseError } from "@/lib/db-recovery";
import { errorJson } from "@/lib/http";
import { getOwnedCreative } from "@/lib/queries/creatives";
import { readUpload } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  try {
    const asset = await getOwnedCreative(auth.customer.id, id, auth.customer.isAdmin);
    if (!asset) return errorJson("File not found", 404);
    const buffer = await readUpload(asset.storage_key);
    const download = new URL(request.url).searchParams.get("download");
    const filename = asset.original_name.replace(/["\r\n]/g, "");
    return new Response(new Uint8Array(buffer), {
      headers: {
        "content-type": asset.mime_type,
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
        "content-disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
      },
    });
  } catch (error) {
    const code = errorCode(error);
    if (code && !isFilesystemError(error)) {
      const failure = publicDatabaseError(error);
      console.error("database_query_failed", failure.code || "unknown");
      return errorJson(failure.message, failure.status);
    }
    return errorJson("File not found", 404);
  }
}
