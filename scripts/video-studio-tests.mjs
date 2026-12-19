import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import ffmpeg from "ffmpeg-static";
import { videoSpec, videoInput, requestedVideoSpec, tiers } from "../src/lib/media/video-options.ts";

const root = process.cwd(),
  dir = await mkdtemp(path.join(tmpdir(), "adpilot-video-test-"));
process.env.NODE_ENV = "test";
for (const k of [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "FAL_KEY",
  "OPENAI_API_KEY",
  "ADPILOT_VIDEO_ENABLED",
  "ADPILOT_VIDEO_FAL_KEY",
  "ADPILOT_LOCAL_TEST_MODE",
])
  delete process.env[k];
process.env.ADPILOT_PGLITE_DIR = path.join(dir, "db");
for (const link of ["migrations", "assets"])
  await symlink(path.join(root, link), path.join(dir, link));
process.chdir(dir);
test.after(async () => {
  process.chdir(root);
  await rm(dir, { recursive: true, force: true });
});
registerHooks({
  resolve(id, ctx, next) {
    if (id === "server-only")
      return {
        shortCircuit: true,
        url: "data:text/javascript,export default {}",
      };
    if (id === "@fal-ai/client")
      return {
        shortCircuit: true,
        url:
          "data:text/javascript," +
          encodeURIComponent(
            "export const fal={}; export function createFalClient(){return {queue:globalThis.mockQueue}}",
          ),
      };
    if (
      id.startsWith(".") &&
      !/\.[cm]?[jt]s$/.test(id) &&
      ctx.parentURL?.includes("/src/lib/")
    )
      return next(id + ".ts", ctx);
    return next(id, ctx);
  },
});
const { sql } = await import("../src/lib/db.ts");
const { budget, paidRequest } = await import("../src/lib/media/spending.ts");
const { studioState, sourceKeys, enqueueVideo, videoKey } = await import(
  "../src/lib/media/video-studio.ts"
);
const { prepareVideoDirection } = await import("../src/lib/media/video-direction.ts");
const { runVideoWorker } = await import("../src/lib/media/video-worker.ts");
const { renderStudio } = await import("../src/lib/media/studio-render.ts");
const cid = randomUUID(),
  biz = randomUUID(),
  ref = randomUUID();
const base = {
  businessId: biz,
  headline: "عطر الورد",
  offer: "199 AED",
  cta: "اطلب الآن",
  prompt: "red perfume",
  duration: 5,
  resolution: "720p",
  aspect: "9:16",
  audio: false,
  tier: "basic",
  references: [ref],
};
const eco = videoSpec({ ...base, tier: "economy" });
const pro = videoSpec({ ...base, tier: "professional", resolution: "1080p" });
const premium = videoSpec({
  ...base,
  tier: "premium",
  duration: 8,
  references: [ref, randomUUID()],
});
let calls = 0,
  sentPrompt,
  clip,
  ambiguous = false;
