import type { Campaign } from "../types";
import { likenessSubjectKinds } from "./brief";

export type CampaignStage = "drafting" | "review_brief" | "approve_quote" | "generating" | "review_preview" | "ready" | "blocked";
export type CampaignBlocker = "paid_generation_not_approved" | "provider_unavailable" | "video_only" | "needs_subject" | "limit_reached";

export type CampaignState = {
  id: string;
  revision?: string;
  stage: CampaignStage;
  blocker: CampaignBlocker | null;
  headline: string | null;
  subject: string | null;
  quoteUsd: number | null;
  illustrative: boolean;
  photoAttached: boolean;
  lastGenerationFailed: boolean;
  video: boolean;
  pendingVisualRevision: boolean;
};

const assistantPreviewProviders = new Set(["reference-image-preview", "sunburst-text-preview"]);

/** The single source of truth for what the customer can do next with an assistant campaign. */
export function campaignState(campaign: Campaign, paidGenerationApproved: boolean): CampaignState {
  const brief = campaign.marketingPlan?.creativeBrief ?? null;
  const photoAttached = Boolean(campaign.referenceAssetIds?.length);
  const media = campaign.mediaQuote;
  const still = photoAttached ? media.referenceEdit : media.textImage;
  const video = !still && !media.imageBlocker && media.wantsVideo && media.chargesVideo && media.video
    ? { usd: media.totalUsd, available: media.keyConfigured } : null;
  const quote = still ?? video;
  const preview = campaign.creatives.find(item => item.provider !== "local");
  const base = {
    id: campaign.id,
    revision: campaign.updatedAt,
    headline: brief?.headline ?? null,
    subject: brief?.subject?.name ?? campaign.productName ?? null,
    quoteUsd: quote?.usd ?? null,
    illustrative: !photoAttached && Boolean(media.textImage?.illustrative || (brief?.subject && likenessSubjectKinds.includes(brief.subject.kind))),
    photoAttached,
    lastGenerationFailed: campaign.generationStatus === "failed",
    pendingVisualRevision: campaign.marketingPlan?.campaignPreferences?.pendingVisualRevision === true,
    blocker: null,
    video: false,
  };
  if (campaign.status === "drafting") return { ...base, stage: "drafting" };
  if (campaign.status === "brief_ready") return { ...base, stage: "review_brief" };
  if (campaign.generationStatus === "generating") return { ...base, stage: "generating" };
  if (preview && !base.pendingVisualRevision) {
    const approved = preview.previewApproved || !assistantPreviewProviders.has(preview.provider);
    return { ...base, stage: approved ? "ready" : "review_preview" };
  }
  const blocker: CampaignBlocker | null = media.imageBlocker
    ?? (!quote || !quote.available ? "provider_unavailable"
      : still && media.still.remaining <= 0 ? "limit_reached"
      : !paidGenerationApproved ? "paid_generation_not_approved" : null);
  return { ...base, stage: blocker ? "blocked" : "approve_quote", blocker, video: Boolean(video) };
}

const usd = (value: number) => `$${value.toFixed(2)}`;

