import "server-only";

import { fal } from "@fal-ai/client";
import { FAL_VIDEO_MODEL } from "./fal-models";
import { falKeyProblem, readFalKey } from "./fal-key";
import { mediaUrls } from "./fal-service";
import { sql, parseJson } from "../db";

export type RecoveredVideo = {
  requestId: string;
  url: string;
};

export async function findCompletedFalVideos(customerId: string, campaignId: string): Promise<RecoveredVideo[]> {
  const key = readFalKey();
  if (falKeyProblem(key)) return [];
  fal.config({ credentials: key });
  const jobs = await sql<{ request_id: string | null; media_urls: unknown }>(
    `select request_id, media_urls from fal_generations where customer_id = $1 and campaign_id = $2 and kind = 'video' order by created_at desc`,
    [customerId, campaignId],
  );
  const found: RecoveredVideo[] = [];
  for (const job of jobs) {
    if (!job.request_id) continue;
    const urls = parseJson<string[]>(job.media_urls, []);
    const url = urls.find((item) => item.startsWith("https://")) || await resultUrl(job.request_id);
    if (url) found.push({ requestId: job.request_id, url });
  }
  return found;
}

async function resultUrl(requestId: string): Promise<string> {
  try {
    const result = await fal.queue.result(FAL_VIDEO_MODEL, { requestId });
    return mediaUrls(result.data)[0] ?? "";
  } catch {
    return "";
  }
}
