"use client";

import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { useSession } from "@/components/providers";
import { api } from "@/lib/api-client";
import { localize } from "@/lib/i18n";
import { packages, packageFor, media, counts, monthLength, type Placement, type SavedMonth, type MonthlyPlan } from "@/lib/monthly-plan";

const endpoint="/api/monthly-plan";
const field="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3";
const button="min-h-11 rounded-full border border-[var(--line)] px-4 py-2 disabled:opacity-45";
const primary="min-h-11 rounded-full bg-[var(--gold)] px-5 py-2 font-semibold text-[var(--ink)] disabled:opacity-45";
const tile="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4";
const selected="border-[var(--gold)] bg-[var(--gold)]/10 text-[var(--gold)]";
function monthAt(offset:number) {
  const now=new Date();
  return new Date(Date.UTC(now.getFullYear(),now.getMonth()+offset,1)).toISOString().slice(0,7);
}

export default function MonthlyPage() {
  const {customer}=useSession();
  return <Shell>{customer && <Planner key={customer.id}/>}</Shell>;
}

function Planner() {
  const {language}=useSession();
  const t=(key:string)=>localize(language,key);
  const [month,setMonth]=useState(()=>monthAt(1));
  const [reload,setReload]=useState(0);
  const [saved,setSaved]=useState<SavedMonth>();
  const [draft,setDraft]=useState<MonthlyPlan|null>(null);
  const [day,setDay]=useState(1);
  const [edit,setEdit]=useState<(Placement & {index:number})|null>(null);
  const [swap,setSwap]=useState(-1);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [all,setAll]=useState(false);
  const dirty=!!saved && (JSON.stringify(saved.draft)!==JSON.stringify(draft)||!!edit);
  const days=monthLength(month);
  const numbers=Array.from({length:days},(_,i)=>i+1);
  const start=month===monthAt(0)?new Date().getDate():1;
  const date=(d:number)=>new Date(month+"-"+String(d).padStart(2,"0")+"T12:00:00");
  const formatted=(d:number)=>date(d).toLocaleDateString(language,{day:"numeric",month:"short",weekday:"short",calendar:"gregory"});
  const rows=draft?.entries??[];
  const plan=packageFor(draft?.packageId??"");
  const usage=counts(rows);
  const total=plan?.quotas.reduce((a,b)=>a+b,0)??0;
  const canAdd=(i:number)=>!!plan && usage[i]<plan.quotas[i];
  const needsSwap=!!edit && !!rows[edit.index] && rows[edit.index].kind!==edit.kind && !canAdd(media.findIndex(m=>m.id===edit.kind));
  const discard=()=>!dirty||window.confirm(t("Discard unsaved edits?"));
  useEffect(()=>{
    const controller=new AbortController();
    api<SavedMonth>(endpoint+"?month="+month,{signal:controller.signal}).then(data=>{
      if(controller.signal.aborted) return;
      setSaved({revision:data.revision,draft:data.draft});
      setDraft(data.draft);
      setDay(data.draft?.entries.length?Math.min(...data.draft.entries.map(e=>e.day)):month===monthAt(0)?new Date().getDate():1);
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[month,reload]);

  useEffect(()=>{
    if(!dirty)return;
    const prevent=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener("beforeunload",prevent);
    return ()=>window.removeEventListener("beforeunload",prevent);
  },[dirty]);

  function load(next:string) {
    if(!monthLength(next)||!discard())return;
    setMonth(next);setSaved(undefined);setDraft(null);setEdit(null);setError("");setNotice("");setAll(false);setReload(n=>n+1);
  }
  function change(next:MonthlyPlan) {setDraft(next);setNotice("");setError("");}
  function select(id:string) {
    if(plan?.id===id)return;
    const p=packageFor(id)!;
    const fits=p.quotas.every((n,i)=>usage[i]<=n);
    if(!fits&&!window.confirm(t("This package is smaller. Clear entries and start again?")))return;
    change({packageId:id,topic:draft?.topic??"",entries:fits?rows:[]});
  }
  async function submit(action:"suggest"|"save"){
    if(!draft||!saved||busy||edit)return;
    setBusy(true);setError("");setNotice("");
    try {
      const data=await api<SavedMonth>(endpoint,{method:"POST",body:JSON.stringify({action,month,draft,firstDay:start,language,revision:saved.revision})});
      setDraft(data.draft);
      if(action==="save"){setSaved(data);setNotice(t("Plan saved"));}
      else {setDay(start);setAll(false);setNotice(t("Suggestion ready. Edit any day, then save."));}
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  function apply() {
    if(!draft||!edit||!edit.goal.trim())return;
    const entries=rows.slice();
    if(needsSwap) {
      if(entries[swap]?.kind!==edit.kind)return;
      entries[swap]={...entries[swap],kind:entries[edit.index].kind};
    }
    entries[edit.index]={day:edit.day,kind:edit.kind,goal:edit.goal.trim()};
    change({...draft,entries});setDay(edit.day);setEdit(null);
  }
  const visible=rows.map((r,index)=>({...r,index})).filter(r=>all||r.day===day).sort((a,b)=>a.day-b.day);
  return <div className="mx-auto max-w-5xl space-y-5 pb-16">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="serif text-4xl">{t("Monthly plan")}</h1>
      <input type="month" aria-label={t("Plan month")} className={field+" max-w-56"} value={month}
        disabled={busy} onChange={e=>load(e.target.value)}/>
    </header>
    <p className="text-sm text-[var(--muted)]">{t("Draft only. No payment, generation or publishing.")}</p>
    {!saved && !error && <p role="status">{t("Loading…")}</p>}
    {saved && <fieldset disabled={busy||!!edit} className="space-y-4">
      <legend className="pb-2 font-semibold">{t("Choose a package")}</legend>
      <div className="grid gap-3 sm:grid-cols-3">{packages.map(p=>
        <button type="button" key={p.id} aria-pressed={plan?.id===p.id} className={tile+" text-start "+(plan?.id===p.id?selected:"")} onClick={()=>select(p.id)}>
          <span className="flex justify-between gap-1 font-bold">{p.name} {plan?.id===p.id&&"✓"}</span>
          <span className="my-2 block text-xl font-semibold text-[var(--gold)]">{p.aed} {t("AED / month")}</span>
          <span className="block text-sm leading-6">{media.map((m,i)=>p.quotas[i]>0&&<span className="block" key={m.id}>{p.quotas[i]} × {t(m.label)}</span>)}</span>
          <span className="mt-3 block border-t border-[var(--line)] pt-2 text-xs leading-5 text-[var(--muted)]">{p.messages} {t("assistant messages")} · {p.accounts} {t("Instagram accounts")}</span>
        </button>)}</div>
      <p className="text-xs text-[var(--muted)]">{t("Video quotas exclude sound. Instagram features depend on availability.")}</p>
      {plan && draft && <>
        <label className="block">{t("Product or campaign theme")}<input maxLength={100} dir="auto" className={field+" mt-2"} value={draft.topic}
          onChange={e=>change({...draft,topic:e.target.value})}/></label>
        <div className="flex flex-wrap items-center gap-2">
          <button className={primary} disabled={rows.length===total} onClick={()=>submit("suggest")}>{t(rows.length?"Suggest remaining ads":"Suggest a schedule")}</button>
          <span className="text-sm">{t("Planned")} <bdi>{rows.length} / {total}</bdi></span>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">{media.map((m,i)=>plan.quotas[i]>0&&<span key={m.id} className="rounded-full bg-[var(--surface-2)] px-3 py-2">{t(m.label)} <bdi>{usage[i]} / {plan.quotas[i]}</bdi></span>)}</div>
      </>}
    </fieldset>}
    {plan&&draft&&<section className="grid items-start gap-4 md:grid-cols-2">
      <fieldset disabled={busy||!!edit} className={tile}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{date(1).toLocaleDateString(language,{month:"long",year:"numeric",calendar:"gregory"})}</h2>
          <button className={button} onClick={()=>setAll(!all)}>{t(all?"Selected day":"All dates")}</button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center">
          {numbers.slice(0,7).map(d=><span key={d} className="text-xs text-[var(--muted)]">{new Date(2024,0,d+6).toLocaleDateString(language,{weekday:"narrow"})}</span>)}
          {Array.from({length:date(1).getDay()},(_,i)=><span key={"space"+i}/>)}
          {numbers.map(d=>{
            const count=rows.filter(row=>row.day===d).length;
            return <button key={d} className={"min-h-14 rounded-xl border "+(!all&&d===day?selected:"border-transparent")}
              aria-label={formatted(d)+" · "+count} aria-pressed={!all&&d===day} onClick={()=>{setDay(d);setAll(false);}}>
              {d}<span className="block h-4 text-xs text-[var(--gold)]">{count?("• "+count):""}</span></button>;
          })}
        </div>
      </fieldset>
      <div className={tile+" space-y-3"}>
        {edit?<form className="space-y-3" onSubmit={e=>{e.preventDefault();apply();}}>
          <label className="block">{t("Date")}<select className={field} value={edit.day} onChange={e=>setEdit({...edit,day:Number(e.target.value)})}>{numbers.map(d=><option key={d} value={d}>{formatted(d)}</option>)}</select></label>
          <label className="block">{t("Ad format")}<select className={field} value={edit.kind} onChange={e=>{setSwap(-1);setEdit({...edit,kind:e.target.value});}}>
            {media.map((m,i)=>plan.quotas[i]>0&&<option key={m.id} value={m.id} disabled={!canAdd(i)&&!rows[edit.index]}>{t(m.label)}</option>)}</select></label>
          {needsSwap&&<label className="block">{t("Quota full. Swap formats with")}
            <select className={field} value={swap} onChange={e=>setSwap(Number(e.target.value))}>
              <option value={-1}>{t("Select an ad")}</option>
              {rows.map((r,i)=>r.kind===edit.kind&&<option key={i} value={i}>{formatted(r.day)} · {r.goal}</option>)}
            </select>
          </label>}
          <label className="block">{t("Goal of this ad")}<textarea className={field} required dir="auto" rows={3} maxLength={240} value={edit.goal} onChange={e=>setEdit({...edit,goal:e.target.value})}/></label>
          <button className={primary} disabled={!edit.goal.trim()||(needsSwap&&swap<0)}>{t("Apply")}</button>
          <button type="button" className={button+" ms-2"} onClick={()=>setEdit(null)}>{t("Cancel")}</button>
        </form>:<>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{all?t("All dates"):formatted(day)}</h2>
            <button disabled={busy||rows.length===total} className={button} onClick={()=>setEdit({index:rows.length,goal:"",day,kind:media.find((_,i)=>canAdd(i))!.id})}>+ {t("Add ad")}</button>
          </div>
          {!visible.length&&<p className="text-sm text-[var(--muted)]">{t("No ads planned here yet")}</p>}
          <ul className="max-h-[31rem] space-y-3 overflow-y-auto">{visible.map(r=>
            <li className="border-t border-[var(--line)] pt-3" key={r.index}>
              <p className="text-sm text-[var(--gold)]">{all&&formatted(r.day)+" · "}{t(media.find(m=>m.id===r.kind)!.label)}</p>
              <p className="my-1 whitespace-pre-wrap" dir="auto">{r.goal}</p>
              <button disabled={busy} className="min-h-11 pe-5" onClick={()=>{setSwap(-1);setEdit(r);}}>{t("Edit")}</button>
              <button disabled={busy} className="min-h-11 text-[var(--danger)]" onClick={()=>{if(window.confirm(t("Remove this ad from the plan?")))change({...draft,entries:rows.filter((_,i)=>i!==r.index)});}}>{t("Remove")}</button>
            </li>)}</ul>
        </>}
      </div>
    </section>}
    {error&&<p role="alert" className="text-[var(--danger)]">{error} <button className={button} onClick={()=>load(month)}>{t("Reload")}</button></p>}
    {draft&&<footer className={tile+" flex flex-wrap items-center justify-between gap-3"}>
      <span role="status" className="text-sm">{notice||(dirty?t("Unsaved changes"):t("Plan saved"))}</span>
      <button className={primary} disabled={busy||!!edit||!dirty} onClick={()=>submit("save")}>{t("Save plan")}</button>
    </footer>}
  </div>;
}
