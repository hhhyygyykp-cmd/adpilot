"use client";

import { localize } from "@/lib/i18n";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageState } from "@/components/page-state";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";
import { publicationLabelKey } from "@/components/publication-panel";
import type { Campaign } from "@/lib/types";

export default function AdsPage() {
  const { t,language } = useSession();
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ campaigns: Campaign[] }>("/api/campaigns")
      .then((data) => setCampaigns(data.campaigns))
      .catch((err: Error) => setError(err.message));
  }, []);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "saved" | "drafts">("all");
  const filters = { all: localize(language, "All", "الكل"), saved: localize(language, "Saved ads", "المحفوظة"), drafts: localize(language, "Drafts", "المسودات") };
  const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{M}|ـ/gu, "");
  const term = normalize(query.trim());
  const results = (campaigns ?? []).filter(c => {
    if (filter === "saved" && !c.creatives.length) return false;
    if (filter === "drafts" && (c.creatives.length || c.generationStatus === "generating")) return false;
    return !term || [c.productName, c.originalPrompt, c.businessName, c.offer].some(v => v && normalize(v).includes(term));
  });

  const statusLabel: Record<string, string> = {
    drafting: t("ads.statusDrafting"),
    brief_ready: t("ads.statusBrief"),
    confirmed: t("ads.statusConfirmed"),
  };

  return (
    <Shell>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="serif text-4xl">{t("ads.title")}</h1>
        <Link className="py-3 text-sm text-[var(--gold)]" href="/create?studio=video&view=library">
          {localize(language, "My videos →", "فيديوهاتي ←")}
        </Link>
      </div>
      {!campaigns ? <PageState error={!!error} /> : campaigns.length === 0 ? (
        <PageState empty={t("ads.empty")} action={{ href: "/create", label: t("nav.create") }} />
      ) : (
        <>
        <div className="my-5 grid items-center gap-3 md:grid-cols-2">
          <input type="search" value={query} onChange={e => setQuery(e.target.value)}
            aria-label={localize(language, "Search ads", "البحث في الإعلانات")}
            placeholder={localize(language, "Search ads or stores", "ابحث في الإعلانات والمتاجر")}
            className="min-h-12 w-full rounded-xl border border-[var(--line)] bg-[var(--ink-soft)] px-4" />
          <div role="group" aria-label={localize(language, "Filter ads", "تصفية الإعلانات")} className="view-switch">
            {(["all", "saved", "drafts"] as const).map(key =>
              <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{filters[key]}</button>)}
          </div>
        </div>
        <p className="sr-only" aria-live="polite">{localize(language, "Results", "عدد النتائج")} {results.length}</p>
        {!results.length && <div className="py-8 text-center">
          <p>{localize(language, "No matching ads.", "لا توجد إعلانات مطابقة.")}</p>
          <button className="mt-2 py-3 text-[var(--gold)]" onClick={() => { setQuery(""); setFilter("all"); }}>
            {localize(language, "Show all ads", "عرض كل الإعلانات")}
          </button>
        </div>}
        <ul className="grid gap-3">
          {results.map((campaign) => {
            const image = campaign.creatives.find(item => item.kind === "image");
            const published = campaign.publications.find((item) => item.status === "published");
            const latest = campaign.publications[0];
            const href = published ? `/ads/${campaign.id}` : `/create?id=${campaign.id}`;
            return (
            <li key={campaign.id}>
              <Link href={href} className="panel block rounded-2xl p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {image && <Image unoptimized width={128} height={128} src={`/api/creatives/${image.id}`}
                    alt={campaign.productName || campaign.businessName || campaign.originalPrompt} className="size-20 shrink-0 rounded-lg object-contain sm:size-32" />}
                  <div className="min-w-0 flex-[1_1_9rem] break-words">
                    <p className="font-medium">
                      {campaign.productName || campaign.originalPrompt}
                    </p>
                    <p className="mt-1 text-sm text-[var(--muted)]">
                      {t("ads.forBusiness")} {campaign.businessName}
                      {campaign.offer ? ` · ${campaign.offer}` : ""}
                      {campaign.objective ? ` · ${campaign.objective}` : ""}
                      {campaign.conceptSet?.selectedId
                        ? ` · ${campaign.conceptSet.concepts.find((item) => item.id === campaign.conceptSet?.selectedId)?.title || t(`concepts.${campaign.conceptSet.selectedId}`)}`
                        : ""}
                    </p>
                    {latest && latest.status !== "published" ? (
                      <p className="mt-2 text-xs text-[var(--gold)]">{t(publicationLabelKey(latest.status))}</p>
                    ) : null}
                  </div>
                  <span className="max-w-full rounded-full border border-[var(--line)] px-3 py-1 text-xs uppercase tracking-[0.14em] text-[var(--gold)]">
                    {published ? t("ads.published") : statusLabel[campaign.status] ?? campaign.status}
                  </span>
                </div>
              </Link>
              {image && <Link className="inline-flex min-h-11 items-center px-5 py-2 text-sm text-[var(--gold)]" href={`/create?studio=video&id=${campaign.id}&source=${image.id}`}>{localize(language, "Create Video", "إنشاء فيديو")}</Link>}
            </li>
            );
          })}
        </ul>
        </>
      )}
    </Shell>
  );
}
