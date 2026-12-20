import "server-only";

import { audit } from "../audit";
import { newId } from "../crypto";
import { sql } from "../db";
import type { Business, Campaign, CampaignCreative } from "../types";
import { REFERENCE_PREVIEW_PROVIDER, TEXT_PREVIEW_PROVIDER } from "../creative/reference-image";
import { TARGET_INSTAGRAM_USERNAME } from "./oauth";
import { draftInstagramCaption } from "./caption";

export const OFFICIAL_INSTAGRAM = TARGET_INSTAGRAM_USERNAME;

export type DistributionCard = {
  action: "publish" | "schedule" | "promote";
  destination: "@adpilot.ae";
  published: false;
  promoted: false;
  confirmationRequired: boolean;
  campaignId: string;
  creativeId: string;
  caption: string;
  scheduledFor?: string;
  timeZone?: string;
  objective?: string;
  geo?: string;
  durationDays?: number;
  budgetAmount?: number;
  budgetCurrency?: "AED";
  budgetMode?: "daily" | "lifetime";
  status: string;
  reason?: string;
};

export function liveInstagramDispatchAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.ADPILOT_OPENAI_ONLY !== "1" && env.ADPILOT_META_PUBLISH_APPROVAL === "1";
}

export function localInstagramPublishBlocked(env: Record<string, string | undefined> = process.env): boolean {
  return env.ADPILOT_LOCAL_TEST_MODE === "test";
}

export function officialCapability(permissions: readonly string[]) {
  const granted = new Set(permissions);
  const publish = ["instagram_basic", "instagram_content_publish"];
  const ads = ["ads_management", "ads_read"];
  return {
    canPublish: publish.every((permission) => granted.has(permission)),
    canReadInsights: granted.has("instagram_manage_insights"),
    canManageAds: ads.every((permission) => granted.has(permission)),
    missingForPublish: publish.filter((permission) => !granted.has(permission)),
    missingForAds: ads.filter((permission) => !granted.has(permission)),
  };
}

export function composeOfficialCaption(caption: string, businessName: string, instagramUsername?: string | null): string {
  const handle = (instagramUsername ?? "").trim().replace(/^@/, "");
  const lines = [caption.trim(), businessName.trim()];
  if (handle && handle.toLowerCase() !== OFFICIAL_INSTAGRAM) lines.push(`@${handle}`);
  lines.push(`@${OFFICIAL_INSTAGRAM}`);
  return lines.filter(Boolean).join("\n").slice(0, 2200);
}

export function parseSchedule(at: string, timeZone: string, now = new Date()): { iso: string; timeZone: string } | { error: string } {
  const zone = timeZone.trim() || "Asia/Dubai";
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return { error: "Choose a valid date and time." };
  if (when.getTime() < now.getTime() + 60_000) return { error: "Choose a time at least a minute from now." };
  if (when.getTime() > now.getTime() + 31 * 24 * 60 * 60 * 1000) return { error: "Schedule within the next 30 days." };
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone }).format(when);
  } catch {
    return { error: "Choose a valid time zone." };
  }
  return { iso: when.toISOString(), timeZone: zone };
}

function readyCreative(creative: CampaignCreative): { error: string; status: number } | null {
  if (creative.provider === REFERENCE_PREVIEW_PROVIDER) {
    return { error: "This preview needs a product review before it can be published.", status: 409 };
  }
  if (creative.provider === TEXT_PREVIEW_PROVIDER && !creative.previewApproved) {
    return { error: "Approve the advertisement preview before publishing.", status: 409 };
  }
  if (creative.kind !== "image" && creative.kind !== "video") return { error: "This file cannot be published.", status: 409 };
  return null;
}

async function existingPost(creativeId: string, customerId: string) {
  const rows = await sql<{ id: string; publish_status: string; ig_media_id: string | null; permalink: string | null }>(
    `select id, publish_status, ig_media_id, permalink from instagram_publications
     where creative_id = $1 and customer_id = $2 limit 1`,
    [creativeId, customerId],
  );
  return rows[0] ?? null;
}