globalThis.mockQueue = {
  status: async () => ({ status: "COMPLETED" }),
  result: async () => ({
    data: { video: { url: "https://fal.media/test.mp4" } },
  }),
};
test.before(async () => {
  await sql(
    "insert into customers(id,email,password_hash,name) values($1,'video@local.test','test','Video')",
    [cid],
  );
  await sql(
    "insert into businesses(id,customer_id,name) values($1,$2,'عطور')",
    [biz, cid],
  );
  const png = await readFile(
    path.join(root, "benchmarks/creative/operator/perfume-bottle.png"),
  );
  await sql(
    "insert into media_objects(storage_key,mime_type,byte_size,bytes) values('ref','image/png',$1,$2)",
    [png.length, png],
  );
  await sql(
    "insert into business_assets(id,customer_id,business_id,kind,original_name,mime_type,byte_size,storage_key) values($1,$2,$3,'product_photo','perfume.png','image/png',$4,'ref')",
    [ref, cid, biz, png.length],
  );
  globalThis.fetch = async (url, init) => {
    if (url === "https://fal.media/test.mp4") return new Response(clip);
    assert.equal(url, "https://queue.fal.run/" + eco.model);
    assert.equal(init.method, "POST");
    calls++;
    sentPrompt = JSON.parse(init.body).prompt;
    assert.match(JSON.parse(init.body).image_url, /^data:image\/jpeg;base64,/);
    if (ambiguous) throw Error("Lost response");
    return Response.json({ request_id: "mock_request_1" });
  };
});
test("server owns tier, price, aspect, reference fields and audio", () => {
  assert.equal(videoKey(), "");
  assert.equal(
    videoSpec({ ...pro, references: [] }).model,
    "fal-ai/kling-video/v2.6/pro/text-to-video",
  );
  assert.equal(videoSpec(base).usd, 0);
  assert.equal(eco.usd, 0.21);
  assert.equal(videoSpec({ ...eco, duration: 10, usd: 0 }).usd, 0.42);
  assert.equal(pro.usd, 0.35);
  assert.equal(videoSpec({ ...pro, audio: true, duration: 10 }).usd, 1.4);
  assert.equal(premium.usd, 0.8);
  assert.equal(videoSpec({ ...premium, audio: true }).usd, 1.2);
  assert.equal(videoInput(eco, ["image"]).image_url, "image");
  assert.equal(videoInput(pro, ["image"]).start_image_url, "image");
  assert.equal(videoInput(pro, ["image"]).generate_audio, false);
  assert.equal(
    videoInput(videoSpec({ ...pro, references: [] }), []).aspect_ratio,
    "9:16",
  );
  assert.equal(videoInput(premium, ["a", "b"]).image_urls.length, 2);
  for (const spec of [
    { ...base, references: [] },
    { ...eco, audio: true },
    { ...pro, duration: 8 },
    { ...premium, aspect: "1:1" },
    { ...premium, resolution: "4k" },
    { ...eco, references: ["https://other/file"] },
  ])
    assert.throws(() => videoSpec(spec));
});
test("Premium text-only quotes include sound and send no image fields or automatic fixes", () => {
  const prompt = 'A barista taps her phone. Arabic voiceover: "حوّل فكرتك إلى إعلان"';
  const spec = videoSpec({ ...premium, prompt, references: [], audio: true,
    resolution: "1080p", model: "untrusted", usd: 0, image_urls: ["untrusted"] });
  assert.equal(spec.model, "fal-ai/veo3.1/fast");
  assert.equal(spec.usd, 1.2);
  assert.equal(videoSpec({...spec, audio:false}).usd, 0.8);
  const body = videoInput(spec, []);
  assert.ok(body.prompt.includes(prompt));
  assert.deepEqual(body, {prompt:body.prompt, aspect_ratio:"9:16", resolution:"1080p",
    duration:"8s", generate_audio:true, auto_fix:false});
  assert.throws(() => videoInput(spec, ["unexpected"]));
  assert.throws(() => videoSpec({...spec, prompt:"   "}), /Describe the scene/);
  assert.equal(premium.model, "fal-ai/veo3.1/fast/reference-to-video");
  assert.deepEqual(videoInput(premium, ["a","b"]).image_urls, ["a","b"]);
});

test("paid video requests default to text, never inherit a creative, and require explicit image mode", () => {
  for (const original of [eco, pro, premium]) {
    const request = { ...original, references: undefined, source: ref, image_url: ref };
    const spec = requestedVideoSpec(request);
    assert.equal(tiers[spec.tier].min, 0);
    assert.deepEqual(spec.references, []);
    const input = videoInput(spec, []);
    assert.ok(input.prompt.includes(original.prompt));
    assert.equal(input.aspect_ratio, spec.aspect);
    assert.deepEqual(Object.keys(input).filter(k => k.includes("image")), []);
    assert.throws(() => videoInput(spec, ["stale"]));
    assert.throws(() => requestedVideoSpec({ ...request, prompt: "  " }));
    assert.throws(() => requestedVideoSpec(original));
    assert.throws(() => requestedVideoSpec({ ...original, inputMode: "text" }));
    assert.throws(() => requestedVideoSpec({ ...request, inputMode: "images" }));
    assert.deepEqual(requestedVideoSpec({ ...original, inputMode: "images" }), original);
  }
  assert.throws(() => requestedVideoSpec({ ...base, references: [] }));
});

