import "server-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import ffmpeg from "ffmpeg-static";
import { frameStats } from "../creative/visual-check";

const side = 96, bytes = side * side * 3;
type Frame = { index:number; data:Buffer; edge:number; motion:number; x:number; y:number; clear:boolean };
export type Segment = { first:number; end:number; framing:"full"|"detail"|"hero"; lower:boolean; x:number; y:number };
export type DirectorPlan = {
  idea:string;
  sound:string;
  narration:string;
  photos?:number[];
  segments?:Segment[];
};
function difference(a:Buffer,b:Buffer) {
  let sum=0;
  for(let k=0;k<bytes;k+=5) sum+=Math.abs(a[k]-b[k]);
  return sum*5/bytes;
}
function measure(data:Buffer,index:number,previous?:Buffer):Frame {
  const stats=frameStats(data,side);
  let ex=0,ey=0,total=0;
  for(let y=9;y<87;y++) for(let x=9;x<87;x++){
    const k=(y*side+x)*3+1;
    const edge=Math.abs(data[k]-data[k-3])+Math.abs(data[k]-data[k-side*3]);
    if(edge<14) continue;
    ex+=edge*x; ey+=edge*y; total+=edge;
  }
  const focus=(v:number)=>total?Math.max(.25,Math.min(.75,Math.round(100*v/total/side)/100)):.5;
  return {index,data,edge:total/6000,motion:previous?difference(data,previous):0,
    x:focus(ex),y:focus(ey),clear:stats.contrast>5 && (stats.detail>.001 || stats.contrast>20)};
}
async function thumbnail(data:Buffer,aspect:string) {
  return (await sharp(data,{raw:{width:side,height:side,channels:3}}).resize(aspect==="9:16"?54:96,aspect==="16:9"?54:96,{fit:"fill"}).jpeg({quality:77}).toBuffer()).toString("base64");
}
export async function studyPhotos(photos:Buffer[],artwork:boolean) {
  const frames:Frame[]=[];
  for(const [index,photo] of photos.entries()){
    const pixels=await sharp(photo,{limitInputPixels:40000000}).rotate().resize(side,side,{fit:"fill"})
      .flatten({background:"#171411"}).toColourspace("srgb").raw().toBuffer();
    const f=measure(pixels,index);
    if(f.clear && !frames.some(other=>difference(other.data,pixels)<3)) frames.push(f);
  }
  if(!frames.length) return;
  // The first photo anchors product identity. Only supplementary angles can
  // be skipped. A finished creative is never cropped to make a macro.
  if(frames[0].index!==0) return;
  const hero=frames[0];
  const detail=[...frames].sort((a,b)=>b.edge-a.edge)[0];
  const rest=frames.filter(f=>f!==detail);
  const order=artwork ? [hero,frames[1]??hero,frames[2]??hero,hero] :
    [detail,rest[0]??hero,rest[1]??hero,hero];
  const warmth=hero.data.reduce((sum,value,i)=>sum+(i%3===0?value:i%3===2?-value:0),0)/(side*side);
  const thumbs:string[]=[];
  for (const index of new Set(order.map(f=>f.index))) {
    thumbs[index]=(await sharp(photos[index],{limitInputPixels:40000000}).rotate()
      .resize(160,160,{fit:"inside"}).jpeg({quality:78}).toBuffer()).toString("base64");
  }
  return {warmth,texture:detail.edge,photos:order.map(f=>f.index),focus:order[0].x,thumbs:order.map(f=>thumbs[f.index])};
}

