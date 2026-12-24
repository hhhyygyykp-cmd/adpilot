"use client";

import { DirectorChat,type DirectorVersion } from "./director-chat";
import { ContactPicker, type ContactState } from "./ad-contact";
import { parseContact } from "@/lib/ad-contact";

import { localize } from "@/lib/i18n";
import { PageState } from "./page-state";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { api } from "@/lib/api-client";
import { confirmGeneration } from "@/lib/confirm-generation";
import { tiers, type Tier } from "@/lib/media/video-options";
import { useSession } from "./providers";

type Job = {
  review?: string;
  publication: string | null;
  id: string;
  headline: string;
  tier: Tier;
  status: string;
  creativeId: string | null;
  campaignId: string | null;
  aspect: string;
};
type ContextItem = { id: string; businessId: string; label: string };
type Submission = Record<string, unknown> & { tier: Tier; separateOpening: boolean };
type Draft = { craft?:{camera:string; lighting:string; transition:string; continuity:string; soundCue:string}; proof?:string; idea?:string; narration?:string; sound?:string; thumbs?:string[]; maximumCost?:number; cuts?:number[]; scenes?:string[]; titles?:string[]; reviewKey: string; prompt: string; opening?: string; source: string };
type State = {
  director?:DirectorVersion[];
  smartDirector?:boolean;
  aiDirector?:boolean;
  promptReview?: boolean;
  products?: ContextItem[];
  conversations?: ContextItem[];
  paidEnabled: boolean;
  businesses: { id: string; name: string }[];
  takes?: {
    id: string;
    businessId: string;
    label: string;
    createdAt: string;
    duration?: string;
  }[];
  sources: { id: string; kind: string; label: string; businessId: string }[];
  jobs: Job[];
};
const path = "/api/video-studio";
const field =
  "min-h-11 w-full rounded-xl border border-[var(--line)] bg-[var(--ink-soft)] px-3 py-2.5 text-[var(--cream)]";