test("Economy uses the official Kling 2.5 Pro text price and Standard image price", () => {
  for (const aspect of tiers.economy.aspects) {
    for (const duration of tiers.economy.durations) {
      const text = requestedVideoSpec({ ...eco, inputMode: "text", references: [], duration, aspect, usd: 0 });
      assert.equal(text.model, "fal-ai/kling-video/v2.5-turbo/pro/text-to-video");
      assert.equal(text.usd, duration === 5 ? 0.35 : 0.7);
      const input = videoInput(text, []);
      assert.equal(input.aspect_ratio, aspect);
      assert.equal(input.duration, String(duration));
      assert.ok(!("generate_audio" in input));
      const image = requestedVideoSpec({ ...eco, inputMode: "images", duration, aspect });
      assert.equal(image.model, "fal-ai/kling-video/v2.5-turbo/standard/image-to-video");
      assert.equal(image.usd, duration === 5 ? 0.21 : 0.42);
    }
  }
});

test("Basic animates a real product with Arabic copy, saved privately without a charge", async () => {
  await assert.rejects(enqueueVideo(cid, eco, randomUUID()), { status: 503 });
  await assert.rejects(sourceKeys(randomUUID(), eco), { status: 404 });
  const key = randomUUID(),
    spec = videoSpec(base);
  await enqueueVideo(cid, spec, key);
  await assert.rejects(enqueueVideo(cid, spec, key), { status: 409 });
  await runVideoWorker();
  const { jobs } = await studioState(cid, false);
  assert.equal(jobs[0].status, "ready");
  const [row] = await sql(
    "select m.bytes from campaign_creatives a join media_objects m using(storage_key) where a.id=$1 and a.customer_id=$2",
    [jobs[0].creativeId, cid],
  );
  clip = Buffer.from(row.bytes);
  assert.equal(clip.toString("ascii", 4, 8), "ftyp");
  assert.equal(calls, 0);
  assert.equal((await budget(cid)).availableUsd, 0.25);
  assert.equal((await studioState(randomUUID(), false)).jobs.length, 0);
  assert.equal((await sql("select id from instagram_publications")).length, 0);
});
async function buy(spec) {
  const key = randomUUID(),
    direction = await prepareVideoDirection(cid, spec),
    terms = { spec, key, direction };
  const offer = await (
    await paidRequest(cid, terms, spec.usd, { quoteOnly: true }, () =>
      assert.fail(),
    )
  ).json();
  const approval = {
    quoteId: offer.quoteId,
    maximumCost: offer.maximumCost,
    authorizePaid: true,
  };
  const send = async () =>
    Response.json({ id: await enqueueVideo(cid, spec, key, direction) });
  await assert.rejects(paidRequest(cid, {...terms, direction:"changed"}, spec.usd, approval, send), {status:409});
  await assert.rejects(
    paidRequest(cid, { ...terms, key: randomUUID() }, spec.usd, approval, send),
    { status: 409 },
  );
  const submit = () => paidRequest(cid, terms, spec.usd, approval, send);
  const result = await submit();
  await assert.rejects(submit(), { status: 409 });
  return (await result.json()).id;
}
test("only linked product evidence, brand and relevant confirmed history enter paid directions", async () => {
  const campaign = randomUUID(), product = randomUUID(), other = randomUUID(), creative = randomUUID();
  await sql("update businesses set category='Fragrance',brand_personality='Warm',target_customers='collectors', brand_colors=$2 where id=$1",
    [biz, JSON.stringify({primary:"#af0177"})]);
  await sql("insert into businesses(id,customer_id,name) values($1,$2,'Other')",[other,cid]);
  await sql(`insert into business_products(id,business_id,name,description,product_photo_asset_id,verified_facts)
    values($1,$2,'Rose Mist','Pink glass',$3,$4),($5,$2,'Unrelated','Other item',null,'[]'),
    ($6,$7,'Rose Mist','Wrong store',null,'[]')`,
    [product,biz,ref,JSON.stringify(["غطاء ذهبي","contact@example.test","AED 199","0501234567"]),randomUUID(),randomUUID(),other]);
  await sql(`insert into campaigns(id,customer_id,business_id,status,product_name,objective,original_prompt,offer,marketing_plan)
    values($1,$2,$3,'confirmed','Rose Mist','Show texture','Private transcript','Old offer',$4)`,
    [campaign,cid,biz,JSON.stringify({creativeBrief:{verification:"catalog_context", productIds:[product]}})]);
  await sql(`insert into business_memory(id,customer_id,business_id,source_campaign_id,kind,label,value)
    values($1,$2,$3,$4,'preference','Chosen concept','Garden at dusk')`,[randomUUID(),cid,biz,campaign]);
  await sql(`insert into campaign_creatives(id,customer_id,campaign_id,kind,provider,prompt,mime_type,byte_size,storage_key,original_name,note)
    values($1,$2,$3,'image','customer-photo','Private transcript','image/png',123,'ref','ad.png','')`,[creative,cid,campaign]);
  for (const spec of [eco,pro,{...premium,references:[creative],prompt:""},{...pro,references:[],prompt:"أظهر Rose Mist على الطاولة"}]) {
    const text = await prepareVideoDirection(cid,spec);
    for (const fact of ["Rose Mist","غطاء ذهبي","Warm","#af0177","collectors","Show texture","Avoid repeating: Garden at dusk"]) {
      assert.ok(text.includes(fact), fact);
    }
    assert.doesNotMatch(text,/contact@|0501234567|199|Private transcript|Old offer|Wrong store|Unrelated/);
    assert.equal(text,await prepareVideoDirection(cid,spec));
  }
  const clothing = await prepareVideoDirection(cid,{...pro,references:[],prompt:"هودي أسود"});
  assert.match(clothing,/fabric folding/);
  const app = await prepareVideoDirection(cid,{...pro,references:[],prompt:"AdPilot app"});
  assert.match(app,/selection triggers a preview/);
  const unlinked = await prepareVideoDirection(cid,{...pro,references:[],prompt:"blue shoes"});
  assert.doesNotMatch(unlinked,/Rose Mist|Garden at dusk|Unrelated|Show texture/);
  const long = await prepareVideoDirection(cid,{...premium,prompt:"x".repeat(900),audio:true});
  assert.ok(long.length<=2000 && long.includes("x".repeat(900)) && long.includes("Rose Mist"));
  await assert.rejects(prepareVideoDirection(randomUUID(),eco),{status:404});
  assert.equal(await prepareVideoDirection(cid,videoSpec(base)),undefined);
  assert.equal(videoSpec({...eco,direction:"forged"}).direction,undefined);
  assert.equal(calls,0);
});

