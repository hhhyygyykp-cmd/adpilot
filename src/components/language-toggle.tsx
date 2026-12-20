"use client";

import { localize } from "@/lib/i18n";
import { useState } from "react";
import { useSession } from "./providers";
import { languages } from "@/lib/i18n";
import type { Language } from "@/lib/types";

export function LanguageToggle({ compact = false }: { compact?: boolean }) {
  const { language, setLanguage, t } = useSession();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function select(next: Language) {
    if (busy || next === language) return;
    setBusy(true);
    setFailed(false);
    try { await setLanguage(next); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }

  return (
    <div className="relative">
      <select aria-label={t("auth.language")} value={language} disabled={busy} dir="auto"
        className={`min-h-11 rounded-full border border-[var(--line)] bg-[var(--ink-soft)] px-3 text-[var(--gold)] ${compact ? "max-w-28" : ""}`}
        onChange={event => select(event.target.value as Language)}>
        {Object.entries(languages).map(([code, name]) =>
          <option lang={code} key={code} value={code}>{name}</option>)}
      </select>
      {failed && <p className="absolute end-0 top-full z-30 mt-1 w-48 rounded-xl bg-[var(--surface)] p-3 text-sm text-[var(--danger)]" role="alert">
        {localize(language, "Couldn’t switch languages. Try again.", "تعذّر تغيير اللغة. حاول مجددًا.")}
      </p>}
    </div>
  );
}
