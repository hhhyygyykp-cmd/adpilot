import "server-only";
import { SpendingError } from "./spending";
import type { ShotPlan } from "./shot-plan";
import type { VideoSpec } from "./video-options";
import { studyPhotos, studyTake, type DirectorPlan } from "./director-vision";
import type { directionContext } from "./video-direction";

type Context = Awaited<ReturnType<typeof directionContext>>;
const stories = {
  sizzle: ["من الصاج إلى أول لقمة","From the griddle to the first bite","إيقاع سريع وصوت الشواء","Fast beat and sizzle"],
  mist: ["التفاصيل أولًا، ثم الكشف الكامل","Detail to full reveal","موسيقى هادئة ورذاذ","Soft music and mist"],
  pour: ["من أول قطرة إلى التقديم","From the first drop to serving","إيقاع خفيف وصوت السكب","Light beat and pour"],
  cloth: ["من الملمس إلى الشكل الكامل","From texture to form","موسيقى خفيفة وحفيف","Light music and rustle"],
  step: ["حركة تقود إلى الكشف","Movement into a full reveal","إيقاع حركي","Driving rhythm"],
  tick: ["لحظة واحدة تصنع الفرق","One moment makes the difference","نبضات دقيقة","Rhythmic ticks"],
  pulse: ["من تفصيل مميز إلى الصورة الكاملة","From a detail to the full picture","موسيقى متزامنة مع الانتقالات","Music timed to cuts"],
} as const;
const normalized = (v:string)=>v.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");

