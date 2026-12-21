import type { VideoSpec } from "./video-options";

// Only products that actually create ads from a brief can use the locally
// typeset brief → finished creative transition. The planner proposes the demo
// subject for this request. Never pick it from unrelated jobs or a fixed list.
export function canDemonstrateBrief(s: VideoSpec, source: string) {
  const text = s.prompt.normalize("NFKC").replace(/[\u064b-\u065f\u0640]/g, "");
  return (
    source === "store" &&
    !s.references.length &&
    !s.separateOpening &&
    !s.clips.length &&
    !s.hook &&
    !s.detailTitle &&
    !s.headline &&
    !s.offer &&
    /\b(?:app|software|platform|tool|generator|saas)\b|تطبيق|برنامج|منصة|أداة|اداة/iu.test(text) &&
    /\b(?:ad|ads|advertising|advertisements?|commercials?)\b|[إا]علان/iu.test(text) &&
    /\b(?:videos?|reels?)\b|فيديو|ريلز/iu.test(text) &&
    /\b(?:brief|prompt|description|idea|text)s?\b|وصف|فكرة|نص|برومبت/iu.test(text) &&
    /\b(?:creat\w*|make[rs]?|making|generat\w*|turns?|converts?|produces?|transforms?)\b|ينشئ|إنشاء|انشاء|يصنع|صنع|تصميم|يحول|تحويل|توليد|يولد|بيعمل/iu.test(
      text,
    )
  );
}