// Bounded, local decode of owned, saved takes. Frames and thumbnails never
// enter a provider request or the persisted job specification.
async function samples(input:Buffer) {
  if(!ffmpeg || input.length>100*1024*1024) throw Error("Unsupported take");
  const dir=await mkdtemp(path.join(tmpdir(),"adpilot-frames-"));
  try {
    await writeFile(path.join(dir,"take.mp4"),input);
    const {stdout}=await promisify(execFile)(ffmpeg,["-nostdin","-v","error","-xerror",
      "-protocol_whitelist","file,pipe","-f","mov","-threads","1","-i","take.mp4",
      "-an","-filter_threads","1","-vf","fps=30,scale=96:96:flags=area","-frames:v","306",
      "-pix_fmt","rgb24","-f","rawvideo","pipe:1"],{cwd:dir,timeout:20000,encoding:"buffer",
      maxBuffer:bytes*310,env:{PATH:process.env.PATH,NODE_ENV:process.env.NODE_ENV}});
    const frames:Frame[]=[];
    for(let k=0;k+bytes<=stdout.length;k+=bytes)
      frames.push(measure(stdout.subarray(k,k+bytes),frames.length,frames.at(-1)?.data));
    return frames;
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}
export async function studyTake(input:Buffer,aspect="9:16") {
  const frames=await samples(input);
  const start=frames.findIndex(f=>f.clear), last=frames.findLastIndex(f=>f.clear);
  if(start<0 || last-start<24) return;
  const ranges:Array<{a:number;b:number}>=[];
  let a=start;
  for(let i=start+1;i<=last;i++){
    const motion=frames[i].motion;
    const transient=Math.max(frames[i-1].motion,frames[i+1]?.motion??0);
    if(!frames[i].clear || (motion>29 && motion>transient*1.65)){
      if(i-a>=10) ranges.push({a,b:i});
      a=frames[i].clear?i:i+1;
    }
  }
  if(last+1-a>=10) ranges.push({a,b:last+1});
  if(!ranges.length) return;
  const rank=ranges.map(r=>{
    const batch=frames.slice(r.a+1,r.b);
    const score=batch.reduce((n,f)=>n+Math.min(20,f.motion)+.3*f.edge,0)/batch.length;
    return {...r,score};
  });
  const final=rank.at(-1)!;
  const lead=rank.length>1 ? rank[0] : {a:final.a,b:final.a+Math.floor((final.b-final.a)*.27)};
  const action=rank.length>2 ? rank.slice(1,-1).sort((x,y)=>y.score-x.score)[0] :
    {a:rank.length===1?lead.b:final.a,b:final.b};
  const detail=rank.length>=4 ? rank.slice(1,-1).filter(r=>r!==action).sort((x,y)=>y.score-x.score)[0] : undefined;
  const count=final.b-final.a;
  const restStart=final.b-Math.max(2,Math.floor(count*.22));
  const stable=frames.slice(restStart,final.b).filter(f=>f.clear);
  function density(frame:Frame,top:number) {
    let edges=0;
    for(let y=top;y<top+14;y++) for(let x=10;x<86;x++){
      const k=(y*side+x)*3+1;
      edges+=Math.abs(frame.data[k]-frame.data[k-3])+Math.abs(frame.data[k]-frame.data[k-side*3]);
    }
    return edges/1064;
  }
  const hero=stable.reduce((best,f)=>f.edge-f.motion*.6-density(f,10)>=best.edge-best.motion*.6-density(best,10)?f:best,frames[final.b-1]);
  const pieces:Segment[]=[];
  const thumbs:string[]=[];
  async function shot(first:number,end:number,framing:Segment["framing"],rep?:Frame){
    const frame=rep??frames[Math.floor((first+end-1)*.5)];
    // Check both title-safe bands throughout the scene, including transient
    // obstructions when objects move across the top or bottom of the frame.
    const batch=frames.slice(first,end);
    const score=(top:number)=>{
      const values=batch.map(f=>density(f,top));
      return Math.max(...values)*.6+values.reduce((a,b)=>a+b,0)*.4/values.length;
    };
    const lower=framing==="detail" || (framing!=="hero" && score(10)>score(73));
    pieces.push({first,end:Math.max(first+1,end),framing,lower,x:frame.x,y:frame.y});
    thumbs.push(await thumbnail(frame.data,aspect));
  }
  await shot(lead.a,lead.b,"full");
  if(detail) await shot(detail.a,detail.b,"full");
  else await shot(hero.index,hero.index+1,"detail",hero);
  const split=action.b===final.b && (count>82 || rank.length===1) ? restStart : action.b;
  await shot(action.a,split,"full");
  if(split!==action.b || action.b!==final.b) await shot(split===action.b?final.a:split,final.b,"full");
  else await shot(final.b-1,final.b,"hero");
  return {segments:pieces,thumbs};
}

// All filter parameters below are measured by the server. Keep the complete
// last shot in frame and use source motion before reaching for a detail crop.
export function montageFilter(parts:Segment[],cuts:number[],w:number,h:number,color:string) {
  const labels=parts.map((_,i)=>"[src"+i+"]").join("");
  const graph=["[0:v]fps=30,split=4"+labels];
  parts.forEach(({first,end,framing,x,y},i)=>{
    const n=Math.round(30*(cuts[i+1]-cuts[i]));
    const count=end-first;
    const fit="scale="+w+":"+h+":force_original_aspect_ratio=decrease,pad="+w+":"+h+":(ow-iw)/2:(oh-ih)/2:color=0x"+color.slice(1)+",setsar=1";
    const camera=framing==="detail" ?
      fit+",zoompan=z='1.68+0.12*on/"+n+"':x='max(0,min(iw-iw/zoom,iw*("+x+"-.13+.26*on/"+n+")-iw/zoom/2))':y='max(0,min(ih-ih/zoom,ih*"+y+"+.12-ih/zoom/2))':d="+n+":s="+w+"x"+h+":fps=30" :
      framing==="hero" ? fit+",zoompan=z='1+.06*exp(-on/6)':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d="+n+":s="+w+"x"+h+":fps=30" :
      "setpts=N*"+n+"/("+count+"*30*TB),fps=30,"+fit;
    graph.push("[src"+i+"]trim=start_frame="+first+":end_frame="+end+",setpts=PTS-STARTPTS,"+
      camera+",setsar=1,tpad=stop_mode=clone:stop="+n+",trim=end_frame="+n+",setpts=N/(30*TB)[part"+i+"]");
  });
  graph.push("[part0][part1][part2][part3]concat=n=4:v=1:a=0,fps=30[v0]");
  return graph;
}
