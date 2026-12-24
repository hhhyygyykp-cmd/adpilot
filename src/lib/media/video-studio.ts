import { enqueueDirector } from "./director-jobs";
import { rememberContact } from "../queries/ad-contact";
import type { AdContact } from "../ad-contact";
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { sql, transaction } from "../db";
import { allocateOpening, allocate, SpendingError } from "./spending";
import { falKeyProblem } from "./fal-key";
import type { ShotPlan } from "./shot-plan";
import { tiers, type VideoSpec } from "./video-options";

export function videoKey() {
  const e = process.env;
  const key = e.ADPILOT_VIDEO_FAL_KEY?.trim() || "";
  if (
    e.ADPILOT_VIDEO_ENABLED !== "1" ||
    e.ADPILOT_TRIAL_PREVIEW === "1" ||
    e.ADPILOT_RESTORE_VERIFY === "1" ||
    e.ADPILOT_LOCAL_TEST_MODE ||
    falKeyProblem(key)
  )
    return "";
  return key;
}

export async function studioState(customer: string, personal: boolean) {
  const businesses = await sql<{ id: string; name: string }>(
    `select id,name from businesses where customer_id=$1 and (not $2::boolean or personal_workspace) order by personal_workspace,is_active desc,updated_at desc`,
    [customer, personal],
  );
  const products=await sql(`select p.id,p.business_id as "businessId",p.name as label from business_products p
    join businesses b on b.id=p.business_id where b.customer_id=$1 and not $2::boolean and not b.personal_workspace order by p.created_at desc`,[customer,personal]);
  const conversations=await sql(`select id,business_id as "businessId",left(coalesce(title,''),80) as label from (
    select id,business_id,title,updated_at,row_number() over(partition by business_id order by updated_at desc) as position
    from assistant_conversations where customer_id=$1 and archived_at is null and business_id in (select id from businesses where customer_id=$1 and (not $2::boolean or personal_workspace)) and jsonb_array_length(messages)>0
  ) recent where position<=20 order by updated_at desc`,[customer,personal]);
  const sources = await sql(
    `select id, business_id as "businessId", label, kind from (
    select a.id,a.business_id,a.original_name as label,'asset' as kind,a.created_at from business_assets a
      where a.customer_id=$1 and a.kind='product_photo'
    union all
    select a.id,c.business_id,coalesce(nullif(c.product_name,''),a.original_name),'creative',a.created_at
      from campaign_creatives a join campaigns c on c.id=a.campaign_id and c.customer_id=a.customer_id
      where a.customer_id=$1 and a.kind='image' and a.provider <> 'local'
    ) items order by created_at desc limit 250`,
    [customer],
  );
  const takes = await sql(
    `select id,business_id as "businessId",coalesce(nullif(spec->>'headline',''),nullif(left(spec->>'prompt',64),''),spec->>'tier') as label,created_at as "createdAt", spec->>'duration' as duration
      from video_studio_jobs where customer_id=$1 and raw_key is not null and status='ready' and coalesce(spec->>'lockProduct','false')<>'true' order by created_at desc limit 100`,
    [customer],
  );
  const jobs = await sql(
    `select j.id,j.status,j.spec->>'review' as review,j.spec->>'tier' tier,j.spec->>'headline' headline,
    p.publish_status as "publication", j.creative_id as "creativeId",a.campaign_id as "campaignId",j.spec->>'aspect' aspect
    from video_studio_jobs j left join campaign_creatives a on a.id=j.creative_id and a.customer_id=j.customer_id
    left join instagram_publications p on p.creative_id=a.id and p.customer_id=j.customer_id
    where j.customer_id=$1 and j.spec->>'format' is distinct from 'director-v1' and j.spec->>'role' is distinct from 'opening' order by j.created_at desc limit 40`,
    [customer],
  );
  return {
    businesses,
    promptReview: true, smartDirector: true,
    products, conversations,
    sources,
    takes,
    jobs,
    paidEnabled: !!videoKey(),
    options: Object.entries(tiers).map(([id, o]) => ({ id, ...o })),
  };
}

export async function sourceKeys(customer: string, s: VideoSpec) {
  const [business] = await sql<{ name: string; category: string }>(
    `select b.name,b.category from businesses b join customers c on b.customer_id=c.id
    where b.id=$1 and b.customer_id=$2 and (c.account_type<>'individual' or b.personal_workspace)`,
    [s.businessId, customer],
  );
  if (!business) throw new SpendingError("Workspace unavailable", 404);
  const files = await Promise.all(
    s.references.map(async (id) => {
      const [file] = await sql<{
        storage_key: string;
        label: string;
        kind: "creative" | "asset";
      }>(
        `select storage_key, original_name as label, 'asset' as kind from business_assets
      where customer_id=$1 and business_id=$2 and id=$3 and kind='product_photo'
      union all select a.storage_key, c.product_name as label, 'creative' as kind from campaign_creatives a join campaigns c on c.id=a.campaign_id and c.customer_id=a.customer_id
      where a.customer_id=$1 and c.business_id=$2 and a.id=$3 and a.kind='image' and a.provider <> 'local'`,
        [customer, s.businessId, id],
      );
      if (!file)
        throw new SpendingError(
          "Select a product photo or advertisement you own.",
          404,
        );
      return file;
    }),
  );
  // Resolve the original under the current owner again when the worker resumes.
  // Only an already saved provider take can be edited locally, at its original length.
  let baseKey: string | undefined, baseAspect:string|undefined, baseLabel:string|undefined;
  if (s.baseTake) {
    const [source] = await sql<{raw_key:string;aspect:string;headline:string}>(
      `select raw_key, spec->>'aspect' as aspect,spec->>'headline' as headline from video_studio_jobs where customer_id=$1 and business_id=$2 and id=$3
        and status='ready' and raw_key is not null and coalesce(spec->>'lockProduct','false')<>'true'
        and spec->>'duration'=$4`,
      [customer,s.businessId,s.baseTake,String(s.duration)]);
    if (!source) throw new SpendingError("Clip unavailable.",404);
    baseKey = source.raw_key;
    baseAspect=source.aspect;
    baseLabel=source.headline;
  }
  const takeKeys = await Promise.all(
    s.clips.map(async (id) => {
      const [take] = await sql<{ raw_key: string }>(
        `select raw_key from video_studio_jobs where customer_id=$1 and business_id=$2 and id=$3 and status='ready' and raw_key is not null and coalesce(spec->>'lockProduct','false')<>'true'`,
        [customer, s.businessId, id],
      );
      if (!take) throw new SpendingError("Clip unavailable.", 404);
      return take.raw_key;
    }),
  );
  return {
    takeKeys, baseKey, baseAspect,
    labels: baseLabel ? [baseLabel] : files.map((f) => f.label || ""),
    keys: files.map((file) => file.storage_key),
    name: business.name,
    category: business.category,
    precomposed: files.some((file) => file.kind === "creative"),
  };
}

