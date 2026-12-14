import { requireCustomer } from "@/lib/auth";
import { errorJson, json, readJson } from "@/lib/http";
import { addProduct, readCatalog, removeProduct, setProductEvidence, setStorefront } from "@/lib/queries/catalog";
import { isUuid, storefrontUrl } from "@/lib/queries/catalog-validation";
import { rateLimit } from "@/lib/rate-limit";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  const catalog = isUuid(id) ? await readCatalog(auth.customer.id, id) : null;
  return catalog ? json(catalog) : errorJson("Business not found", 404);
}

export async function POST(request: Request, { params }: Context) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  const { id } = await params;
  const customer = auth.customer.id;
  if (!isUuid(id) || !(await readCatalog(customer, id))) return errorJson("Business not found", 404);
  if (!(await rateLimit(`catalog:${customer}`, 60, 60 * 60 * 1000)).ok) return errorJson("Too many catalog changes. Try again later.", 429);
  const body = await readJson<Record<string, unknown>>(request);
  if (body?.action === "add") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    if (!name || name.length > 100 || description.length > 500 || /[\r\n]/.test(name)) return errorJson("Enter a product name (up to 100 characters) and optional description (up to 500).");
    if (!(await addProduct(customer, id, name, description))) return errorJson("This product already exists or the catalog is full.", 409);
  } else if (body?.action === "setProductEvidence") {
    const { productId, photoAssetId, verifiedFacts } = body;
    if (typeof productId !== "string" || !isUuid(productId) ||
        !(photoAssetId === null || (typeof photoAssetId === "string" && isUuid(photoAssetId))) ||
        !Array.isArray(verifiedFacts) || verifiedFacts.length > 8 ||
        !verifiedFacts.every((fact) => typeof fact === "string" && fact.trim().length > 0 && fact.length <= 160)) {
      return errorJson("Choose a catalog product, an owned product photo, and up to eight verified product facts.");
    }
    if (!(await setProductEvidence(customer, id, productId, photoAssetId, [...new Set(verifiedFacts.map((fact: string) => fact.trim()))]))) {
      return errorJson("Product or photograph not found for this business.", 404);
    }
  } else if (body?.action === "remove" && typeof body.productId === "string" && isUuid(body.productId)) {
    await removeProduct(customer, id, body.productId);
  } else if (body?.action === "storefront" && typeof body.url === "string") {
    const raw = body.url.trim();
    const url = raw === "" ? "" : storefrontUrl(raw);
    if (url === null) return errorJson("Enter an HTTPS storefront link, or clear it to remove the link.");
    await setStorefront(customer, id, url);
  } else {
    return errorJson("Invalid catalog action");
  }
  return json(await readCatalog(customer, id));
}
