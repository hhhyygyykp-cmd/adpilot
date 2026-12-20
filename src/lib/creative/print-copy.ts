// Compare whole words. Keep original spelling, case, punctuation and prices for display.
export function words(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().replace(/[\u0640\u064b-\u065f]/gu, "")
    .replace(/[٠-٩]/gu, d => String(d.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/gu, d => String(d.charCodeAt(0) - 1776))
    .match(/[\p{L}\p{N}]+/gu) ?? [];
}

function contains(haystack: string, needle: string) {
  return Boolean(needle) && (" " + haystack + " ").includes(" " + needle + " ");
}

type Copy = { headline: string; supportingCopy: string; cta: string; offer?: string | null; businessName?: string };

// A subject is metadata, not a separate brand lockup. Preserve an additional
// verified fact (e.g. year or capacity) when the title only names the model.
export function subjectTitle(headline: string, name: string) {
  const subject = words(name);
  const title = words(headline);
  const common = subject.filter(word => title.includes(word));
  if (!common.length) return headline || name;
  const stem = common.join(" ");
  const tail = headline.split(/[:：]/u).at(-1)!.trim();
  const extra = subject.filter(word => !title.includes(word));
  if ((words(tail).join(" ") === stem || words(tail).join(" ") === subject.join(" "))
    && (common.length > 1 || !extra.length)) return name;
  return headline;
}

export function printCopy(input: Copy, embedded = "") {
  const keyOf = (s: string) => words(s.replace(/[$€£%٪]/gu, symbol => " currency" + symbol.codePointAt(0) + " ")).join(" ");
  const seen = [keyOf(embedded)];
  function take(text: string) {
    const key = keyOf(text);
    if (!key || seen.some(other => contains(other, key))) return "";
    seen.push(key);
    return text.trim();
  }
  const headline = take(input.headline);
  const offer = take(input.offer ?? "");
  const cta = take(input.cta);
  const supportingCopy = take(input.supportingCopy);
  const businessName = take(input.businessName ?? "");
  return { headline, offer: offer || null, cta, supportingCopy, businessName };
}

// Only pass visual clauses to the photographer. Never forward a whole chat,
// copywriting instructions, prices or the typesetter's strings as art direction.
const printInstruction = /\b(?:headlines?|tagline|slogan|captions?|copywriting|typography|typesetting|lettering|write|overlay|text|price|cta|call.to.action|watermarks?|fonts?|title|copy|texte|titre|precio|prix|texto|eslogan)\b|عنوان|النص|كتابة|اكتب|شعار|سعر|عبارة|متن|قیمت|标题|文字|价格|文案|[€$£]/iu;
export function photoDirection(direction: string, excluded: string[] = []) {
  return direction.split(/[\n;؛。!?؟]|\.\s+/u)
    .map(part => part.trim())
    .filter(part => part && !printInstruction.test(part)
      && !excluded.some(line => line && contains(words(part).join(" "), words(line).join(" "))))
    .join(". ");
}

export const PHOTO_ONLY = "Deliver only a single unlettered photograph, edge to edge. No graphic design, poster, floating words, titles, numbers, prices, watermarks, badges or decorative lines outside the physical subject. Keep the reserved background completely empty.";
