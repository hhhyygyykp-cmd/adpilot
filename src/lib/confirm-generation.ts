import { api } from "./api-client";

export async function confirmGeneration(path:string, body:Record<string,unknown>) {
  const offer = await api<{quoteId:string;maximumCost:number;budget:{availableUsd:number}}>(path,{
    method:"POST",body:JSON.stringify({...body,quoteOnly:true})
  });
  const {quoteId,maximumCost,budget:{availableUsd}} = offer;
  const ar = document.documentElement.lang === "ar";
  if (availableUsd < maximumCost) throw new Error(ar ? "الرصيد المتاح لا يكفي لإنشاء الوسائط." : "Insufficient media balance.");
  const after = Number((availableUsd-maximumCost).toFixed(6));
  if (!window.confirm(ar
    ? `توافق على إنشاء الوسائط بتكلفة أقصاها $${maximumCost}؟ المتاح $${availableUsd} والمتبقي بعد الحجز $${after}.`
    : `Approve media generation up to $${maximumCost}? Available $${availableUsd}, after reservation $${after}.`)) return null;
  return {...body,authorizePaid:true,quoteId,maximumCost};
}
