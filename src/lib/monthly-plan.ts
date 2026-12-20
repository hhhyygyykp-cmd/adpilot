// Only customer-facing prices and quotas belong in the catalog.
export const packages = [
  { id:"starter", name:"Starter", aed:149, messages:200, accounts:1, quotas:[20,10,5,0,0] },
  { id:"professional", name:"Professional", aed:399, messages:600, accounts:3, quotas:[60,30,15,10,0] },
  { id:"business", name:"Business", aed:899, messages:2000, accounts:5, quotas:[150,100,30,20,10] },
];
export const media = [
  {id:"image", label:"Ad image"},
  {id:"basic", label:"Basic video"},
  {id:"economy", label:"Economy video · 5s"},
  {id:"professional", label:"Professional video · 5s"},
  {id:"premium", label:"Premium video · 8s"},
];
export type Placement = {day:number; kind:string; goal:string};
export type MonthlyPlan = {packageId:string; topic:string; entries:Placement[]};
export type SavedMonth = {revision:number; draft:MonthlyPlan|null};
export const packageFor = (id:string) => packages.find(p=>p.id===id);
export const counts = (rows:Placement[]) => media.map(m=>rows.filter(r=>r.kind===m.id).length);

export function monthLength(month:string) {
  if (typeof month!=="string" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return 0;
  return new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
}
export function parsePlan(input:unknown, days:number): MonthlyPlan|null {
  if (!days || !input || typeof input!=="object") return null;
  const {packageId,topic,entries}=input as MonthlyPlan;
  const plan=packageFor(packageId);
  if (!plan || typeof topic!=="string" || topic.length>100 || !Array.isArray(entries) ||
      entries.length>plan.quotas.reduce((a,b)=>a+b,0)) return null;
  const remaining=plan.quotas.slice();
  const clean:Placement[]=[];
  for(const e of entries) {
    if (!e || !Number.isInteger(e.day) || e.day<1 || e.day>days ||
        typeof e.goal!=="string" || !e.goal.trim() || e.goal.length>240) return null;
    const i=media.findIndex(m=>m.id===e.kind);
    if(i<0 || --remaining[i]<0) return null;
    clean.push({kind:e.kind,day:e.day,goal:e.goal.trim()});
  }
  return {packageId,topic:topic.trim(),entries:clean};
}

const goals = [
  ["Introduce the product to new customers","Show how the product works","Show how the product fits into everyday life","Tell the story behind the brand","Build awareness with a product reveal"],
  ["Highlight a key benefit","Show a detail up close","Demonstrate a use case","Answer a common customer question","Show what makes the product different"],
  ["Invite customers to ask for details","Explain how to order","Encourage a visit to the store","Help customers choose the right option","Invite customers to book a demonstration"],
  ["Remind customers how to get in touch","Show the next step to order","Invite first-time buyers to try the product","Encourage customers to request a quote","Encourage repeat orders"],
];

// Fill only unallocated slots. Prefer quieter dates and alternate types even
// when a month has more ads than days. Never move or rewrite a manual entry.
export function suggestPlan(draft:MonthlyPlan, days:number, firstDay:number, translate:(key:string)=>string) {
  const plan=packageFor(draft.packageId)!;
  if(!Number.isInteger(firstDay)||firstDay<1||firstDay>days) return null;
  const entries=draft.entries.slice();
  const used=counts(entries);
  const left=plan.quotas.map((n,i)=>n-used[i]);
  const dates=Array.from({length:days-firstDay+1},(_,i)=>firstDay+i);
  const load=Array(days+1).fill(0);
  for(const row of entries) load[row.day]++;
  const slots:number[]=[];
  const total=left.reduce((a,b)=>a+b,0);
  for(let n=0;n<total;n++){
    const min=Math.min(...dates.map(day=>load[day]));
    const target=firstDay+Math.floor((n+.5)*dates.length/total);
    const date=dates.filter(day=>load[day]===min)
      .sort((a,b)=>Math.abs(a-target)-Math.abs(b-target))[0];
    slots.push(date);
    load[date]++;
  }
  const weights=left.slice();
  const priority=left.map(()=>0);
  slots.sort((a,b)=>a-b).forEach((day,n)=>{
    let index=-1;
    for(let i=0;i<left.length;i++) {
      priority[i]+=weights[i];
      if(left[i] && (index<0||priority[i]>priority[index])) index=i;
    }
    priority[index]-=total;
    left[index]--;
    const stage=Math.floor(4*n/total);
    const purpose=translate(goals[stage][(index + used[index]++) % media.length]);
    entries.push({day,kind:media[index].id,goal:draft.topic ? draft.topic+" — "+purpose : purpose});
  });
  return {...draft,entries};
}
