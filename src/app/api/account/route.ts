import { accountTypeOrNull, getCustomer, requireCustomer, updatePassword, validPassword } from "@/lib/auth";
import { sql } from "@/lib/db";
import { errorJson, json, readJson, setLangCookie } from "@/lib/http";
import { isLanguage } from "@/lib/i18n";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const body = await readJson<{
    name?: string;
    language?: string;
    accountType?: string | null;
    currentPassword?: string;
    newPassword?: string;
  }>(request);
  if (!body) return errorJson("Invalid request");

  const accountType = body.accountType === undefined ? null : accountTypeOrNull(body.accountType);
  if (body.accountType !== undefined && !accountType) {
    return errorJson("Account type must be individual or company");
  }
  if (accountType === "company" && auth.customer.accountType !== "company") {
    const rows = await sql("select 1 from company_registrations where customer_id = $1", [auth.customer.id]);
    if (!rows.length) return errorJson("Company registration requires a license", 403);
  }
  const name = body.name?.trim();
  const language = isLanguage(body.language) ? body.language : null;
  if (name && (name.length < 2 || name.length > 80)) return errorJson("Enter your name");

  if (body.newPassword) {
    if (!validPassword(body.newPassword)) return errorJson("New password must be at least 8 characters");
    const ok = await updatePassword(
      auth.customer.id,
      body.currentPassword ?? "",
      body.newPassword,
    );
    if (!ok) return errorJson("Current password is incorrect", 403);
  }

  await sql(
    `update customers set
       name = coalesce($2, name),
       preferred_language = coalesce($3, preferred_language),
       account_type = coalesce($4, account_type),
       updated_at = now()
     where id = $1`,
    [auth.customer.id, name || null, language, accountType],
  );
  if (language) await setLangCookie(request, language);
  const customer = await getCustomer(auth.customer.id);
  return json({ customer });
}
