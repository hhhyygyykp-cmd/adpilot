import { requireCustomer } from "@/lib/auth";
import { directorEnabled } from "@/lib/media/director-jobs";
import { sql } from "@/lib/db";
import { readUpload } from "@/lib/storage";
import { videoResponse } from "@/lib/media/video-response";
import { uuid } from "@/lib/media/video-options";
import { json, errorJson, mediaDisposition } from "@/lib/http";
export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const customer = auth.customer.id;
  if (
    directorEnabled() &&
    uuid(id) &&
    new URL(request.url).searchParams.has("plan")
  ) {
    const [record] = await sql<{ result: unknown }>(
      `select spec->'result' as result from video_studio_jobs where id=$1 and customer_id=$2 and spec->>'format'='director-v1'`,
      [id, customer],
    );
    if (record?.result) return json(record.result);
    return errorJson("File not found", 404);
  }
  if (
    !directorEnabled() ||
    !uuid(id) ||
    !(
      await sql(
        "select 1 from video_studio_jobs where customer_id=$1 and id=$2 and spec->>'format'='director-v1' and spec#>>'{result,hasPreview}'='true'",
        [customer, id],
      )
    ).length
  )
    return errorJson("File not found", 404);
  return videoResponse(
    request,
    await readUpload(customer + "/" + id + ".director.mp4"),
    mediaDisposition(
      "AD-Pilot.mp4",
      new URL(request.url).searchParams.has("download"),
    ),
  );
}
