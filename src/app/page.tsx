"use client";

import { isRTL, localize } from "@/lib/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { StudioLinks } from "@/components/studio-links";
import { CampaignStartForm } from "@/components/campaign-start-form";
import { LanguageToggle } from "@/components/language-toggle";
import { PageState } from "@/components/page-state";
import { Mark, Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";
import type { Business, Campaign } from "@/lib/types";

function Landing() {
  const { t } = useSession();
  return (
    <div className="relative min-h-screen overflow-hidden">
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6">
        <Mark />
        <div className="flex items-center gap-3">
          <LanguageToggle compact />
          <Link href="/login" className="text-sm text-[var(--muted)]">
            {t("nav.signIn")}
          </Link>
        </div>
      </header>
      <section className="mx-auto flex max-w-4xl flex-col items-start px-4 pb-24 pt-10 md:pt-24">
        <p className="text-xs uppercase tracking-[0.28em] text-[var(--gold)]">{t("tagline")}</p>
        <h1 className="serif mt-6 max-w-3xl text-5xl leading-[1.1] md:text-7xl">{t("landing.headline")}</h1>
        <p className="mt-6 max-w-xl text-lg leading-8 text-[var(--muted)]">{t("landing.body")}</p>
        <p className="mt-4 max-w-xl text-sm text-[var(--muted)]">{t("promise")}</p>
        <div className="mt-10 flex flex-wrap gap-3">
          <Link
            href="/register"
            className="rounded-full bg-[var(--gold)] px-6 py-3 text-sm font-medium text-[var(--ink)]"
          >
            {t("landing.cta")}
          </Link>
          <Link href="/login" className="rounded-full border border-[var(--line)] px-6 py-3 text-sm">
            {t("landing.secondary")}
          </Link>
        </div>
      </section>
    </div>
  );
}

function StudioHome() {
  const { t, language } = useSession();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [error, setError] = useState("");
  const active = businesses.find((item) => item.isActive) ?? businesses[0];

  useEffect(() => {
    Promise.all([
      api<{ businesses: Business[] }>("/api/businesses"),
      api<{ campaigns: Campaign[] }>("/api/campaigns"),
    ])
      .then(([b, c]) => {
        setBusinesses(b.businesses);
        setCampaigns(c.campaigns);
        setReady(true);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  if (!ready) return <Shell><PageState error={!!error} /></Shell>;
  return (
    <Shell>
      <p className="text-xs uppercase tracking-[0.28em] text-[var(--gold)]">
        {active ? `${t("home.active")} ${active.name}` : t("home.noBusiness")}
      </p>
      <h1 className="serif mt-3 max-w-4xl text-3xl leading-tight md:text-5xl">{t("home.headline")}</h1>
      <StudioLinks assistantId={active?.id} />
      {!active ? (
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/create" className="rounded-full bg-[var(--gold)] px-6 py-3 text-sm text-[var(--ink)]">{t("nav.create")}</Link>
          <Link href="/business" className="rounded-full border border-[var(--line)] px-6 py-3 text-sm">{t("home.addBusiness")}</Link>
        </div>
      ) : (
        <CampaignStartForm
          key={active.id}
          businessId={active.id}
          onStart={(campaign) => router.push(`/create?id=${campaign.id}`)}
          className="panel rounded-3xl p-4 md:p-6"
        />
      )}
      {error ? <p className="mt-4 text-sm text-[var(--danger)]">{error}</p> : null}
      <section className="mt-7">
        <div className="flex items-center justify-between gap-2">
          <h2 className="serif text-2xl">{localize(language, "Recent work", "أحدث أعمالك")}</h2>
          <Link href="/ads" className="py-3 text-sm text-[var(--gold)]">{t("ads.title")} {isRTL(language) ? "←" : "→"}</Link>
        </div>
        {campaigns.length === 0 ? (
          <p className="mt-4 text-[var(--muted)]">{t("home.emptyRecent")}</p>
        ) : (
          <ul className="mt-4 grid gap-3">
            {campaigns.slice(0, 5).map((campaign) => (
              <li key={campaign.id}>
                <Link
                  href={campaign.publications.some(p => p.status === "published") ? `/ads/${campaign.id}` : `/create?id=${campaign.id}`}
                  className="panel block rounded-2xl px-5 py-4 transition hover:border-[var(--gold)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p dir="auto" className="line-clamp-2 font-medium">{campaign.productName || campaign.originalPrompt}</p>
                    <span className="text-sm text-[var(--gold)]">
                      {campaign.generationStatus === "generating" ? (localize(language, "Creating…", "جارٍ الإنشاء"))
                        : campaign.creatives.length ? (localize(language, "View ad", "عرض الإعلان")) : t("home.continue")}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    {campaign.businessName}
                    {campaign.offer ? ` · ${campaign.offer}` : ""}
                    {campaign.objective ? ` · ${campaign.objective}` : ""}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Shell>
  );
}

export default function HomePage() {
  const { customer, loading, sessionFailed } = useSession();
  if (loading || sessionFailed) return <div className="grid min-h-dvh place-items-center"><PageState error={sessionFailed} /></div>;
  return customer ? <StudioHome /> : <Landing />;
}
