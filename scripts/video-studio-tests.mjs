import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import ffmpeg from "ffmpeg-static";
import { videoSpec, videoInput } from "../src/lib/media/video-options.ts";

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
    terms = { spec, key };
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
    Response.json({ id: await enqueueVideo(cid, spec, key) });
  await assert.rejects(
    paidRequest(cid, { ...terms, key: randomUUID() }, spec.usd, approval, send),
    { status: 409 },
  );
  const submit = () => paidRequest(cid, terms, spec.usd, approval, send);
  const result = await submit();
  await assert.rejects(submit(), { status: 409 });
  return (await result.json()).id;
}
test("approved mock video survives client exit, settles once and respects allowance and global ceiling", async () => {
  process.env.ADPILOT_VIDEO_FAL_KEY = "fixture:only";
  process.env.ADPILOT_VIDEO_ENABLED = "1";
  await assert.rejects(buy(pro), { status: 402 });
  const id = await buy(eco);
  assert.equal((await budget(cid)).heldUsd, 0.21);
  await runVideoWorker();
  await runVideoWorker();
  assert.equal(calls, 1);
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

test("finished ads use the original pixels, never the model's invented logos or a second brand strip", async () => {
  const sharp = (await import("sharp")).default;
  const product = await sharp({create: {width: 720, height: 900, channels: 3, background: "#1565ac"}})
    .png().toBuffer();
  const s = { ...eco, headline: "", offer: "", cta: "" };
  await assert.rejects(renderStudio(s, clip, "AdPilot", null, null, true), /Original product/);
  const file = await renderStudio(s, clip, "AdPilot", product, product, true);
  const out = path.join(dir, "protected.mp4");
  await writeFile(out, file);
  // The provider fixture contains a completely different product and lettering.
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
