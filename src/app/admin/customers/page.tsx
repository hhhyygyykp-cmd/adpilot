"use client";

import { localize } from "@/lib/i18n";
import { useEffect, useState, type FormEvent } from "react";
import { SpendingPanel } from "@/components/spending-panel";
import { PageState } from "@/components/page-state";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";

type Row = {
  id: string;
  email: string;
  name: string;
  preferredLanguage: string;
  isAdmin: boolean;
  paidGenerationApproved: boolean;
};

export default function AdminCustomersPage() {
  const { t, language } = useSession();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState({ term: "" });
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<{ customers: Row[] }>(`/api/admin/customers?search=${encodeURIComponent(search.term)}`, {
      signal: controller.signal,
    })
      .then(({ customers }) => setRows(customers))
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [search]);

  function findCustomers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setRows(null);
    setExpanded("");
    setSearch({ term: query.trim() });
  }

  return (
    <Shell admin>
      <h1 className="serif text-4xl">{t("admin.customers")}</h1>
      <SpendingPanel />
      <form onSubmit={findCustomers} role="search" className="mt-6 flex flex-wrap gap-2">
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          aria-label={t("admin.customerSearch")} placeholder={t("admin.customerSearch")}
          className="min-w-0 flex-1 rounded-full border border-[var(--line)] px-4 py-2" />
        <button type="submit" className="rounded-full border border-[var(--line)] px-4 py-2 text-sm">
          {t("admin.search")}
        </button>
      </form>
      {!rows || error ? <PageState error={!!error} /> : rows.length === 0 ? <PageState empty={t("common.noResults")} /> : null}
      <ul className="mt-6 grid gap-3">
        {!error && rows?.map((row) => (
          <li key={row.id} className="panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
            <div className="min-w-0">
              <p className="font-medium">{row.name}</p>
              <p className="break-all text-sm text-[var(--muted)]">
                {row.email} · {row.preferredLanguage}
                {row.isAdmin ? ` · ${t("nav.admin")}` : ""}
              </p>
            </div>
            <button aria-expanded={expanded===row.id} onClick={()=>setExpanded(expanded===row.id?"":row.id)}>
              {localize(language, "Manage spending", "إدارة الإنفاق")}
            </button>
            {expanded===row.id && <SpendingPanel customerId={row.id}/>}
          </li>
        ))}
      </ul>
    </Shell>
  );
}
