import "server-only";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { DEFAULT_CREATIVE_TEXT_MODEL } from "../agent/runtime";
import { logProviderEvent, safeProviderReason } from "../agent/diagnostics";
import {
  chatCompletionBody,
  DIRECTOR_MAX_OUTPUT_TOKENS,
  modelSupportsReasoning,
} from "../creative/model-request";
import { sql } from "../db";
import { rateLimit } from "../rate-limit";
import { SpendingError } from "./spending";
import type { ShotPlan } from "./shot-plan";
import {
  parseStory,
  readCompletion,
  StoryError,
  storyEvidence,
  storyInstructions,
  storySchema,
  type StoryInput,
} from "./video-story";

export function videoPlannerEnabled() {
  const e = process.env;
  return (
    e.ADPILOT_VIDEO_DIRECTOR_ENABLED === "1" &&
    !!e.OPENAI_API_KEY?.trim() &&
    !e.ADPILOT_LOCAL_TEST_MODE &&
    e.ADPILOT_TRIAL_PREVIEW !== "1" &&
    e.ADPILOT_RESTORE_VERIFY !== "1"
  );
}
export function plannerUnavailable(ar: boolean) {
  return new SpendingError(
    ar
      ? "المخرج الذكي غير متاح. لم يُطلب فيديو. يمكنك إيقاف المخرج وكتابة فكرتك."
      : "AI direction unavailable. No video requested. Turn off the director to enter your idea.",
    503,
  );
}

async function planOnce(input: StoryInput, plan: ShotPlan, photos: Buffer[]) {
  const model =
    process.env.OPENAI_VIDEO_DIRECTOR_MODEL?.trim() ||
    process.env.OPENAI_CREATIVE_MODEL?.trim() ||
    DEFAULT_CREATIVE_TEXT_MODEL;
  const evidence = storyEvidence(input, plan);
  const content: Record<string, unknown>[] = [
    { type: "text", text: JSON.stringify(evidence) },
  ];
  for (const photo of input.spec.lockProduct ? [] : photos) {
    const jpeg = await sharp(photo, { limitInputPixels: 40000000 })
      .rotate()
      .resize(640, 640, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    content.push({
      type: "image_url",
      image_url: { url: "data:image/jpeg;base64," + jpeg.toString("base64") },
    });
  }
  const body = chatCompletionBody({
    model,
    temperature: 0.8,
    maxCompletionTokens: DIRECTOR_MAX_OUTPUT_TOKENS,
    schema: storySchema(evidence),
    messages: [
      { role: "system", content: storyInstructions },
      { role: "user", content },
    ],
  });
  if (modelSupportsReasoning(model)) delete body.temperature;
  const start = Date.now();
  let status: number | undefined;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(22000),
      headers: {
        authorization: "Bearer " + process.env.OPENAI_API_KEY!.trim(),
        "content-type": "application/json",
      },
      body: JSON.stringify({ ...body, store: false }),
    });
    status = res.status;
    if (!res.ok) throw Error("Director unavailable");
    const envelope: unknown = await res.json().catch((error: unknown) => {
      if (error instanceof SyntaxError)
        throw new StoryError("invalid_envelope");
      throw error;
    });
    const story = parseStory(readCompletion(envelope), input, plan);
    logProviderEvent({
      model,
      operation: "video_story",
      ok: true,
      status,
      durationMs: Date.now() - start,
    });
    return story;
  } catch (error) {
    logProviderEvent({
      model,
      operation: "video_story",
      ok: false,
      status,
      durationMs: Date.now() - start,
      reason:
        error instanceof StoryError ? error.code : safeProviderReason(error),
    });
    const ar = input.spec.language === "ar";
    const reason =
      error instanceof StoryError ? error.code : safeProviderReason(error);
    const issue = reason.endsWith("_anchor")
      ? ar
        ? "تعذّر مطابقة الخطة مع المنتج المحدد."
        : "The plan could not be matched to your product."
      : reason.endsWith("_voice")
        ? ar
          ? "لم يتناسب التعليق مع اللغة أو مدة الفيديو."
          : "The voiceover did not fit the language or duration."
        : reason === "timeout" || status !== 200
          ? ar
            ? "تعذّر الاتصال بخدمة التخطيط."
            : "The planning service is unavailable."
          : ar
            ? "لم تجتز الخطة فحص الجودة."
            : "The plan did not pass review.";
    throw new SpendingError(
      issue + (ar ? " لم يُطلب فيديو." : " No video was ordered."),
      422,
    );
  }
}

