// Input is intentionally stricter than Number(): no exponents, signs, or rounding.
export function parseSpendingLimit(raw: string, global: boolean): number | null {
  const text = raw.trim().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)).replace("٫", ".");
  if (!/^(?:[0-9]+(?:\.[0-9]{1,6})?|\.[0-9]{1,6})$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && value <= (global ? 10 : 999999999) ? value : null;
}
