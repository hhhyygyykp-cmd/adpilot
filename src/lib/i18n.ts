import type { Language } from "./types";
import { ar } from "./messages/ar";
import { en } from "./messages/en";

import phrases from "./messages/locales.json";

export type Dict = typeof en;

export const languages = { en: "English", ar: "العربية", zh: "简体中文", es: "Español", fr: "Français", ur: "اردو" } as const;
export const isRTL = (lang: string) => lang === "ar" || lang === "ur";

export function localize(language: Language, english: string, arabic = english): string {
  if (language === "ar") return (phrases.ar as Record<string,string>)[english] ?? arabic;
  if (language === "en") return english;
  const strings: Record<string, string> = phrases[language];
  return Object.hasOwn(strings, english) ? strings[english] : english;
}

function translated(language: Language): Dict {
  return JSON.parse(JSON.stringify(en, (_, value) =>
    typeof value === "string" ? localize(language, value) : value));
}
const dictionaries: Partial<Record<Language, Dict>> = { en, ar };

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && Object.hasOwn(languages, value);
}

export function getDict(language: Language): Dict {
  return dictionaries[language] ??= translated(language);
}

export function interpolate(template: string, vars?: Record<string, string>) {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? "");
}
