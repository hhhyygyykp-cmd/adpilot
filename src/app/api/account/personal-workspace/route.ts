import { requireCustomer } from "@/lib/auth";
import { json, readJson } from "@/lib/http";
import { ensurePersonalWorkspace, findPersonalWorkspace } from "@/lib/queries/businesses";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const existing = await findPersonalWorkspace(auth.customer.id);
  return json({ id: existing?.id ?? null });
}

export async function POST(request: Request) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const body = await readJson<{ unnamed?: boolean }>(request);
  const existing = await findPersonalWorkspace(auth.customer.id);
  const workspace = await ensurePersonalWorkspace(auth.customer, { unnamed: body?.unnamed === true });
  return json({ id: workspace.id }, existing ? 200 : 201);
}
