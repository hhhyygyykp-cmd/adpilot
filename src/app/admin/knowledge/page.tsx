"use client";

import { localize } from "@/lib/i18n";
import { useEffect, useState } from "react";
import { PageState } from "@/components/page-state";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";

type Row = {
  id: string;
  name: string;
  nameAr: string;
  summary: string;
  whenToUse: string;
  whenNotToUse: string;
};

export default function AdminKnowledgePage() {
  const { t, language } = useSession();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ frameworks: Row[] }>("/api/admin/knowledge")
      .then((data) => setRows(data.frameworks))
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <Shell admin>
      <h1 className="serif text-4xl">{t("admin.knowledge")}</h1>
      <p className="mt-3 max-w-2xl text-sm text-[var(--muted)]">
        {localize(language, "AdPilot selects a writing approach based on the brief.", "نختار أسلوب كتابة الإعلان حسب تفاصيل الموجز.")}
      </p>
      {!rows || error ? <PageState error={!!error} /> : rows.length === 0 ? <PageState empty={t("common.noRecords")} /> : null}
      <ul className="mt-8 grid gap-3">
        {!error && rows?.map((row) => (
          <li key={row.id} className="panel rounded-2xl p-5">
            <p className="font-medium">
              {row.name} <span className="text-[var(--muted)]">· {row.nameAr}</span>
            </p>
            <p className="mt-2 text-sm">{row.summary}</p>
            <p className="mt-2 text-sm text-[var(--muted)]">{localize(language, "When to use it", "متى يُستخدم")} · <bdi>{row.whenToUse}</bdi></p>
            <p className="text-sm text-[var(--muted)]">{localize(language, "When to avoid it", "متى نتجنّبه")} · <bdi>{row.whenNotToUse}</bdi></p>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
