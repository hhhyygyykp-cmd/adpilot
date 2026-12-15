export function sanitizeForDiagnostic(value: unknown): unknown {
  const json = JSON.stringify(value);
  if (!json) return null;
  const cleaned = json
    .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, "data:image/omitted")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "sk-redacted")
    .replace(/\bfal_[A-Za-z0-9_-]{8,}/g, "fal-redacted")
    .slice(0, 20000);
  try {
    return JSON.parse(cleaned) as unknown;
  } catch {
    return cleaned;
  }
}
