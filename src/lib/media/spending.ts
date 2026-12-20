import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { isAdminEmail } from "../admin";
import { sql, transaction } from "../db";
import { legacyCustomerAllowance } from "./fal-models";

type Query = typeof sql;
type Approval = { quoteId?: string; maximumCost?: number; authorizePaid?: boolean; quoteOnly?: boolean };
const scope = new AsyncLocalStorage<{ id: string; customerId: string }>();
export class SpendingError extends Error {
  readonly status: number;
  constructor(message: string, status = 409) { super(message); this.status=status; }
}
function requireActiveGeneration() {
  if (process.env.ADPILOT_TRIAL_PREVIEW === "1" || process.env.ADPILOT_RESTORE_VERIFY === "1") {
    throw new SpendingError("Media generation is closed during deployment verification.", 503);
  }
}
const invalid = () => new SpendingError("Review and approve a fresh quote for this exact request.");
function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v)).digest("hex");
}
export function validMoney(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 &&
    value <= 999999999 && Number(value.toFixed(6)) === value;
}
export async function lockPolicy(q: Query) {
  if (!(await q("select id from media_spending_policy where id=1 for update")).length)
    throw new SpendingError("Media spending is unavailable.", 503);
}

// Count each job once. A quote holds only the part not yet assigned to a job.
const totals = `with charges as (
  select f.customer_id,f.cost_usd as amount,f.status='completed' as settled,coalesce(g.admin_exempt,false) exempt
  from fal_generations f left join generation_quotes g on f.quote_id=g.id and f.customer_id=g.customer_id
  where f.status in ('queued','in_progress','completed') or f.settings->>'chargeUncertain'='true'
  union all select customer_id,held,false,admin_exempt from generation_quotes where held>0
), usage as (
  select customer_id,coalesce(sum(amount) filter(where settled),0) as spent,
  coalesce(sum(amount) filter(where not settled),0) as pending,
  coalesce(sum(amount) filter(where not exempt),0) as customer_total
  from charges group by customer_id
)`;
export async function budget(customerId: string, q: Query = sql) {
  const [r] = await q<{email:string; customer_total:string; lim:string|null; paused:boolean; spent:string; pending:string; stopped:boolean; used:string; reserved:string}>(
    totals + `select c.email,coalesce(u.customer_total,0) customer_total,c.media_allowance lim,c.media_paused paused,coalesce(u.spent,0) spent,coalesce(u.pending,0) pending,
    p.ceiling is not null stopped,(select coalesce(sum(spent),0) from usage) used,(select coalesce(sum(pending),0) from usage) reserved
    from customers c left join usage u on c.id=u.customer_id cross join media_spending_policy p where c.id=$1`,[customerId]);
  if (!r) throw new SpendingError("Unknown customer.",404);
  const limitUsd = r.lim === null ? legacyCustomerAllowance() : Number(r.lim);
  const spentUsd = Number(r.spent), heldUsd = Number(r.pending);
  const global = { limitUsd:null, remainingUsd:null, paused:r.stopped,
    spentUsd:Number(r.used), heldUsd:Number(r.reserved) };
  // Include all provider costs in reports, but only debit billable quotes.
  const adminExempt = isAdminEmail(r.email);
  const customerTotalUsd = Number(r.customer_total);
  const remainingUsd = Math.max(0,Number((limitUsd-customerTotalUsd).toFixed(6)));
  return {limitUsd,spentUsd,heldUsd,remainingUsd,paused:r.paused,global,adminExempt,customerTotalUsd,
    availableUsd:r.paused || global.paused ? 0 : remainingUsd};
}

