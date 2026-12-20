"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LanguageToggle } from "@/components/language-toggle";
import { Mark } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";
import type { AccountType } from "@/lib/types";
import { localize } from "@/lib/i18n";

export default function RegisterPage() {
  const { t, refresh, language } = useSession();
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [type, setType] = useState<AccountType>();
  const [phone, setPhone] = useState("");
  const [licenseNumber, setNumber] = useState("");
  const [license, setLicense] = useState<File>();
  const text = (en: string, ar: string) => localize(language, en, ar);
  const fileHelp = text("Choose a PDF, JPG or PNG up to 5 MB", "اختر ملف PDF أو JPG أو PNG حتى ٥ ميغابايت");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !type) return;
    if (type === "company" && !/^\+?[0-9٠-٩۰-۹]{7,15}$/.test(phone.trim().replace(/[ ()-]/g, ""))) {
      setError(text("Enter a valid phone number", "أدخل رقم هاتف صحيحًا"));
      return;
    }
    if (type === "company" && (!license || !license.size || license.size > 5 * 1024 * 1024)) {
      setError(fileHelp);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const licenseFile = type === "company" && license ? await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error(fileHelp));
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.readAsDataURL(license);
      }) : undefined;
      await api("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          language, accountType: type,
          ...(type === "company" ? { phone, licenseNumber, licenseFile } : {}),
        }),
      });
      await refresh();
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? localize(language, err.message) : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-12">
      <div className="mb-8 flex items-center justify-between">
        <Mark />
        <LanguageToggle compact />
      </div>
      <h1 className="serif text-4xl">{t("auth.registerTitle")}</h1>
      <form onSubmit={onSubmit} className="panel mt-8 space-y-4 rounded-3xl p-6">
        <fieldset disabled={busy} className="space-y-4">
          <legend className="font-medium">{text("Account type", "نوع الحساب")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["individual", "company"] as const).map(code => (
              <label key={code} className={`flex min-h-14 cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm ${type === code ? "border-[var(--gold)] bg-[var(--surface-2)]" : "border-[var(--line)]"}`}>
                <input required type="radio" name="accountType" value={code} checked={type === code}
                  onChange={() => { setType(code); setName(""); setError(""); setLicense(undefined); setPhone(""); setNumber(""); }}/>
                {code === "individual" ? text("Individual", "فرد") : text("Company or organization", "شركة أو مؤسسة")}
              </label>
            ))}
          </div>
        </fieldset>
        {type && <fieldset disabled={busy} className="space-y-4">
        <label className="block text-sm">
          {type === "company" ? text("Company name", "اسم الشركة أو المؤسسة") : t("auth.name")}
          <input
            required autoComplete={type === "company" ? "organization" : "name"} minLength={2} maxLength={80} dir="auto"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3 outline-none"
          />
        </label>
        <label className="block text-sm">
          {t("auth.email")}
          <input
            type="email" dir="ltr" autoComplete="email" autoCapitalize="none" spellCheck={false}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3 outline-none"
          />
        </label>
        {type === "company" && <>
          <label className="block text-sm">{text("Phone number", "رقم الهاتف")}
            <input required type="tel" autoComplete="tel" dir="ltr" maxLength={24} value={phone}
              onChange={event => setPhone(event.target.value)} placeholder="+971 50 123 4567"
              className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3"/>
          </label>
          <label className="block text-sm">{text("License number", "رقم الرخصة")}
            <input required maxLength={80} dir="auto" value={licenseNumber} onChange={event => setNumber(event.target.value)}
              className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3"/>
          </label>
          <label className="block cursor-pointer rounded-xl border border-dashed border-[var(--gold)] p-4 text-sm focus-within:ring-2">
            <span className="text-[var(--gold)]">{text("Upload license", "رفع الرخصة")}</span>
            <span className="mt-1 block break-words">{license?.name || fileHelp}</span>
            <input required className="sr-only" type="file" accept="application/pdf,image/png,image/jpeg"
              onChange={event => {
                const file = event.target.files?.[0];
                const invalid = file && (!file.size || file.size > 5 * 1024 * 1024);
                if (invalid) event.target.value = "";
                setLicense(invalid ? undefined : file);
                setError(invalid ? fileHelp : "");
              }}/>
          </label>
          <p className="text-xs text-[var(--muted)]">{text("Your license is encrypted and kept separate from ad materials.", "نحفظ الرخصة مشفّرة ومنفصلة عن مواد الإعلانات.")}</p>
        </>}
        <label className="block text-sm">
          {t("auth.password")}
          <input
            type="password" autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-2 w-full rounded-2xl border border-[var(--line)] bg-black/20 px-4 py-3 outline-none"
          />
          <span className="mt-1 block text-xs text-[var(--muted)]">{t("auth.passwordHint")}</span>
        </label>
        <p className="text-xs text-[var(--muted)]">{t("auth.openaiNotice")}</p>

        {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-full bg-[var(--gold)] py-3 text-sm font-medium text-[var(--ink)]"
        >
          {t(busy ? "common.loading" : "auth.submitRegister")}
        </button>
        </fieldset>}
      </form>
      <p className="mt-6 text-sm text-[var(--muted)]">
        {t("auth.haveAccount")}{" "}
        <Link href="/login" className="text-[var(--gold)]">
          {t("nav.signIn")}
        </Link>
      </p>
    </div>
  );
}
