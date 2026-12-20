"use client";

import { localize } from "@/lib/i18n";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { PageState } from "@/components/page-state";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";

type Row = {
  id: string;
  status: string;
  productName: string | null;
  offer: string | null;
  objective: string | null;
  customerEmail: string;
  businessName: string;
  creativeId: string | null;
};

export default function AdminCampaignsPage() {
  const { t } = useSession();
  const statuses: Record<string, string> = {
    drafting: t("ads.statusDrafting"), brief_ready: t("ads.statusBrief"), confirmed: t("ads.statusConfirmed"),
  };
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ campaigns: Row[] }>("/api/admin/campaigns")
      .then((data) => setRows(data.campaigns))
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <Shell admin>
      <h1 className="serif text-4xl">{t("admin.campaigns")}</h1>
      {!rows || error ? <PageState error={!!error} /> : rows.length === 0 ? <PageState empty={t("common.noRecords")} /> : null}
      <ul className="mt-8 grid gap-3">
        {!error && rows?.map((row) => (
          <li key={row.id} className="panel flex flex-wrap items-center gap-4 rounded-2xl p-5">
            {row.creativeId && <CampaignImage key={row.creativeId} id={row.creativeId} name={row.productName || row.businessName || t("admin.campaigns")} />}
            <div className="min-w-0 flex-1 break-words">
              <p className="font-medium">{row.productName || row.businessName}</p>
              <p className="text-sm text-[var(--muted)]">
                <bdi>{row.customerEmail}</bdi> · {statuses[row.status] ?? row.status.replaceAll("_", " ")}
                {row.offer ? ` · ${row.offer}` : ""}
                {row.objective ? ` · ${row.objective}` : ""}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </Shell>
  );
}

function CampaignImage({ id, name }: { id: string; name: string }) {
  const { language } = useSession();
  const modal = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const url = "/api/creatives/" + encodeURIComponent(id);
  const label = (localize(language, "View full-size ad", "عرض الإعلان بالحجم الكامل")) + " · " + name;
  if (failed) return <span className="text-sm text-[var(--danger)]">{localize(language, "Image unavailable", "تعذّر تحميل الصورة")}</span>;
  return (
    <>
      <button aria-label={label} type="button" className="shrink-0 cursor-zoom-in"
        onClick={() => { setOpen(true); modal.current?.showModal(); }}>
        <Image unoptimized src={url} alt={name} width={112} height={112}
          onError={() => setFailed(true)} className="size-28 rounded-xl object-contain" />
      </button>
      <dialog ref={modal} onClose={() => setOpen(false)} aria-label={label}
        className="panel fixed inset-0 m-auto max-h-[95dvh] max-w-[95vw] rounded-2xl p-3 backdrop:bg-black/75">
        {open && <>
          <div className="mb-3 flex items-center justify-between gap-8">
            <a className="underline" href={url} target="_blank" rel="noopener noreferrer">{localize(language, "Open original", "فتح الصورة الأصلية")}</a>
            <button type="button" className="rounded-lg border px-3 py-1" onClick={() => modal.current?.close()}>{localize(language, "Close", "إغلاق")}</button>
          </div>
          {/* Use the signed-in browser's original media response without a public image proxy. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={name} className="mx-auto max-h-[78dvh] max-w-full object-contain" />
        </>}
      </dialog>
    </>
  );
}
