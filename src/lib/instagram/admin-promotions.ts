import "server-only";

import { audit } from "../audit";
import { sql } from "../db";

export type AdminPromotion = {
  id: string;
  customerEmail: string;
  businessName: string;
  productName: string | null;
  objective: string;
  geo: string;
  durationDays: number;
  budgetAmount: number;
  budgetCurrency: string;
  budgetMode: string;
  status: string;
  metaCampaignId: string | null;
  createdAt: string;
};

export async function listOfficialPromotions(): Promise<AdminPromotion[]> {
  const ready = await sql<{ name: string | null }>(`select to_regclass('public.instagram_promotions') as name`);
  if (!ready[0]?.name) return [];
  const rows = await sql<{
    id: string;
    customer_email: string;
    business_name: string;
    product_name: string | null;
    objective: string;
    geo: string;
    duration_days: number;
    budget_amount: string;
    budget_currency: string;
    budget_mode: string;
    status: string;
    meta_campaign_id: string | null;
    created_at: string;
  }>(
    `select p.id, cu.email as customer_email, b.name as business_name, c.product_name,
            p.objective, p.geo, p.duration_days, p.budget_amount::text, p.budget_currency,
            p.budget_mode, p.status, p.meta_campaign_id, p.created_at
     from instagram_promotions p
     join customers cu on cu.id = p.customer_id
     join businesses b on b.id = p.business_id
     join campaigns c on c.id = p.campaign_id
     order by p.created_at desc
     limit 200`,
  );
  return rows.map((row) => ({
    id: row.id,
    customerEmail: row.customer_email,
    businessName: row.business_name,
    productName: row.product_name,
    objective: row.objective,
    geo: row.geo,
    durationDays: row.duration_days,
    budgetAmount: Number(row.budget_amount),
    budgetCurrency: row.budget_currency,
    budgetMode: row.budget_mode,
    status: row.status,
    metaCampaignId: row.meta_campaign_id,
    createdAt: row.created_at,
  }));
}

export async function approveOfficialPromotion(input: {
  adminCustomerId: string;
  promotionId: string;
}): Promise<AdminPromotion | { error: string; status: number }> {
  const ready = await sql<{ name: string | null }>(`select to_regclass('public.instagram_promotions') as name`);
  if (!ready[0]?.name) return { error: "Promotion requests are not available yet.", status: 409 };
  const rows = await sql<{ id: string }>(
    `update instagram_promotions set status = 'authorized', updated_at = now()
     where id = $1 and meta_campaign_id is null and status = 'awaiting_payment'
     returning id`,
    [input.promotionId],
  );
  if (!rows[0]) return { error: "This promotion cannot be approved without sending it to Meta.", status: 409 };
  await audit({
    actorCustomerId: input.adminCustomerId,
    action: "instagram.promotion_approve",
    entityType: "instagram_promotion",
    entityId: input.promotionId,
  });
  const [item] = (await listOfficialPromotions()).filter((row) => row.id === input.promotionId);
  return item;
}

export async function cancelOfficialPromotion(input: {
  adminCustomerId: string;
  promotionId: string;
}): Promise<AdminPromotion | { error: string; status: number }> {
  const ready = await sql<{ name: string | null }>(`select to_regclass('public.instagram_promotions') as name`);
  if (!ready[0]?.name) return { error: "Promotion requests are not available yet.", status: 409 };
  const rows = await sql<{ id: string }>(
    `update instagram_promotions set status = 'cancelled', updated_at = now()
     where id = $1 and meta_campaign_id is null
       and status in ('awaiting_payment', 'authorized', 'paused')
     returning id`,
    [input.promotionId],
  );
  if (!rows[0]) return { error: "This promotion cannot be cancelled without a live Meta campaign.", status: 409 };
  await audit({
    actorCustomerId: input.adminCustomerId,
    action: "instagram.promotion_cancel",
    entityType: "instagram_promotion",
    entityId: input.promotionId,
  });
  const [item] = (await listOfficialPromotions()).filter((row) => row.id === input.promotionId);
  return item;
}
