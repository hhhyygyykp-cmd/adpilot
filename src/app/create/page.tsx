"use client";

import { localize } from "@/lib/i18n";
import { PageState } from "@/components/page-state";
import { confirmGeneration } from "@/lib/confirm-generation";

import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { CampaignStartForm } from "@/components/campaign-start-form";
import { BriefCard } from "@/components/brief-card";
import { StudioLinks } from "@/components/studio-links";
import { VideoStudio } from "@/components/video-studio";
import { FalStudio } from "@/components/fal-studio";
import { ChatThread } from "@/components/chat-thread";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";
import type { Business, Campaign } from "@/lib/types";

function CreateAd() {
  const { t,customer,language } = useSession();
  const [workspace,setWorkspace] = useState("");
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get("id");
  const [loaded, setCampaign] = useState<Campaign | null>(null);
  const campaign = loaded?.id === id ? loaded : null;
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [error, setError] = useState("");
  const [loadFailure, setLoadFailure] = useState<{ id: string; message: string } | null>(null);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (!customer) return;
    api<{ businesses: Business[] }>("/api/businesses")
      .then(async (data) => {
        if (!customer) return;
        if (customer.accountType==="individual" || !data.businesses.length) {
          const result = await api<{id:string}>("/api/account/personal-workspace",{method:"POST",body:JSON.stringify({unnamed:true})});
          setWorkspace(result.id);
          setBusinesses([]);
        } else {
          setWorkspace("");
          setBusinesses(data.businesses);
        }
      })
      .catch((err: Error) => setError(err.message));
  }, [customer]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    api<{ campaign: Campaign }>(`/api/campaigns/${id}`, { signal: controller.signal })
      .then((data) => setCampaign(data.campaign))
      .catch((err: Error) => {
        if (!controller.signal.aborted) setLoadFailure({ id, message: err.message });
      });
    return () => controller.abort();
  }, [id]);

  const active = businesses.find((item) => item.isActive) ?? businesses[0];
  const assistantId = active?.id ?? workspace;
  const loadError = loadFailure?.id === id ? loadFailure.message : "";
  const loading = id ? !campaign && !loadError : !assistantId && !error;
  const studio = "/create?studio=video" + (campaign ? "&id="+campaign.id : "");
  if (params.get("studio")==="video" && !loading && !loadError && customer && (campaign || assistantId)) {
    const source = params.get("source")||campaign?.productPhotoAssetId||campaign?.referenceAssetIds?.[0]||campaign?.creatives.find(c=>c.kind==="image")?.id;
    const finishedAd = campaign?.creatives.some(c => c.kind === "image" && c.id === source);
    return <Shell><VideoStudio key={JSON.stringify([customer.id, id, source, params.get("workspace"), params.get("view")])}
      initialLibrary={params.get("view") === "library"} source={source}
      workspace={campaign?.businessId || params.get("workspace") || assistantId || ""}
      initialTitle={finishedAd ? "" : campaign?.productName??""} initialOffer={finishedAd ? "" : campaign?.offer??""} campaignId={campaign?.id??""}/></Shell>
  }

  return (
    <Shell>
      <h1 className="serif text-4xl">{campaign?.productName || t("create.title")}</h1>
      <StudioLinks assistantId={!campaign && !loading && !loadError ? assistantId || undefined : undefined} video={studio} />
      <p className="mt-2 text-sm text-[var(--muted)]">{t("create.refreshSafe")}</p>
      <p className="mt-2 text-xs text-[var(--muted)]">{t("create.openaiNotice")}</p>
      {campaign && error ? <p role="alert" className="mt-4 text-sm text-[var(--danger)]">{error}</p> : null}
      {(loading || loadError || (!assistantId && !campaign && error)) ? <PageState error={!!loadError || (!loading && !!error)} /> : null}
      {!loading && !campaign && !loadError && assistantId ? (
          <>
          <CampaignStartForm
            key={assistantId}
            businessId={assistantId}
            onStart={(created) => router.replace(`/create?id=${created.id}`)}
            className="panel mt-5 rounded-3xl p-4 md:p-6"
          />
          </>
      ) : null}
      {campaign?.productPhotoAssetId ? (
        <div className="mt-4 flex items-center gap-3 text-sm text-[var(--muted)]">
          <Image src={`/api/assets/${campaign.productPhotoAssetId}`} alt="" width={48} height={48} unoptimized className="size-12 rounded-md border border-[var(--line)] object-contain" />
          {t("create.selectedProductPhoto")}
        </div>
      ) : null}
      {campaign ? (
        <div className="mt-8 grid items-start gap-6 lg:grid-cols-2">
          <div className="lg:sticky lg:top-36">
          {campaign.mediaQuote.wantsVideo && <Link href={studio} className="mb-4 block text-[var(--gold)]">{localize(language, "Create video from this brief", "إنشاء فيديو من هذا الموجز")}</Link>}
          <ChatThread
            messages={campaign.conversation}
            disabled={campaign.status === "confirmed"}
            allowPhoto
            showSkip={campaign.status === "drafting"}
            showSkipRemaining={
              campaign.status === "drafting" &&
              Boolean(campaign.productName && campaign.objective)
            }
            onSend={async (text, photo) => {
              let productPhotoAssetId: string | undefined;
              if (photo) {
                const form = new FormData();
                form.set("kind", "product_photo");
                form.set("file", photo);
                const uploaded = await api<{ assetId: string }>(`/api/businesses/${campaign.businessId}/assets`, { method: "POST", body: form });
                productPhotoAssetId = uploaded.assetId;
              }
              const data = await api<{ campaign: Campaign }>(
                `/api/campaigns/${campaign.id}/message`,
                { method: "POST", body: JSON.stringify({ text, productPhotoAssetId }) },
              );
              setCampaign(data.campaign);
            }}
            onSkip={async () => {
              const data = await api<{ campaign: Campaign }>(
                `/api/campaigns/${campaign.id}/message`,
                { method: "POST", body: JSON.stringify({ skip: true }) },
              );
              setCampaign(data.campaign);
            }}
            onSkipRemaining={async () => {
              const data = await api<{ campaign: Campaign }>(
                `/api/campaigns/${campaign.id}/message`,
                { method: "POST", body: JSON.stringify({ skipRemaining: true }) },
              );
              setCampaign(data.campaign);
            }}
          />
          </div>
          {campaign.status !== "drafting" || campaign.marketingPlan?.contentCalendar ? (
            <div className="max-h-none space-y-4 overflow-y-auto lg:max-h-[calc(100vh-7rem)] lg:pr-1">
            <BriefCard key={campaign.id}
              campaign={campaign}
              generating={generating}
              onUploadArtwork={campaign.status === "confirmed" && campaign.formatPreference !== "video" ? async (file) => {
                setError("");
                setGenerating(true);
                try {
                  const body = new FormData();
                  body.set("file", file);
                  const data = await api<{ campaign: Campaign }>(`/api/campaigns/${campaign.id}/artwork`, { method: "POST", body });
                  setCampaign(data.campaign);
                } catch (err) {
                  setError(err instanceof Error ? err.message : t("common.error"));
                } finally {
                  setGenerating(false);
                }
              } : undefined}
              onGenerate={
                campaign.status === "confirmed"
                  ? async (body) => {
                      setError("");
                      setGenerating(true);
                      try {
                        const path = `/api/campaigns/${campaign.id}/generate`;
                        const paid = body.authorizePaid && (body.referencePreview?.action === "generate" ||
                          (body.regenerateStill ? campaign.mediaQuote.still.usd : campaign.mediaQuote.totalUsd) > 0);
                        const payload = paid ? await confirmGeneration(path, {...body,revision:campaign.updatedAt}) : body;
                        if (!payload) return;
                        const data = await api<{ campaign: Campaign }>(
                          path,
                          { method: "POST", body: JSON.stringify(payload) },
                        );
                        setCampaign(data.campaign);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : t("common.error"));
                      } finally {
                        setGenerating(false);
                      }
                    }
                  : undefined
              }
              onChooseConcept={async (body) => {
                const data = await api<{ campaign: Campaign }>(
                  `/api/campaigns/${campaign.id}/concept`,
                  { method: "POST", body: JSON.stringify(body) },
                );
                setCampaign(data.campaign);
              }}
              onConfirm={
                campaign.status === "brief_ready"
                  ? async (adContact) => {
                      setError("");
                      try {
                        const data = await api<{ campaign: Campaign }>(
                          `/api/campaigns/${campaign.id}/confirm`,
                          { method: "POST", body: JSON.stringify({ adContact }) },
                        );
                        setCampaign(data.campaign);
                      } catch (err) { setError(err instanceof Error ? err.message : t("common.error")); }
                    }
                  : undefined
              }
              onApprove={
                campaign.status === "confirmed" && campaign.creatives.length > 0
                  ? async (body) => {
                      const data = await api<{ campaign: Campaign }>(
                        `/api/campaigns/${campaign.id}/approve`,
                        { method: "POST", body: JSON.stringify(body) },
                      );
                      setCampaign(data.campaign);
                    }
                  : undefined
              }
              onWithdraw={async (publicationId) => {
                const data = await api<{ campaign: Campaign }>(
                  `/api/campaigns/${campaign.id}/publication`,
                  {
                    method: "POST",
                    body: JSON.stringify({ action: "withdraw", publicationId }),
                  },
                );
                setCampaign(data.campaign);
              }}
            />
            </div>
          ) : (
            <aside className="panel rounded-3xl p-5 text-sm text-[var(--muted)]">
              <p>
                {t("home.active")} {campaign.businessName || active?.name}
              </p>
              {campaign.marketingPlan?.history?.[0] ? (
                <p className="mt-3">
                  {t("strategy.history")}:{" "}
                  {[
                    campaign.marketingPlan.history[0].productName,
                    campaign.marketingPlan.history[0].offer,
                    campaign.marketingPlan.history[0].objective,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              ) : null}
              {campaign.marketingPlan?.reusedFromHistory?.length ? (
                <p className="mt-3 text-[var(--gold)]">
                  {t("strategy.reused")} {campaign.marketingPlan.reusedFromHistory.join(" · ")}
                </p>
              ) : null}
              <p className="mt-3">{t("create.generationOff")}</p>
            </aside>
          )}
        </div>
      ) : null}
      <FalStudio kinds={["image","logo"]} />
    </Shell>
  );
}

export default function CreatePage() {
  return (
    <Suspense>
      <CreateAd />
    </Suspense>
  );
}
