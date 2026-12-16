import type { FalKind } from "./fal-models";

type Pending = { customer_id: string; kind: FalKind; request_id: string };
type ReadJobs = (query: string) => Promise<Pending[]>;
type Sync = (customer: string, kind: FalKind, request: string) => Promise<unknown>;

// A process can exit after submitting a job. Only reconcile saved requests.
// Never recreate an absent request or submit another paid generation.
export async function reconcileJobs(read: ReadJobs, sync: Sync) {
  const jobs = await read(`select customer_id, kind, request_id from fal_generations
    where status in ('queued','in_progress') and request_id ~ '^[A-Za-z0-9_-]{8,80}$'
    and coalesce(settings->>'provider','fal') = 'fal'
    and updated_at < now() - interval '2 minutes'
    order by updated_at, id limit 20`);
  for (const job of jobs) {
    await sync(job.customer_id, job.kind, job.request_id).catch(() => undefined);
  }
}