export function campaignStateReply(state: CampaignState, language: import("../types").Language): string {
  const ar = language === "ar";
  const title = state.headline ? (ar ? `«${state.headline}»` : `“${state.headline}”`) : ar ? "الإعلان" : "your ad";
  const failed = state.lastGenerationFailed
    ? ar ? "محاولة التوليد السابقة لم تكتمل ولم يُحفظ أي إعلان. " : "The last generation attempt didn’t finish, and no ad was saved. "
    : "";
  const illustrative = state.illustrative
    ? ar
      ? ` بدون صورتك الحقيقية ستكون صورة ${state.subject ?? "الإعلان"} توضيحية وليست مطابقة لما تملكه. أرفق صورة إن أردت ظهوره كما هو.`
      : ` Without your own photo, the ${state.subject ?? "subject"} will be an illustrative image, not your exact one. Attach a photo if you want the real one shown.`
    : "";
  switch (state.stage) {
    case "drafting":
      return ar ? "ما زلنا نجهز هذا الإعلان. أخبرني ماذا تريد أن تعلن عنه وسأكتب الموجز." : "We’re still shaping this ad. Tell me what you want to advertise and I’ll draft the brief.";
    case "review_brief":
      return ar ? `موجز ${title} جاهز في بطاقة الإعلان أدناه. راجعه واضغط «اعتماد الموجز»، أو أخبرني بما تريد تغييره.`
        : `The brief for ${title} is ready in the ad card below. Review it and tap Approve brief, or tell me what to change.`;
    case "approve_quote":
      if (state.video) {
        return failed + (ar
          ? `الموجز معتمد. توليد الفيديو يكلف حتى ${usd(state.quoteUsd ?? 0)}. اضغط «راجع تكلفة الفيديو» في البطاقة أدناه لاعتماد المبلغ.`
          : `The brief is approved. The video costs up to ${usd(state.quoteUsd ?? 0)}. Tap Review video quote on the card below to approve the charge.`);
      }
      return failed + (ar
        ? `الموجز معتمد. الخطوة التالية هي الصورة: توليد ${title} يكلف حتى ${usd(state.quoteUsd ?? 0)}. اضغط «راجع تكلفة الصورة» في البطاقة أدناه لاعتماد المبلغ، وسيظهر الإعلان هنا.${illustrative}`
        : `The brief is approved. Next is the image: generating ${title} costs up to ${usd(state.quoteUsd ?? 0)}. Tap Review image quote on the card below to approve the charge, and the ad will appear here.${illustrative}`);
    case "generating":
      return ar ? "يتم توليد صورة الإعلان الآن. ستظهر في البطاقة أدناه عند اكتمالها." : "Your ad image is being generated now. It will appear in the card below when it’s ready.";
    case "review_preview":
      return ar ? "إعلانك جاهز في البطاقة أدناه. اعتمده لحفظه ومشاركته، أو أخبرني بما تريد تعديله."
        : "Your ad is ready in the card below. Approve it to save and share it, or tell me what to change.";
    case "ready":
      if (state.pendingVisualRevision) {
        return ar
          ? "الصورة المحفوظة ما زالت الإعلان الأصلي. الزاوية أو النسخة الجديدة تحتاج موافقة على التكلفة في البطاقة أدناه، وبدون صورة لذلك المنظور تبقى توضيحية وليست صورة لسيارتك."
          : "The saved image is still the original ad. Another angle or variation needs the quote on the card below approved before I generate it. Without your photo of that view, it is illustrative, not a photograph of your vehicle.";
      }
      return ar ? "إعلانك النهائي في البطاقة أدناه. يمكنك مشاركته أو تنزيله، أو طلب تعديل مني."
        : "Your finished ad is in the card below. You can share or download it, or ask me for a revision.";
    case "blocked":
      return failed + blockedReply(state, ar);
  }
}