export async function prepareOfficialPost(input: {
  customerId: string;
  campaign: Campaign;
  business: Business;
  creative: CampaignCreative;
  action: DistributionCard["action"];
  caption?: string;
  scheduledFor?: string;
  timeZone?: string;
  objective?: string;
  geo?: string;
  durationDays?: number;
  budgetAmount?: number;
  budgetMode?: "daily" | "lifetime";
}): Promise<DistributionCard | { error: string; status: number }> {
  const blocked = readyCreative(input.creative);
  if (blocked) return blocked;
  const current = await existingPost(input.creative.id, input.customerId);
  if (current?.ig_media_id || current?.publish_status === "published") {
    return { error: "This advertisement is already on @adpilot.ae. It will not be posted again.", status: 409 };
  }
  const caption = composeOfficialCaption(
    input.caption?.trim() || draftInstagramCaption(input.campaign, input.business),
    input.business.name,
    input.business.publicContact,
  );
  const card: DistributionCard = {
    action: input.action,
    destination: "@adpilot.ae",
    published: false,
    promoted: false,
    confirmationRequired: true,
    campaignId: input.campaign.id,
    creativeId: input.creative.id,
    caption,
    status: "awaiting_customer",
  };
  if (input.action === "schedule") {
    const parsed = parseSchedule(input.scheduledFor ?? "", input.timeZone ?? "Asia/Dubai");
    if ("error" in parsed) return { error: parsed.error, status: 400 };
    card.scheduledFor = parsed.iso;
    card.timeZone = parsed.timeZone;
  }
  if (input.action === "promote") {
    const days = input.durationDays ?? 0;
    const amount = input.budgetAmount ?? 0;
    if (!input.objective?.trim() || !input.geo?.trim()) return { error: "Choose an objective and a location.", status: 400 };
    if (!Number.isInteger(days) || days < 1 || days > 30) return { error: "Choose a campaign length from 1 to 30 days.", status: 400 };
    if (!(amount > 0) || amount > 100_000) return { error: "Choose a budget greater than zero and no more than 100,000 AED.", status: 400 };
    card.objective = input.objective.trim().slice(0, 80);
    card.geo = input.geo.trim().slice(0, 80);
    card.durationDays = days;
    card.budgetAmount = amount;
    card.budgetCurrency = "AED";
    card.budgetMode = input.budgetMode === "daily" ? "daily" : "lifetime";
    card.reason = "Customer advertising spend is separate from image generation. Payment and explicit approval are required before any Meta campaign starts.";
  }
  return card;
}

export async function confirmOfficialPost(input: {
  customerId: string;
  campaign: Campaign;
  business: Business;
  creative: CampaignCreative;
  caption: string;
  scheduledFor?: string;
  timeZone?: string;
}): Promise<DistributionCard | { error: string; status: number }> {
  const prepared = await prepareOfficialPost({ ...input, action: input.scheduledFor ? "schedule" : "publish" });
  if ("error" in prepared) return prepared;
  const current = await existingPost(input.creative.id, input.customerId);
  if (current && ["publishing", "published", "scheduled"].includes(current.publish_status)) {
    return { error: "This advertisement already has an active publishing request.", status: 409 };
  }
  const id = current?.id ?? newId();
  const status = prepared.scheduledFor ? "scheduled" : "awaiting_live_approval";
  try {
  if (current) {
    await sql(
      `update instagram_publications set caption = $2, requested_at = $3, scheduled_for = $3, schedule_zone = $4,
         destination_username = $5, customer_approved_at = now(), publish_status = $6,
         admin_authorized_at = null, admin_authorized_by = null, last_error = '', updated_at = now()
       where id = $1 and customer_id = $7 and ig_media_id is null`,
      [id, prepared.caption, prepared.scheduledFor ?? null, prepared.timeZone ?? null, OFFICIAL_INSTAGRAM, status, input.customerId],
    );
  } else {
    await sql(
      `insert into instagram_publications (
         id, customer_id, business_id, campaign_id, creative_id, kind, caption, requested_at, scheduled_for, schedule_zone,
         destination_username, customer_approved_at, publish_status
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10, now(), $11)`,
      [id, input.customerId, input.campaign.businessId, input.campaign.id, input.creative.id, input.creative.kind,
        prepared.caption, prepared.scheduledFor ?? null, prepared.timeZone ?? null, OFFICIAL_INSTAGRAM, status],
    );
  }
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "23505" || /duplicate key|unique/i.test(error instanceof Error ? error.message : "")) {
      return { error: "This advertisement is already on @adpilot.ae. It will not be posted again.", status: 409 };
    }
    throw error;
  }
  await audit({
    actorCustomerId: input.customerId,
    action: prepared.scheduledFor ? "instagram.schedule" : "instagram.confirm_publish",
    entityType: "instagram_publication",
    entityId: id,
    metadata: { destination: OFFICIAL_INSTAGRAM, published: false },
  });
  return {
    ...prepared,
    confirmationRequired: false,
    status,
    reason: status === "scheduled"
      ? "Scheduled on @adpilot.ae. Nothing has been posted yet."
      : "Confirmed for @adpilot.ae. Nothing was posted because live Instagram dispatch is not approved.",
  };
}

