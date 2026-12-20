"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageState } from "@/components/page-state";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";

type Overview = {
  counts: { customers: number; businesses: number; campaigns: number; jobs: number };
  allowList: string[];
};

export default function AdminPage() {
  const { t } = useSession();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Overview>("/api/admin/overview")
      .then((overview) => { setData(overview); setError(""); })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : t("common.error")),
      );
  }, [t]);

  return (
    <Shell admin>
      <h1 className="serif text-4xl">{t("admin.title")}</h1>
      {!data && <PageState error={!!error} />}
      {data ? (
        <>
          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            <Stat label={t("admin.customerCount")} value={data.counts.customers} />
            <Stat label={t("admin.businessCount")} value={data.counts.businesses} />
            <Stat label={t("admin.campaignCount")} value={data.counts.campaigns} />
          </div>
          <section className="panel mt-8 rounded-3xl p-6">
            <h2 className="text-xs uppercase tracking-[0.18em] text-[var(--gold)]">{t("admin.allowList")}</h2>
            {data.allowList.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--muted)]">{t("admin.allowListEmpty")}</p>
            ) : (
              <ul className="mt-3 space-y-1 text-sm">
                {data.allowList.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </section>
          <Link href="/admin/customers" className="mt-6 inline-flex rounded-full bg-[var(--gold)] px-5 py-2 text-sm text-[var(--ink)]">
            {t("admin.managePaidGeneration")}
          </Link>
        </>
      ) : null}
    </Shell>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="panel rounded-3xl p-5">
      <p className="text-xs uppercase tracking-[0.16em] text-[var(--muted)]">{label}</p>
      <p className="serif mt-2 text-4xl">{value}</p>
    </div>
  );
}
