import "server-only";
import type { Customer, Language } from "../types";

const unavailable: Record<Language, string> = {
  ar: "توليد الفيديو المدفوع غير متاح مؤقتًا. لم يُرسل الطلب. يمكنك اختيار Basic بالصور.",
  en: "Paid video is temporarily unavailable. No request was sent. You can use Basic with photos.",
  zh: "付费视频生成暂不可用。请求未发送。可使用照片制作 Basic 视频。",
  es: "El vídeo de pago no está disponible temporalmente. No se envió la solicitud. Puedes usar Basic con fotos.",
  fr: "La vidéo payante est temporairement indisponible. Aucune demande envoyée. Vous pouvez utiliser Basic avec des photos.",
  ur: "فی الحال ادائیگی والی ویڈیو دستیاب نہیں۔ درخواست نہیں بھیجی گئی۔ تصاویر کے ساتھ Basic استعمال کر سکتے ہیں۔",
};
const topUp: Record<Language, string> = {
  ar: "رصيد مزوّد الفيديو fal غير كافٍ. اشحن حساب fal ثم راجع السعر مجددًا. لم يُرسل الطلب.",
  en: "Insufficient fal provider credit. Top up fal and review the price again. No request was sent.",
  zh: "fal 余额不足。请为 fal 充值后重新查看价格。请求未发送。",
  es: "Saldo insuficiente en fal. Recarga fal y vuelve a revisar el precio. No se envió la solicitud.",
  fr: "Crédit fal insuffisant. Rechargez fal et revérifiez le prix. Aucune demande envoyée.",
  ur: "fal کا بیلنس ناکافی ہے۔ fal میں رقم شامل کرکے قیمت دوبارہ دیکھیں۔ درخواست نہیں بھیجی گئی۔",
};

// Check the provider's prepaid wallet separately from customer allowances.
// A check never reserves funds or replaces the signed quote and spending checks.
export async function videoAvailabilityError(
  key: string,
  customer: Pick<Customer, "preferredLanguage" | "isAdmin">,
  mainUsd: number,
  openingUsd = 0,
): Promise<string | null> {
  if (!mainUsd) return null;
  const language = customer.preferredLanguage;
  const fallback = unavailable[language] ?? unavailable.en;
  if (!key) return fallback;
  try {
    const response = await fetch("https://api.fal.ai/v1/account/billing?expand=credits", {
      headers: { authorization: "Key " + key },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return fallback;
    const { credits } = await response.json();
    const balance = credits?.current_balance;
    if (credits?.currency !== "USD" || typeof balance !== "number" || !Number.isFinite(balance))
      return fallback;
    if (balance >= Number((mainUsd + openingUsd).toFixed(6))) return null;
    return customer.isAdmin ? topUp[language] ?? topUp.en : fallback;
  } catch {
    return fallback;
  }
}
