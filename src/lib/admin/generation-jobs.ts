import { sql } from "../db";

export type AdminJob = {
  id: string;
  customerEmail: string;
  model: string;
  kind: string;
  status: string;
  quotedUsd: number | null;
  actualUsd: number | null;
  createdAt: string;
};

// A quote can cover several jobs. Never report a pending reservation as a charge.
export async function listAdminJobs(before: string | null, limit = 100) {
  const rows = await sql<AdminJob>(
    `select f.id, c.email as "customerEmail", f.model_id as model, f.kind, f.status,
       coalesce(q.price, case when jsonb_typeof(f.settings->'estimatedUsd') = 'number'
         then (f.settings->>'estimatedUsd')::numeric end)::float8 as "quotedUsd",
       case when f.status = 'completed' then f.cost_usd::float8
            when f.status = 'failed' and f.cost_usd = 0
              and f.settings->>'chargeUncertain' is distinct from 'true' then 0
       end as "actualUsd", f.created_at as "createdAt"
     from fal_generations f
     join customers c on c.id = f.customer_id
     left join generation_quotes q on q.id = f.quote_id and q.customer_id = f.customer_id
     where $1::uuid is null or (f.created_at, f.id) <
       (select created_at, id from fal_generations where id = $1)
     order by f.created_at desc, f.id desc limit $2`,
    [before, limit + 1],
  );
  return { jobs: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1].id : null };
}
