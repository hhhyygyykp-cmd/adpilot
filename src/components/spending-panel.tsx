"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { useSession } from "./providers";

type Balance = {limitUsd:number|null;spentUsd:number;heldUsd:number;remainingUsd:number|null};
type Report = Balance & {paused:boolean;global:Balance;events:{id:string;event:string;amount:number;reason:string;createdAt:string}[];
  pending:{id:string;kind:string;amount:number}[]};
export function SpendingPanel({customerId}:{customerId?:string}) {
  const {language} = useSession();
  const ar = language==="ar";
  const [view,setView] = useState<Report>();
  const [amount,setAmount] = useState("");
  const [reason,setReason] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const url="/api/admin/spending";
  useEffect(()=>{
    const controller=new AbortController();
    api<Report>(url+(customerId?"?customerId="+customerId:""),{signal:controller.signal})
      .then(setView).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[customerId]);
  async function save(update:object) {
    if(busy || !reason.trim()) return;
    setBusy(true); setError("");
    try {
      setView(await api<Report>(url,{method:"PATCH",body:JSON.stringify({customerId,reason,...update})}));
      setAmount(""); setReason("");
    } catch(e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  const v=customerId?view:view?.global;
  return <section className="w-full space-y-3 rounded-2xl border border-[var(--line)] p-4 text-sm">
    <h2 className="font-semibold">{customerId?(ar?"إنفاق العميل":"Customer media spending"):(ar?"الإنفاق الإجمالي للوسائط":"Global media spending")}</h2>
    {error && <p role="alert">{error}</p>}
    {v && view && <>
      <p>{ar?"السقف":"Limit"} ${v.limitUsd??"∞"} · {ar?"المصروف":"Spent"} ${v.spentUsd} · {ar?"المحجوز":"Held"} ${v.heldUsd} · {ar?"المتبقي":"Remaining"} ${v.remainingUsd??"∞"}</p>
      <fieldset disabled={busy} className="flex flex-wrap gap-3">
        <input className="rounded-lg border p-2" placeholder={ar?"سبب التعديل":"Reason for change"} maxLength={240} value={reason} onChange={e=>setReason(e.target.value)}/>
        <input className="rounded-lg border p-2" type="number" min="0" max={customerId?undefined:10} step="0.000001" placeholder={ar?"السقف التراكمي بالدولار":"Lifetime limit USD"} value={amount} onChange={e=>setAmount(e.target.value)}/>
        <button disabled={!reason.trim()||!amount} onClick={()=>save({limitUsd:Number(amount)})}>{ar?"حفظ السقف":"Set limit"}</button>
        {customerId && <button disabled={!reason.trim()} onClick={()=>save({paused:!view.paused})}>{view.paused?(ar?"استئناف":"Resume"):(ar?"إيقاف التوليد":"Pause generation")}</button>}
        {customerId && view.pending.map(j=><div className="w-full" key={j.id}>{j.kind} · {j.id} · ${j.amount}
          {[true,false].map(charged=><button key={String(charged)} className="mx-2" disabled={!reason.trim()} onClick={()=>{if(confirm(ar?"تم التحقق من فاتورة المزوّد؟":"Verified provider billing?"))void save({jobId:j.id,charged});}}>{charged?(ar?"تأكيد الخصم":"Confirm charge"):(ar?"تحرير الحجز":"Release")}</button>)}</div>)}
      </fieldset>
      <details><summary>{ar?"سجل العمليات":"Recent activity"}</summary>{view.events.map(e=><p key={e.id}>{new Date(e.createdAt).toLocaleString()} · {e.event} · ${e.amount} {e.reason}</p>)}</details>
    </>}
  </section>;
}