export async function confirmOfficialPromotion(input: {
  customerId: string;
  campaign: Campaign;
  creative: CampaignCreative;
  card: DistributionCard;
}): Promise<DistributionCard | { error: string; status: number }> {
  if (input.card.action !== "promote" || !input.card.objective || !input.card.geo || !input.card.durationDays || !input.card.budgetAmount) {
    return { error: "Review the promotion before confirming it.", status: 400 };
  }
  const id = newId();
  await sql(
    `insert into instagram_promotions (
       id, customer_id, business_id, campaign_id, creative_id, objective, geo, duration_days,
       budget_amount, budget_currency, budget_mode, status
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'AED',$10,'awaiting_payment')`,
    [id, input.customerId, input.campaign.businessId, input.campaign.id, input.creative.id,
      input.card.objective, input.card.geo, input.card.durationDays, input.card.budgetAmount, input.card.budgetMode ?? "lifetime"],
  );
  return {
    ...input.card,
    confirmationRequired: false,
    status: "awaiting_payment",
    promoted: false,
    reason: "Saved as a customer advertising request. No Meta campaign was created and no advertising budget was spent.",
  };
}

export async function dueOfficialPosts(now = new Date()): Promise<number> {
  const rows = await sql<{ id: string }>(
    `select id from instagram_publications
     where publish_status = 'scheduled' and scheduled_for <= $1 and ig_media_id is null`,
    [now.toISOString()],
  );
  return rows.length;
}

// A timer cannot grant approval. Recheck the time and both approvals
// while claiming, in case the customer cancelled or changed the schedule.
export async function claimScheduledPublication(id: string, now: Date) {
  const [row] = await sql<{ admin_authorized_by: string }>(
    `update instagram_publications set publish_status='authorized', updated_at=now()
     where id=$1 and publish_status='scheduled' and scheduled_for <= $2
       and customer_approved_at is not null and admin_authorized_by is not null
       and admin_authorized_at >= customer_approved_at and ig_media_id is null
     returning admin_authorized_by`, [id, now.toISOString()]);
  return row;
}

export async function publishDueOfficialPosts(now = new Date()): Promise<{ due: number; dispatched: number }> {
  const rows = await sql<{ id: string }>(
    `select id from instagram_publications
     where publish_status = 'scheduled' and scheduled_for <= $1 and ig_media_id is null`,
    [now.toISOString()],
  );
  if (!liveInstagramDispatchAllowed() || rows.length === 0) return { due: rows.length, dispatched: 0 };
  const { publishAuthorizedAd } = await import("./publish");
  const { hostedOrigin } = await import("./config");
  let dispatched = 0;
  for (const row of rows) {
    const approved = await claimScheduledPublication(row.id, now);
    if (!approved) continue;
    const result = await publishAuthorizedAd({
      request: new Request(hostedOrigin() || "http://127.0.0.1"),
      adminCustomerId: approved.admin_authorized_by,
      publicationId: row.id,
    });
    if (!("error" in result) && result.permalink) dispatched += 1;
  }
  return { due: rows.length, dispatched };
}

let scheduleWorkerStarted = false;

export function startOfficialScheduleWorker() {
  if (scheduleWorkerStarted || process.env.ADPILOT_LOCAL_TEST_MODE === "test") return;
  scheduleWorkerStarted = true;
  const timer = setInterval(() => {
    void publishDueOfficialPosts().catch(() => undefined);
  }, 60_000);
  timer.unref?.();
}