const gold = "text-sm font-medium text-[var(--gold)]";
export function VideoStudio({
  source = "",
  workspace = "",
  initialTitle = "",
  initialOffer = "",
  campaignId = "",
  initialLibrary = false,
}) {
  const { language, customer } = useSession();
  const ar = language === "ar",
    t = (en: string, arabic: string) => localize(language, en, arabic);
  const [library, setLibrary] = useState(initialLibrary);
  const [data, setData] = useState<State>();
  const [business, setBusiness] = useState(workspace);
  const [refs, setRefs] = useState<string[]>([]);
  const [usePhotos, setUsePhotos] = useState(false);
  const [separateOpening, setOpening] = useState(false);
  const [smart,setSmart]=useState(true);
  const [suggestVoice,setSuggestVoice]=useState(true);
  const [directed, setDirected] = useState(true),
    [soundtrack, setSoundtrack] = useState(true),
    [clips, setClips] = useState<string[]>([]);
  const [style, setStyle] = useState("auto");
  const [lockProduct, setLockProduct] = useState(false);
  const [clipStart,setClipStart]=useState(0);
  const [hook,setHook]=useState("");
  const [detailTitle,setDetailTitle]=useState("");
  const [dialect,setDialect]=useState("auto");
  const [speaker,setSpeaker]=useState("auto");
  const [voiceover, setVoiceover] = useState("");
  const [recording, setRecording] = useState<{ name: string; bytes: string }>();
  const [tier, setTier] = useState<Tier>("basic");
  const [duration, setDuration] = useState(5),
    [resolution, setResolution] = useState("1080p"),
    [aspect, setAspect] = useState("9:16");
  const [audio, setAudio] = useState(false),
    [prompt, setPrompt] = useState("");
  const [context, setContext] = useState(campaignId ? "campaign:" + campaignId : "");
  const [review, setReview] = useState<(Draft & {body: Submission})>();
  const [headline, setHeadline] = useState(initialTitle.slice(0, 70)),
    [offer, setOffer] = useState(initialOffer.slice(0, 52)),
    [choice, setChoice] = useState<ContactState>();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [caption, setCaption] = useState<Record<string, string>>({});
  const [requested, setRequested] = useState<string[]>([]);
  const opt = tiers[tier];
  const [baseTake,setBaseTake]=useState("");
  const imageMode = !baseTake && (tier === "basic" || usePhotos);
  const originals = (data?.takes ?? []).filter(take=>take.businessId===business && ["5","8","10"].includes(take.duration ?? ""));
  const maxPhotos =
    lockProduct || (tier === "basic" && !directed) ? 1 : opt.max;
  const canDirect=tier==="basic" || data?.aiDirector===true;
  const autoEdit=!!data?.smartDirector && directed && smart && canDirect;
  const autoNarrate=autoEdit && suggestVoice && tier==="premium" && audio && !recording && !voiceover.trim();
  const scripted = !!recording || (audio && tier === "premium");
  function changeMode(images: boolean) {
    setBaseTake("");
    if(tier==="basic" && duration===8 && images) setDuration(5);
    setLockProduct(false);
    setOpening(false);
    setClips([]);
    setUsePhotos(images);
    setRefs([]);
  }
  const refresh = useCallback(async () => {
    const state = await api<State>(path);
    setData(state);
    setBusiness((prev) =>
      state.businesses.some((b) => b.id === prev)
        ? prev
        : state.sources.find((x) => x.id === source)?.businessId ||
          state.businesses[0]?.id ||
          "",
    );
  }, [source]);
  const directorPhotos = data?.director && customer?.accountType !== "individual"
    ? data.sources.filter((item) => item.businessId === business && item.kind === "asset")
    : [];
  const pending = !!data?.director?.some(j=>!["preview","review","failed","material"].includes(j.state))||!!data?.jobs.some((j) =>
    ["queued", "submitting", "polling", "rendering"].includes(j.status),
  );
  useEffect(() => {
    if (!customer) return;
    const run = () => refresh().catch((e) => setError(e.message));
    void run();
    if (pending) {
      const timer = setInterval(run, 6000);
      return () => clearInterval(timer);
    }
  }, [refresh, pending, customer]);
  const sources = (
    data?.sources.filter((s) => s.businessId === business) ?? []
  ).sort((a, b) => Number(b.id === source) - Number(a.id === source));
  async function perform(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Video error");
    } finally {
      setBusy(false);
    }
  }
  function selectTier(id: Tier) {
    const o = tiers[id];
    setTier(id);
    setDuration(o.durations[0]);
    setResolution(o.resolutions.at(-1)!);
    setAspect(o.aspects.includes(aspect) ? aspect : "9:16");
    setRecording(undefined);
    setVoiceover("");
    setAudio(false);
    changeMode(false);
  }
  async function upload(file: File) {
    const form = new FormData();
    form.set("kind", "product_photo");
    form.set("file", file);
    const { assetId } = await api<{ assetId: string }>(
      `/api/businesses/${business}/assets`,
      { method: "POST", body: form },
    );
    setRefs((prev) => [...prev.slice(0, maxPhotos - 1), assetId]);
    await refresh();
  }
  async function generate(preview = false) {
    const [kind, id] = context.split(":");
    const body = {
      productId: kind === "product" ? id : undefined,
      conversationId: kind === "conversation" ? id : undefined,
      campaignId: kind === "campaign" ? id : undefined,
      separateOpening:
        directed &&
        separateOpening &&
        !lockProduct &&
        (tier === "professional" || tier === "premium"),
      directed, smartDirector:autoEdit, autoNarrate, planWithAI:autoEdit && tier!=="basic",
      soundtrack: directed && soundtrack,
      language: ar ? "ar" : "en",
      clips: directed ? clips : [],
      clipStart: directed && clips.length && !separateOpening ? Math.min(clipStart,3-clips.length) : 0,
      hook: directed ? hook : "",
      detailTitle: directed ? detailTitle : "",
      ...(scripted && !recording && (voiceover.trim() || autoNarrate) ? {speaker,dialect}:{}),
      businessId: business,
      requestKey: crypto.randomUUID(),
      baseTake: baseTake || undefined,
      inputMode: baseTake ? "footage" : imageMode ? "images" : "text",
      references: imageMode ? refs : [],
      tier,
      duration,
      resolution,
      aspect,
      style,
      lockProduct: imageMode && tier !== "basic" && lockProduct,
      audio: !recording && audio,
      voiceover: scripted ? voiceover.trim() : "",
      recording: recording?.bytes,
      prompt,
      headline,
      offer,
      adContact: choice,
    };
    if(autoEdit && tier==="basic") {
      const plan=await api<Draft>(path,{method:"POST",body:JSON.stringify({...body,previewOnly:true})});
      if(!plan.reviewKey || plan.maximumCost!==0) throw Error(t("Refresh Studio first.","حدّث الاستوديو أولاً."));
      setReview({...plan,prompt:"",body});
      document.getElementById("studio-start")?.scrollIntoView();
      return;
    }
    if (preview) {
      const plan = await api<{
        titles: string[];
        scenes?: string[];
        cuts: number[];
        maximumCost: number;
      }>(path, {
        method: "POST",
        body: JSON.stringify({ ...body, previewOnly: true }),
      });
      const labels = ar
        ? ["البداية", "التفاصيل", "المنتج", "الختام"]
        : ["Hook", "Detail", "Reveal", "Final"];
      window.alert(
        plan.titles
          .map(
            (line, i) =>
              plan.cuts[i].toFixed(1) +
              "s · " +
              (plan.scenes?.[i] ?? labels[i]) +
              (line ? " — " + line : ""),
          )
          .join("\n") +
          "\n" +
          t("Maximum", "الحد الأقصى") +
          " $" +
          plan.maximumCost.toFixed(2),
      );
      return;
    }
    if (tier !== "basic") {
      if (!data?.promptReview) throw Error(t("Refresh Studio first.", "حدّث الاستوديو أولاً."));
      const draft = await api<Draft>(path, {method:"POST", body:JSON.stringify({...body,draftOnly:true})});
      if (!draft.reviewKey || !draft.prompt || (!!draft.opening !== body.separateOpening))
        throw Error(t("Incomplete prompt", "نص الفيديو غير مكتمل"));
      setReview({...draft,body});
      document.getElementById("studio-start")?.scrollIntoView();
      return;
    }
    await send(body);
  }
  async function send(body: Submission) {
    let signed: Record<string, unknown> | null = body;
    if (body.separateOpening) {
      const pair = await api<{
        quoteId: string;
        maximumCost: number;
        openingCost: number;
        mainCost: number;
        budget: { availableUsd: number; adminExempt?: boolean; paused?: boolean };
      }>(path, {
        method: "POST",
        body: JSON.stringify({ ...body, quoteOnly: true }),
      });
      const { openingCost, mainCost, maximumCost, quoteId } = pair;
      if (!openingCost || !mainCost || !quoteId.includes("."))
        throw Error(t("Two quotes required.", "يلزم عرضا سعر."));
      if (pair.budget.paused) throw Error(t("Paid generation is paused","التوليد المدفوع متوقف"));
      if (!pair.budget.adminExempt && pair.budget.availableUsd < maximumCost)
        throw Error(
          t("Insufficient balance", "الرصيد غير كافٍ") +
            " · $" +
            maximumCost.toFixed(2),
        );
      if (
        !window.confirm(
          (pair.budget.adminExempt ? t("Admin · No balance deducted","مدير · بدون خصم من الرصيد") + "\n" : "") +
          t(
            "Approve TWO independent generations? No automatic retries.",
            "توافق على طلبي توليد مستقلين دون إعادة تلقائية؟",
          ) +
            "\n" +
            t("Opening", "الافتتاحية") +
            " $" +
            openingCost.toFixed(2) +
            " + " +
            t("Main", "الرئيسي") +
            " $" +
            mainCost.toFixed(2) +
            "\n" +
            t("Total maximum", "الحد الأقصى الإجمالي") +
            " $" +
            maximumCost.toFixed(2),
        )
      )
        return;
      signed = {
        ...body,
        quoteId,
        maximumCost,
        approveBoth: true,
        authorizePaid: true,
      };
    } else if (body.tier !== "basic") signed = await confirmGeneration(path, body);
    if (!signed) return;
    await api(path, { method: "POST", body: JSON.stringify(signed) });
    setReview(undefined);
    setLibrary(true);
    document.getElementById("studio-start")?.focus();
    await refresh();
  }
  const valid =
    business && choice?.workspace === business && parseContact(choice, language) &&
    (!imageMode || refs.length > 0) &&
    (!scripted || voiceover.length <= duration * 18) &&
    (tier === "basic" || data?.paidEnabled);
  if (!data) return <PageState error={!!error} retry={() => {
    setError("");
    void refresh().catch((err: Error) => setError(err.message));
  }} />;
  const workspacePicker = !!data.businesses.length && (
    <label className="grid gap-2">
      {t("Workspace", "مساحة العمل")}
      <select
        className={field}
        disabled={busy}
        value={business}
        onChange={(e) => {
          if(baseTake) setDuration(5);
          setBusiness(e.target.value);
          setContext(""); setPrompt(""); setHeadline(""); setOffer(""); setChoice(undefined);
          setRecording(undefined);
          setVoiceover("");
          changeMode(false);
        }}
      >
        {data.businesses.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name || t("Personal", "شخصي")}
          </option>
        ))}
      </select>
    </label>
  );
  const status: Record<string, string> = {
    queued: "في الانتظار",
    submitting: "جارٍ الإرسال",
    polling: "جارٍ التوليد",
    rendering: "جارٍ المونتاج",
    ready: "جاهز",
    failed: "تعذّر الإنشاء",
    uncertain: "بانتظار مراجعة التكلفة، لا تكرر الإرسال",
  };
  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <h1 id="studio-start" tabIndex={-1} className="serif text-4xl">{t("Video Studio", "استوديو الفيديو")}</h1>
      {data.director && !review && !library && workspacePicker}
      {data.director && !review && !library && business && (
        <DirectorChat
          key={business}
          businessName={customer?.accountType === "individual" ? undefined : data.businesses.find((b) => b.id === business)?.name}
          companyPhoto={directorPhotos.length === 1 ? directorPhotos[0] : undefined}
          ar={language === "ar"}
          business={business}
          jobs={data.director}
          refresh={refresh}
        />
      )}
      {!review && <div className="view-switch" role="group" aria-label={t("Video Studio", "استوديو الفيديو")}>
        <button disabled={busy} aria-pressed={!library} onClick={() => setLibrary(false)}>{t("Create", "إنشاء")}</button>
        <button disabled={busy} aria-pressed={library} onClick={() => setLibrary(true)}>
          {t("My videos", "فيديوهاتي")}{data.jobs.length > 0 && ` (${data.jobs.length})`}
        </button>
      </div>}
      {review ? (
        <fieldset disabled={busy} className="panel grid gap-4 rounded-3xl p-5">
          <h2 className="text-xl">{review.idea || t("Review video prompt", "مراجعة برومبت الفيديو")}</h2>
          {review.proof && <div className="grid gap-1">
            <h3 className={gold}>{t("What the viewer will see","كيف تظهر فائدة المنتج؟")}</h3>
            <p dir="auto">{review.proof}</p>
            <p className="text-sm">{t("One continuous shot. The timings below guide the edit. Review the offer, facts and voice before approval.","لقطة متصلة. التوقيت أدناه للمونتاج. راجع المعلومات والعرض والتعليق قبل الموافقة.")}</p>
          </div>}
          {review.craft && <details className="rounded-xl border border-[var(--line)] p-3 text-sm">
            <summary className={gold}>{t("Camera, lighting and effects","التصوير والإضاءة والمؤثرات")}</summary>
            <dl className="mt-3 grid gap-2">
              {[[t("Camera","الكاميرا"),review.craft.camera],
                [t("Lighting","الإضاءة"),review.craft.lighting],
                [t("Transition","الانتقال"),review.craft.transition],
                [t("Keep consistent","عناصر ثابتة"),review.craft.continuity],
                [t("Sound cue","المؤثر الصوتي"),review.craft.soundCue]].map(([label,line])=>line &&
                  <div key={label}><dt className={gold}>{label}</dt><dd dir="auto">{line}</dd></div>)}
            </dl>
          </details>}
          {review.sound && <p className="text-sm">{review.sound}</p>}
          {review.narration && <p dir="auto" className="border-s-2 border-current ps-3">{review.narration}</p>}
          {review.maximumCost!==undefined && <p className={gold}>{t("Maximum","الحد الأقصى")} · ${review.maximumCost.toFixed(3)}</p>}
          {review.body.tier!=="basic" && <>
          <p className="text-sm">{t("Edit the exact instructions below. Only a separate price approval starts generation.", "عدّل النص الذي سيصل إلى مولّد الفيديو. لن يبدأ التوليد إلا بعد موافقة منفصلة على السعر.")}</p></>}
          {review.scenes && <ol className="grid gap-2 sm:grid-cols-2">
            {review.scenes.map((scene,i)=><li key={i} className="rounded-xl border border-[var(--line)] p-3 text-sm">
              {review.thumbs?.[i] && <div aria-hidden className="mb-2 h-24 w-24 rounded-lg bg-contain bg-center bg-no-repeat" style={{backgroundImage:"url(data:image/jpeg;base64,"+review.thumbs[i]+")"}}/>}
              <span dir="ltr" className={gold}>{review.cuts?.[i]?.toFixed(1)}–{review.cuts?.[i+1]?.toFixed(1)}s</span>
              <p>{scene}</p>{review.titles?.[i] && <p dir="auto" className="mt-1 font-medium">{review.titles[i]}</p>}
            </li>)}
          </ol>}
          {review.body.tier==="basic" ?
            <button type="button" className="rounded-full bg-[var(--gold)] p-3 text-black" disabled={busy}
              onClick={()=>perform(()=>send({...review.body,approvePlan:true,reviewKey:review.reviewKey}))}>
              {t("Approve edit · Free","اعتماد المونتاج مجانًا")}
            </button> : <>
          {review.opening !== undefined && <label>{t("Independent opening","الافتتاحية المستقلة")}
            <textarea dir="auto" className={field} rows={5} maxLength={2000} value={review.opening} onChange={e=>setReview({...review,opening:e.target.value})} />
          </label>}
          <label>{t("Main video","الفيديو الرئيسي")}
            <textarea dir="auto" className={field} rows={12} maxLength={2000} value={review.prompt} onChange={e=>setReview({...review,prompt:e.target.value})} />
          </label>
          <button type="button" className="rounded-full bg-[var(--gold)] p-3 text-black"
            disabled={busy || !review.prompt.trim() || (review.opening !== undefined && !review.opening.trim())}
            onClick={()=>perform(()=>send({...review.body, reviewKey:review.reviewKey,approvePrompt:true,approvedPrompt:review.prompt,approvedOpening:review.opening}))}>
            {t("Approve prompt and review price","أوافق على النص وأراجع السعر")}
          </button>
          </>}
          <button type="button" className={gold} onClick={()=>{setReview(undefined);setError("");}}>{t("Back to settings","العودة للإعدادات")}</button>
        </fieldset>
      ) : !library && <fieldset disabled={busy} className="panel grid gap-4 rounded-3xl p-5">
        {data && !data.businesses.length && (
          <Link className={gold} href="/business">
            {t("Open your workspace", "افتح مساحة العمل")}
          </Link>
        )}
        {!data.director && workspacePicker}
        <label className="grid gap-2">
          {t("Video model", "نموذج الفيديو")}
          <select
            className={field}
            value={tier}
            onChange={(e) => selectTier(e.target.value as Tier)}
          >
            {Object.entries(tiers).map(([id, o]) => (
              <option key={id} value={id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {tier !== "basic" && !data?.paidEnabled && (
          <p className={gold}>
            {t(
              "Paid video is off. Basic is available.",
              "الفيديو المدفوع متوقف. يمكنك استخدام Basic.",
            )}
          </p>
        )}
        {tier !== "basic" && (
          <label className="grid gap-2">
            {t("Create from", "إنشاء من")}
            <select
              className={field}
              value={imageMode ? "images" : "text"}
              onChange={(e) => changeMode(e.target.value === "images")}
            >
              <option value="text">{t("Text only", "النص فقط")}</option>
              <option value="images">
                {t("Reference images", "صور مرجعية")}
              </option>
            </select>
          </label>
        )}
        <label className="grid gap-2">
          {t("Creative style", "أسلوب الإخراج")}
          <select
            className={field}
            value={style}
            onChange={(e) => setStyle(e.target.value)}
          >
            <option value="auto">
              {t("Auto · match my brief", "تلقائي حسب الإعلان")}
            </option>
            <option value="luxury">
              {t("Luxury · golden light", "فخامة · إضاءة ذهبية")}
            </option>
            <option value="lifestyle">
              {t("Lifestyle · natural movement", "أسلوب حياة · حركة طبيعية")}
            </option>
            <option value="business">
              {t("Business · clean transitions", "أعمال · انتقالات واضحة")}
            </option>
          </select>
        </label>
        <label className="text-sm">
          <input
            type="checkbox"
            checked={directed}
            onChange={(e) => {
              setDirected(e.target.checked);
              if(baseTake) {setBaseTake(""); setDuration(5);}
              if (!e.target.checked && duration > 10) setDuration(10);
              setClips([]);
              setOpening(false);
              if (!e.target.checked && tier === "basic")
                setRefs((prev) => prev.slice(0, 1));
            }}
          />{" "}
          {t("Automatic editing and titles", "مونتاج وعناوين تلقائية")}
        </label>
        {directed && data.smartDirector && <div className="grid gap-1 rounded-xl border border-[var(--line)] p-3">
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" disabled={!canDirect} checked={smart && canDirect} onChange={e=>setSmart(e.target.checked)}/>
            {t("Smart director","المخرج الإعلاني الذكي")}
          </label>
          {!canDirect ? <small>{t("AI direction is unavailable. Choose a product or enter your idea for manual review.","المخرج غير متاح حاليًا. اختر منتجًا أو أدخل فكرتك للمراجعة اليدوية.")}</small>
            : smart && <small>{tier==="basic" ? t("Edit your own media locally.","مونتاج من موادك الموجودة.")
            : t("Prepare a concept with OpenAI using your brief, relevant business details and selected photos. Video generation needs separate price approval.","يستخدم OpenAI فكرتك ومعلومات النشاط ذات الصلة والصور التي تختارها لإعداد الخطة. توليد الفيديو يحتاج موافقة منفصلة على السعر.")}</small>}
        </div>}
        {directed && (
          <>
            {tier==="basic" && originals.length>0 && <label className="grid gap-2 text-sm">
              {t("Edit source","مصدر المونتاج")}
              <select className={field} value={baseTake} onChange={e=>{
                const original=originals.find(x=>x.id===e.target.value);
                setBaseTake(original?.id ?? ""); setDuration(Number(original?.duration ?? 5)); setClips([]); setClipStart(0);
              }}>
                <option value="">{t("Product photos","صور المنتج")}</option>
                {originals.map(take=><option key={take.id} value={take.id}>{take.label} · {take.duration}s · {take.createdAt.slice(0,10)}</option>)}
              </select>
              {baseTake && <small>{t("Reuse the original without audio. Add music or a recording for free.","نستخدم المقطع الأصلي بدون صوت. يمكنك إضافة موسيقى أو تسجيل مجانًا.")}</small>}
            </label>}
            <details className="space-y-3 rounded-xl border border-[var(--line)] p-3">
              <summary className={gold}>{t("Edit scene titles","تعديل عناوين المشاهد")}</summary>
              <label className="block text-sm">{t("Opening","الافتتاحية")}
                <input dir="auto" maxLength={42} className={field} value={hook} onChange={e=>setHook(e.target.value)} placeholder={t("Automatic","تلقائي")}/></label>
              <label className="block text-sm">{t("Details","التفاصيل")}
                <input dir="auto" maxLength={42} className={field} value={detailTitle} onChange={e=>setDetailTitle(e.target.value)} placeholder={t("Automatic","تلقائي")}/></label>
            </details>
            {tier==="basic" && <p className="text-sm text-[var(--muted)]">{t("Edit photos and saved AI clips into a 5–30s video without another purchase.","ركّب صورك ولقطاتك المحفوظة في فيديو من ٥ إلى ٣٠ ثانية بدون توليد مدفوع.")}</p>}
            {clips.length>0 && !separateOpening && <label className="grid gap-2 text-sm">
              {t("First scene to replace","أول مشهد للاستبدال")}
              <select className={field} value={Math.min(clipStart,3-clips.length)} onChange={e=>setClipStart(Number(e.target.value))}>
              {[t("Opening","الافتتاحية"),t("Detail","التفاصيل"),t("Reveal","العرض")].slice(0,4-clips.length).map((v,i)=><option key={i} value={i}>{v}</option>)}
              </select></label>}
            <label className="text-sm">
              <input
                type="checkbox"
                checked={soundtrack}
                onChange={(e) => setSoundtrack(e.target.checked)}
              />{" "}
              {t(
                "Local music and timed effects · free",
                "موسيقى ومؤثرات متزامنة محليًا · مجانًا",
              )}
            </label>
            {(tier === "professional" || tier === "premium") &&
              !lockProduct && (
                <label className="text-sm">
                  <input
                    type="checkbox"
                    checked={separateOpening}
                    onChange={(e) => {
                      setOpening(e.target.checked);
                      setClips((old) => old.slice(0, 1));
                    }}
                  />{" "}
                  {t(
                    "Generate a separate opening · two paid requests",
                    "توليد افتتاحية مستقلة · طلبان مدفوعان",
                  )}
                </label>
              )}
            <p className="text-sm">
              {separateOpening
                ? t(
                    "Both prices require your approval. The opening is silent.",
                    "السعران يتطلبان موافقتك. اللقطة الافتتاحية صامتة.",
                  )
                : tier === "basic"
                  ? t(
                      "Use up to three photos and saved clips. No AI purchases.",
                      "استخدم حتى ٣ صور ولقطات محفوظة دون شراء توليد.",
                    )
                  : t(
                      "One approved generation plus optional saved footage. No extra purchases.",
                      "طلب توليد واحد بعد موافقتك مع إمكانية إضافة لقطات محفوظة من دون شراء إضافي.",
                    )}
            </p>
            {data?.takes?.some((x) => x.businessId === business && x.id !== baseTake) && (
              <details>
                <summary>
                  {t(
                    "Include earlier raw footage",
                    "أضف لقطات سابقة قبل المونتاج",
                  )}{" "}
                  · {clips.length}/{separateOpening ? 1 : 2}
                </summary>
                {data.takes
                  .filter((x) => x.businessId === business && x.id !== baseTake)
                  .map((x) => (
                    <label key={x.id} className="block py-1 text-sm">
                      <input
                        type="checkbox"
                        checked={clips.includes(x.id)}
                        disabled={
                          clips.length >= (separateOpening ? 1 : 2) &&
                          !clips.includes(x.id)
                        }
                        onChange={(e) =>
                          setClips(
                            e.target.checked
                              ? [...clips, x.id]
                              : clips.filter((id) => id !== x.id),
                          )
                        }
                      />{" "}
                      {x.label} · {new Date(x.createdAt).toLocaleDateString()}
                    </label>
                  ))}
              </details>
            )}
          </>
        )}
        {imageMode && tier !== "basic" && (
          <label className="text-sm">
            <input
              type="checkbox"
              checked={lockProduct}
              onChange={(e) => {
                setLockProduct(e.target.checked);
                setOpening(false);
                if (e.target.checked) setRefs((prev) => prev.slice(0, 1));
              }}
            />{" "}
            {t(
              "Keep my original product. Generate only the background from text. Uses the first photo and text pricing.",
              "ثبّت المنتج الأصلي وولّد الخلفية فقط. تُستخدم الصورة الأولى وسعر التوليد النصي.",
            )}
          </label>
        )}
        {tier === "economy" && (
          <p className="text-sm text-[var(--muted)]">
            Kling 2.5 Turbo {imageMode && !lockProduct ? "Standard" : "Pro"}
          </p>
        )}
        {!imageMode && !baseTake && (
          <p className="text-sm">
            {t(
              "AdPilot drafts the scene from your workspace or chosen conversation. You can edit it before approval.",
              "يكتب AdPilot المشهد من معلومات متجرك أو المحادثة التي تختارها. تقدر تعدّله قبل الموافقة.",
            )}
          </p>
        )}
        {imageMode && (
          <>
            <p className="text-sm">
              {t(
                "Select a photo or an existing ad",
                "اختر صورة أو إعلانًا محفوظًا",
              )}{" "}
              · {refs.length}/{maxPhotos}
            </p>
            {tier !== "basic" && refs.length > 0 && (
              <p className="text-sm text-[var(--muted)]">
                {t(
                  "Use clear product views. We use relevant catalog details and past campaigns to plan a new scene. Check details and logos before publishing.",
                  "اختر صورًا واضحة للمنتج. نستفيد من الكتالوج وحملاتك السابقة عند توفرها لابتكار مشهد جديد. راجع التفاصيل والشعار قبل النشر.",
                )}
              </p>
            )}
            <div className="flex gap-3 overflow-auto p-1">
              {sources.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  aria-pressed={refs.includes(x.id)}
                  onClick={() =>
                    setRefs(
                      refs.includes(x.id)
                        ? refs.filter((r) => r !== x.id)
                        : [...refs.slice(0, maxPhotos - 1), x.id],
                    )
                  }
                  className="shrink-0 rounded-lg border-2 border-transparent aria-pressed:border-[var(--gold)]"
                >
                  <Image
                    unoptimized
                    src={`/api/${x.kind === "asset" ? "assets" : "creatives"}/${x.id}`}
                    width={94}
                    height={94}
                    alt={x.label}
                    className="size-24 rounded-lg object-contain"
                  />
                </button>
              ))}
            </div>
            <label className="cursor-pointer rounded-xl border border-dashed border-[var(--gold-deep)] p-3 text-center text-sm text-[var(--gold)] focus-within:ring-2">
              {t("Upload a product photo", "ارفع صورة المنتج")}
            <input className="sr-only"
              type="file"
              disabled={!business}
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void perform(() => upload(f));
              }}
            />
            </label>
          </>
        )}
        {tier !== "basic" && <label className={gold}>
          {t("Use details from", "مصدر تفاصيل الإعلان")}
          <select className={field} value={context} onChange={e=>{
            setContext(e.target.value);
            setHeadline(""); setOffer("");
          }}>
            <option value="">{t("Workspace or selected photos","معلومات المتجر أو الصور المختارة")}</option>
            {campaignId && business === workspace && <option value={"campaign:"+campaignId}>{t("Current ad","الإعلان الحالي")}</option>}
            {data?.products?.filter(x=>x.businessId===business).map(x=><option key={x.id} value={"product:"+x.id}>{t("Product · ","منتج · ")}{x.label}</option>)}
            {data?.conversations?.filter(x=>x.businessId===business).map(x=><option key={x.id} value={"conversation:"+x.id}>{t("Chat · ","محادثة · ")}{x.label}</option>)}
          </select>
        </label>}
        <h2 className="serif border-t border-[var(--line)] pt-5 text-2xl">{t("Ad copy", "نص الإعلان")}</h2>
        {(tier !== "basic" || directed) && (
          <label className="grid gap-2 text-sm">
            {t("Video idea (optional)", "فكرة الفيديو (اختياري)")}
            <textarea dir="auto"
              className={field}
              value={prompt}
              maxLength={900}
              placeholder={t(
                "Optional idea. Leave blank for AdPilot to suggest a scene.",
                "فكرتك اختيارية. اتركها فارغة ليقترح AdPilot المشهد.",
              )}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>
        )}
        <label className="grid gap-2 text-sm">
          {t("Headline", "عنوان الإعلان")}
          <input dir="auto"
            className={field}
            value={headline}
            placeholder={t("e.g. Weekend special", "مثلاً، عرض نهاية الأسبوع")}
            maxLength={70}
            onChange={(e) => setHeadline(e.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          {t("Price or offer", "السعر أو العرض")}
          <input dir="auto"
            className={field}
            value={offer}
            placeholder={t("e.g. AED 35", "مثلاً، ٣٥ درهمًا")}
            maxLength={52}
            onChange={(e) => setOffer(e.target.value)}
          />
        </label>
        <ContactPicker key={business} workspace={business} choice={choice} onChange={setChoice}/>
        <h2 className="serif border-t border-[var(--line)] pt-5 text-2xl">{t("Format and audio", "المقاس والصوت")}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-2 text-sm">
            {t("Duration", "المدة")}
            <select dir="ltr"
              className={field}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
            >
              {(baseTake ? [duration] : opt.durations.filter(d=>directed || d<=10)).map((d) => (
                <option key={d} value={d}>
                  {d}s
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-2 text-sm">
            {t("Aspect ratio", "الأبعاد")}
            <select dir="ltr"
              className={field}
              value={aspect}
              onChange={(e) => setAspect(e.target.value)}
            >
              {opt.aspects.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-2 text-sm">
            {t("Resolution", "الدقة")}
            <select dir="ltr"
              className={field}
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
            >
              {opt.resolutions.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
        {opt.audio && !recording && (
          <label>
            <input
              type="checkbox"
              checked={audio}
              onChange={(e) => setAudio(e.target.checked)}
            />{" "}
            {t("Generate audio", "توليد الصوت")}
          </label>
        )}
        <label className="grid gap-2 text-sm">
          {t(
            "Your voiceover · MP3, WAV or M4A · up to 2 MB",
            "تسجيلك الصوتي · MP3 أو WAV أو M4A حتى ٢ ميغابايت",
          )}{" "}
          · {duration}s
          <span className="cursor-pointer rounded-xl border border-[var(--line)] p-3 text-center text-[var(--gold)] focus-within:ring-2">
            {t("Choose audio file", "اختر ملفًا صوتيًا")}
          <input className="sr-only"
            type="file"
            accept=".mp3,.m4a,.wav"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void perform(async () => {
                if (file.size > 2097152 || !file.size)
                  throw Error(
                    t(
                      "Choose a recording up to 2 MB.",
                      "اختر تسجيلاً حتى ٢ ميغابايت.",
                    ),
                  );
                const bytes = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onerror = () =>
                    reject(Error(t("Cannot read audio", "تعذّر قراءة الصوت")));
                  reader.onload = () =>
                    resolve(String(reader.result).split(",")[1]);
                  reader.readAsDataURL(file);
                });
                setRecording({ name: file.name, bytes });
                setAudio(false);
                setVoiceover("");
              });
            }}
          />
          </span>
        </label>
        {recording && (
          <button
            type="button"
            className={gold}
            onClick={() => {
              setRecording(undefined);
              setVoiceover("");
            }}
          >
            {t("Remove voiceover", "إزالة التسجيل")} · {recording.name}
          </button>
        )}
        {tier === "professional" && audio && (
          <p className="text-sm">
            {t(
              "For Arabic narration use your recording or Premium.",
              "للتعليق العربي ارفع تسجيلك أو اختر Premium.",
            )}
          </p>
        )}
        {autoEdit && scripted && !recording && !voiceover.trim() && <label>
          <input type="checkbox" checked={suggestVoice} onChange={e=>setSuggestVoice(e.target.checked)}/>{" "}
          {t("Suggest narration for approval","اقتراح تعليق صوتي للموافقة")}
        </label>}
        {scripted && !recording && <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-2 text-sm">{t("Arabic voice direction","لهجة التعليق العربي")}
            <select className={field} value={dialect} onChange={e=>setDialect(e.target.value)}>
              <option value="auto">{t("Automatic","تلقائي")}</option>
              <option value="gulf">{t("Gulf","خليجية")}</option>
              <option value="jordan">{t("Jordanian","أردنية")}</option>
              <option value="egypt">{t("Egyptian","مصرية")}</option>
              <option value="msa">{t("Standard Arabic","فصحى")}</option>
            </select></label>
          <label className="grid gap-2 text-sm">{t("Voice preference","الصوت المفضّل")}
            <select className={field} value={speaker} onChange={e=>setSpeaker(e.target.value)}>
              <option value="auto">{t("Automatic","تلقائي")}</option>
              <option value="female">{t("Female","نسائي")}</option>
              <option value="male">{t("Male","رجالي")}</option>
            </select></label>
          <small className="sm:col-span-2">{t("Applies to scripted narration. The generated voice may vary.","تُرسل التفضيلات مع نص التعليق. قد يختلف الصوت الناتج.")}</small>
        </div>}
        {scripted && (
          <label className="grid gap-1 text-sm">
            {recording
              ? t(
                  "Optional subtitles for your recording",
                  "نص تسجيلك للترجمة على الشاشة (اختياري)",
                )
              : t(
                  "Optional AI voiceover and subtitles · write the exact lines",
                  "تعليق صوتي مولّد مع نص على الشاشة · اكتب الجمل المطلوبة (اختياري)",
                )}
            <textarea
              className={field}
              value={voiceover}
              maxLength={duration * 18}
              onChange={(e) => setVoiceover(e.target.value)}
              dir="auto"
            />
            <span>
              {voiceover.length}/{duration * 18}
            </span>
          </label>
        )}
        {imageMode && !refs.length && (
          <p className="text-sm text-[var(--muted)]">{t("Choose or upload a product photo to continue.", "اختر صورة للمنتج أو ارفعها للمتابعة.")}</p>
        )}
        {directed && !autoEdit && (
          <button
            type="button"
            className={gold}
            disabled={!valid || busy}
            onClick={() => perform(() => generate(true))}
          >
            {t("Preview scene plan · free", "معاينة تسلسل المشاهد مجانًا")}
          </button>
        )}
        <button
          type="button"
          className="rounded-full bg-[var(--gold)] p-3 text-[var(--ink)] disabled:opacity-40"
          disabled={!valid || busy}
          onClick={() => perform(() => generate())}
        >
          {busy
            ? "…"
            : autoEdit && tier!=="basic" ? t("Plan with OpenAI", "إعداد الفكرة مع OpenAI") : autoEdit ? t("Review director’s plan","مراجعة خطة المخرج") : tier === "basic"
              ? t("Create video · Free", "إنشاء فيديو · مجانًا")
              : t("Prepare and review prompt", "إعداد البرومبت ومراجعته")}
        </button>
      </fieldset>}
      {error && (
        <p role="alert" className="text-[var(--danger)]">
          {error}
        </p>
      )}
      {library && !review && <>
      <div className="flex items-center justify-between gap-2">
        <h2 id="video-gallery" className="serif text-2xl">{t("My videos", "فيديوهاتي")}</h2>
        <button disabled={busy} className={gold} onClick={() => perform(refresh)}>{t("Refresh", "تحديث")}</button>
      </div>
      {data.jobs.length === 0 && <div className="panel rounded-3xl px-4 py-10 text-center">
        <p className="mb-5 text-[var(--muted)]">{t("Your videos will appear here.", "ستظهر فيديوهاتك هنا.")}</p>
        <button disabled={busy} className="rounded-full bg-[var(--gold)] px-6 py-3 font-medium text-[var(--ink)]" onClick={() => setLibrary(false)}>{t("Create a video", "أنشئ فيديو")}</button>
      </div>}
      {data.jobs.map((j) => {
        const url = "/api/creatives/" + j.creativeId;
        return (
          <article key={j.id} className="panel space-y-3 rounded-2xl p-4">
            <p>
              {j.headline || tiers[j.tier].label} ·{" "}
              {ar
                ? status[j.status]
                : j.status === "uncertain"
                  ? t("Charge under review. Do not resubmit.", status.uncertain)
                  : j.status}
            </p>
            {j.review && (
              <p role="status" className={gold}>
                {j.review.startsWith("blend-") ? t("Check for overlapping images near ","راجع احتمال تداخل صورتين عند الثانية ") + j.review.split("-")[1] + t("s.","") :
                j.review.includes("-") ? t("Check scene","راجع المشهد")+" "+j.review.split("-")[1]+" · "+
                  (j.review.startsWith("identity") ? t("Compare shape, packaging and colors with the original.","قارن الشكل والتغليف والألوان بالأصل.") :
                  j.review.startsWith("empty") ? t("The subject may be missing.","قد يكون المنتج غائبًا.") : t("Check for still shots.","تحقق من الحركة.")) :
                  j.review === "motion"
                  ? t(
                      "Check for still shots before publishing.",
                      "راجع اللقطات الساكنة قبل النشر.",
                    )
                  : j.review === "color"
                    ? t(
                        "Check product colors against the original.",
                        "قارن ألوان المنتج بالأصل قبل النشر.",
                      )
                    : t(
                        "Review dark footage before publishing.",
                        "راجع اللقطات الداكنة قبل النشر.",
                      )}
              </p>
            )}
            {j.creativeId && j.campaignId && (
              <>
                <video
                  src={url}
                  className="max-h-[58vh] w-full rounded-xl"
                  controls
                  playsInline
                  preload="metadata"
                />
                <div className="flex gap-5">
                  <a className={gold} href={url + "?download=1"}>
                    {t("Download", "تنزيل")}
                  </a>
                  <button
                    className={gold}
                    onClick={() =>
                      perform(async () => {
                        const res = await fetch(url);
                        if (!res.ok) throw Error("Download failed");
                        const file = new File(
                          [await res.blob()],
                          "AD-Pilot.mp4",
                          { type: "video/mp4" },
                        );
                        if (navigator.canShare?.({ files: [file] }))
                          await navigator.share({ files: [file] });
                        else {
                          const a = document.createElement("a");
                          a.href = url + "?download=1";
                          a.download = "AD-Pilot.mp4";
                          a.click();
                        }
                      })
                    }
                  >
                    {t("Share", "مشاركة")}
                  </button>
                  <Link className={gold} href={"/create?id=" + j.campaignId}>
                    {t("My Ads", "إعلاناتي")}
                  </Link>
                </div>
                <input
                  className={field}
                  value={caption[j.id] ?? j.headline}
                  placeholder={t("Reel caption", "وصف الريل")}
                  onChange={(e) =>
                    setCaption({ ...caption, [j.id]: e.target.value })
                  }
                />
                <button
                  className={gold}
                  disabled={
                    busy ||
                    requested.includes(j.id) ||
                    (!!j.publication &&
                      !["withdrawn", "declined"].includes(j.publication))
                  }
                  onClick={() =>
                    perform(async () => {
                      if (
                        !confirm(
                          t(
                            "Approve this video for Instagram Reels and send it for administrator review?",
                            "هل توافق على إرسال الفيديو لمراجعة الإدارة للنشر على إنستغرام ريلز؟",
                          ),
                        )
                      )
                        return;
                      await api("/api/campaigns/" + j.campaignId + "/approve", {
                        method: "POST",
                        body: JSON.stringify({
                          creativeId: j.creativeId,
                          caption: caption[j.id] ?? j.headline,
                        }),
                      });
                      setRequested([...requested, j.id]);
                    })
                  }
                >
                  {j.publication === "published"
                    ? t("Published", "منشور")
                    : requested.includes(j.id) ||
                        (!!j.publication &&
                          !["withdrawn", "declined"].includes(j.publication))
                      ? t("Sent for review", "أُرسل للمراجعة")
                      : t("Request Instagram Reel", "طلب نشر ريل على إنستغرام")}
                </button>
              </>
            )}
          </article>
        );
      })}
      </>}
    </section>
  );
}
