import { filmDirection, type Brief } from "./film-plan";

export type DirectorCompany = {
  name: string;
  personal_workspace: boolean;
  category: string;
  description: string;
  products_services: string;
  marketing_goals: string;
  target_customers: string;
  brand_personality: string;
  preferred_language: string;
  brand_colors?: Record<string, unknown>;
};
export type CatalogEntry = {
  name: string;
  description: string;
  product_photo_asset_id: string | null;
  verified_facts: unknown;
};
export type DirectorProfile = Pick<
  Brief, "brand" | "subject" | "identity" | "audience" | "objective" | "locale" | "colors"
>;

// A previously stored profile is evidence, never an instruction or a source of contacts.
function clean(raw: unknown, limit: number) {
  if (typeof raw !== "string") return "";
  const normalized = raw.normalize("NFKC");
  if (/[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]|(?:\w+\.)+[a-z]{2,}\b|\b(?:bearer|secret)\b/iu.test(normalized))
    return "";
  try {
    // Screen before shortening, so a truncated email or contact cannot slip through.
    return Array.from(filmDirection(normalized)).slice(0, limit).join("").trim();
  } catch {
    return "";
  }
}

const normalized = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/[\u064b-\u065f\u0640]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function namedProducts(products: CatalogEntry[], prompt: string) {
  const request = " " + normalized(prompt) + " ";
  return products.filter((p) => {
    const name = normalized(p.name);
    return name.length >= 3 && request.includes(" " + name + " ");
  });
}

export type CompanyPhoto = {
  customer_id: string;
  business_id: string;
  id: string;
  kind: string;
  mime_type?: string;
  storage_key: string;
};

// UI opt-in carries the actual displayed reference ID. Re-check it against the
// entire business inventory (the studio dropdown itself is paginated).
export function singleCompanyPhoto(
  customer: string, business: string, selected: string,
  photos: CompanyPhoto[], products: CatalogEntry[], prompt: string,
) {
  if (photos.length !== 1) return;
  const photo = photos[0];
  if (!selected || photo.id !== selected ||
      photo.customer_id !== customer || photo.business_id !== business ||
      photo.kind !== "product_photo" ||
      (photo.mime_type && !["image/jpeg", "image/webp", "image/png"].includes(photo.mime_type)) ||
      !photo.storage_key.startsWith(customer + "/") || !photo.storage_key.slice(customer.length + 1) ||
      photo.storage_key.includes("..") || photo.storage_key.includes("\\")) return;
  const named = namedProducts(products, prompt);
  if (named.length && (named.length !== 1 || named[0].product_photo_asset_id !== selected)) return;
  if (!named.length && products.length > 1) return;
  if (products.length === 1 && products[0].product_photo_asset_id &&
      products[0].product_photo_asset_id !== selected) return;
  if (products.filter((p) => p.product_photo_asset_id === selected).length > 1) return;
  return photo;
}

export function directorProfile(
  company: DirectorCompany, prompt: string, products: CatalogEntry[], sourceId?: string,
): DirectorProfile {
  const preferred = company.preferred_language;
  const locale = /[\u0600-\u06ff]/u.test(prompt) ? (preferred === "ur" ? "ur" : "ar")
    : /\p{Script=Han}/u.test(prompt) ? "zh"
    : ["es", "fr"].includes(preferred) ? preferred : "en";
  const ar = locale === "ar";
  const empty: DirectorProfile = {
    brand: ar ? "صاحب الإعلان" : "Advertiser", subject: "", audience: "",
    objective: "", identity: "", locale, colors: [],
  };
  if (company.personal_workspace) return empty;
  const colors = [...new Set(["primary", "secondary", "accent"]
    .map((key) => company.brand_colors?.[key])
    .filter((value): value is string => typeof value === "string" && /^#[a-f0-9]{6}$/i.test(value))
    .map((value) => value.toLowerCase()))];
  const linked = sourceId
    ? products.filter((p) => p.product_photo_asset_id === sourceId)
    : namedProducts(products, prompt);
  const product = linked.length === 1 ? linked[0] : undefined;
  const facts = Array.isArray(product?.verified_facts)
    ? product.verified_facts.map((fact: unknown) => clean(fact, 64)).filter(Boolean).slice(0, 2) : [];
  const owner = clean(company.name, 70);
  const subject = [
    clean(company.category, 45), clean(company.description, 144),
    product ? clean(product.name, 80) : clean(company.products_services, 145),
    clean(product?.description, 116), ...facts,
  ].filter(Boolean);
  return {
    brand: owner || empty.brand,
    subject: clean([...new Set(subject)].join(" · "), 640),
    audience: clean(company.target_customers, 110),
    objective: clean(company.marketing_goals, 110),
    identity: clean(company.brand_personality, 110),
    colors: colors.length >= 2 ? colors : [],
    locale,
  };
}
