"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { api } from "@/lib/api-client";
import { confirmGeneration } from "@/lib/confirm-generation";
import { tiers, type Tier } from "@/lib/media/video-options";
import { useSession } from "./providers";

type Job = {
  publication: string | null;
  id: string;
  headline: string;
  tier: Tier;
  status: string;
  creativeId: string | null;
  campaignId: string | null;
  aspect: string;
};
type State = {
  paidEnabled: boolean;
  businesses: { id: string; name: string }[];
  sources: { id: string; kind: string; label: string; businessId: string }[];
  jobs: Job[];
};
const path = "/api/video-studio";
const field =
  "w-full rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3 py-2.5";
const gold = "text-sm font-medium text-[var(--gold)]";
export function VideoStudio({
  source = "",
  workspace = "",
  initialTitle = "",
  initialOffer = "",
  initialPrompt = "",
}) {
  const { language, customer } = useSession();
  const ar = language === "ar",
    t = (en: string, arabic: string) => (ar ? arabic : en);
  const [data, setData] = useState<State>();
  const [business, setBusiness] = useState(workspace);
  const [refs, setRefs] = useState<string[]>(source ? [source] : []);
  const [tier, setTier] = useState<Tier>("basic");
  const [duration, setDuration] = useState(5),
    [resolution, setResolution] = useState("1080p"),
    [aspect, setAspect] = useState("9:16");
  const [audio, setAudio] = useState(false),
    [prompt, setPrompt] = useState(initialPrompt.slice(0, 900));
  const [headline, setHeadline] = useState(initialTitle.slice(0, 70)),
    [offer, setOffer] = useState(initialOffer.slice(0, 52)),
    [cta, setCta] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [caption, setCaption] = useState<Record<string, string>>({});
  const [requested, setRequested] = useState<string[]>([]);
  const opt = tiers[tier];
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
  const pending = !!data?.jobs.some((j) =>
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
  const sources = data?.sources.filter((s) => s.businessId === business) ?? [];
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
    setAudio(false);
    setRefs(refs.slice(0, o.max));
  }
  async function upload(file: File) {
    const form = new FormData();
    form.set("kind", "product_photo");
    form.set("file", file);
    const { assetId } = await api<{ assetId: string }>(
      `/api/businesses/${business}/assets`,
      { method: "POST", body: form },
    );
    setRefs((prev) => [...prev.slice(0, opt.max - 1), assetId]);
    await refresh();
  }
  async function generate() {
    const body = {
      businessId: business,
      requestKey: crypto.randomUUID(),
      references: refs,
      tier,
      duration,
      resolution,
      aspect,
      audio,
      prompt,
      headline,
      offer,
      cta,
    };
    const signed =
      tier === "basic" ? body : await confirmGeneration(path, body);
    if (!signed) return;
    await api(path, { method: "POST", body: JSON.stringify(signed) });
    await refresh();
    document
      .getElementById("video-gallery")
      ?.scrollIntoView({ behavior: "smooth" });
  }
  const valid =
    business &&
    refs.length >= opt.min &&
    (refs.length > 0 || prompt.trim()) &&
    (tier === "basic" || data?.paidEnabled);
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
      <h1 className="serif text-4xl">{t("Video Studio", "استوديو الفيديو")}</h1>
      <fieldset disabled={busy} className="panel grid gap-4 rounded-3xl p-5">
        {data && !data.businesses.length && (
          <Link className={gold} href="/business">
            {t("Open your workspace", "افتح مساحة العمل")}
          </Link>
        )}
        {!!data?.businesses.length && (
          <select
            aria-label={t("Workspace", "مساحة العمل")}
            className={field}
            value={business}
            onChange={(e) => {
              setBusiness(e.target.value);
              setRefs([]);
            }}
          >
            {data.businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name || t("Personal", "شخصي")}
              </option>
            ))}
          </select>
        )}
        <select
          className={field}
          aria-label={t("Model", "النموذج")}
          value={tier}
          onChange={(e) => selectTier(e.target.value as Tier)}
        >
          {Object.entries(tiers).map(([id, o]) => (
            <option key={id} value={id}>
              {o.label}
            </option>
          ))}
        </select>
        {tier !== "basic" && !data?.paidEnabled && (
          <p className={gold}>
            {t(
              "Paid video is off. Basic is available.",
              "الفيديو المدفوع متوقف. يمكنك استخدام Basic.",
            )}
          </p>
        )}
        <p className="text-sm">
          {t(
            "Choose your ad or upload a product photo.",
            "اختر إعلانك أو ارفع صورة المنتج.",
          )}{" "}
          {opt.min === 0
            ? t(
                "Leave empty for text-to-video.",
                "اتركها فارغة لتوليد فيديو من النص.",
              )
            : t("Up to ", "الحد الأقصى ") + opt.max}
        </p>
        {tier !== "basic" && refs.length > 0 && (
          <p className="text-sm text-[var(--muted)]">
            {t("Use clear product views. We use relevant catalog details and past campaigns to plan a new scene. Check details and logos before publishing.",
              "اختر صورًا واضحة للمنتج. نستفيد من الكتالوج وحملاتك السابقة عند توفرها لابتكار مشهد جديد. راجع التفاصيل والشعار قبل النشر.")}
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
                    : [...refs.slice(0, opt.max - 1), x.id],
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
        <input
          type="file"
          disabled={!business}
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void perform(() => upload(f));
          }}
        />
        {tier !== "basic" && (
          <textarea
            className={field}
            value={prompt}
            maxLength={900}
            placeholder={t("Example: A runner pulls up the hood and runs into the rain", "مثال: يرفع العدّاء غطاء سترته وينطلق تحت المطر")}
            onChange={(e) => setPrompt(e.target.value)}
          />
        )}
        <input
          className={field}
          value={headline}
          placeholder={t("Headline", "عنوان الإعلان")}
          maxLength={70}
          onChange={(e) => setHeadline(e.target.value)}
        />
        <input
          className={field}
          value={offer}
          placeholder={t("Price or offer", "السعر أو العرض")}
          maxLength={52}
          onChange={(e) => setOffer(e.target.value)}
        />
        <input
          className={field}
          value={cta}
          placeholder={t("Call to action", "دعوة للشراء")}
          maxLength={44}
          onChange={(e) => setCta(e.target.value)}
        />
        <div className="grid grid-cols-3 gap-2" dir="ltr">
          <select
            aria-label="Duration"
            className={field}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
          >
            {opt.durations.map((d) => (
              <option key={d} value={d}>
                {d}s
              </option>
            ))}
          </select>
          <select
            aria-label="Aspect"
            className={field}
            value={aspect}
            onChange={(e) => setAspect(e.target.value)}
          >
            {opt.aspects.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select
            aria-label="Resolution"
            className={field}
            value={resolution}
            onChange={(e) => setResolution(e.target.value)}
          >
            {opt.resolutions.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        {opt.audio && (
          <label>
            <input
              type="checkbox"
              checked={audio}
              onChange={(e) => setAudio(e.target.checked)}
            />{" "}
            {t("Generate audio", "توليد الصوت")}
          </label>
        )}
        <button
          type="button"
          className="rounded-full bg-[var(--gold)] p-3 text-[var(--ink)] disabled:opacity-40"
          disabled={!valid || busy}
          onClick={() => perform(generate)}
        >
          {busy
            ? "…"
            : tier === "basic"
              ? t("Create video · Free", "إنشاء فيديو · مجانًا")
              : t("Review maximum price", "مراجعة التكلفة القصوى")}
        </button>
      </fieldset>
      {error && (
        <p role="alert" className="text-[var(--danger)]">
          {error}
        </p>
      )}
      <h2 id="video-gallery" className="serif text-2xl">
        {t("My videos", "فيديوهاتي")}
      </h2>
      <button className={gold} onClick={() => perform(refresh)}>
        {t("Refresh", "تحديث")}
      </button>
      {data?.jobs.map((j) => {
        const url = "/api/creatives/" + j.creativeId;
        return (
          <article key={j.id} className="panel space-y-3 rounded-2xl p-4">
            <p>
              {j.headline || tiers[j.tier].label} ·{" "}
              {ar
                ? status[j.status]
                : j.status === "uncertain"
                  ? "Charge under review. Do not resubmit."
                  : j.status}
            </p>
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
    </section>
  );
}