test("approved mock video survives client exit, settles once and respects allowance and global ceiling", async () => {
  process.env.ADPILOT_VIDEO_FAL_KEY = "fixture:only";
  process.env.ADPILOT_VIDEO_ENABLED = "1";
  await assert.rejects(buy(pro), { status: 402 });
  const approved = await prepareVideoDirection(cid,eco);
  const id = await buy(eco);
  await sql("update businesses set brand_personality='Changed after approval' where id=$1",[biz]);
  assert.equal((await budget(cid)).heldUsd, 0.21);
  await runVideoWorker();
  await runVideoWorker();
  assert.equal(calls, 1);
  assert.equal(sentPrompt,approved);
  assert.match(sentPrompt,/Rose Mist/);
  await sql("update businesses set brand_personality='Warm' where id=$1",[biz]);
  assert.notEqual(await prepareVideoDirection(cid,eco),approved);
  assert.equal(
    (await sql("select status from video_studio_jobs where id=$1", [id]))[0]
      .status,
    "ready",
  );
  assert.equal((await budget(cid)).availableUsd, 0.04);
  await sql("update customers set media_allowance=20 where id=$1", [cid]);
  await sql("update media_spending_policy set ceiling=.25");
  await assert.rejects(buy(eco), { status: 402 });
  await sql("update media_spending_policy set ceiling=10");
});
test("lost provider response never causes a second submission or releases a possible charge", async () => {
  ambiguous = true;
  const id = await buy(eco);
  await runVideoWorker();
  await runVideoWorker();
  assert.equal(calls, 2);
  assert.equal(
    (await sql("select status from video_studio_jobs where id=$1", [id]))[0]
      .status,
    "uncertain",
  );
  assert.equal((await budget(cid)).heldUsd, 0.21);
});
test("audio survives finishing and duration is not trimmed to five seconds", async () => {
  const src = path.join(dir, "audio.mp4");
  const generated = spawnSync(ffmpeg, [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=blue:s=320x180:d=8",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=8",
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    src,
  ]);
  assert.equal(generated.status, 0);
  const mp4 = await renderStudio(
    { ...premium, aspect: "16:9", audio: true },
    await readFile(src),
    "Brand",
    null,
    await readFile(path.join(root, "benchmarks/creative/operator/perfume-bottle.png")),
    false,
  );
  const out = path.join(dir, "final.mp4");
  await writeFile(out, mp4);
  const info = spawnSync(ffmpeg, ["-i", out], { encoding: "utf8" }).stderr;
  assert.match(info, /Audio: aac/);
  assert.match(info, /1280x720/);
  assert.match(info, /Duration: 00:00:08/);
});

