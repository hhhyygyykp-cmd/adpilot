import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { paidRequest, SpendingError } from "@/lib/media/spending";
import {
  enqueueVideo,
  sourceKeys,
  studioState,
  videoKey,
} from "@/lib/media/video-studio";
import { uuid, requestedVideoSpec } from "@/lib/media/video-options";
import { prepareVideoDirection } from "@/lib/media/video-direction";
import { runVideoWorker } from "@/lib/media/video-worker";
import { after } from "next/server";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const state = await studioState(
    auth.customer.id,
    auth.customer.accountType === "individual",
  );
  if (
    state.jobs.some((job) =>
      ["queued", "polling", "rendering", "submitting"].includes(
        String(job.status),
      ),
    )
  )
    after(runVideoWorker);
  return json(state);
}

type Body = Record<string, unknown> & {
  quoteOnly?: boolean;
  quoteId?: string;
  maximumCost?: number;
  authorizePaid?: boolean;
};
export async function POST(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const customer = auth.customer.id;
  const b = await readJson<Body>(request);
  if (!b || !uuid(b.requestKey)) return errorJson("Invalid video request");
  const requestKey = b.requestKey;
  let s;
  try {
    s = requestedVideoSpec(b);
  } catch {
    return errorJson(
      "Check your scene and video settings. To use photos, select Images in the latest Video Studio.",
      400,
    );
  }
  if (s.usd && !videoKey()) return errorJson("Paid video is disabled.", 503);
  if (
    process.env.ADPILOT_RESTORE_VERIFY === "1" ||
    process.env.ADPILOT_TRIAL_PREVIEW === "1"
  )
    return errorJson("Generation disabled", 403);
  try {
    if (!(await rateLimit("video:check:" + customer, 60, 3600000)).ok)
      return errorJson("Too many requests", 429);
    const sources = await sourceKeys(customer, s);
    const direction = await prepareVideoDirection(customer, s);
    const enqueue = async () => {
      if (
        !(
          await rateLimit(
            (s.usd ? "video:paid:" : "video:basic:") + customer,
            s.usd ? 2 : 5,
            3600000,
          )
        ).ok
      )
        return errorJson("Hourly video limit reached.", 429);
      if (!s.usd && !(await rateLimit("video:basic:global", 30, 3600000)).ok)
        return errorJson("Studio busy. Please try later.", 429);
      const id = await enqueueVideo(customer, s, requestKey, direction);
      after(async () => {
        await runVideoWorker();
      });
      return json({ id }, 202);
    };
    if (!s.usd) {
      if (b.quoteOnly || b.authorizePaid || b.quoteId)
        return errorJson("Basic is free. No payment required.");
      return await enqueue();
    }
    return await paidRequest(
      customer,
      { studio: s, sources, requestKey, direction },
      s.usd,
      b,
      enqueue,
    );
  } catch (e) {
    if (e instanceof SpendingError) return errorJson(e.message, e.status);
    return errorJson(
      "Video submission unavailable. Check your gallery before trying again.",
      503,
    );
  }
}