export async function directAd(s:VideoSpec, plan:ShotPlan, context:Context,
  media:{photos:Buffer[];take?:Buffer;aspect?:string;artwork:boolean;labels?:string[]}) {
  const ar=s.language==="ar";
  const say=(en:string,arabic:string)=>ar?arabic:en;
  const story=stories[plan.effect as keyof typeof stories] ?? stories.pulse;
  const product=s.headline || context.verifiedTitle || "";
  const named=[product,s.prompt,context.subject,...(media.labels??[])].join(" ");
  const burger=/burger|برغر|برجر|برقر/i.test(named);
  const service=/service|software|app\b|خدمة|تطبيق|منصة/i.test(named);
  const place=/villa|apartment|property|real estate|شقة|عقار|فيلا/i.test(named);
  const idea=service?say("A need, one action, the result","حاجة العميل والخطوة والنتيجة"):
    place?say("A walk through the space","جولة في المكان"):
    plan.effect==="sizzle"&&!burger?say("Texture, then the serving","من التفاصيل إلى التقديم"):story[ar?0:1];
  const director:DirectorPlan={idea,sound:[
    s.soundtrack?story[ar?2:3]:"",
    s.recorded?say("Your recording","تسجيلك"):s.audio?say("Model audio","صوت النموذج"):""
  ].filter(Boolean).join(" · ") || say("Silent","بدون صوت"),narration:""};
  let thumbs:string[]=[];
  const notes=[...(plan.sceneNotes??[])];
  const badSource=()=>new SpendingError(say("Choose a clearer source. No new generation was requested.",
    "اختر مادة أوضح. لم يُرسل طلب توليد."),422);
  if(media.take) {
    const timeline=await studyTake(media.take,media.aspect);
    if(!timeline) throw badSource();
    director.segments=timeline.segments;
    thumbs=timeline.thumbs;
    notes.splice(0,4,say("Opening action","حركة الافتتاح"),say("A closer look","تفصيل عن قرب"),
      say("Reveal","الكشف"),say("Full view","اللقطة الكاملة"));
  } else if(media.photos.length) {
    const picks=await studyPhotos(media.photos,media.artwork);
    if(!picks) throw badSource();
    plan.focus=picks.focus;
    if(!context.verifiedTitle && !product && plan.effect==="pulse" && !service && !place){
      director.idea=picks.texture>16 ? say("Texture to silhouette","من الملمس إلى الشكل الكامل")
        : picks.warmth>14 ? say("Warm light and a gradual reveal","إضاءة دافئة وكشف تدريجي")
        : say("Light, contours and the original","الضوء والخطوط والصورة الأصلية");
      plan.actions[0]=picks.texture>16?"Follow tactile detail in raking light":
        "Trace the silhouette under "+(picks.warmth>14?"warm":"neutral")+" side lighting";
    }
    if(s.tier==="basic" || s.lockProduct){
      director.photos=picks.photos;
      thumbs=picks.thumbs;
      picks.photos.forEach((n,i)=>{notes[i]+=" · "+say("Photo ","صورة ")+(n+1);});
    } else thumbs=["","","",picks.thumbs[3]];
  }
  // User-selected shots and copy always outrank automatic choices.
  if(s.separateOpening) notes[0]=say("Independent opening","افتتاحية مستقلة");
  s.clips.forEach((_,i)=>{
    const idx=i+(s.separateOpening?1:s.clipStart);
    notes[idx]=say("Selected footage","المقطع المختار");
    thumbs[idx]="";
  });
  plan.sceneNotes=notes;
  const fractions=s.duration>=15?[.16,.42,.73]:s.offer?[.18,.39,.65]:
    plan.style==="luxury"?[.24,.51,.74]:service||place?[.18,.46,.72]:
    plan.effect==="sizzle"?[.2,.43,.7]:[.21,.45,.71];
  plan.cuts=[0,...fractions.map(f=>Math.round(s.duration*f*30)/30),s.duration];
  if(!media.artwork){
    if(burger && !s.hook) plan.titles[0]=s.soundtrack?say("Hear that sizzle?","سامع هالصوت؟"):say("Hungry?","جعت؟");
    if(!s.detailTitle && !s.offer && burger) plan.titles[1]=say("Layer by layer","طبقة فوق طبقة");
    if(!s.detailTitle && !s.offer && service) plan.titles[1]=say("One step closer","خطوة أقرب");
    if(!s.offer && product) plan.titles[2]=product;
    if(!s.cta) plan.titles[3]=plan.effect==="sizzle" || plan.effect==="pour"
      ? say("Order now","اطلبه هسّا") : say("Discover more","اكتشف المزيد");
    if(!s.hook && !s.detailTitle && context.previous%2 && !s.offer && !burger && !place && !service) {
      plan.titles[0]=say("What catches your eye?","شو لفت نظرك؟");
    }
  }
  const used=new Set<string>();
  plan.titles=plan.titles.map(t=>t.trim());
  for(const i of [3,2,0,1]){
    const key=normalized(plan.titles[i]);
    if(used.has(key)) plan.titles[i]="";
    if(key) used.add(key);
  }
  const defaultLine=[plan.titles[0],product||plan.titles[1], !s.cta && !media.artwork ? plan.titles[3] : ""]
    .filter(Boolean).join(" ").trim();
  if(s.autoNarrate && !s.voiceover){
    // No unverified claims, phone numbers, catalog descriptions, or prior prices in narration.
    s.voiceover=(defaultLine && defaultLine.length<=95 && !/https?:|@|\d{6}/i.test(defaultLine))
      ? defaultLine : say("Take a closer look.","خلّينا نشوف التفاصيل عن قرب.");
  }
  if (!s.usd) {
    plan.craft = {
      camera: media.take ? say("Original camera motion, trimmed for action.","حركة التصوير الأصلية مع اختيار لحظات الحركة.") :
        say("Follow the focal point and end on the whole photo.","تتبّع مركز الاهتمام ثم عرض الصورة كاملة."),
      lighting: say("Preserve the original light and colors.","الحفاظ على إضاءة المصدر وألوانه."),
      transition: media.take ? say("Cut on movement.","انتقالات مع الحركة.") :
        say("Timed reveals between details and the full view.","كشف تدريجي بين التفاصيل والمشهد الكامل."),
      continuity: say("Use only the selected originals.","استخدام المواد الأصلية المختارة فقط."),
      soundCue: "",
    };
  }
  director.narration=s.voiceover;
  plan.director=director;
  return thumbs;
}