test("paid directions use every reference, respect the brief and direct action even with no text", () => {
  const brief = "ينقر المستخدم على الصورة ثم تظهر النتيجة · show the headphones rotating";
  for (const spec of [eco, pro, premium, {...pro, references: []}]) {
    const images = spec.references.map((_,i) => "ref" + i);
    const { prompt } = videoInput({...spec, prompt: brief}, images);
    assert.ok(prompt.includes(brief));
    assert.doesNotMatch(prompt, /around the still product|keep the exact source crop|never reveal unseen surfaces/i);
    assert.match(prompt, /action must read even with a locked camera/);
    assert.ok(prompt.includes(spec.duration + "s:"));
    assert.ok(!prompt.includes(spec.offer));
  }
  for (const count of [1,2,3]) {
    const spec = videoSpec({...premium, audio:true, prompt:"", references:Array.from({length:count},()=>randomUUID())});
    const images = spec.references.map((_,i) => "ref" + i);
    const input = videoInput(spec, images);
    assert.deepEqual(input.image_urls, images);
    // The fixture still has an Arabic perfume headline even with an empty prompt.
    assert.match(input.prompt, /catch the mist/);
    const photosOnly = videoInput({...spec, headline:""}, images);
    assert.match(photosOnly.prompt, /interaction from input to result/);
    assert.doesNotMatch(photosOnly.prompt, /mist|sprayer/);
    assert.match(input.prompt, /2–6s:.*6–8s:/);
    assert.match(input.prompt, /Synchronize sound/);
    if (count > 1) assert.ok(input.prompt.includes("Use all " + count + " images"));
    assert.ok(videoInput({...spec, prompt:"x".repeat(900)}, images).prompt.length <= 2000);
  }
});

test("paid footage preserves a moving subject instead of covering it with a reference or a duplicate logo", async () => {
  const sharp = (await import("sharp")).default;
  const still = await sharp({create:{width:320,height:180,channels:3,background:"red"}}).png().toBuffer();
  const raw = path.join(dir,"moving.mp4");
  const motion = spawnSync(ffmpeg, ["-v","error","-f","lavfi","-i","color=black:s=320x180:r=24:d=8",
    "-f","lavfi","-i","color=white:s=32x32:r=24:d=8","-filter_complex","[0:v][1:v]overlay=x=32*t:y=74",
    "-c:v","libx264","-pix_fmt","yuv420p",raw]);
  assert.equal(motion.status,0, String(motion.stderr));
  const footage = await readFile(raw);
  for (const tier of [eco,pro,premium]) {
    const spec = {...tier,aspect:"16:9",headline:"",offer:"",cta:""};
    await assert.rejects(renderStudio(spec,null,"Brand",still,still,true), /Missing footage/);
    const out = path.join(dir, spec.tier + "-motion.mp4");
    await writeFile(out,await renderStudio(spec,footage,"Brand",still,still,true));
    for (const time of [1,4]) {
      const frame = spawnSync(ffmpeg, ["-v","error","-ss",String(time),"-i",out,"-frames:v","1",
        "-vf","scale=320:180","-pix_fmt","gray","-f","rawvideo","-"]);
      assert.equal(frame.status,0);
      const at = (x,y) => frame.stdout[320*y+x];
      assert.ok(at(16+32*time,90)>225, "moving subject missing");
      assert.ok(at(16+32*(5-time),90)<20, "motion frozen or image replaced");
      assert.ok(frame.stdout.subarray(0, 320*20).every(x=>x<20), "duplicate logo or brand strip");
    }
  }
});