// Reservations already count towards heldUsd, including the job itself.
export function reservationCovered(view: Awaited<ReturnType<typeof budget>>, exempt = view.adminExempt) {
  return !view.paused && !view.global.paused &&
    (exempt ? view.adminExempt : view.customerTotalUsd <= view.limitUsd);
}
export async function customerBudget(customerId: string) {
  const {limitUsd,spentUsd,heldUsd,remainingUsd,paused,global,availableUsd,adminExempt} = await budget(customerId);
  return {limitUsd,spentUsd,heldUsd,remainingUsd,paused:paused || global.paused,adminExempt,availableUsd};
}
export async function paidRequest(customerId: string, terms: unknown, price: number, approval: Approval,
  run: () => Promise<Response>): Promise<Response> {
  requireActiveGeneration();
  if (!validMoney(price) || !price) throw invalid();
  const hash = fingerprint(terms);
  if (approval.quoteOnly === true) {
    // Remove abandoned offers only. Approved quotes remain as audit evidence.
    await sql("delete from generation_quotes where customer_id=$1 and approved_at is null and expires_at<now()",[customerId]);
    const id = randomUUID();
    const view = await customerBudget(customerId);
    await sql(`insert into generation_quotes(id,customer_id,fingerprint,price,expires_at,admin_exempt)
      values ($1,$2,$3,$4,now()+interval '10 minutes',$5)`,[id,customerId,hash,price,view.adminExempt]);
    return Response.json({quoteId:id,maximumCost:price,budget:view},{headers:{"cache-control":"private, no-store"}});
  }
  const id = approval.quoteId;
  if (typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
    approval.authorizePaid !== true || approval.maximumCost !== price) throw invalid();
  await transaction(async q => {
    await lockPolicy(q);
    // Freeze the pre-025 allowance without changing any assigned balance.
    const legacy = legacyCustomerAllowance();
    await q("update customers set media_allowance=$2 where id=$1 and media_allowance is null",[customerId,legacy]);
    const view = await budget(customerId,q);
    const rows = await q(`update generation_quotes set approved_at=now(),held=price
      where id=$1 and customer_id=$2 and fingerprint=$3 and price=$4 and approved_at is null
      and admin_exempt=$5 and expires_at>clock_timestamp() returning id`,[id,customerId,hash,price,view.adminExempt]);
    if (!rows.length) throw invalid();
    if (view.paused || view.global.paused || (!view.adminExempt && view.availableUsd < price)) throw new SpendingError("Insufficient media balance or spending paused.",402);
    await q(`insert into media_spending_ledger(customer_id,quote_id,event,amount) values ($1,$2,'hold',$3)`,[customerId,id,price]);
  });
  try {
    return await scope.run({id,customerId},run);
  } finally {
    await transaction(async q => {
      await lockPolicy(q);
      await q(`insert into media_spending_ledger(customer_id,quote_id,event,amount)
        select customer_id,id,'release',held from generation_quotes where id=$1 and held>0`,[id]);
      await q("update generation_quotes set held=0,closed_at=now() where id=$1",[id]);
    });
  }
}

export async function allocate<T>(customerId:string, cost:number, insert:(q: Query,id:string)=>Promise<T>) {
  requireActiveGeneration();
  const approval = scope.getStore();
  if (!approval || customerId !== approval.customerId || !validMoney(cost) || !cost) throw invalid();
  return transaction(async q => {
    await lockPolicy(q);
    const current = await budget(customerId,q);
    if (!reservationCovered(current))
      throw new SpendingError("Spending limit changed.",402);
    const rows = await q(`update generation_quotes set held=held-$2 where id=$1 and held>=$2
      and admin_exempt=$3 and approved_at is not null and closed_at is null returning id`,[approval.id,cost,current.adminExempt]);
    if (!rows.length) throw invalid();
    return insert(q,approval.id);
  });
}

// Two independent clips require two ordinary, single-use quotes. Both are
// explicitly approved together and both holds must exist before dispatch.
const openingScope = new AsyncLocalStorage<{id:string;customerId:string;cost:number}>();
export async function paidShotPair(customer:string, terms:unknown, opening:number, main:number,
  approval:Approval & {approveBoth?:boolean}, run:()=>Promise<Response>){
  const total=Number((opening+main).toFixed(6));
  const parts=[{terms,shot:"opening"},{terms,shot:"main"}];
  if(approval.quoteOnly===true){
    const quote=async (index:number,price:number)=>(await paidRequest(customer,parts[index],price,{quoteOnly:true},run)).json();
    const a=await quote(0,opening), b=await quote(1,main);
    return Response.json({quoteId:a.quoteId+"."+b.quoteId,maximumCost:total,openingCost:opening,mainCost:main,budget:b.budget},{headers:{"cache-control":"private, no-store"}});
  }
  if(approval.approveBoth!==true || approval.authorizePaid!==true || approval.maximumCost!==total || typeof approval.quoteId!=="string")throw invalid();
  const ids=approval.quoteId.split(".");
  if(ids.length!==2||ids[0]===ids[1])throw invalid();
  return paidRequest(customer,parts[0],opening,{quoteId:ids[0],maximumCost:opening,authorizePaid:true},async()=>{
    const auth=scope.getStore();
    if(!auth)throw invalid();
    return openingScope.run({...auth,cost:opening},()=>paidRequest(customer,parts[1],main,{quoteId:ids[1],maximumCost:main,authorizePaid:true},run));
  });
}

// Called only inside allocate's policy-locked transaction. If either row or
// the duplicate guard fails, neither provider job is inserted.
export async function allocateOpening(q:Query,customer:string,price:number){
  const pair=openingScope.getStore();
  if(!pair||pair.customerId!==customer||pair.cost!==price||!scope.getStore()||pair.id===scope.getStore()?.id)throw invalid();
  const rows=await q("update generation_quotes set held=0 where id=$1 and customer_id=$2 and held=$3 and price=$3 and approved_at is not null and closed_at is null returning id",[pair.id,customer,price]);
  if(!rows.length)throw invalid();
  return pair.id;
}
