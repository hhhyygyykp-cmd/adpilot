"use client";
import { localize } from "@/lib/i18n";
import { parseSpendingLimit } from "@/lib/admin/spending-limit";
import { useEffect, useId, useState } from "react";
import { api } from "@/lib/api-client";
import { useSession } from "./providers";

type Balance = {limitUsd:number|null;spentUsd:number;heldUsd:number;remainingUsd:number|null};
type Report = Balance & {paused:boolean;global:Balance;events:{id:string;event:string;amount:number;reason:string;createdAt:string}[];
  pending:{id:string;kind:string;amount:number}[]};
export function SpendingPanel({customerId}:{customerId?:string}) {
  const {language} = useSession();
  const [view,setView] = useState<Report>();
  const [amount,setAmount] = useState("");
  const [reason,setReason] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const validationId = useId();
  const limit = parseSpendingLimit(amount, !customerId);
  const invalid = amount !== "" && limit === null;
  const url="/api/admin/spending";
  useEffect(()=>{
    const controller=new AbortController();
    api<Report>(url+(customerId?"?customerId="+customerId:""),{signal:controller.signal})
      .then(setView).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[customerId]);
  async function save(update:object) {
    if(busy || !reason.trim() || ("limitUsd" in update && limit === null)) return;
    setBusy(true); setError("");
    try {
      setView(await api<Report>(url,{method:"PATCH",body:JSON.stringify({customerId,reason,...update})}));
      setAmount(""); setReason("");
    } catch(e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  const v=customerId?view:view?.global;
  return <section className="w-full space-y-3 rounded-2xl border border-[var(--line)] p-4 text-sm">
    <h2 className="font-semibold">{customerId?(localize(language, "Customer media spending", "إنفاق العميل")):(localize(language, "Global media spending", "الإنفاق الإجمالي للوسائط"))}</h2>
    {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
    {!view && !error && <p role="status">{localize(language, "Loading spending…", "جارٍ تحميل الإنفاق…")}</p>}
    {v && view && <>
      <p>{localize(language, "Limit", "السقف")} ${v.limitUsd??"∞"} · {localize(language, "Spent", "المصروف")} ${v.spentUsd} · {localize(language, "Held", "المحجوز")} ${v.heldUsd} · {localize(language, "Remaining", "المتبقي")} ${v.remainingUsd??"∞"}</p>
      <fieldset disabled={busy} className="flex flex-wrap gap-3">
        <input className="min-h-11 w-full rounded-xl border border-[var(--line)] bg-black/20 px-3 py-2 sm:w-auto sm:flex-1" aria-label={localize(language, "Reason for change", "سبب التعديل")} placeholder={localize(language, "Reason for change", "سبب التعديل")} maxLength={240} value={reason} onChange={e=>setReason(e.target.value)}/>
        <input className="min-h-11 w-full rounded-xl border border-[var(--line)] bg-black/20 px-3 py-2 sm:w-auto sm:flex-1" type="text" dir="ltr" inputMode="decimal" aria-label={localize(language, "Lifetime limit USD", "السقف التراكمي بالدولار")} aria-invalid={invalid} aria-describedby={invalid ? validationId : undefined} placeholder={localize(language, "Lifetime limit USD", "السقف التراكمي بالدولار")} value={amount} onChange={e=>setAmount(e.target.value)}/>
        {invalid && <p id={validationId} role="alert" className="basis-full text-[var(--danger)]">
          {customerId
            ? (localize(language, "Enter 0–999999999 USD with up to 6 decimal places.", "أدخل مبلغاً بين 0 و999999999 بما لا يزيد عن 6 منازل عشرية."))
            : (localize(language, "Enter a global limit of $0–$10 with up to 6 decimal places.", "أدخل سقفاً بين 0 و10 دولارات بما لا يزيد عن 6 منازل عشرية."))}
        </p>}
        <button disabled={!reason.trim() || limit === null} onClick={()=>save({limitUsd:limit})}>{localize(language, "Set limit", "حفظ السقف")}</button>
        {customerId && <button disabled={!reason.trim()} onClick={()=>save({paused:!view.paused})}>{view.paused?(localize(language, "Resume", "استئناف")):(localize(language, "Pause generation", "إيقاف التوليد"))}</button>}
        {customerId && view.pending.map(j=><div className="w-full" key={j.id}>{j.kind} · {j.id} · ${j.amount}
          {[true,false].map(charged=><button key={String(charged)} className="mx-2" disabled={!reason.trim()} onClick={()=>{if(confirm(localize(language, "Verified provider billing?", "تم التحقق من فاتورة المزوّد؟")))void save({jobId:j.id,charged});}}>{charged?(localize(language, "Confirm charge", "تأكيد الخصم")):(localize(language, "Release", "تحرير الحجز"))}</button>)}</div>)}
      </fieldset>
      <details><summary>{localize(language, "Recent activity", "سجل العمليات")}</summary>{view.events.map(e=><p key={e.id}>{new Date(e.createdAt).toLocaleString()} · {e.event} · ${e.amount} {e.reason}</p>)}</details>
    </>}
  </section>;
}
