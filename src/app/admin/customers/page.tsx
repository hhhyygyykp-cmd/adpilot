"use client";

import { useEffect, useState, type FormEvent } from "react";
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
  const { t } = useSession();
  const [rows, setRows] = useState<Row[]>([]);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<{ customers: Row[] }>(`/api/admin/customers?search=${encodeURIComponent(search)}`, {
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
    setSearch(query.trim());
  }

  async function setApproval(row: Row) {
    if (saving) return;
    setSaving(row.id);
    setError("");
    try {
      const status = await api<Pick<Row, "id" | "paidGenerationApproved">>(
        `/api/admin/customers/${row.id}/paid-generation`,
        { method: "PATCH", body: JSON.stringify({ approved: !row.paidGenerationApproved }) },
      );
      setRows((current) => current.map((item) => item.id === status.id ? { ...item, ...status } : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setSaving("");
    }
  }

  return (
    <Shell admin>
      <h1 className="serif text-4xl">{t("admin.customers")}</h1>
      <p className="mt-2 text-sm text-[var(--muted)]">{t("admin.paidAccessHelp")}</p>
      <form onSubmit={findCustomers} role="search" className="mt-6 flex flex-wrap gap-2">
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} disabled={Boolean(saving)}
          aria-label={t("admin.customerSearch")} placeholder={t("admin.customerSearch")}
          className="min-w-0 flex-1 rounded-full border border-[var(--line)] px-4 py-2" />
        <button type="submit" disabled={Boolean(saving)} className="rounded-full border border-[var(--line)] px-4 py-2 text-sm">
          {t("admin.search")}
        </button>
      </form>
      {error ? <p role="alert" className="mt-4 text-[var(--danger)]">{error}</p> : null}
      <ul className="mt-6 grid gap-3">
        {rows.map((row) => (
          <li key={row.id} className="panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
            <div className="min-w-0">
              <p className="font-medium">{row.name}</p>
              <p className="break-all text-sm text-[var(--muted)]">
                {row.email} · {row.preferredLanguage}
                {row.isAdmin ? ` · ${t("nav.admin")}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span role="status" className={row.paidGenerationApproved ? "text-sm text-[var(--ok)]" : "text-sm text-[var(--muted)]"}>
                {row.paidGenerationApproved ? t("admin.paidApproved") : t("admin.paidNotApproved")}
              </span>
              <button type="button" disabled={Boolean(saving)} onClick={() => void setApproval(row)}
                aria-label={t(row.paidGenerationApproved ? "admin.revokeCustomer" : "admin.approveCustomer", { email: row.email })}
                className="rounded-full border border-[var(--line)] px-4 py-2 text-sm disabled:opacity-50">
                {saving === row.id ? t("common.loading") : t(row.paidGenerationApproved ? "admin.revokePaid" : "admin.approvePaid")}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
