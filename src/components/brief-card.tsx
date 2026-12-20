"use client";

import { ContactPicker, type ContactState } from "./ad-contact";
import { parseContact } from "@/lib/ad-contact";

import { useState } from "react";
import type { Campaign, ConceptId, InterpretedBrief } from "@/lib/types";
import { ConceptPicker } from "./concept-picker";
import { MediaCard } from "./media-card";
import { StrategyCard } from "./strategy-card";
import { useSession } from "./providers";

export function BriefCard({
  campaign,
  onConfirm,
  onChooseConcept,
  onGenerate,
  onUploadArtwork,
  onApprove,
  onWithdraw,
  generating,
}: {
  campaign: Campaign;
  onConfirm?: (choice: ContactState) => Promise<void>;
  onChooseConcept?: (body: {
    conceptId?: ConceptId;
    useRecommended?: boolean;
  }) => Promise<void>;
  onGenerate?: (body: { authorizePaid?: boolean; video?: boolean; regenerateStill?: boolean; referencePreview?: import("@/lib/types").ReferencePreviewRequest }) => Promise<void>;
  onUploadArtwork?: (file: File) => Promise<void>;
  onApprove?: (body: {
    creativeId: string;
    caption: string;
    requestedAt: string;
  }) => Promise<void>;
  onWithdraw?: (publicationId: string) => Promise<void>;
  generating?: boolean;
}) {
  const { t, language } = useSession();
  const [choice, setChoice] = useState<ContactState>();
  const [submitting, setSubmitting] = useState(false);
  const valid = choice?.workspace === campaign.businessId && parseContact(choice, language);
  const brief = campaign.interpretedBrief as Partial<InterpretedBrief>;
  const businessName = campaign.businessName || brief.businessName || "";
  const format = campaign.formatPreference
    ? t(`brief.${campaign.formatPreference}`)
    : t("brief.none");
  const rows = [
    [t("brief.business"), businessName || t("brief.none")],
    [t("brief.product"), campaign.productName || t("brief.none")],
    [t("brief.offer"), campaign.offer || t("brief.none")],
    [t("brief.objective"), campaign.objective || t("brief.none")],
    [t("brief.format"), format],
    campaign.audienceNote ? [t("brief.audience"), campaign.audienceNote] : null,
  ].filter(Boolean) as string[][];
  const canConfirm = campaign.status === "brief_ready" && Boolean(onConfirm) && Boolean(campaign.conceptSet?.selectedId);
  const calendar = campaign.marketingPlan?.contentCalendar;
  return (
    <div className="space-y-4">
      <section className="panel rounded-3xl p-5">
        <p className="text-xs uppercase tracking-[0.22em] text-[var(--gold)]">{t("create.summaryTitle")}</p>
        <dl className="mt-4 grid grid-cols-2 gap-3">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt className="text-[11px] uppercase tracking-[0.14em] text-[var(--muted)]">{label}</dt>
              <dd className="mt-0.5 text-sm">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-[var(--gold-deep)]">
          {campaign.generationStatus === "ready" ? t("media.freeNote") : t("create.generationOff")}
        </p>
        {campaign.status === "brief_ready" && onConfirm && !campaign.conceptSet?.selectedId ? (
          <p className="mt-3 text-sm text-[var(--muted)]">{t("concepts.needPick")}</p>
        ) : null}
        {campaign.status === "brief_ready" && onConfirm && (
          <ContactPicker key={campaign.businessId} workspace={campaign.businessId} choice={choice} onChange={setChoice}/>
        )}
        {canConfirm ? (
          <button
            type="button"
            disabled={!valid || submitting}
            onClick={async () => {
              if (!valid || !choice || submitting) return;
              setSubmitting(true);
              try { await onConfirm?.(choice); } finally { setSubmitting(false); }
            }}
            className="mt-4 rounded-full disabled:opacity-40 bg-[var(--gold)] px-5 py-2.5 text-sm font-medium text-[var(--ink)]"
          >
            {t("create.confirm")}
          </button>
        ) : null}
        {campaign.status === "confirmed" ? (
          <p className="mt-4 text-sm text-[var(--ok)]">{t("create.confirmed")} <bdi>{campaign.marketingPlan?.adContact?.line}</bdi></p>
        ) : null}
      </section>
      {campaign.marketingPlan?.framework ? <StrategyCard plan={campaign.marketingPlan} /> : null}
      {calendar?.entries.length ? (
        <details className="panel rounded-3xl p-5">
          <summary className="cursor-pointer font-medium">{t("brief.calendar")} · {calendar.entries.length}</summary>
          <ol className="mt-4 grid gap-4 divide-y divide-[var(--line)]">
            {calendar.entries.map((entry) => (
              <li key={entry.date} className="pt-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>{entry.concept}</strong>
                  <time dateTime={entry.date} className="text-[var(--muted)]">{entry.date}</time>
                </div>
                <p className="mt-1 text-[var(--muted)]">{[...entry.products, entry.objective, t(`brief.${entry.format}`)].join(" · ")}</p>
                <p className="mt-2">{entry.copyDirection}</p>
                <p className="mt-1 text-[var(--muted)]">{entry.visualDirection}</p>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <ConceptPicker
        campaign={campaign}
        onChoose={campaign.status === "brief_ready" ? onChooseConcept : undefined}
      />
      <MediaCard
        campaign={campaign}
        onGenerate={onGenerate}
        onUploadArtwork={onUploadArtwork}
        onApprove={onApprove}
        onWithdraw={onWithdraw}
        busy={generating}
      />
    </div>
  );
}
