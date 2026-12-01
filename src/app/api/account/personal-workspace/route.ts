import { requireCustomer } from "@/lib/auth";
import { errorJson, json } from "@/lib/http";
import { ensurePersonalWorkspace, findPersonalWorkspace } from "@/lib/queries/businesses";

export const dynamic = "force-dynamic";

function individualOnly(accountType: string) {
  if (accountType === "individual") return null;
  return errorJson("Personal workspace is for individual accounts", 403);
}

export async function GET(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const denied = individualOnly(auth.customer.accountType);
  if (denied) return denied;
  const existing = await findPersonalWorkspace(auth.customer.id);
  return json({ id: existing?.id ?? null });
}

export async function POST(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const denied = individualOnly(auth.customer.accountType);
  if (denied) return denied;
  const existing = await findPersonalWorkspace(auth.customer.id);
  const workspace = await ensurePersonalWorkspace(auth.customer);
  return json({ id: workspace.id }, existing ? 200 : 201);
}
