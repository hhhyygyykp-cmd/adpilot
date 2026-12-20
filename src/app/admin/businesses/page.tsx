"use client";

import { useEffect, useState } from "react";
import { PageState } from "@/components/page-state";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";

type Row = {
  id: string;
  name: string;
  category: string;
  customerEmail: string;
  onboardingComplete: boolean;
};

export default function AdminBusinessesPage() {
  const { t } = useSession();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ businesses: Row[] }>("/api/admin/businesses")
      .then((data) => setRows(data.businesses))
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <Shell admin>
      <h1 className="serif text-4xl">{t("admin.businesses")}</h1>
      {!rows || error ? <PageState error={!!error} /> : rows.length === 0 ? <PageState empty={t("common.noRecords")} /> : null}
      <ul className="mt-8 grid gap-3">
        {!error && rows?.map((row) => (
          <li key={row.id} className="panel rounded-2xl p-5">
            <p className="font-medium">{row.name || t("common.untitled")}</p>
            <p className="text-sm text-[var(--muted)]">
              {row.customerEmail} · {row.category || "—"}
            </p>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
