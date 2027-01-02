// Only these short descriptive fields may leave the workspace. Never include
// chats, raw briefs, contact fields, historical prices or business identifiers.
export function detail(value: unknown, max = 64) {
  if (typeof value !== "string") return "";
  const clean = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (/@|https?:|www\.|\p{Sc}|%|٪|\b(?:AED|USD|SAR|sale|discount|offer|price)\b|درهم|ريال|خصم|سعر|عرض|د\.إ|ignore.*instruction|system prompt|تجاهل.*تعليمات/iu.test(clean)
    || (clean.match(/\p{Nd}/gu)?.length ?? 0) >= 7) return "";
  return Array.from(clean).slice(0, max).join("");
}
