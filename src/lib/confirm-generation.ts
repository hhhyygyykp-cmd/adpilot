import { isLanguage, localize } from "./i18n";
import { api } from "./api-client";

export async function confirmGeneration(path:string, body:Record<string,unknown>) {
  const offer = await api<{quoteId:string;maximumCost:number;budget:{availableUsd:number;adminExempt?:boolean;paused?:boolean}}>(path,{
    method:"POST",body:JSON.stringify({...body,quoteOnly:true})
  });
  const {quoteId,maximumCost,budget:{availableUsd,adminExempt,paused}} = offer;
  const locale = document.documentElement.lang;
  const language = isLanguage(locale) ? locale : "en";
  if (paused) throw new Error(localize(language,"Paid generation is paused","التوليد المدفوع متوقف"));
  if (adminExempt) {
    if (!window.confirm(localize(language,"Admin · No balance deducted","مدير · بدون خصم من الرصيد") + "\n" +
      localize(language,"Approve provider cost up to","توافق على تكلفة للمزوّد بحد أقصى") + " $" + maximumCost + "?")) return null;
    return {...body,authorizePaid:true,quoteId,maximumCost};
  }
  if (availableUsd < maximumCost) throw new Error(localize(language, "Insufficient media balance.", "الرصيد المتاح لا يكفي لإنشاء الوسائط."));
  const after = Number((availableUsd-maximumCost).toFixed(6));
  const prompt = {
    ar: `توافق على إنشاء الوسائط بتكلفة أقصاها $${maximumCost}؟ المتاح $${availableUsd} والمتبقي بعد الحجز $${after}.`,
    en: `Approve media generation up to $${maximumCost}? Available $${availableUsd}, after reservation $${after}.`,
    zh: `确认生成媒体？最高费用 $${maximumCost}。可用余额 $${availableUsd}，预留后剩余 $${after}。`,
    es: `¿Autorizas la generación por un máximo de $${maximumCost}? Disponible: $${availableUsd}. Tras la reserva: $${after}.`,
    fr: `Autoriser la génération pour un maximum de $${maximumCost} ? Disponible : $${availableUsd}. Après réservation : $${after}.`,
    ur: `کیا آپ زیادہ سے زیادہ $${maximumCost} تک کی منظوری دیتے ہیں؟ دستیاب رقم $${availableUsd}، ریزرو کرنے کے بعد $${after}۔`,
  };
  if (!window.confirm(prompt[language])) return null;
  return {...body,authorizePaid:true,quoteId,maximumCost};
}
