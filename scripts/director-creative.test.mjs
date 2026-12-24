import "./film-offline.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { framing } from "./director-framing.mjs";
import { produce } from "./director-production.mjs";
const { directorProfile } = await import("../src/lib/media/director-brief.ts");
const { conceptRequest } = await import("../src/lib/media/film-concept.ts");

test("full image, cutout and motion geometry come from actual media, independent of product category", async () => {
  const rect = async (width, height, alpha) => sharp({
    create: {width, height, channels:4, background: {r:10,g:20,b:30,alpha}},
  }).png().toBuffer();
  const bytes = await rect(300, 300, 1);
  const matte = await sharp(await rect(300,300,0))
    .composite([{input:await rect(70,210,1), left:80, top:25}]).png().toBuffer();
  const info = await framing({kind:"photo", bytes, matte});
  assert.deepEqual(info.isolatedSubject.pixels, [70,210]);
  assert.equal(info.photo.centeredCoverWidth, 1.778);
  assert.equal(info.isolatedSubject.heightAtWidthOne, 1.6875);
  assert.deepEqual(await framing({kind:"footage", frames:122}), {framesAt30fps:122});
  await assert.rejects(framing({kind:"photo", bytes, matte:await rect(3,3,0)}), /Mask size/);
});

test("one open request conveys different business facts and exact optional direction to the model", () => {
  for(const [name, category, audience, goal] of [
    ["المعرض", "معرض سيارات", "العائلات", "حجز تجربة قيادة"],
    ["نقش", "ترميم الكتب", "المكتبات الخاصة", "حجز استشارة"],
    ["واحة", "رحلات رصد النجوم", "العائلات", "حجز رحلة"],
    ["نسق", "دفاتر مصنوعة يدويًا", "المصممون", "طلب دفتر"],
  ]) {
    for(const request of ["خليهم يتذكرونا", "بدي بداية هادية وبدون كتابة عالشاشة"]) {
      const info = directorProfile({name,category, target_customers:audience,
        preferred_language:"ar", marketing_goals:goal, personal_workspace:false}, request, []);
      const brief = {workspace:"w", request:"r", ...info, independent:true,
        direction:request, copy:{},previous:[],effects:false,music:false};
      const sent = JSON.parse(conceptRequest(brief, [], "gpt-5.4").messages[1].content[0].text);
      assert.deepEqual([sent.request,sent.advertiser,sent.subject,sent.audience,sent.objective],
        [request,name,category,audience,goal]);
    }
  }
});

const planned = {
  audience:"customers", visualIdea:"distinct hook", progression:"visible payoff",
  missing:"", requiredBy:"", artwork:[], video:[],
  beats:[{id:"first",visible:"recognizable context",evidence:"composition"}],
};
const shot = {beat:"first", take:"", layers:[], line:""};
const opts = {
  brief:{locale:"ar",direction:"فاجئني بفكرة"},assets:[],history:[],receipts:[],
  stage:async()=>{},describe:()=>[{constraints:{}}], preview:()=>[],
  submit: async x=>x, validate:()=>{}, sign:()=>"fixture",
  remote:{quota:()=>({images:0,calls:5,responseHold:50,artHold:70,remainingMicros:250}),
    art:async()=>assert.fail("No image funding")},
};
test("optional expensive footage is reconsidered once, zero paid art is accurately communicated",async()=>{
  let count=0;
  const output=await produce({...opts,tool: async (stage,system,ctx)=>{
    assert.equal(ctx.tools.newImageOrEdit,false);
    assert.equal(stage,"concept");
    if(++count===2) assert.equal(ctx.feedback.unavailable[0].beat,"first");
    return {...planned,beats:[{...planned.beats[0],evidence:"realistic motion"}],
      video:[{beat:"first",source:"new",direction:"precise raw movement"}]};
  }});
  assert.equal(output.state,"material");
  assert.equal(count,2);
});
test("infrastructure failure does not start another paid director decision",async()=>{
  const seen=[];
  const output=await produce({...opts,tool:async stage=>{
    seen.push(stage);
    return stage==="concept"?planned:{problem:"",video:[],artwork:[],events:[shot]};
  },render:async()=>{throw Object.assign(Error("not installed"),{code:"ENOENT"})}});
  assert.deepEqual(seen,["concept","compose"]);
  assert.equal(output.state,"review");
  assert.match(output.issue,/Renderer failed/);
});
test("reject repeated crops before the first render and before buying a frame audit",async()=>{
  let passes=0;
  const output=await produce({...opts,
    tool:async (stage, prompt, ctx)=>{
      if(stage==="concept") return planned;
      assert.equal(stage,"compose");
      if(++passes===2) assert.match(ctx.feedback.problem,/static-photo-only/);
      return {problem:"",video:[],artwork:[],events:[shot]};
    },
    validate:()=>({brief:{copy:{}},assets:[],scenes:[{layer:"hero",source:"P1",move:"steady"}]}),
    render:async()=>assert.fail("should replan before rendering"),
  });
  assert.equal(output.state,"review");
  assert.ok(passes>=2);
});

test("company names and display requests survive screening without permitting promotional offers", async () => {
  const { filmDirection } = await import("../src/lib/media/film-plan.ts");
  for (const line of ["صمم لمعرض السيارات", "بدي إعلان لمعرضنا", "أعرض المعرض من الداخل"])
    assert.equal(filmDirection(line), line);
  assert.throws(()=>filmDirection("إعلان لمعرضنا مع عرض خاص"), /review/);
});
