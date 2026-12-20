import type { Language } from "./types";

export const contactMethods = ["phone", "whatsapp", "dm", "website", "none"] as const;
export type ContactMethod = typeof contactMethods[number];
export type AdContact = { method: ContactMethod; value: string; line: string };
export type ContactChoice = { method: ContactMethod; value: string; remember: boolean };
export type ContactDefaults = { phone: string; website: string; saved: ContactChoice | null };

const labels = {
  en: ["For inquiries call", "WhatsApp", "Message us privately", "Visit"],
  ar: ["للاستفسار اتصل على", "للاستفسار عبر واتساب", "للاستفسار راسلنا على الخاص", "زوروا موقعنا"],
  zh: ["咨询电话", "WhatsApp", "欢迎私信咨询", "访问网站"],
  fr: ["Appelez le", "WhatsApp", "Écrivez-nous en privé", "Visitez"],
  es: ["Llama al", "WhatsApp", "Envíanos un mensaje privado", "Visita"],
  ur: ["رابطہ کریں", "واٹس ایپ", "نجی پیغام بھیجیں", "ویب سائٹ"],
};

export function phoneNumber(text: string) {
  const value = text.normalize("NFKC").replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776)).replace(/[ ()-]/g, "");
  return /^\+?\d{7,15}$/.test(value) ? value : "";
}

export function webAddress(text: string) {
  if (!text || text.length > 44 || /[\s@\\?#]/u.test(text)) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text);
    if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) || url.port || !/^(?:https?:\/\/)?[a-z0-9.-]+(?:\/[^\s]*)?$/i.test(text)) return "";
    return text;
  } catch { return ""; }
}

export function parseContact(input: unknown, language: Language): AdContact | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { method, value, remember } = input as ContactChoice;
  if (!contactMethods.includes(method) || typeof value !== "string" || typeof remember !== "boolean") return null;
  const parts = labels[language] ?? labels.en;
  if (method === "none" || method === "dm") {
    return value === "" ? { method, value, line: method === "none" ? "" : parts[2] } : null;
  }
  const website = method === "website";
  const clean = website ? webAddress(value.trim()) : phoneNumber(value.trim());
  if (!clean) return null;
  // Isolate the number so a leading + stays on the left in RTL artwork.
  const display = language === "ar" || language === "ur" ? "\u2066" + clean + "\u2069" : clean;
  const line = parts[website ? 3 : method === "phone" ? 0 : 1] + " " + display;
  return { method, value: clean, line: line.length <= 44 ? line : display };
}
