import sharp from "sharp";
import { requireCustomer } from "@/lib/auth";
import { errorJson, json } from "@/lib/http";
import { campaignWantsStill } from "@/lib/media/quote";
import { getCampaign } from "@/lib/queries/campaigns";
import { addFinishedArtwork } from "@/lib/queries/creatives";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { MAX_UPLOAD_BYTES, sniffImageMime } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await ctx.params;
  const campaign = await getCampaign(auth.customer.id, id);
  if (!campaign) return errorJson("Campaign not found", 404);
  if (campaign.status !== "confirmed" || !campaignWantsStill(campaign)) {
    return errorJson("Confirm an image ad brief before uploading finished artwork.", 409);
  }
  const limit = await rateLimit(clientKey(request, `artwork:${auth.customer.id}`), 20, 60 * 60 * 1000);
  if (!limit.ok) return errorJson("Too many uploads. Try again later.", 429);
  if (Number(request.headers.get("content-length")) > MAX_UPLOAD_BYTES + 16 * 1024) {
    return errorJson("Artwork must be under 8 MB.", 413);
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return errorJson("Choose an artwork file.");
  if (file.size > MAX_UPLOAD_BYTES) return errorJson("Artwork must be under 8 MB.", 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = sniffImageMime(bytes);
  if (mime !== "image/jpeg" && mime !== "image/png" && mime !== "image/webp") {
    return errorJson("Upload a JPEG, PNG, or WebP image.");
  }
  const source = sharp(bytes, { limitInputPixels: 24_000_000 });
  const metadata = await source.metadata().catch(() => null);
  if (!metadata || (metadata.pages ?? 1) !== 1) return errorJson("Upload a valid still image.");
  const jpeg = await source.rotate().flatten({ background: "#ffffff" }).jpeg({ quality: 96 }).toBuffer().catch(() => null);
  if (!jpeg) return errorJson("Could not read the artwork.");
  await addFinishedArtwork(campaign, jpeg);
  return json({ campaign: await getCampaign(auth.customer.id, id) }, 201);
}
