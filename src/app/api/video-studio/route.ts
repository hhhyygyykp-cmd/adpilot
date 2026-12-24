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
import { loadStory, plannerUnavailable, videoPlannerEnabled } from "@/lib/media/video-planner";
import { applyStory } from "@/lib/media/video-story";
import { directAd } from "@/lib/media/smart-director";
import { readUpload } from "@/lib/storage";
import { openingShot, directShots, planShots } from "@/lib/media/shot-plan";
import {
  directionContext,
  prepareVideoDirection,
} from "@/lib/media/video-direction";
import { videoAvailabilityError } from "@/lib/media/video-availability";
import { runVideoWorker } from "@/lib/media/video-worker";
import {directorJobs,directorEnabled} from "@/lib/media/director-jobs";
import { after } from "next/server";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const director=directorEnabled()?await directorJobs(auth.customer.id):undefined;
  if(director?.some(j=>!["material","preview","review","failed"].includes(String(j.state)))) after(runVideoWorker);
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
  return json({...state,director,aiDirector:videoPlannerEnabled()});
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
  if(new URL(request.url).searchParams.get("mode")==="director"){
    if(!directorEnabled())return errorJson("Unavailable",404)
    const size=Number(request.headers.get("content-length"))
    if(!size||size>20000000)return errorJson("Attachment too large",413)
    const body=await readJson<Body>(request)
    if(!body||!uuid(body.requestKey))return errorJson("Invalid request")
    try{
      const id=await enqueueVideo(customer,{directorRequest:body},body.requestKey)
      after(runVideoWorker)
      return json({id},202)
    }catch(e){
      return errorJson(e instanceof Error && e.message==="Rate limit"?"بلغت حد المعاينات المحلية لهذا الحساب.":"تعذّر حفظ الطلب. تحقّق من الملف ومعلومات النشاط.",400)
    }
  }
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
    const smartPaid=!!(s.smartDirector && s.usd);
    if (smartPaid && !videoPlannerEnabled()) throw plannerUnavailable(s.language==="ar");
    if (smartPaid && (b.planWithAI!==true || b.previewOnly!==undefined))
      return errorJson(s.language==="ar"?"افتح الاستوديو مجددًا ووافق على إعداد الفكرة بالذكاء الاصطناعي.":"Reopen Studio and choose AI planning.",409);
    if (brief?.source==="store" && !smartPaid)
      return errorJson(s.language==="ar"?"اختر منتجًا أو فعّل المخرج أو اكتب فكرتك.":"Choose a product, use the director or describe your idea.",400);
    const automatic = !!brief && brief.source !== "custom";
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
    if (s.smartDirector && sources.baseKey &&
        !(await rateLimit("video:scan:"+customer,18,3600000)).ok)
      return errorJson("Too many footage reviews.",429);
    const original = context && sources.keys[0] ? await readUpload(sources.keys[0]) : undefined;
    if (s.smartDirector && s.style && b.style==="auto")
      s.style = chooseStyle([s.headline,s.prompt,context?.verifiedTitle,context?.subject,...sources.labels,sources.category].join(" "));
    const plan = context
      ? await planShots(
          s,
          context,
          sources,
          original,
        )
      : undefined;
    let thumbs: string[] | undefined;
    let storyKey:string|undefined, proof:string|undefined;
    let film:ReturnType<typeof applyStory>|undefined;
    if (s.smartDirector && plan && context) {
      const photos=original ? [original] : [];
      for (const key of sources.keys.slice(1)) photos.push(await readUpload(key));
      thumbs=await directAd(smartPaid?{...s,autoNarrate:undefined}:s,plan,context,{
        photos, artwork:sources.precomposed, aspect:sources.baseAspect, labels:sources.labels,
        take:sources.baseKey ? await readUpload(sources.baseKey) : undefined,
      });
      if (smartPaid && brief) {
        const input={spec:s,context,source:brief.source,artwork:sources.precomposed};
        const stored=await loadStory({
          customer,requestKey,input,plan,photos,draft:b.draftOnly===true,
          binding:{sources,brief,voiceHash,contact},reviewKey:b.reviewKey,
        });
        storyKey=stored.key;
        proof=stored.story.proof;
        film=applyStory(input,plan,stored.story);
      }
    }
    const summary = plan?.director ? {
      proof, craft:plan.craft,
      idea:plan.director.idea, sound:plan.director.sound, narration:plan.director.narration, thumbs
    } : undefined;
    let direction = film?.direction ?? (
      plan && context
        ? directShots(s, plan, context, automatic)
        : await prepareVideoDirection(customer, s, automatic));
    const opening = plan ? openingShot(s, plan) : undefined;
    if(opening && film?.opening)opening.direction=film.opening;
    if (
      b.previewOnly !== undefined &&
      (b.previewOnly !== true || !plan || b.authorizePaid || b.quoteOnly)
    )
      return errorJson("Invalid preview", 400);
    const localReview = s.smartDirector && !s.usd
      ? draftProof({customer,requestKey,s,plan,sources,voiceHash,contact}) : undefined;
    if (b.previewOnly === true && plan)
      return json({
        ...summary, reviewKey:localReview, prompt:localReview ? "" : undefined,
        titles: plan.titles,
        scenes: plan.sceneNotes,
        cuts: plan.cuts,
        maximumCost: Number((s.usd + (opening?.spec.usd ?? 0)).toFixed(6)),
        shots: Number(!!opening) + s.clips.length + (s.usd ? 1 : 0),
      });
    let reviewKey: string | undefined;
    if (s.usd) {
      if (!direction) return errorJson("Missing video direction", 400);
      reviewKey = storyKey ?? draftProof({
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
          ...summary, maximumCost:Number((s.usd+(opening?.spec.usd??0)).toFixed(6)),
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
      if (localReview && (b.reviewKey!==localReview || b.approvePlan!==true))
        return errorJson(s.language==="ar" ? "راجع خطة المونتاج واعتمدها من جديد." : "Review and approve this edit first.",409);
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
