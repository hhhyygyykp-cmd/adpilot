"use client";

import { useState } from "react";
import Link from "next/link";
import type { Campaign, CampaignCreative } from "@/lib/types";
import { REFERENCE_PREVIEW_PROVIDER } from "@/lib/creative/reference-image";
import { PublicationPanel } from "./publication-panel";
import type { ArtStyle, ImageFrame, BrandFont, Backdrop } from "@/lib/creative/art-direction";
import { localize } from "@/lib/i18n";
import { useSession } from "./providers";

export function MediaCard({
  campaign,
  onGenerate,
  onUploadArtwork,
  onApprove,
  onWithdraw,
  busy,
}: {
  campaign: Campaign;
  onGenerate?: (body: { authorizePaid?: boolean; video?: boolean; regenerateStill?: boolean; referencePreview?: import("@/lib/types").ReferencePreviewRequest }) => Promise<void>;
  onUploadArtwork?: (file: File) => Promise<void>;
  onApprove?: (body: {
    creativeId: string;
    caption: string;
    requestedAt: string;
  }) => Promise<void>;
  onWithdraw?: (publicationId: string) => Promise<void>;
  busy?: boolean;
}) {
  const { t, customer, language } = useSession();
  const [artStyle, setArt] = useState<ArtStyle>("auto");
  const [frame, setFrame] = useState<ImageFrame>("auto");
  const [brandFont, setFont] = useState<BrandFont>("auto");
  const [backdrop,setBackdrop]=useState<Backdrop | "">("");
  const [editTitle, setTitle] = useState("");
  const [editSupport, setSupport] = useState("");
  const tr = (en:string,ar:string)=>localize(language,en,ar);
  const choice = "mt-1 block min-h-11 w-full rounded-xl border border-[var(--line)] bg-[var(--ink-soft)] px-3";
  const paidApproved = Boolean(customer);
  const [authorized, setAuthorized] = useState(false);
  const images = campaign.creatives.filter((item) => item.kind === "image" && item.provider !== "local");
  const videos = campaign.creatives.filter((item) => item.kind === "video");
  const quote = campaign.mediaQuote;
  const usesProductPhoto = Boolean(campaign.productPhotoAssetId || campaign.referenceAssetIds?.length);
  const textImage = usesProductPhoto ? undefined : quote.textImage;
  const needsImage = !usesProductPhoto && campaign.formatPreference !== "video" && !quote.canRecoverVideo &&
    !quote.chargesStill && !quote.wantsVideo;
  const canRequestImage = !campaign.hasSavedReference || campaign.marketingPlan?.campaignPreferences?.pendingVisualRevision;
  if (campaign.status !== "confirmed") return null;
  const total = `$${quote.totalUsd.toFixed(3)}`;
  const canBuyStill = quote.chargesStill && quote.still.remaining > 0;
  const canBuyVideo = Boolean(quote.video && quote.video.remaining > 0);
  const canPay = paidApproved && authorized && (canBuyStill || canBuyVideo || images.length > 0 || videos.length > 0);
  const canRegenerate = paidApproved && quote.keyConfigured && quote.still.usd > 0 && quote.still.remaining > 0
    && campaign.creativeSource === "generated" && images.some((image) => image.provider === "fal");

  return (
    <section className="panel rounded-3xl p-5">
      <p className="text-xs uppercase tracking-[0.22em] text-[var(--gold)]">{t("media.title")}</p>
      {onUploadArtwork ? (
        <label className="mt-3 block space-y-2 text-sm">
          <span>{t("media.uploadArtwork")}</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy}
            onChange={(event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              input.value = "";
              if (file) void onUploadArtwork(file);
            }}
            className="block w-full text-xs file:mr-3 file:rounded-full file:border-0 file:bg-[var(--gold)] file:px-4 file:py-2 file:text-[var(--ink)]"
          />
        </label>
      ) : null}
      {usesProductPhoto ? (
        <p className="mt-3 text-sm text-[var(--muted)]">{t("media.photoNote")}</p>
      ) : textImage || needsImage ? (
        <div className="mt-3 space-y-2 text-sm">
          {textImage?.available ? <>
            <p>{textImage.label} · {localize(language,"Maximum","الحد الأقصى")} ${textImage.usd.toFixed(2)}</p>
            {textImage.illustrative && <p>{localize(language,"Generated illustration. Upload your own photo for an exact match.","صورة توضيحية. ارفع صورتك الأصلية للمطابقة الدقيقة.")}</p>}
          </> : <p>{localize(language,"Add a product photo or review the subject with the assistant.","أضف صورة المنتج أو راجع موضوع الإعلان مع المساعد.")}</p>}
        </div>
      ) : (
        <div className="mt-3 rounded-2xl border border-[var(--line)] p-4 text-sm leading-6">
          <p className="text-xs uppercase tracking-[0.16em] text-[var(--gold)]">{t("media.estimate")}</p>
          {quote.chargesStill || images.length > 0 ? (
            <p className="mt-2">
              {t("media.stillLine")} {quote.still.label} · {quote.still.model} · ${quote.still.usd.toFixed(3)} ·{" "}
              {quote.still.remaining}/{quote.still.limit} {t("media.left")}
            </p>
          ) : null}
          {quote.video ? (
            <p className="mt-1">
              {t("media.videoLine")} {quote.video.label} · {quote.video.model} · {quote.video.seconds}s · $
              {quote.video.usd.toFixed(3)} · {quote.video.remaining}/{quote.video.limit} {t("media.left")}
            </p>
          ) : (
            <p className="mt-1 text-[var(--muted)]">{t("media.noVideo")}</p>
          )}
          <p className="mt-2 font-medium">
            {t("media.total")} {total}
          </p>
          {quote.waitingForKey ? <p className="mt-2 text-[var(--gold-deep)]">{t("media.waitingKey")}</p> : null}
        </div>
      )}
      {campaign.generationNote && !campaign.generationNote.startsWith("Local preview still") ? (
        <p className="mt-3 text-sm leading-6 text-[var(--muted)]">{campaign.generationNote}</p>
      ) : !usesProductPhoto ? (
        <p className="mt-3 text-sm text-[var(--muted)]">{t("media.freeNote")}</p>
      ) : null}
      {images.map((item) => (
        <CreativeBlock
          key={item.id}
          campaign={campaign}
          creative={item}
          onApprove={onApprove}
          onWithdraw={onWithdraw}
        />
      ))}
      {videos.map((item) => (
        <CreativeBlock
          key={item.id}
          campaign={campaign}
          creative={item}
          onApprove={onApprove}
          onWithdraw={onWithdraw}
        />
      ))}
      {onGenerate && (textImage || quote.referenceEdit || campaign.hasSavedReference) && (
        <fieldset className="my-4 grid gap-3 text-sm sm:grid-cols-2" disabled={busy}>
          <legend className="mb-3 text-[var(--gold)]">{tr("Art direction","الإخراج البصري")}</legend>
          {canRequestImage && <label>{tr("Photography","التصوير")}
            <select className={choice} value={artStyle} onChange={e=>setArt(e.target.value as ArtStyle)}>
              <option value="auto">{tr("Automatic","تلقائي")}</option>
              <option value="product">{tr("Product studio","تصوير المنتج")}</option>
              <option value="lifestyle">{tr("Lifestyle","أسلوب حياة")}</option>
              <option value="luxury">{tr("Luxury","فاخر")}</option>
              <option value="promotion">{tr("Promotional","ترويجي")}</option>
            </select></label>}
          <label>{tr("Format","المقاس")}
            <select className={choice} value={frame} onChange={e=>setFrame(e.target.value as ImageFrame)}>
              <option value="auto">{tr("Original","الأصلي")}</option>
              <option value="feed">4:5 · {tr("Feed","منشور")}</option>
              <option value="story">9:16 · {tr("Story","قصة")}</option>
              <option value="square">1:1 · {tr("Square","مربع")}</option>
            </select></label>
          <label>{tr("Headline font","خط العنوان")}
            <select className={choice} value={brandFont} onChange={e=>setFont(e.target.value as BrandFont)}>
              <option value="auto">{tr("Automatic","تلقائي")}</option>
              <option value="sans">{tr("Modern","عصري")}</option>
              <option value="editorial">{tr("Editorial","تحريري")}</option>
            </select></label>
          {campaign.hasSavedReference && !campaign.marketingPlan?.campaignPreferences?.pendingVisualRevision && <>
            <label>{tr("Frame background","خلفية الإطار")}
              <select className={choice} value={backdrop} onChange={e=>setBackdrop(e.target.value as Backdrop | "")}>
                <option value="">{tr("Keep current","إبقاء الحالي")}</option>
                <option value="auto">{tr("Original","الأصلي")}</option>
                <option value="light">{tr("Light","فاتحة")}</option>
                <option value="dark">{tr("Dark","داكنة")}</option>
                <option value="brand">{tr("Brand color","لون المتجر")}</option>
              </select></label>
            <label>{tr("Headline","العنوان")}<input className={choice} dir="auto" maxLength={100} value={editTitle} placeholder={campaign.marketingPlan?.referenceRenderCopy?.headline} onChange={e=>setTitle(e.target.value)}/></label>
            <label>{tr("Supporting text","النص المساند")}<input className={choice} dir="auto" maxLength={160} value={editSupport} placeholder={campaign.marketingPlan?.referenceRenderCopy?.supportingCopy} onChange={e=>setSupport(e.target.value)}/></label>
            <p className="self-end text-[var(--muted)]">{tr("Reuse the saved image for free.","يمكنك تعديل الصورة المحفوظة مجانًا.")}</p>
          </>}
        </fieldset>
      )}
      {onGenerate && usesProductPhoto && quote.referenceEdit && canRequestImage ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button"
            disabled={busy || !paidApproved || !quote.referenceEdit.available || quote.still.remaining === 0}
            onClick={() => {
              const edit = quote.referenceEdit;
              const assetIds = campaign.referenceAssetIds?.length ? campaign.referenceAssetIds : (campaign.productPhotoAssetId ? [campaign.productPhotoAssetId] : []);
              if (edit && assetIds.length) {
                void onGenerate({ authorizePaid: true, referencePreview: { action: "generate", model: edit.model, usd: edit.usd, assetIds, artStyle, frame, brandFont, campaignRevision:campaign.updatedAt } });
              }
            }}
            className="rounded-full border border-[var(--line)] px-5 py-2.5 text-sm disabled:opacity-40"
          >
            {t("media.referencePreview")} · {quote.referenceEdit.label} · $${quote.referenceEdit.usd.toFixed(3)}
          </button>
        </div>
      ) : null}
      {onGenerate && campaign.hasSavedReference && !campaign.marketingPlan?.campaignPreferences?.pendingVisualRevision ? (
        <button type="button" disabled={busy || campaign.generationStatus === "generating"}
          onClick={() => void onGenerate({ referencePreview: { action: "render", backdrop:backdrop||undefined, frame:frame==="auto"?undefined:frame, brandFont:brandFont==="auto"?undefined:brandFont,
            headline:editTitle.trim() || undefined, supportingCopy:editSupport.trim() || undefined,
            elements:editSupport.trim()?{support:true}:undefined } })}
          className="mt-4 rounded-full border border-[var(--line)] px-5 py-2.5 text-sm disabled:opacity-40"
        >
          {t("media.refreshReferenceLayout")}
        </button>
      ) : null}
      {onGenerate && usesProductPhoto ? (
        <button type="button" disabled={busy}
          onClick={() => onGenerate({ authorizePaid: false, video: quote.wantsVideo })}
          className="mt-4 rounded-full bg-[var(--gold)] px-5 py-2.5 text-sm font-medium text-[var(--ink)] disabled:opacity-40"
        >
          {busy ? t("media.workingPhoto") : t("media.generateFromPhoto")}
        </button>
      ) : textImage || needsImage ? (
        onGenerate && textImage?.available && canRequestImage && (
          <button type="button"
            disabled={busy || !paidApproved || campaign.generationStatus === "generating" || !quote.still.remaining}
            onClick={() => void onGenerate({authorizePaid:true,referencePreview:{
              action:"generate", imageMode:"text", artStyle, frame, brandFont, model:textImage.model, usd:textImage.usd,
              assetIds:[], campaignRevision:campaign.updatedAt,
            }})}
            className="mt-4 rounded-full bg-[var(--gold)] px-5 py-2.5 text-sm font-medium text-[var(--ink)] disabled:opacity-40"
          >{busy ? t("media.workingPaid") : localize(language,"Review image quote","راجع تكلفة الصورة")}</button>
        )
      ) : onGenerate ? (
        <div className="mt-4 space-y-3">
          {!paidApproved ? <p className="text-sm text-[var(--gold)]">{t("media.paidApprovalRequired")}</p> : null}
          <label className="flex items-start gap-3 text-sm leading-6">
            <input
              type="checkbox"
              disabled={!paidApproved}
              checked={authorized && paidApproved}
              onChange={(event) => setAuthorized(event.target.checked)}
              className="mt-1"
            />
            <span>
              {t("media.authorize")} {total}
            </span>
          </label>
          <button
            type="button"
            disabled={busy || !canPay}
            onClick={() => onGenerate({ authorizePaid: true, video: quote.wantsVideo })}
            className="rounded-full bg-[var(--gold)] px-5 py-2.5 text-sm font-medium text-[var(--ink)] disabled:opacity-40"
          >
            {busy ? t("media.workingPaid") : t("media.generatePaid")}
          </button>
          {canRegenerate ? (
            <button
              type="button"
              disabled={busy || campaign.generationStatus === "generating"}
              onClick={() => {
                if (window.confirm(`${t("media.confirmNewImage")} $${quote.still.usd.toFixed(3)}?`)) {
                  void onGenerate({ authorizePaid: true, regenerateStill: true });
                }
              }}
              className="ml-3 rounded-full border border-[var(--line)] px-5 py-2.5 text-sm disabled:opacity-40"
            >
              {t("media.newImage")} · ${quote.still.usd.toFixed(3)}
            </button>
          ) : null}
          {quote.canRecoverVideo ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onGenerate({ authorizePaid: false, video: false })}
              className="ml-3 rounded-full border border-[var(--line)] px-5 py-2.5 text-sm disabled:opacity-40"
            >
              {busy ? t("media.workingPaid") : t("media.again")}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function CreativeBlock({
  campaign,
  creative,
  onApprove,
  onWithdraw,
}: {
  campaign: Campaign;
  creative: CampaignCreative;
  onApprove?: (body: { creativeId: string; caption: string; requestedAt: string }) => Promise<void>;
  onWithdraw?: (publicationId: string) => Promise<void>;
}) {
  const { t } = useSession();
  const publication = campaign.publications.find((item) => item.creativeId === creative.id);
  const [editedCaption, setEditedCaption] = useState<string>();
  const caption = editedCaption ?? campaign.suggestedCaption ?? "";
  const [requestedAt, setRequestedAt] = useState(
    publication?.requestedAt ? publication.requestedAt.slice(0, 16) : "",
  );
  const [busy, setBusy] = useState(false);
  return (
    <div className="mt-4">
      {creative.kind === "video" ? (
        <video src={`/api/creatives/${creative.id}`} controls playsInline className="w-full rounded-2xl" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/creatives/${creative.id}`}
          alt={campaign.productName || "Generated advertisement"}
          className="w-full rounded-2xl"
        />
      )}
      <div className="mt-2 flex items-center justify-between text-xs text-[var(--muted)]">
        <span>
          {creative.provider} · {creative.kind}
        </span>
        <a href={`/api/creatives/${creative.id}?download=1`} className="text-[var(--gold)]">
          {creative.kind === "video" ? t("media.downloadVideo") : t("media.download")}
        </a>
      </div>
      {publication ? (
        <>
          <PublicationPanel
            publication={publication}
            showWithdraw={Boolean(onWithdraw)}
            onWithdraw={
              onWithdraw
                ? async () => {
                    setBusy(true);
                    try {
                      await onWithdraw(publication.id);
                    } finally {
                      setBusy(false);
                    }
                  }
                : undefined
            }
          />
          {publication.status === "published" ? (
            <Link href={`/ads/${campaign.id}`} className="mt-3 inline-block text-sm text-[var(--gold)]">
              {t("ads.publishedTitle")}
            </Link>
          ) : null}
        </>
      ) : onApprove && creative.provider !== REFERENCE_PREVIEW_PROVIDER ? (
        <form
          className="mt-4 space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            try {
              await onApprove({
                creativeId: creative.id,
                caption,
                requestedAt,
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="text-sm text-[var(--muted)]">{t("ads.approveHint")}</p>
          <label className="block text-sm">
            {t("ads.instagramCaption")}
            <textarea
              value={caption}
              onChange={(event) => setEditedCaption(event.target.value)}
              rows={4}
              maxLength={2200}
              className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3"
            />
          </label>
          <label className="block text-sm">
            {t("ads.requestedDate")}
            <input
              type="datetime-local"
              value={requestedAt}
              onChange={(event) => setRequestedAt(event.target.value)}
              className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="rounded-full bg-[var(--gold)] px-5 py-2.5 text-sm font-medium text-[var(--ink)] disabled:opacity-40"
          >
            {t("ads.approve")}
          </button>
        </form>
      ) : null}
    </div>
  );
}