export async function enqueueVideo(
  customer: string,
  input: VideoSpec | {directorRequest:Record<string,unknown>},
  requestKey: string,
  direction?: string,
  voice?: Buffer,
  plan?: ShotPlan,
  opening?: { spec: VideoSpec; direction: string },
  preference?: { contact: AdContact; remember: boolean },
) {
  if ("directorRequest" in input) return enqueueDirector(customer,input.directorRequest,requestKey);
  const s=input;
  if (s.usd && !videoKey())
    throw new SpendingError("Paid video is disabled.", 503);
  const id = randomUUID();
  if (s.separateOpening !== !!opening || (s.directed && !plan))
    throw new SpendingError("Missing shot plan.", 400);
  const openingId = opening ? randomUUID() : undefined;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(s, (key,value) =>
      ((key==="speaker" || key==="dialect") && value==="auto") ||
      ((key==="hook" || key==="detailTitle") && value==="") ||
      (key==="clipStart" && value===0) ? undefined : value))
    .digest("hex");
  async function insert(q: typeof sql, quote?: string) {
    if (s.recorded !== !!voice)
      throw new SpendingError("Missing recording.", 400);
    if (voice)
      await q(
        "insert into media_objects (storage_key,mime_type,byte_size,bytes) values ($1,'audio/pcm',$2,$3)",
        [customer + "/" + id + ".pcm", voice.length, voice],
      );
    if (opening && openingId && quote) {
      const shot = opening.spec;
      const shotQuote = await allocateOpening(q, customer, shot.usd);
      await q(
        `insert into fal_generations(id,customer_id,kind,model_id,prompt,settings,cost_usd,quote_id,status)
        values($1,$2,'video',$3,$4,$5::jsonb,$6,$7,'queued')`,
        [
          openingId,
          customer,
          shot.model,
          shot.prompt,
          JSON.stringify({
            provider: "video-studio",
            tier: shot.tier,
            duration: shot.duration,
            audio: false,
            resolution: shot.resolution,
            aspect: shot.aspect,
            role: "opening",
            parent: id,
          }),
          shot.usd,
          shotQuote,
        ],
      );
      await q(
        `insert into video_studio_jobs(id,customer_id,business_id,request_key,fingerprint,spec,generation_id,status)
        values($1,$2,$3,$1,$4,$5::jsonb,$1,'queued')`,
        [
          openingId,
          customer,
          s.businessId,
          "opening:" + fingerprint,
          JSON.stringify({
            ...shot,
            direction: opening.direction,
            role: "opening",
          }),
        ],
      );
    }
    if (quote) {
      await q(
        `insert into fal_generations (id,customer_id,kind,model_id,prompt,settings,cost_usd,quote_id,status)
        values($1,$2,'video',$3,$4,$5::jsonb,$6,$7,'queued')`,
        [
          id,
          customer,
          s.model,
          s.prompt,
          JSON.stringify({
            provider: "video-studio",
            tier: s.tier,
            style: s.style,
            lockProduct: s.lockProduct,
            recorded: s.recorded,
            duration: s.duration,
            audio: s.audio,
            resolution: s.resolution,
            aspect: s.aspect,
          }),
          s.usd,
          quote,
        ],
      );
    }
    await q(
      `insert into video_studio_jobs(id,customer_id,business_id,request_key,fingerprint,spec,generation_id,status)
      values($1,$2,$3,$4,$5,$6::jsonb,$7,'queued')`,
      [
        id,
        customer,
        s.businessId,
        requestKey,
        fingerprint,
        // Freeze the exact server-built direction approved in the quote.
        // Keep it outside the duplicate check on the original customer input.
        JSON.stringify({ ...s, direction, plan, openingId, adContact: preference?.contact }),
        quote ? id : null,
      ],
    );
    if (preference?.remember) await rememberContact(q, customer, s.businessId, preference.contact);
    return id;
  }
  try {
    return s.usd
      ? await allocate(customer, s.usd, insert)
      : await transaction((q) => insert(q));
  } catch (e) {
    if ((e as { code?: string }).code === "23505")
      throw new SpendingError(
        "Video already requested. Check your gallery.",
        409,
      );
    throw e;
  }
}
