import { requireAdmin } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { submitOfficialIntake } from "@/lib/instagram/intake";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const contentType = request.headers.get("content-type") ?? "";
  let creativeId = "";
  let caption = "";
  let confirm = false;
  let image: Buffer | undefined;
  if (contentType.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return errorJson("Could not read the advertisement.");
    }
    creativeId = String(form.get("creativeId") ?? "");
    caption = String(form.get("caption") ?? "");
    confirm = String(form.get("confirm") ?? "") === "true";
    const file = form.get("image");
    if (file instanceof File) image = Buffer.from(await file.arrayBuffer());
  } else {
    const body = await readJson<{ creativeId?: string; caption?: string; confirm?: boolean }>(request);
    creativeId = body?.creativeId ?? "";
    caption = body?.caption ?? "";
    confirm = body?.confirm === true;
  }
  const result = await submitOfficialIntake({
    request,
    adminCustomerId: auth.customer.id,
    creativeId: creativeId.trim(),
    caption,
    confirm,
    image,
  });
  if ("error" in result) return errorJson(result.error, result.status);
  return json(result);
}
