"use client";

import Link from "next/link";
import { useSession } from "./providers";

type Props = {
  error?: string | boolean;
  empty?: string;
  action?: { href: string; label: string };
  retry?: () => void;
};

export function PageState({ error, empty, action, retry }: Props) {
  const { t } = useSession();
  const loading = !error && !empty;
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-4 px-4 py-12 text-center">
      {loading && <span aria-hidden className="size-7 animate-spin rounded-full border-2 border-[var(--line)] border-t-[var(--gold)]" />}
      <p role={error ? "alert" : "status"} className={error ? "text-[var(--danger)]" : "text-[var(--muted)]"}>
        {error ? typeof error === "string" ? error : t("common.loadFailed") : empty || t("common.loading")}
      </p>
      {error ? (
        <button type="button" onClick={retry ?? (() => window.location.reload())}
          className="rounded-full border border-[var(--line)] px-5 py-3 text-sm text-[var(--gold)]">{t("common.retry")}</button>
      ) : action ? (
        <Link href={action.href} className="rounded-full bg-[var(--gold)] px-5 py-3 text-sm font-medium text-[var(--ink)]">{action.label}</Link>
      ) : null}
    </div>
  );
}
