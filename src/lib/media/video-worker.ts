import "server-only";
import { runDirector } from "./director-jobs";
import { randomUUID } from "node:crypto";
import { createFalClient } from "@fal-ai/client";
import sharp from "sharp";
import { sql, transaction } from "../db";
import { readUpload, saveGenerated } from "../storage";
import { submitFalOnce, definitelyRejected } from "./fal-submit";
import { mediaUrls } from "./fal-service";
import { sniff } from "./sniff";
import { loadBrandMedia } from "./brand-assets";
import type { ShotPlan } from "./shot-plan";
import { inspectEdit } from "./studio-quality";
import { renderStudio } from "./studio-render";
import {
  dimensions,
  videoInput,
  videoSpec,
  type VideoSpec,
} from "./video-options";
import { budget, lockPolicy, reservationCovered } from "./spending";
import { sourceKeys, videoKey } from "./video-studio";

type Claim = {
  id: string;
  customer_id: string;
  spec: VideoSpec & {
    adContact?: import("../ad-contact").AdContact;
    direction?: string;
    plan?: ShotPlan;
    openingId?: string;
    role?: string;
  };
  lease: string;
  previous: string;
  request_id: string | null;
  attempts: number;
  raw_key: string | null;
};
async function claim() {
  // An expired submission is never re-sent, even if no provider ID reached the database.
  const [job] = await sql<Claim>(
    `with candidate as (
    select id,status from video_studio_jobs where status in ('queued','polling','rendering','submitting')
    and next_run<=now() and not exists (
      select 1 from video_studio_jobs intro where intro.id=(video_studio_jobs.spec->>'openingId')::uuid
      and intro.customer_id=video_studio_jobs.customer_id and intro.status in ('queued','submitting','rendering','polling')
    ) order by next_run limit 1 for update skip locked
  ) update video_studio_jobs j set lease=$1,next_run=now()+interval '6 minutes',
    status=case when c.status='queued' and j.generation_id is not null then 'submitting'
                when c.status='queued' then 'rendering' else c.status end
    from candidate c where j.id=c.id returning j.*,c.status as previous,
    (select request_id from fal_generations f where f.id=j.generation_id) request_id`,
    [randomUUID()],
  );
  return job;
}
async function fail(j: Claim, uncertain = false, blockedByOpening = false) {
  await transaction(async (q) => {
    const rows = await q(
      "update video_studio_jobs set status=$3,lease=null where id=$1 and lease=$2 returning id",
      [j.id, j.lease, uncertain || blockedByOpening ? "uncertain" : "failed"],
    );
    if (rows.length)
      await q(
        `update fal_generations set status='failed',cost_usd=case when $2 then cost_usd else 0 end,
      settings=settings || jsonb_build_object('chargeUncertain',$2::boolean),updated_at=now(),
      error='Video could not be completed' where id=$1 and status in ('queued','in_progress')`,
        [j.id, uncertain],
      );
  });
}
async function defer(j: Claim, status: string, errors = 0) {
  await sql(
    `update video_studio_jobs set status=$3,lease=null,next_run=now()+interval '12 seconds',attempts=$4
    where id=$1 and lease=$2`,
    [j.id, j.lease, status, errors],
  );
}
async function save(j: Claim, s: VideoSpec, mp4: Buffer, review = "") {
  const creative = randomUUID(),
    campaign = randomUUID();
  const file = await saveGenerated({
    customerId: j.customer_id,
    buffer: mp4,
    mimeType: "video/mp4",
  });
  await transaction(async (q) => {
    if (
      !(
        await q(
          "select id from video_studio_jobs where id=$1 and lease=$2 for update",
          [j.id, j.lease],
        )
      ).length
    )
      return;
    const title = s.headline || s.prompt.slice(0, 75) || "Video";
    await q(
      `insert into campaigns(id,customer_id,business_id,status,original_prompt,product_name,offer,format_preference,generation_status,paid_video_count,marketing_plan)
      values($1,$2,$3,'confirmed',$4,$5,$6,'video','ready',$7,$8::jsonb)`,
      [
        campaign,
        j.customer_id,
        s.businessId,
        s.prompt || title,
        title,
        s.offer,
        s.separateOpening ? 2 : s.usd ? 1 : 0,
        JSON.stringify({ adContact: j.spec.adContact }),
      ],
    );
    await q(
      `insert into campaign_creatives(id,customer_id,campaign_id,kind,provider,prompt,mime_type,byte_size,storage_key,original_name,note)
      values($1,$2,$3,'video',$4,$5,'video/mp4',$6,$7,'AD-Pilot.mp4',$8)`,
      [
        creative,
        j.customer_id,
        campaign,
        s.usd ? "fal" : "customer-photo",
        s.prompt,
        mp4.length,
        file.storageKey,
        [s.headline, s.offer, s.cta].filter(Boolean).join(" · "),
      ],
    );
    await q(
      "update video_studio_jobs set status='ready',creative_id=$3,lease=null,spec=spec || jsonb_build_object('review',$4::text) where id=$1 and lease=$2",
      [j.id, j.lease, creative, review],
    );
    if (j.spec.openingId)
      await q(
        "update fal_generations set campaign_id=$2 where id=$1 and customer_id=$3",
        [j.spec.openingId, campaign, j.customer_id],
      );
    await q("update fal_generations set campaign_id=$2 where id=$1", [
      j.id,
      campaign,
    ]);
  });
}