// Only an explicit draft can reserve a planning call. A duplicate, timeout,
// changed request, quote, or confirmation can never trigger a second call.
export async function loadStory(args: {
  customer: string;
  requestKey: string;
  input: StoryInput;
  plan: ShotPlan;
  photos: Buffer[];
  draft: boolean;
  binding: unknown;
  reviewKey: unknown;
}) {
  const { customer, requestKey, input, plan, photos, draft, binding } = args;
  const s = input.spec,
    ar = s.language === "ar";
  if (!videoPlannerEnabled()) throw plannerUnavailable(ar);
  if (!s.smartDirector || !s.usd || photos.length !== s.references.length)
    throw new SpendingError("Invalid director request", 400);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ input, plan, binding }))
    .digest("hex");
  const values = [customer, requestKey, s.businessId, fingerprint];
  const stale = () =>
    new SpendingError(
      ar
        ? "الخطة غير متاحة أو تغيّرت الإعدادات. راجع الفكرة مجددًا."
        : "Plan unavailable or settings changed. Review a new plan.",
      409,
    );
  if (draft) {
    const evidence = storyEvidence(input, plan);
    if (
      (input.source === "custom" && !evidence.subject) ||
      (!photos.length && !evidence.subject && !evidence.verifiedProduct)
    )
      throw new SpendingError(
        ar
          ? "اختر المنتج أو صفه بكلمتين."
          : "Choose a product or briefly describe it.",
        400,
      );
    // Clear expired content on demand; keep a short-lived receipt to prevent
    // a delayed duplicate draft request from purchasing a second plan.
    await sql(
      "update video_story_drafts set story=null where expires_at <= now() and story is not null",
    );
    await sql(
      "delete from video_story_drafts where expires_at < now()-interval '1 day'",
    );
    const [row] = await sql<{ review_key: string }>(
      `insert into video_story_drafts(customer_id,request_key,business_id,fingerprint,review_key)
      values($1,$2,$3,$4,$5) on conflict do nothing returning review_key`,
      [...values, randomUUID()],
    );
    if (row) {
      if (
        !(await rateLimit("video:director:" + customer, 8, 3600000)).ok ||
        !(await rateLimit("video:director:global", 80, 3600000)).ok
      )
        throw new SpendingError(
          ar
            ? "بلغت حد خطط الإخراج لهذه الساعة."
            : "Hourly director limit reached.",
          429,
        );
      const story = await planOnce(input, plan, photos);
      const updated = await sql(
        `update video_story_drafts set story=$3::jsonb where customer_id=$1 and request_key=$2
        and review_key=$4 and story is null returning review_key`,
        [customer, requestKey, JSON.stringify(story), row.review_key],
      );
      if (!updated.length) throw stale();
      return { story, key: row.review_key };
    }
  }
  const [existing] = await sql<{ review_key: string; story: unknown }>(
    `select review_key,story from video_story_drafts
    where customer_id=$1 and request_key=$2 and business_id=$3 and fingerprint=$4 and expires_at>now()`,
    values,
  );
  if (!existing?.story || (!draft && args.reviewKey !== existing.review_key))
    throw stale();
  return {
    story: parseStory(existing.story, input, plan),
    key: existing.review_key,
  };
}
