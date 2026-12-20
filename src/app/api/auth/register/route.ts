import { isAdminEmail } from "@/lib/admin";
import { audit } from "@/lib/audit";
import { accountTypeOrNull, createCustomer, createSession, findCustomerByEmail, validEmail, validPassword } from "@/lib/auth";
import { registrationBody, companyDetails } from "@/lib/registration";
import { publicDatabaseError } from "@/lib/db-recovery";
import { errorJson, isBrowserRequest, json, sameOrigin, setLangCookie } from "@/lib/http";
import { isLanguage } from "@/lib/i18n";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (process.env.ADPILOT_TRIAL_PREVIEW === "1" || process.env.ADPILOT_RESTORE_VERIFY === "1") {
    return errorJson("Registration is closed during deployment verification.", 503);
  }
  try {
    return await register(request);
  } catch (error) {
    const failure = publicDatabaseError(error);
    // Code only. The driver message can include a host.
    console.error("database_query_failed", failure.code || "unknown");
    return errorJson(failure.message, failure.status);
  }
}

async function register(request: Request) {
  if (isBrowserRequest(request) && !sameOrigin(request)) return errorJson("Forbidden origin", 403);
  const ipHour = await rateLimit(clientKey(request, "register:hour"), 3, 60 * 60 * 1000);
  const ipDay = await rateLimit(clientKey(request, "register:day"), 8, 24 * 60 * 60 * 1000);
  const globalDay = await rateLimit("register:global:day", 20, 24 * 60 * 60 * 1000);
  if (!ipHour.ok || !ipDay.ok || !globalDay.ok) {
    return errorJson("Too many accounts created from this network. Try again later.", 429);
  }
  const body = await registrationBody(request);
  if (!body) return errorJson("Invalid request");
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const language = isLanguage(body.language) ? body.language : "en";
  const accountType = accountTypeOrNull(body.accountType);
  if (!accountType) return errorJson("Account type must be individual or company");
  if (!validEmail(email)) return errorJson("Enter a valid email");
  if (!validPassword(password)) return errorJson("Password must be at least 8 characters");
  if (name.length < 2 || name.length > 80) return errorJson("Enter your name");
  if (await findCustomerByEmail(email)) return errorJson("An account with this email already exists", 409);
  if (isAdminEmail(email)) return errorJson("This email is unavailable for registration", 403);

  const details = accountType === "company" ? companyDetails(body) : null;
  if (details?.error) return errorJson(details.error, "status" in details ? details.status : 400);
  const customer = await createCustomer({ email, password, name, language, accountType, sealed: details?.sealed });
  const session = await createSession(request, customer.id);
  await setLangCookie(request, language);
  await audit({
    actorCustomerId: customer.id,
    action: "auth.register",
    entityType: "customer",
    entityId: customer.id,
  });
  return json(
    {
      customer,
      ...(!isBrowserRequest(request) ? { token: session.token, csrf: session.csrf } : {}),
    },
    201,
  );
}
