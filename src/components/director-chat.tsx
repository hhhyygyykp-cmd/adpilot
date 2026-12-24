"use client";
import { useState, useRef } from "react";
import { api, ApiError } from "@/lib/api-client";
export type DirectorVersion = {
  id: string;
  businessId: string;
  prompt: string;
  parent?: string;
  state: string;
  message?: string;
  idea?: string;
  beats?: { id: string; visible: string }[];
  requests?: { beat: string; direction: string }[];
  preview?: boolean;
};
async function encoded(file?: File) {
  if (!file) return;
  return new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1]);
    r.onerror = r.onabort = () => fail(new Error("read"));
    r.readAsDataURL(file);
  });
}
export function DirectorChat({
  business,
  businessName,
  companyPhoto,
  jobs,
  refresh,
  ar,
}: {
  business: string;
  businessName?: string;
  companyPhoto?: { id: string; label: string };
  jobs: DirectorVersion[];
  refresh: () => Promise<void>;
  ar: boolean;
}) {
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [editing, setEditing] = useState("");
  const [change, setChange] = useState("");
  const prompt = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null),
    voice = useRef<HTMLInputElement>(null);
  // This control only selects media for the isolated local preview. A changed
  // asset id or a direct upload always takes precedence over a previous choice.
  const [selectedPhoto, setSelectedPhoto] = useState(() => companyPhoto?.id ?? "");
  const [hasUpload, setHasUpload] = useState(false);
  const lock = useRef(false);
  const versions = jobs.filter((j) => j.businessId === business);
  const versionName = (id: string) =>
    t("Version", "نسخة") + " " + id.slice(0, 8);
  const message = editing ? change : text;
  const copy: Record<string, string> = {
    queued: t("Queued", "بانتظار الدور"),
    rendering: t("Preparing", "تحضير المواد"),
    concept: t("Finding a concept", "ابتكار الفكرة"),
    compose: t("Planning the shots", "تجهيز المشاهد"),
    render: t("Editing and mixing", "المونتاج ومزج الصوت"),
    screen: t("Inspecting the film", "فحص الفيديو"),
    repair: t("Refining the edit", "تصحيح المونتاج"),
    review: t("Needs review", "تحتاج إلى مراجعة"),
    material: t("Draft · missing footage", "مسودة بانتظار مواد"),
    preview: t("Preview ready", "المعاينة جاهزة"),
    ready: t("Preview ready", "المعاينة جاهزة"),
    failed: t("Stopped", "توقف التنفيذ"),
  };
  async function send(parent?: string, action = "new", attachment?: File) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const visual = parent ? attachment : file.current?.files?.[0];
      const recording = parent ? undefined : voice.current?.files?.[0];
      if (visual && (!visual.size || visual.size > 12 * 1024 * 1024)) {
        setError(t("Choose an image or video up to 12 MB.", "اختَر صورة أو فيديو بحجم يصل إلى ١٢ ميغابايت."));
        return;
      }
      if (recording && (!recording.size || recording.size > 2 * 1024 * 1024)) {
        setError(t("Choose a recording up to 2 MB.", "اختَر تسجيلًا بحجم يصل إلى ٢ ميغابايت."));
        return;
      }
      const body = {
        businessId: business,
        localOnly: true,
        requestKey: crypto.randomUUID(),
        prompt: parent ? undefined : text.trim() || t(
          "Create an original ad for my business using its profile and available materials.",
          "ابتكر إعلانًا لنشاطي من معلوماته والمواد المتاحة.",
        ),
        parent,
        edit: action === "edit" ? change.trim() : undefined,
        replay: action === "replay",
        companyPhoto: !parent && !visual && companyPhoto?.id === selectedPhoto ? selectedPhoto : undefined,
        media: await encoded(visual),
        voice: await encoded(recording),
      };
      await api("/api/video-studio?mode=director", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (!parent) {
        setText("");
        setHasUpload(false);
        if (file.current) file.current.value = "";
        if (voice.current) voice.current.value = "";
      } else if (action === "edit") {
        setEditing("");
        setChange("");
      }
      try {
        await refresh();
      } catch {
        setError(t(
          "Request accepted. Reload to see progress before sending again.",
          "تم استلام الطلب. حدّث الصفحة لمتابعته قبل إعادة الإرسال.",
        ));
      }
    } catch (e) {
      if (e instanceof ApiError && (e.status === 429 || e.message.includes("حد المعاينات"))) {
        setError(t("Local preview limit reached. Try again later.", "بلغت حد المعاينات المحلية. جرّب مرة أخرى لاحقًا."));
      } else if (e instanceof ApiError && e.status === 413) {
        setError(t("Choose smaller attachments.", "اختَر ملفات أصغر حجمًا."));
      } else if (e instanceof Error && e.message === "read") {
        setError(t("Could not read the file. Choose it again.", "تعذّرت قراءة الملف. اختَره من جديد."));
      } else {
        setError(t("Check the files, selected business and connection, then refresh.", "تحقّق من الملفات والنشاط المحدد والاتصال ثم حدّث الصفحة."));
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const btn =
    "rounded-full border border-current px-4 py-2 text-sm disabled:opacity-50";
  return (
    <div id="director" className="panel space-y-4 rounded-3xl p-5">
      <h2 className="text-2xl">{t("Ad director", "المخرج الإعلاني")}</h2>
      {businessName && (
        <p>{t("Using the profile of", "باستخدام ملف نشاط")} <bdi>{businessName}</bdi></p>
      )}
      <p className="text-sm">
        {t(
          "8-second preview on the local development server. No external generation or publishing.",
          "معاينة مدتها ٨ ثوانٍ على خادم التطوير المحلي. لا تُرسل المواد لخدمات توليد خارجية ولا يُنشر الفيديو.",
        )}
      </p>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(editing || undefined, editing ? "edit" : "new");
        }}
      >
        {editing && (
          <p className="text-sm">
            {t("Editing", "تعديل")} <bdi>{versionName(editing)}</bdi>
            {" · "}{t("The original will be kept.", "ستبقى النسخة الأصلية محفوظة.")}
          </p>
        )}
        <textarea
          ref={prompt}
          required={!!editing || !businessName}
          data-testid="director-prompt"
          disabled={busy}
          aria-label={editing ? t("Changes", "التعديلات") : t("Ad request", "طلب الإعلان")}
          className="w-full rounded-xl border p-3"
          dir="auto"
          value={message}
          maxLength={600}
          onChange={(e) => (editing ? setChange : setText)(e.target.value)}
          placeholder={
            editing
              ? t("What should change?", "شو حابب تغيّر؟")
              : businessName
                ? t("Leave the idea to the director, or add your own direction.", "خلّي الفكرة للمخرج، أو اكتب توجيهاتك إذا حابّ.")
                : t("What would you like to advertise?", "شو حابب تعلن عنه؟")
          }
        />
        <fieldset
          disabled={busy || !!editing}
          className={editing ? "hidden" : "grid gap-2 text-sm sm:grid-cols-2"}
        >
          <label>
            {t("Image or video · optional · 12 MB max", "صورة أو فيديو اختياري · حتى ١٢ ميغابايت")}
            <input
              className="block w-full"
              ref={file}
              onChange={(e) => setHasUpload(!!e.currentTarget.files?.length)}
              data-testid="director-media"
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
            />
          </label>
          <label>
            {t("Voice track · optional · 2 MB max", "تعليق صوتي اختياري · حتى ٢ ميغابايت")}
            <input
              className="block w-full"
              ref={voice}
              type="file"
              accept=".mp3,.wav,.m4a"
            />
          </label>
          {companyPhoto && !hasUpload && (
            <label className="flex items-center gap-2 sm:col-span-2">
              <input
                type="checkbox"
                checked={selectedPhoto === companyPhoto.id}
                onChange={(e) => setSelectedPhoto(e.target.checked ? companyPhoto.id : "")}
              />
              {t("Use the saved product photo when relevant", "استخدم صورة المنتج المحفوظة إن ناسبَت الطلب")}
              <bdi className="truncate">{companyPhoto.label}</bdi>
            </label>
          )}
        </fieldset>
        {editing && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setEditing("");
              setChange("");
              setError("");
            }}
          >
            {t("Cancel edit", "إلغاء التعديل")}
          </button>
        )}
        <button
          data-testid="director-submit"
          disabled={busy || !business || ((!!editing || !businessName) && !message.trim())}
          className="rounded-full bg-[var(--gold)] p-3 text-[var(--ink)] disabled:opacity-50"
        >
          {editing
            ? t("Save as new version", "حفظ نسخة معدّلة")
            : t("Create a preview", "أنشئ المعاينة")}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {versions.map((j, i) => {
        const path = "/api/video-studio/director/" + j.id;
        return (
          <article
            id={"director-" + j.id}
            key={j.id}
            data-state={j.state}
            className="space-y-3 border-t pt-4"
          >
            <p className="text-sm">
              <bdi>{versionName(j.id)}</bdi>
              {j.parent && (
                <>
                  {" · "}{t("Based on", "مبنية على")}{" "}
                  {versions.some((v) => v.id === j.parent) ? (
                    <a className="underline" href={"#director-" + j.parent}>
                      <bdi>{versionName(j.parent)}</bdi>
                    </a>
                  ) : <bdi>{versionName(j.parent)}</bdi>}
                </>
              )}
            </p>
            <p className="text-sm" dir="auto">
              {j.prompt}
            </p>
            <p role="status" className="text-[var(--gold)]">
              {j.state === "review" && !j.preview
                ? t("Draft needs review · No preview generated", "المسودة تحتاج إلى مراجعة · لم تُنتج معاينة")
                : copy[j.state] || j.state}
            </p>
            {j.idea && <p dir="auto">{j.idea}</p>}
            {!!j.beats?.length && (
              <details>
                <summary>{t("Planned scenes", "المشاهد المخططة")}</summary>
                <ol className="list-decimal ps-6">
                  {j.beats.map((b, i) => (
                    <li key={i} dir="auto">
                      {b.visible}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {!!j.requests?.length && (
              <div>
                <strong>
                  {t(
                    "Footage needed · no request sent",
                    "اللقطات المطلوبة · لم يُرسل أي طلب",
                  )}
                </strong>
                {j.requests.map((r, i) => (
                  <p key={i} dir="auto">
                    {r.direction}
                  </p>
                ))}
              </div>
            )}
            {j.message && j.state !== "preview" && (
              <p dir="auto" className="text-sm">
                {j.message}
              </p>
            )}
            {j.state === "material" && (
              <input
                type="file"
                disabled={busy || !!editing}
                aria-label={t("Add requested material", "إضافة المادة المطلوبة")}
                accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void send(j.id, "attach", f);
                }}
              />
            )}
            {j.preview && (
              <video
                controls
                playsInline
                preload={i ? "none" : "metadata"}
                className="mx-auto aspect-[9/16] max-h-[60vh] rounded-xl"
                src={path}
              />
            )}
            <div className="flex flex-wrap gap-2">
              {j.preview && (
                <>
                  <a className={btn} download href={path + "?download=1"}>
                    {j.state === "review"
                      ? t("Download for review", "تنزيل للمراجعة")
                      : t("Download MP4", "تنزيل MP4")}
                  </a>
                  <button
                    className={btn}
                    disabled={busy || !!editing}
                    onClick={() => {
                      setEditing(j.id);
                      setChange("");
                      setError("");
                      prompt.current?.focus();
                      document.getElementById("director")?.scrollIntoView();
                    }}
                  >
                    {t("Edit", "تعديل")}
                  </button>
                  <button
                    className={btn}
                    disabled={busy || !!editing}
                    onClick={() => void send(j.id, "replay")}
                  >
                    {t("Re-export", "إعادة التصدير")}
                  </button>
                </>
              )}
              {(j.preview ||
                j.state === "review" ||
                j.state === "material") && (
                <button
                  data-testid="another"
                  className={btn}
                  disabled={busy || !!editing}
                  onClick={() => void send(j.id, "another")}
                >
                  {t("Another idea", "فكرة ثانية")}
                </button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
