import { parseContact, type ContactChoice } from "@/lib/ad-contact";
import {
  draftProof,
  resolveBrief,
  reviewedDirections,
} from "@/lib/media/prompt-review";
import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { paidShotPair, paidRequest, SpendingError } from "@/lib/media/spending";
import {
  enqueueVideo,
  sourceKeys,
  studioState,
  videoKey,
} from "@/lib/media/video-studio";
import { createHash } from "node:crypto";
import { decodeVoice } from "@/lib/media/studio-voice";
import {
  uuid,
  requestedVideoSpec,
  chooseStyle,
} from "@/lib/media/video-options";
import { readUpload } from "@/lib/storage";
import { openingShot, directShots, planShots } from "@/lib/media/shot-plan";
import {
  directionContext,
  prepareVideoDirection,
} from "@/lib/media/video-direction";
import { videoAvailabilityError } from "@/lib/media/video-availability";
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
  adContact?: ContactChoice;
  quoteOnly?: boolean;
  quoteId?: string;
  maximumCost?: number;
  authorizePaid?: boolean;
};
export async function POST(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const customer = auth.customer.id;
  if (Number(request.headers.get("content-length")) > 3000000)
    return errorJson("Recording too large.", 413);
  const b = await readJson<Body>(request);
  if (!b || !uuid(b.requestKey)) return errorJson("Invalid video request");
  const requestKey = b.requestKey;
  const contact = parseContact(b.adContact, auth.customer.preferredLanguage);
  if (!contact) return errorJson("Choose a contact method or no contact details.", 400);
  let s;
  try {
    s = requestedVideoSpec(
      {
        ...b,
        cta: contact.line,
        recorded: b.recording !== undefined,
        style: b.style ?? "auto",
      },
      true,
    );
  } catch {
    return errorJson(
      "Check your scene and video settings. To use photos, select Images in the latest Video Studio.",
      400,
    );
  }
  if (
    b.draftOnly !== undefined &&
    (b.draftOnly !== true ||
      !s.usd ||
      [
        "previewOnly",
        "authorizePaid",
        "quoteOnly",
        "quoteId",
        "approvePrompt",
        "approveBoth",
      ].some((k) => k in b))
  )
    return errorJson("Invalid draft request", 400);
  if (s.usd && !b.draftOnly && !videoKey())
    return errorJson("Paid video is disabled.", 503);
  if (
    process.env.ADPILOT_RESTORE_VERIFY === "1" ||
    process.env.ADPILOT_TRIAL_PREVIEW === "1"
  )
    return errorJson("Generation disabled", 403);
  try {
    if (!(await rateLimit("video:check:" + customer, 60, 3600000)).ok)
      return errorJson("Too many requests", 429);
    const sources = await sourceKeys(customer, s);
    const brief = s.usd ? await resolveBrief(customer, s, b) : undefined;
    if (brief) s.prompt = brief.brief;
    if (s.style === "auto")
      s.style = chooseStyle(
        [s.headline, s.prompt, s.voiceover, sources.category].join(" "),
      );
    let voice: Buffer | undefined;
    if (s.recorded) {
      if (!(await rateLimit("video:voice:" + customer, 20, 3600000)).ok)
        return errorJson("Too many recordings", 429);
      try {
        voice = await decodeVoice(b.recording, s.duration);
      } catch {
        return errorJson(
          "Use a valid MP3, M4A or WAV recording up to the video length (2 MB maximum).",
          400,
        );
      }
    }
    const voiceHash = voice && createHash("sha256").update(voice).digest("hex");
    const context = s.directed
      ? await directionContext(customer, s)
      : undefined;
    const plan = context
      ? await planShots(
          s,
          context,
          sources,
          sources.keys[0] ? await readUpload(sources.keys[0]) : undefined,
        )
      : undefined;
    let direction =
      plan && context
        ? directShots(s, plan, context)
        : await prepareVideoDirection(customer, s);
    const opening = plan ? openingShot(s, plan) : undefined;
    if (
      b.previewOnly !== undefined &&
      (b.previewOnly !== true || !plan || b.authorizePaid || b.quoteOnly)
    )
      return errorJson("Invalid preview", 400);
    if (b.previewOnly === true && plan)
      return json({
        titles: plan.titles,
        scenes: plan.sceneNotes,
        cuts: plan.cuts,
        maximumCost: Number((s.usd + (opening?.spec.usd ?? 0)).toFixed(6)),
        shots: Number(!!opening) + s.clips.length + (s.usd ? 1 : 0),
      });
    let reviewKey: string | undefined;
    if (s.usd) {
      if (!direction) return errorJson("Missing video direction", 400);
      reviewKey = draftProof({
        customer,
        requestKey,
        s,
        sources,
        brief,
        direction,
        opening,
        plan,
        voiceHash,
      });
      if (b.draftOnly === true)
        return json({
          prompt: direction,
          scenes: plan?.sceneNotes,
          cuts: plan?.cuts,
          titles: plan?.titles,
          opening: opening?.direction,
          reviewKey,
          source: brief?.source,
        });
      const approved = reviewedDirections(b, reviewKey, !!opening, s);
      direction = approved.direction;
      if (opening && approved.opening) opening.direction = approved.opening;
    }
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
      if (
        opening &&
        !(await rateLimit("video:paid:" + customer, 2, 3600000)).ok
      )
        return errorJson("Two slots required for two shots.", 429);
      if (!s.usd && !(await rateLimit("video:basic:global", 30, 3600000)).ok)
        return errorJson("Studio busy. Please try later.", 429);
      const id = await enqueueVideo(
        customer,
        s,
        requestKey,
        direction,
        voice,
        plan,
        opening,
        { contact, remember: b.adContact?.remember === true },
      );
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
    // Both quote and confirmation pass here, before holds and generation slots.
    if (b.quoteOnly === true || b.authorizePaid === true) {
      const issue = await videoAvailabilityError(videoKey(), auth.customer, s.usd, opening?.spec.usd);
      if (issue) return errorJson(issue, 503);
    }
    if (opening)
      return await paidShotPair(
        customer,
        {
          studio: s,
          sources,
          requestKey,
          reviewKey,
          direction,
          voiceHash,
          plan,
          opening,
        },
        opening.spec.usd,
        s.usd,
        b,
        enqueue,
      );
    return await paidRequest(
      customer,
      { studio: s, sources, requestKey, reviewKey, direction, voiceHash, plan },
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
