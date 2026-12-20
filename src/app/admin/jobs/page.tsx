"use client";

import { localize } from "@/lib/i18n";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";
import type { AdminJob } from "@/lib/admin/generation-jobs";

type Page = { jobs: AdminJob[]; next: string | null };

export default function AdminJobsPage() {
  const { t, language } = useSession();
  const ar = language === "ar";
  const [page, setPage] = useState<Page>();
  const [request, setRequest] = useState<{ before: string | null }>({ before: null });
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const money = new Intl.NumberFormat(ar ? "ar-AE" : language, {
    style: "currency", currency: "USD", maximumFractionDigits: 6,
  });
  const date = new Intl.DateTimeFormat(ar ? "ar-AE" : language, { dateStyle: "medium", timeStyle: "short" });
  const cost = (amount: number | null) => amount === null ? "—" : money.format(amount);
  const labels: Record<string, string> = ar
    ? { image: "صورة", video: "فيديو", logo: "شعار", queued: "في الانتظار", in_progress: "قيد التنفيذ", completed: "مكتملة", failed: "فشلت" }
    : { image: "Image", video: "Video", logo: "Logo", queued: "Queued", in_progress: "In progress", completed: "Completed", failed: "Failed" };

  useEffect(() => {
    const controller = new AbortController();
    const suffix = request.before ? "?before=" + encodeURIComponent(request.before) : "";
    api<Page>("/api/admin/jobs" + suffix, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setPage(old => request.before && old ? { jobs: [...old.jobs, ...data.jobs], next: data.next } : data);
        setState("ready");
      })
      .catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, [request]);

  function load(before: string | null) {
    setState("loading");
    setRequest({ before });
  }

  return (
    <Shell admin>
      <h1 className="serif text-4xl">{t("admin.jobs")}</h1>
      {page && page.jobs.length > 0 && (
        <div className="panel mt-8 overflow-x-auto rounded-2xl">
          <table className="w-full text-start text-sm">
            <thead><tr>{(ar
              ? ["العميل", "النموذج", "النوع", "الحالة", "السعر المعروض", "التكلفة الفعلية", "تاريخ الإنشاء"]
              : ["Customer", "Model", "Type", "Status", "Quoted cost", "Actual cost", "Created"]
            ).map(title => <th key={title} scope="col" className="whitespace-nowrap p-3 text-start">{title}</th>)}</tr></thead>
            <tbody>{page.jobs.map(job => (
              <tr key={job.id} className="border-t border-[var(--line)] [&>td]:p-3">
                <td dir="ltr">{job.customerEmail}</td>
                <td dir="ltr">{job.model}</td>
                <td>{labels[job.kind] ?? job.kind}</td>
                <td>{labels[job.status] ?? job.status}</td>
                <td className="tabular-nums">{cost(job.quotedUsd)}</td>
                <td className="tabular-nums">{cost(job.actualUsd)}</td>
                <td><time dateTime={job.createdAt}>{date.format(new Date(job.createdAt))}</time></td>
              </tr>
            ))}</tbody>
          </table>
          <p className="p-3 text-xs text-[var(--muted)]">{localize(language, "— means no recorded quote or no settled charge yet.", "— تعني أن السعر غير مسجّل أو لم تُحسم التكلفة بعد.")}</p>
        </div>
      )}
      {state === "loading" && <p role="status" className="mt-6">{localize(language, "Loading jobs…", "جارٍ تحميل المهام…")}</p>}
      {state === "error" && <div className="mt-6" role="alert">
        <p>{localize(language, "Could not load generation jobs.", "تعذّر تحميل مهام التوليد.")}</p>
        <button className="mt-2 underline" onClick={() => load(request.before)}>{localize(language, "Retry", "إعادة المحاولة")}</button>
      </div>}
      {state === "ready" && !page?.jobs.length && <p className="mt-6">{localize(language, "No generation jobs yet.", "لا توجد مهام توليد حتى الآن.")}</p>}
      {state === "ready" && page?.next && <button className="mt-4 underline" onClick={() => load(page.next)}>{localize(language, "Load more", "عرض المزيد")}</button>}
    </Shell>
  );
}