async function work(j: Claim) {
  if ((j.spec as {format?:string}).format==="director-v1"){
    return runDirector(j as unknown as Parameters<typeof runDirector>[0])
  }
  if (j.previous === "submitting") return fail(j, true);
  const s = videoSpec(j.spec);
  if (s.model !== j.spec.model || s.usd !== j.spec.usd)
    return fail(j, !!j.request_id);
  let openingKey: string | undefined;
  if (s.separateOpening) {
    const [opening] = await sql<{ raw_key: string; status: string }>(
      `select raw_key,status from video_studio_jobs where id=$1 and customer_id=$2 and business_id=$3 and spec->>'role'='opening'`,
      [j.spec.openingId, j.customer_id, s.businessId],
    );
    if (!opening || opening.status !== "ready" || !opening.raw_key) {
      await fail(j, false, opening?.status === "uncertain");
      return;
    }
    openingKey = opening.raw_key;
  }
  const key = videoKey();
  if (s.usd && !j.raw_key && !key)
    return j.request_id ? defer(j, "polling") : fail(j);
  if (s.usd && !j.request_id) {
    let sent = false;
    try {
      const { keys } = await sourceKeys(j.customer_id, s);
      const images = [];
      for (const ref of s.lockProduct ? [] : keys) {
        const image = await sharp(await readUpload(ref), {
          limitInputPixels: 40000000,
        })
          .rotate()
          .resize({ ...dimensions(s), fit: "contain", background: "#171411" })
          .jpeg({ quality: 95 })
          .toBuffer();
        images.push("data:image/jpeg;base64," + image.toString("base64"));
      }
      const payload = videoInput(s, images, j.spec.direction);
      // Recheck any emergency stop or customer balance change while this purchase was queued.
      const allowed = await transaction(async (q) => {
        await lockPolicy(q);
        const b = await budget(j.customer_id, q);
        const [reserved] = await q<{admin_exempt:boolean}>(
          `select g.admin_exempt from fal_generations f join video_studio_jobs v on v.generation_id=f.id
          join generation_quotes g on g.id=f.quote_id and g.customer_id=f.customer_id
          where g.approved_at is not null
          and f.id=$1 and f.customer_id=$2 and f.cost_usd=$3 and f.model_id=$4
          and f.status='queued' and f.request_id is null and v.lease=$5 and v.status='submitting'`,
          [j.id, j.customer_id, s.usd, s.model, j.lease],
        );
        // Honor already-funded jobs from before the upgrade. An exempt
        // job requires the owner to still be an administrator at dispatch.
        return reserved && reservationCovered(b, reserved.admin_exempt);
      });
      if (!allowed) return fail(j);
      sent = true;
      const request = await submitFalOnce(s.model, payload, key);
      await transaction(async (q) => {
        await q(
          "update fal_generations set request_id=$2,status='in_progress',updated_at=now() where id=$1",
          [j.id, request],
        );
        await q(
          "update video_studio_jobs set status='polling',next_run=now(),lease=null where id=$1 and lease=$2",
          [j.id, j.lease],
        );
      });
      return;
    } catch (e) {
      return fail(j, sent && !definitelyRejected(e));
    }
  }
  if (j.request_id && !j.raw_key) {
    const client = createFalClient({ credentials: key });
    const args = { requestId: j.request_id, logs: false };
    const { status } = await client.queue.status(s.model, args);
    if (String(status) === "FAILED" || String(status) === "CANCELLED")
      return fail(j, true);
    if (status !== "COMPLETED") return defer(j, "polling");
    const result = await client.queue.result(s.model, args);
    const url = mediaUrls(result.data)[0];
    if (!url) throw Error("Missing media");
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(90000),
    });
    if (!res.ok || Number(res.headers.get("content-length")) > 80 * 1024 * 1024)
      throw Error("Download failed");
    if (!res.body) throw Error("Missing body");
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 80 * 1024 * 1024) {
        await reader.cancel();
        throw Error("Clip too large");
      }
      chunks.push(value);
    }
    const raw = Buffer.concat(chunks);
    if (sniff(raw) !== "video/mp4") throw Error("Invalid footage");
    const file = await saveGenerated({
      customerId: j.customer_id,
      buffer: raw,
      mimeType: "video/mp4",
    });
    await transaction(async (q) => {
      if (
        !(
          await q(
            `update video_studio_jobs set raw_key=$3,status=case when spec->>'role'='opening' then 'ready' else 'rendering' end,attempts=0,next_run=now(),lease=null
        where id=$1 and lease=$2 returning id`,
            [j.id, j.lease, file.storageKey],
          )
        ).length
      )
        return;
      await q(
        "update fal_generations set status='completed',updated_at=now() where id=$1",
        [j.id],
      );
    });
    return;
  }
  // Recheck ownership before compositing any original artwork.
  const { keys, name, precomposed, takeKeys, baseKey } = await sourceKeys(
    j.customer_id,
    s,
  );
  const reference =
    (s.tier === "basic" && !baseKey) || s.lockProduct || (s.directed && keys.length)
      ? await readUpload(keys[0])
      : null;
  const footage = baseKey ? await readUpload(baseKey) : j.raw_key ? await readUpload(j.raw_key) : null;
  const logo = precomposed
    ? null
    : (await loadBrandMedia(j.customer_id, s.businessId)).logo;
  const voice = s.recorded
    ? await readUpload(j.customer_id + "/" + j.id + ".pcm")
    : undefined;
  const plan = j.spec.plan;
  if (s.directed && !plan) throw Error("Missing approved shot plan");
  const extras =
    s.tier === "basic"
      ? await Promise.all(keys.slice(1).map((key) => readUpload(key)))
      : [];
  const takes: Buffer[] = [];
  if (openingKey) takes.push(await readUpload(openingKey));
  for (const key of takeKeys) takes.push(await readUpload(key));
  let transitionReview = "";
  const mp4 = await renderStudio(
    s,
    footage,
    name,
    logo,
    reference,
    precomposed,
    voice,
    plan,
    extras,
    takes,
    seconds => { transitionReview = "blend-" + seconds.toFixed(2); },
  );
  const review = await inspectEdit(mp4, s, plan) || transitionReview;
  await save(j, s, mp4, review);
}
let busy = false;
let timer: ReturnType<typeof setTimeout> | undefined;
function wakeWorker() {
  if (timer || process.env.NODE_ENV === "test") return;
  timer = setTimeout(() => {
    timer = undefined;
    void runVideoWorker();
  }, 12000);
  timer.unref();
}
export async function runVideoWorker() {
  if (
    busy ||
    process.env.ADPILOT_TRIAL_PREVIEW === "1" ||
    process.env.ADPILOT_RESTORE_VERIFY === "1"
  )
    return;
  busy = true;
  try {
    for (let i = 0; i < 3; i++) {
      const j = await claim();
      if (!j) break;
      try {
        await work(j);
      } catch {
        if (
          j.previous === "submitting" ||
          (j.previous === "queued" && j.spec.usd)
        )
          await fail(j, true);
        else if (j.attempts >= (j.previous === "polling" ? 19 : 2))
          await fail(j, !!j.request_id && !j.raw_key);
        else
          await defer(
            j,
            j.previous === "polling" ? "polling" : "rendering",
            j.attempts + 1,
          );
      }
    }
    // Do not keep an idle Railway service awake with database polling.
    if (
      (
        await sql(
          "select 1 from video_studio_jobs where status in ('queued','submitting','polling','rendering') limit 1",
        )
      ).length
    )
      wakeWorker();
  } catch {
    console.warn("Video worker waiting for storage");
    wakeWorker();
  } finally {
    busy = false;
  }
}
