import { requireAdmin } from "@/lib/auth";
import { sql, transaction } from "@/lib/db";
import { json, errorJson, readJson } from "@/lib/http";
import { isUuid } from "@/lib/queries/catalog-validation";
import { budget, lockPolicy, SpendingError, validMoney } from "@/lib/media/spending";

async function summary(id: string, global: boolean) {
  const view = await budget(id);
  const events = await sql(
    `select id::text,event,amount::float8 as amount,reason,created_at as "createdAt",job_id as "jobId"
     from media_spending_ledger where ($1::uuid is null or customer_id=$1)
     order by id desc limit 20`,[global ? null : id]);
  const pending = await sql(
    `select id,kind,cost_usd::float8 as amount from fal_generations
     where customer_id=$1 and status='failed' and settings->>'chargeUncertain'='true' order by created_at desc`,[id]);
  return json({...view,events,pending});
}

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const id = new URL(request.url).searchParams.get("customerId");
  if (id !== null && !isUuid(id)) return errorJson("Invalid customer",400);
  try { return await summary(id ?? auth.customer.id,id === null); }
  catch (e) { if (e instanceof SpendingError) return errorJson(e.message,e.status); throw e; }
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;
  const data = await readJson<{customerId?:string; limitUsd?:number; paused?:boolean; globalPaused?:boolean; reason?:string; jobId?:string; charged?:boolean}>(request);
  const reason = typeof data?.reason === "string" ? data.reason.trim() : "";
  if (!data || !reason || reason.length > 240) return errorJson("Provide a reason (1–240 characters).");
  const {customerId:id,limitUsd,paused,globalPaused,jobId,charged} = data;
  if (id !== undefined && (typeof id !== "string" || !isUuid(id))) return errorJson("Invalid customer");
  try {
    await transaction(async q => {
      await lockPolicy(q);
      let event:string, amount:number;
      if (globalPaused !== undefined) {
        if (typeof globalPaused !== "boolean" || [id,limitUsd,paused,jobId,charged].some(value => value !== undefined))
          throw new SpendingError("Invalid global pause operation",400);
        await q("update media_spending_policy set ceiling=$1 where id=1",[globalPaused ? 0 : null]);
        event=globalPaused?"global_paused":"global_resumed"; amount=0;
      } else if (id && typeof jobId === "string" && isUuid(jobId) && typeof charged === "boolean") {
        const [job] = await q<{cost_usd:string}>(`update fal_generations set
          status=case when $3 then 'completed' else 'failed' end,
          cost_usd=case when $3 then cost_usd else 0 end,
          settings=settings || '{"chargeUncertain":false}'::jsonb,updated_at=now()
          where customer_id=$1 and id=$2 and status='failed' and settings->>'chargeUncertain'='true'
          returning cost_usd`,[id,jobId,charged]);
        if (!job) throw new SpendingError("Already resolved or unknown job");
        event=charged?"confirmed_charge":"confirmed_refund"; amount=Number(job.cost_usd);
      } else if (jobId !== undefined || charged !== undefined) {
        throw new SpendingError("Invalid settlement",400);
      } else if (id && typeof paused === "boolean" && limitUsd === undefined) {
        await budget(id,q);
        await q("update customers set media_paused=$2 where id=$1",[id,paused]);
        event=paused?"paused":"resumed"; amount=0;
      } else if (id && validMoney(limitUsd) && paused === undefined) {
        amount=limitUsd;
        await budget(id,q);
        await q("update customers set media_allowance=$2 where id=$1",[id,amount]);
        event="customer_limit";
      } else throw new SpendingError("Invalid limit or operation",400);
      await q(`insert into media_spending_ledger(actor_id,customer_id,job_id,event,amount,reason)
        values ($1,$2,$3,$4,$5,$6)`,[auth.customer.id,id ?? null,jobId ?? null,event,amount,reason]);
    });
    return await summary(id ?? auth.customer.id,!id);
  } catch (e) { if (e instanceof SpendingError) return errorJson(e.message,e.status); throw e; }
}
