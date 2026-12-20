import { encryptSecret } from "./crypto";

const maxFile = 5 * 1024 * 1024;
// Foundation may escape "/" inside a base64 JSON string.
const maxBody = 8 * 1024 * 1024;

export async function registrationBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!request.body || Number(request.headers.get("content-length")) > maxBody) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBody) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export function companyDetails(body: Record<string, unknown>) {
  const number = typeof body.licenseNumber === "string" ? body.licenseNumber.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim()
    .replace(/[٠-٩۰-۹]/g, n => String(n.charCodeAt(0) & 15)).replace(/[ ()-]/g, "") : "";
  if (!/^\+?[0-9]{7,15}$/.test(phone)) return { error: "Enter a valid phone number" } as const;
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._/-]{0,79}$/u.test(number))
    return { error: "Enter a valid license number" } as const;
  const file = body.licenseFile;
  if (typeof file !== "string" || !file.length || file.length > Math.ceil(maxFile / 3) * 4)
    return { error: "Choose a PDF, JPG or PNG up to 5 MB" } as const;
  const bytes = Buffer.from(file, "base64");
  const pdf = bytes.subarray(0,5).toString() === "%PDF-" && bytes.subarray(-1024).toString("latin1").trimEnd().endsWith("%%EOF");
  const jpg = bytes.subarray(0,3).toString("hex") === "ffd8ff" && bytes.subarray(-2).toString("hex") === "ffd9";
  const png = bytes.subarray(0,8).toString("hex") === "89504e470d0a1a0a" && bytes.subarray(-12).toString("hex") === "0000000049454e44ae426082";
  if (bytes.length < 32 || bytes.length > maxFile || bytes.toString("base64") !== file || !(pdf || jpg || png))
    return { error: "Choose a PDF, JPG or PNG up to 5 MB" } as const;
  const key = process.env.ADPILOT_LICENSE_KEY?.trim();
  if (!key || key.length < 32) return { error: "Company registration is temporarily unavailable", status: 503 } as const;
  const mime = pdf ? "application/pdf" : jpg ? "image/jpeg" : "image/png";
  return { sealed: encryptSecret(JSON.stringify({ number, phone, mime, file }), key) } as const;
}
