import { requireCustomer } from "@/lib/auth";
import { sql } from "@/lib/db";
import { json, errorJson, readJson } from "@/lib/http";
import { isLanguage, localize } from "@/lib/i18n";
import { media, packages, monthLength, parsePlan, suggestPlan, type MonthlyPlan } from "@/lib/monthly-plan";

type Row = {revision:number;draft:MonthlyPlan};
export async function GET(request:Request) {
  const auth=await requireCustomer(request);
  if("error" in auth && auth.error) return auth.error;
  const month=new URL(request.url).searchParams.get("month") ?? "";
  const days=monthLength(month);
  if(!days) return errorJson("Invalid month");
  const [row]=await sql<Row>("select revision,draft from monthly_ad_plans where customer_id=$1 and plan_month=$2",
    [auth.customer.id,month+"-01"]);
  return json({packages,media,days,revision:row?.revision??0,draft:row?.draft??null});
}

export async function POST(request:Request) {
  const auth=await requireCustomer(request);
  if("error" in auth && auth.error) return auth.error;
  const body=await readJson<{action:string;month:string;revision:number;draft:unknown;firstDay:number;language:string}>(request);
  if(!body) return errorJson("Invalid request");
  const days=monthLength(body.month);
  const draft=parsePlan(body.draft,days);
  const lang=isLanguage(body.language)?body.language:auth.customer.preferredLanguage;
  const t=(key:string)=>localize(lang,key);
  if(!draft) return errorJson(t("Check dates, goals and package quotas"));
  if(body.action==="suggest"){
    const proposed=suggestPlan(draft,days,body.firstDay,t);
    return proposed ? json({draft:proposed}) : errorJson("Invalid day");
  }
  const rev=body.revision;
  if(body.action!=="save" || !Number.isSafeInteger(rev)||rev<0||rev>=2147483647) return errorJson("Invalid request");
  // A stale editor must not silently overwrite a newer plan from another device.
  const params=[auth.customer.id,body.month+"-01",JSON.stringify(draft)];
  const [row]=rev===0 ?
    await sql<Row>(`insert into monthly_ad_plans(customer_id,plan_month,draft) values($1,$2,$3)
      on conflict do nothing returning revision,draft`,params) :
    await sql<Row>(`update monthly_ad_plans set draft=$3,revision=revision+1,updated_at=now()
      where customer_id=$1 and plan_month=$2 and revision=$4 returning revision,draft`,[...params,rev]);
  return row ? json(row) : errorJson(t("This plan changed on another device. Reload before editing."),409);
}