test("Basic keeps the original artwork and skips a second brand strip", async () => {
  const sharp = (await import("sharp")).default;
  const product = await sharp({create: {width: 720, height: 900, channels: 3, background: "#1565ac"}})
    .png().toBuffer();
  const s = videoSpec({ ...base, headline: "", offer: "", cta: "" });
  await assert.rejects(renderStudio(s, clip, "AdPilot", null, null, true), /Original product/);
  const file = await renderStudio(s, clip, "AdPilot", product, product, true);
  const out = path.join(dir, "protected.mp4");
  await writeFile(out, file);
  // Even stray footage must not replace the original in Basic.
  // Check centre + edges across the shot, and a header area that must stay clean.
  for (const time of ["0", "2.5", "4.9"]) {
    const frame = spawnSync(ffmpeg, ["-v", "error", "-ss", time, "-i", out, "-frames:v",
      "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { maxBuffer: 4_000_000 });
    assert.equal(frame.status, 0);
    assert.equal(frame.stdout.length, 720 * 1280 * 3);
    const rgb = (x,y) => frame.stdout.subarray((720*y+x)*3,(720*y+x)*3+3);
    for (const y of [250, 640, 1020]) for (const x of [52, 360, 665]) {
      assert.ok(rgb(x,y).every((c,i)=>Math.abs(c-[21,101,172][i])<10));
    }
    for (let y = 10; y < 80; y += 4) for (let x = 12; x < 400; x += 4) {
      assert.ok(Math.abs(rgb(x,y)[0] - rgb(x+4,y)[0]) < 12, "Unexpected overlaid lettering");
    }
  }
  const campaign = randomUUID(), id = randomUUID();
  await sql("insert into campaigns(id,customer_id,business_id,status,original_prompt) values($1,$2,$3,'confirmed','test')", [campaign,cid,biz]);
  await sql(`insert into campaign_creatives(id,customer_id,campaign_id,kind,provider,prompt,mime_type,byte_size,storage_key,original_name,note)
    values($1,$2,$3,'image','customer-photo','test','image/png',123,'ref','ad.png','')`, [id,cid,campaign]);
  assert.equal((await sourceKeys(cid,{...s,references:[id]})).precomposed,true);
  assert.equal((await sourceKeys(cid,s)).precomposed,false);
  assert.equal((await sourceKeys(cid,{...premium,references:[ref,id]})).precomposed,true);
  await assert.rejects(sourceKeys(randomUUID(),{...s,references:[id]}), {status:404});
});

test("Safari's initial two-byte probe, HEAD and expired range validators", async () => {
  const { videoResponse } = await import(path.join(root,"src/lib/media/video-response.ts"));
  const bytes = Buffer.from("0123456789");
  const response = (method, headers) => videoResponse(new Request("http://localhost/video", { method, headers }), bytes, "inline");
  const probe = response("GET", {range:"bytes=0-1"});
  assert.equal(probe.status,206);
  assert.equal(probe.headers.get("content-length"),"2");
  assert.equal(probe.headers.get("content-range"),"bytes 0-1/10");
  assert.equal(await probe.text(),"01");
  const head = response("HEAD", {});
  assert.equal(head.headers.get("content-length"),"10");
  assert.equal(await head.text(),"");
  const fresh = response("GET", {range:"bytes=2-", "if-range":'"old"'});
  assert.equal(fresh.status,200);
  assert.equal(await fresh.text(),"0123456789");
});
