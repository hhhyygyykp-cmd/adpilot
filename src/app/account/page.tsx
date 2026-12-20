"use client";

import { useState } from "react";
import { LanguageToggle } from "@/components/language-toggle";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";

export default function AccountPage() {
  const { customer, t, refresh } = useSession();
  const [draft, setDraft] = useState<{id:string; name:string}>();
  const name = customer && draft?.id === customer.id ? draft.name : customer?.name ?? "";
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState<"profile" | "password" | null>(null);
  const [section, setSection] = useState<"profile" | "password">("profile");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setSection("profile");
    setBusy("profile");
    setMessage("");
    setError("");
    try {
      await api("/api/account", { method: "PATCH", body: JSON.stringify({ name }) });
      await refresh();
      setMessage(t("account.saved"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally { setBusy(null); }
  }

  async function savePassword(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setSection("password");
    setBusy("password");
    setMessage("");
    setError("");
    try {
      await api("/api/account", {
        method: "PATCH",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setMessage(t("account.saved"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally { setBusy(null); }
  }

  const feedback = error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>
    : message ? <p role="status" className="text-sm text-[var(--ok)]">{message}</p> : null;
  return (
    <Shell>
      <h1 className="serif text-4xl">{t("account.title")}</h1>
      <form onSubmit={saveProfile} className="panel mt-8 max-w-lg space-y-4 rounded-3xl p-6">
        <h2 className="text-xs uppercase tracking-[0.18em] text-[var(--gold)]">{t("account.profile")}</h2>
        <label className="block text-sm">
          {t("auth.name")}
          <input
            autoComplete="name" required minLength={2} maxLength={80} dir="auto"
            value={name}
            onChange={(event) => customer && setDraft({id:customer.id,name:event.target.value})}
            className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3"
          />
        </label>
        <p className="text-sm text-[var(--muted)]">{customer?.email}</p>
        {section === "profile" && feedback}
        <button type="submit" disabled={!!busy || name.trim().length < 2 || name.trim() === customer?.name} className="rounded-full bg-[var(--gold)] px-5 py-2 text-sm text-[var(--ink)]">
          {t(busy === "profile" ? "common.loading" : "account.save")}
        </button>
      </form>
      <section className="panel mt-6 max-w-lg space-y-4 rounded-3xl p-6">
        <h2 className="text-xs uppercase tracking-[0.18em] text-[var(--gold)]">{t("account.language")}</h2>
        <LanguageToggle />
      </section>
      <form onSubmit={savePassword} className="panel mt-6 max-w-lg space-y-4 rounded-3xl p-6">
        <h2 className="text-xs uppercase tracking-[0.18em] text-[var(--gold)]">{t("account.security")}</h2>
        <label className="block text-sm">
          {t("account.currentPassword")}
          <input
            type="password"
            required autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3"
          />
        </label>
        <label className="block text-sm">
          {t("account.newPassword")}
          <input
            type="password"
            minLength={8}
            required autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3"
          />
        </label>
        {section === "password" && feedback}
        <button type="submit" disabled={!!busy} className="rounded-full border border-[var(--line)] px-5 py-2 text-sm">
          {t(busy === "password" ? "common.loading" : "account.changePassword")}
        </button>
      </form>
      <p className="mt-6 max-w-lg text-xs text-[var(--muted)]">{t("account.openaiNotice")}</p>
    </Shell>
  );
}