function blockedReply(state: CampaignState, ar: boolean): string {
  switch (state.blocker) {
    case "paid_generation_not_approved":
      return ar
        ? `الموجز معتمد، لكن التوليد المدفوع غير مفعّل لحسابك بعد${state.quoteUsd !== null ? ` (تكلفة الصورة حتى ${usd(state.quoteUsd)})` : ""}. يجب أن يفعّله مسؤول AdPilot قبل أن أتمكن من إنشاء الصورة. لم يتم خصم أي مبلغ.`
        : `The brief is approved, but paid generation isn’t enabled for your account yet${state.quoteUsd !== null ? ` (the image would cost up to ${usd(state.quoteUsd)})` : ""}. An AdPilot admin needs to enable it before I can create the image. Nothing has been charged.`;
    case "provider_unavailable":
      return ar ? "الموجز معتمد، لكن خدمة توليد الصور غير متاحة على هذا الخادم الآن، لذلك لا أستطيع إعطاء تكلفة أو إنشاء الصورة. لم يتم خصم أي مبلغ."
        : "The brief is approved, but the image service isn’t available on this server right now, so I can’t quote or create the image yet. Nothing has been charged.";
    case "video_only":
      return ar ? "موجز الفيديو جاهز. افتح استوديو الفيديو لمراجعة النص المقترح وتعديله. الصور اختيارية، وستراجع السعر قبل التوليد المدفوع."
        : "Your video brief is ready. Open Video Studio to review and edit the suggested prompt. Photos are optional, and you’ll review the price before paid generation.";
    case "limit_reached":
      return ar ? "استخدمت هذه الحملة كل محاولات توليد الصور المدفوعة. ابدأ إعلاناً جديداً أو اطلب تعديل الصورة الحالية."
        : "This campaign has used all of its paid image generations. Start a new ad or ask me to revise the existing image.";
    default:
      return ar ? "الموجز معتمد، لكني أحتاج أن أعرف بالضبط ما الذي سيظهر في الإعلان قبل أن أعطيك تكلفة الصورة. أخبرني بما تعلن عنه أو أرفق صورة."
        : "The brief is approved, but I still need to know exactly what the ad shows before I can quote the image. Tell me what you’re advertising or attach a photo.";
  }
}

/** A reply may describe the saved image. It may not invent a finished revision or a ready image the state does not have. */
export function replyContradictsCampaign(reply: string, state: { stage: string; pendingVisualRevision?: boolean; quoteUsd?: number | null; imageQuoteUsd?: number | null }): boolean {
  if (state.stage !== "drafting" && /(?:المسود[ةه]|الموجز)\s+(?:ما (?:انحفظ|تحفظ)|مش محفوظ|لم (?:يتم |يُ?|تُ?)?حفظ)|(?:draft|brief) (?:was not|wasn['’]t|hasn['’]t been|isn['’]t|is not) saved/iu.test(reply)) return true;
  const claimsSavedImage = /your finished ad|إعلانك النهائي|\b(?:ad image|new image|image|artwork) (?:is|has been) (?:already )?(?:generated|finished|ready)|\b(?:the|your) ad (?:is|has been) (?:already )?(?:generated|finished)|(?:اكتمل|تم توليد) (?:الصورة|الإعلان)|الصورة جاهزة/iu.test(reply);
  const namesApproval = /quote|approve|original|موافقة|التكلفة|الأصلي/i.test(reply);
  if (state.pendingVisualRevision && (claimsSavedImage || /revision is (?:done|complete|ready)|التعديل جاهز/i.test(reply)) && !namesApproval) return true;
  if (claimsSavedImage && state.stage !== "ready" && state.stage !== "review_preview") return true;
  if (/\b(?:i (?:have )?(?:charged|approved the charge|published|scheduled)|payment (?:went through|was processed))\b|تم (?:الخصم|الدفع|النشر|الجدولة)/iu.test(reply)) return true;
  const quoted = state.quoteUsd ?? state.imageQuoteUsd;
  if (typeof quoted === "number" && state.stage === "approve_quote" && namesApproval) {
    const amounts = [...reply.matchAll(/\$\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:USD|دولار)/giu)];
    if (amounts.some((amount) => Number(amount[1] ?? amount[2]) !== quoted)) return true;
  }
  const claimsNewImage = /new image is ready|revised image is|revision is ready|الصورة الجديدة جاهزة|التعديل جاهز/i.test(reply);
  return claimsNewImage && (state.pendingVisualRevision === true || !["ready", "review_preview"].includes(state.stage));
}

/** Compact, model-facing summary of the active campaign. */
export function campaignStateContext(state: CampaignState) {
  return {
    stage: state.stage, blocker: state.blocker, headline: state.headline, subject: state.subject,
    imageQuoteUsd: state.quoteUsd, illustrativeImage: state.illustrative, photoAttached: state.photoAttached,
    lastGenerationFailed: state.lastGenerationFailed, savedImage: ["ready", "review_preview"].includes(state.stage),
    pendingVisualRevision: state.pendingVisualRevision,
  };
}
