import "server-only";

import { newId } from "../crypto";
import { sql } from "../db";
import { redactFalMessage } from "./fal-key";
import { allocate, customerBudget } from "./spending";
import { type FalKind } from "./fal-models";

export type FalJobStatus = "queued" | "in_progress" | "completed" | "failed";

export type FalJob = {
  id: string;
  kind: FalKind;
  modelId: string;
  prompt: string;
  status: FalJobStatus;
  requestId: string | null;
  mediaUrls: string[];
  costUsd: number;
  error: string | null;
  createdAt: string;
};

type Row = {
  id: string;
  kind: FalKind;
  model_id: string;
  prompt: string;
  status: FalJobStatus;
  request_id: string | null;
  media_urls: unknown;
  cost_usd: string | number;
  error: string | null;
  created_at: string;
};

export async function reserveFalJob(input: {
  customerId: string;
  kind: FalKind;
  modelId: string;
  prompt: string;
  settings: Record<string, unknown>;
  costUsd: number;
  campaignId?: string;
}): Promise<FalJob | null> {
  const id = newId();
  return allocate(input.customerId,input.costUsd,async (query,quoteId) => {
    const [row] = await query<Row>(
      `insert into fal_generations(id,customer_id,kind,model_id,prompt,settings,cost_usd,campaign_id,quote_id,status)
       values ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,'queued') returning *`,
      [id,input.customerId,input.kind,input.modelId,input.prompt,JSON.stringify(input.settings),
       input.costUsd,input.campaignId ?? null,quoteId]);
    return mapJob(row);
  });
}

export async function attachFalRequest(id: string, requestId: string) {
  await sql(`update fal_generations set request_id = $2, updated_at = now() where id = $1`, [id, requestId]);
}

export async function finishFalJob(id: string, status: FalJobStatus, mediaUrls: string[], error: string | null, rejected = false) {
  await sql(
    `update fal_generations
     set status = $2,
         media_urls = $3::jsonb,
         error = $4,
         cost_usd = case when $5 then 0 else cost_usd end,
         settings = settings || jsonb_build_object('chargeUncertain', $2::text = 'failed' and not $5::boolean),
         updated_at = now()
     where id = $1 and status in ('queued','in_progress')`,
    [id, status, JSON.stringify(mediaUrls), error, rejected],
  );
}

export async function findFalJob(customerId: string, kind: FalKind, requestId: string): Promise<FalJob | null> {
  const rows = await sql<Row>(
    `select id, kind, model_id, prompt, status, request_id, media_urls, cost_usd, error, created_at
     from fal_generations
     where customer_id = $1 and kind = $2 and request_id = $3
     limit 1`,
    [customerId, kind, requestId],
  );
  return rows[0] ? mapJob(rows[0]) : null;
}

export async function readFalJob(id: string): Promise<FalJob | null> {
  const rows = await sql<Row>(
    `select id, kind, model_id, prompt, status, request_id, media_urls, cost_usd, error, created_at
     from fal_generations where id = $1 limit 1`,
    [id],
  );
  return rows[0] ? mapJob(rows[0]) : null;
}

export async function listFalJobs(customerId: string, kind: FalKind): Promise<FalJob[]> {
  const rows = await sql<Row>(
    `select id, kind, model_id, prompt, status, request_id, media_urls, cost_usd, error, created_at
     from fal_generations
     where customer_id = $1 and kind = $2
     order by created_at desc
     limit 12`,
    [customerId, kind],
  );
  return rows.map(mapJob);
}

export const falBudget = customerBudget;

function mapJob(row: Row): FalJob {
  const urls = Array.isArray(row.media_urls)
    ? row.media_urls.filter((item): item is string => typeof item === "string")
    : [];
  return {
    id: row.id,
    kind: row.kind,
    modelId: row.model_id,
    prompt: row.prompt,
    status: row.status,
    requestId: row.request_id,
    mediaUrls: urls,
    costUsd: Number(row.cost_usd),
    error: row.error ? redactFalMessage(row.error) : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}
