"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { contactMethods, parseContact, type ContactChoice, type ContactDefaults, type ContactMethod } from "@/lib/ad-contact";
import { useSession } from "./providers";

const labels = {
  ar: ["كيف بتحب الناس تتواصل معك؟", "اختر وسيلة التواصل", "اتصال هاتفي", "واتساب", "رسائل خاصة", "الموقع الإلكتروني", "بدون معلومات تواصل", "تذكّر اختياري لإعلاناتي القادمة", "راجع ما سيظهر في الإعلان", "أدخل رقماً صحيحاً أو رابط موقع قصيراً"],
  en: ["How should people contact you?", "Choose a method", "Phone call", "WhatsApp", "Private message", "Website", "No contact details", "Remember for future ads", "Review what will appear in the ad", "Enter a valid number or a short website address"],
  zh: ["希望客户如何联系您？", "选择联系方式", "电话", "WhatsApp", "私信", "网站", "不显示联系方式", "记住我的选择", "确认广告中的内容", "请输入有效号码或简短网址"],
  es: ["¿Cómo te contactarán?", "Elige una opción", "Llamada", "WhatsApp", "Mensaje privado", "Sitio web", "Sin datos de contacto", "Recordar para futuros anuncios", "Revisa lo que aparecerá en el anuncio", "Introduce un número válido o una URL corta"],
  fr: ["Comment vous contacter ?", "Choisir", "Téléphone", "WhatsApp", "Message privé", "Site web", "Sans coordonnées", "Mémoriser pour mes prochaines annonces", "Vérifiez le texte de l’annonce", "Saisissez un numéro valide ou une URL courte"],
  ur: ["لوگ آپ سے کیسے رابطہ کریں؟", "طریقہ منتخب کریں", "فون کال", "واٹس ایپ", "نجی پیغام", "ویب سائٹ", "رابطے کی تفصیل کے بغیر", "آئندہ اشتہارات کے لیے یاد رکھیں", "اشتہار کی تفصیل چیک کریں", "درست نمبر یا مختصر ویب پتہ لکھیں"],
};

export type ContactState = ContactChoice & { workspace: string };
export function ContactPicker({ workspace, choice, onChange }: {
  workspace: string; choice?: ContactState; onChange: (value: ContactState) => void;
}) {
  const { language } = useSession();
  const text = labels[language] ?? labels.en;
  const [defaults, setDefaults] = useState<ContactDefaults>();
  const current = choice?.workspace === workspace ? choice : undefined;
  const selected = Boolean(current);
  useEffect(() => {
    if (!workspace) return;
    let active = true;
    api<ContactDefaults>("/api/ad-contact?businessId=" + encodeURIComponent(workspace))
      .then(data => {
        if (!active) return;
        setDefaults(data);
        if (!selected && data.saved) onChange({ ...data.saved, workspace });
      }).catch(() => { /* manual entry stays available */ });
    return () => { active = false; };
  }, [workspace, onChange, selected]);
  function select(method: ContactMethod) {
    const value = method === "website" ? defaults?.website
      : method === "phone" || method === "whatsapp" ? defaults?.phone : "";
    onChange({ workspace, method, value: defaults?.saved?.method === method ? defaults.saved.value : value || "", remember: current?.remember ?? true });
  }
  const preview = parseContact(current, language);
  const field = "rounded-xl border border-[var(--line)] bg-[var(--background)] px-3 py-3 text-base";
  return <fieldset className="mt-3 grid gap-3 text-sm">
    <legend className="mb-2 font-semibold">{text[0]}</legend>
    <select aria-label={text[0]} className={field} value={current?.method ?? ""} onChange={e => select(e.target.value as ContactMethod)}>
      <option value="" disabled>{text[1]}</option>
      {contactMethods.map((method, i) => <option key={method} value={method}>{text[i+2]}</option>)}
    </select>
    {current && <>
      {["phone","whatsapp","website"].includes(current.method) && <input dir="ltr" className={field}
        inputMode={current.method === "website" ? "url" : "tel"} maxLength={44}
        aria-label={text[contactMethods.indexOf(current.method)+2]} placeholder={current.method === "website" ? "example.com" : "+971…"}
        value={current.value} onChange={e => onChange({ ...current, value: e.target.value })} />}
      <p aria-live="polite" className="break-words">{preview ? <>{text[8]}<br/><bdi className="font-medium">{preview.line || text[6]}</bdi></> : text[9]}</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={current.remember}
        onChange={e => onChange({ ...current, remember: e.target.checked })}/>{text[7]}</label>
    </>}
  </fieldset>;
}
