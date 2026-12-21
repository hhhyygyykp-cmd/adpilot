import "server-only";
import { sql } from "../db";
import { approvedFont } from "../creative/brand-type";
import { readCatalog } from "../queries/catalog";
import { SpendingError } from "./spending";
import { commercialDirection, type VideoSpec } from "./video-options";

// Only these short descriptive fields may leave the workspace. Never include
// chats, raw briefs, contact fields, historical prices or business identifiers.
export function detail(value: unknown, max = 64) {
  if (typeof value !== "string") return "";
  const clean = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (/@|https?:|www\.|\p{Sc}|%|٪|\b(?:AED|USD|SAR|sale|discount|offer|price)\b|درهم|ريال|خصم|سعر|عرض|د\.إ|ignore.*instruction|system prompt|تجاهل.*تعليمات/iu.test(clean)
    || (clean.match(/\p{Nd}/gu)?.length ?? 0) >= 7) return "";
  return Array.from(clean).slice(0, max).join("");
}

const normalized = (v: string) => v.normalize("NFKC").toLowerCase()
  .replace(/[\u064b-\u065f\u0640]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

type Prior = {
  product: string | null;
  photo: string | null;
  products: unknown;
  objective: string | null;
  concept: string | null;
  mood: string | null;
  linked: boolean;
};

export async function prepareVideoDirection(customer: string, s: VideoSpec, automatic = false) {
  if(s.tier==="basic") return undefined;
  return commercialDirection(s,{...await directionContext(customer,s),automatic});
}
export async function directionContext(customer:string,s:VideoSpec) {
  const params = [customer, s.businessId];
  const [profile] = await sql<{
    name:string;marketing_goals:string;category: string; brand_personality: string; target_customers: string;
    brand_colors: Record<string,string>; previous: number; personal_workspace: boolean;
  }>(`select b.name,b.marketing_goals,b.category,b.brand_personality,b.target_customers,b.brand_colors,b.personal_workspace,
    (select count(*)::int from video_studio_jobs v where v.customer_id=b.customer_id
     and v.business_id=b.id and v.status='ready' and v.generation_id is not null) as previous
    from businesses b join customers c on b.customer_id=c.id
    where b.customer_id=$1 and b.id=$2 and (c.account_type<>'individual' or b.personal_workspace)`, params);
  if (!profile) throw new SpendingError("Workspace unavailable", 404);
  if (profile.personal_workspace) return {previous:profile.previous,subject:""};

  const [last] = s.smartDirector && s.usd && !s.references.length ? await sql<{idea:string}>(`
    select spec #>> '{plan,director,idea}' as idea from video_studio_jobs
    where customer_id=$1 and business_id=$2 and status='ready' and spec->>'prompt'=$3
      and spec #>> '{plan,director,idea}' is not null order by created_at desc limit 1`, [...params,s.prompt]) : [];
  const catalog = await readCatalog(customer, s.businessId);
  const history = await sql<Prior>(`
    select c.product_name as product,c.product_photo_asset_id as photo,
      case when c.marketing_plan #>> '{creativeBrief,verification}'='catalog_context'
        then c.marketing_plan #> '{creativeBrief,productIds}' end as products,
      c.marketing_plan #>> '{creativeBrief,mood}' as mood,
      c.objective, coalesce(
        (select m.value from business_memory m where m.source_campaign_id=c.id
          and m.business_id=c.business_id and m.customer_id=c.customer_id
          and m.kind='preference' and m.label='Chosen concept'
          order by m.created_at desc,m.id desc limit 1),
        c.marketing_plan #>> '{creativeBrief,concept}') as concept,
      (coalesce(c.product_photo_asset_id=any($3::uuid[]),false)
       or exists (select 1 from campaign_creatives a where a.campaign_id=c.id
          and a.customer_id=c.customer_id and a.kind='image' and a.id=any($3::uuid[]))
       or (c.marketing_plan #>> '{creativeBrief,verification}'='catalog_context'
          and c.marketing_plan #> '{creativeBrief,productAssetIds}' ?| $4::text[])) is true as linked
    from campaigns c where c.customer_id=$1 and c.business_id=$2 and c.status='confirmed'
    order by linked desc,c.updated_at desc,c.id desc limit 30`, [...params, s.references, s.references]);

  const linked = history.filter(h => h.linked);
  const products = catalog?.products ?? [];
  // Direct evidence outranks names. Never pick an arbitrary catalog entry just
  // because this business has only one product or sells something similar.
  const physical = products.filter(p => p.photoAssetId && s.references.includes(p.photoAssetId));
  const related = products.filter(p => linked.some(h =>
    (Array.isArray(h.products) && h.products.includes(p.id)) ||
    (h.photo && h.photo === p.photoAssetId) ||
    (h.product && normalized(h.product) === normalized(p.name))));
  const words = normalized(s.prompt + " " + s.headline);
  const named = products.filter(p => {
    const name = normalized(p.name);
    return name && (words === name || (name.length >= 3 && (" " + words + " ").includes(" " + name + " ")));
  });
  const matches = physical.length ? physical : related.length ? related : named.length === 1 ? named : [];
  const relevant = history.filter(h => h.linked || matches.some(p =>
    (h.product && normalized(h.product) === normalized(p.name)) ||
    (Array.isArray(h.products) && h.products.includes(p.id))) ||
    (h.product && normalized(h.product) === words && !!words));
  const items = matches.slice(0, 3).map(p => {
    const facts = Array.isArray(p.verifiedFacts) ? p.verifiedFacts.map(f => detail(f, 45)).filter(Boolean) : [];
    return [detail(p.name, 45), ...facts.slice(0, 2), detail(p.description, 60)]
      .filter(Boolean).join(", ").slice(0, Math.floor(144 / Math.min(matches.length, 3)));
  });
  const pastMood = history.map(h => detail(h.mood, 32)).find(Boolean);
  const colors = ["primary", "secondary", "accent"].map(k => profile.brand_colors?.[k])
    .filter(c => typeof c === "string" && /^#[a-f0-9]{6}$/i.test(c));
  return {
    previous: profile.previous,
    brand:detail(profile.name,60),previousIdea:detail(last?.idea,140),
    brandFont: await approvedFont(customer,s.businessId),
    brandAccent: profile.brand_colors?.accent || profile.brand_colors?.primary,
    verifiedTitle: matches.length===1?detail(matches[0].name,45):"",
    subject: items.join(" / ") || detail(linked[0]?.product),
    style: [detail(profile.category, 32), detail(profile.brand_personality, 45) || pastMood, ...colors].filter(Boolean).join(", "),
    audience: detail(profile.target_customers, 46),
    goal: relevant.map(h => detail(h.objective, 45)).find(Boolean) || (s.smartDirector && s.usd ? detail(profile.marketing_goals,90) : undefined),
    avoid: relevant.map(h => detail(h.concept, 55)).find(Boolean),
    distinct: matches.length > 1,
  };
}
