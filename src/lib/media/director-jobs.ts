import "server-only";
import { randomUUID } from "node:crypto";
import { serialize } from "node:v8";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { sql, transaction } from "../db";
import { rateLimit } from "../rate-limit";
import { readUpload } from "../storage";
import { decodeVoice } from "./studio-voice";
import { digest, filmDirection, type Asset } from "./film-plan";
import { uuid } from "./video-options";
import type { Treatment, History } from "./director-plan";

import { portableMatte } from "./director-matte";
import {
  directorProfile, singleCompanyPhoto,
  type CatalogEntry, type CompanyPhoto, type DirectorCompany, type DirectorProfile,
} from "./director-brief";

export function directorEnabled() {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.ADPILOT_LOCAL_DIRECTOR === "1" &&
    !!process.env.DIRECTOR_TOKEN &&
    !process.env.RAILWAY_PROJECT_ID &&
    !process.env.DATABASE_URL &&
    !process.env.DATABASE_URL_UNPOOLED &&
    !process.env.DIRECT_URL &&
    !process.env.ADPILOT_RESTORE_VERIFY &&
    !process.env.ADPILOT_TRIAL_PREVIEW
  );
}
type Input = {
  key: string;
  kind: "photo" | "footage" | "voice";
  hash: string;
  companyPhoto?: boolean;
  mask?: { key: string; hash: string };
};
type Generated = { id: string; hash: string; provenance: string };
type Result = {
  generated?: Generated[];
  state: string;
  message?: string;
  signature?: History;
  treatment?: Treatment;
  hasPreview?: boolean;
};
type Spec = {
  format: "director-v1";
  businessId: string;
  prompt: string;
  brand: string;
  profile?: DirectorProfile;
  parent?: string;
  edit?: string;
  inputs: Input[];
  library?: (Generated & { key: string })[];
  history: History[];
  previous?: Treatment;
  result?: Result;
  replay: boolean;
};
type Claim = {
  id: string;
  spec: Spec;
  lease: string;
  customer_id: string;
  generation_id?: string | null;
};
export async function directorJobs(customer: string) {
  return sql(
    `select id,business_id as "businessId",spec->>'prompt' as prompt,spec->>'parent' as parent,
 coalesce(spec#>>'{result,state}',spec->>'step',status) as state,
 spec#>>'{result,message}' as message,coalesce(spec#>>'{result,plan,visualIdea}',spec#>>'{result,treatment,closing}') as idea,
 spec#>'{result,plan,beats}' as beats, spec#>'{result,videoRequests}' as requests,
 (spec#>>'{result,hasPreview}'='true') as preview from video_studio_jobs
 where customer_id=$1 and spec->>'format'='director-v1' order by created_at desc limit 40`,
    [customer],
  );
}
function bytes(data: unknown, max: number) {
  if (typeof data !== "string" || !data || data.length > max * 1.34)
    throw Error("File size");
  const v = Buffer.from(data, "base64");
  if (v.length > max || v.toString("base64") !== data)
    throw Error("Invalid media");
  return v;
}
// The signed-in customer supplies a normalized still, never an executable path.
// Cache the actual lossless alpha with the version, including on replay.
async function appleMatte(source: Buffer) {
  if (process.platform !== "darwin") return;
  const tool = resolve("node_modules/.cache/director/foreground");
  const buffer = await new Promise<Buffer | undefined>((done) => {
    const proc = spawn(tool, [], {
      timeout: 18000,
      env: { NODE_ENV: "development", PATH: "/usr/bin:/bin" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    let length = 0;
    proc.stdout.on("data", (b: Buffer) => {
      length += b.length;
      if (length > 8 * 1024 * 1024) proc.kill();
      else chunks.push(b);
    });
    proc.on("error", () => done(undefined));
    proc.stdin.on("error", () => {});
    proc.on("close", (code) =>
      done(code === 0 ? Buffer.concat(chunks) : undefined),
    );
    proc.stdin.end(source);
  });
  if (!buffer?.length) return;
  const { data, info } = await sharp(buffer)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = await sharp(source).metadata();
  if (info.width !== width || info.height !== height || info.channels !== 1)
    return;
  let area = 0,
    clipped = 0;
  for (let i = 0; i < data.length; i++)
    if (data[i] > 155) {
      area++;
      if (
        i % width === 0 ||
        i % width === width - 1 ||
        i < width ||
        i >= width * (height - 1)
      )
        clipped++;
    }
  if (clipped > 4 || area < data.length * 0.035 || area > data.length * 0.82)
    return;
  return sharp({
    create: { width, height, channels: 3, background: "#ffffff" },
  })
    .joinChannel(data, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
}
export async function enqueueDirector(
  customer: string,
  body: Record<string, unknown>,
  key: string,
) {
  const business = body.businessId;
  if (
    !directorEnabled() ||
    !uuid(business) ||
    !uuid(key) ||
    body.localOnly !== true ||
    (body.companyPhoto !== undefined && !uuid(body.companyPhoto)) ||
    body.authorizePaid ||
    body.quoteId
  )
    throw Error("Invalid job");
  const [owner] = await sql<DirectorCompany>(
    `select b.name,b.category,b.description,b.products_services,b.target_customers,
            b.marketing_goals,b.brand_personality,b.brand_colors,b.personal_workspace,b.preferred_language
     from businesses b join customers c on b.customer_id=c.id where b.customer_id=$1 and b.id=$2 and (c.account_type<>'individual' or b.personal_workspace)`,
    [customer, business],
  );
  if (!owner) throw Error("Missing workspace");
  const id = randomUUID(),
    parent = body.parent;
  if (parent && !uuid(parent)) throw Error("Missing parent");
  const prior = parent
    ? (
        await sql<{ spec: Spec }>(
          `select spec from video_studio_jobs where id=$1 and customer_id=$2 and business_id=$3 and spec->>'format'='director-v1' and status in ('ready','failed')`,
          [parent, customer, business],
        )
      )[0]?.spec
    : undefined;
  if (parent && !prior?.result) throw Error("Missing version");
  const edit =
    typeof body.edit === "string" ? filmDirection(body.edit) : undefined;
  const replay = body.replay === true;
  if ((edit && replay) || (parent && body.voice))
    throw Error("Conflicting revision");
  if ((edit || replay) && !prior?.result?.treatment)
    throw Error("No editable version");
  const prompt =
    prior?.prompt ||
    filmDirection(typeof body.prompt === "string" ? body.prompt : "");
  if (!prompt || prompt.length > 600) throw Error("Missing request");
  const selectedPhoto = !parent && !body.media && !owner.personal_workspace &&
    typeof body.companyPhoto === "string" ? body.companyPhoto : undefined;
  const fp = digest(
    JSON.stringify([
      business,
      parent,
      prompt,
      edit,
      replay,
      body.media,
      body.voice,
      ...(selectedPhoto ? [selectedPhoto] : []),
    ]),
  );
  const [duplicate] = await sql<{ id: string; fingerprint: string }>(
    "select id,fingerprint from video_studio_jobs where customer_id=$1 and request_key=$2",
    [customer, key],
  );
  if (duplicate) {
    if (duplicate.fingerprint !== fp) throw Error("Request changed");
    return duplicate.id;
  }
  if (!(await rateLimit("director:render:" + customer, 10, 3600000)).ok)
    throw Error("Rate limit");
  const catalog = owner.personal_workspace || prior ? [] : await sql<CatalogEntry>(
    `select p.name,p.description,p.verified_facts,p.product_photo_asset_id
     from business_products p join businesses b on p.business_id=b.id
     where b.customer_id=$1 and b.id=$2 and not b.personal_workspace
     order by p.id limit 50`, [customer, business],
  );
  const companyPhoto = selectedPhoto && !prior ? singleCompanyPhoto(
    customer, business, selectedPhoto,
    await sql<CompanyPhoto>(
      `select customer_id,business_id,id,kind,mime_type,storage_key
       from business_assets where customer_id=$1 and business_id=$2
       and kind='product_photo' limit 2`, [customer, business],
    ),
    catalog, prompt,
  ) : undefined;
  const profile = prior?.profile || (prior ? undefined :
    directorProfile(owner, prompt, catalog, companyPhoto?.id));
  const uploads: { ref: Input; data: Buffer; mime: string }[] = [];
  const inputs = prior?.inputs.slice() || [];
  function put(data: Buffer, kind: Input["kind"], mime: string) {
    const ref = {
      key: customer + "/" + id + "-" + uploads.length,
      kind,
      hash: digest(data),
    };
    inputs.push(ref);
    uploads.push({ ref, data, mime });
  }
  if (body.media || companyPhoto) {
    if (prior && prior.result?.state !== "material")
      throw Error("Preserve original");
    const buf = companyPhoto ? await readUpload(companyPhoto.storage_key) :
      bytes(body.media, 12 * 1024 * 1024);
    if (buf.length > 12 * 1024 * 1024) throw Error("File size");
    if (
      !companyPhoto &&
      buf.toString("ascii", 4, 8) === "ftyp" &&
      /^(?:isom|iso[2-9]|mp4[12]|qt  |avc1|M4V )/.test(
        buf.toString("ascii", 8, 12),
      )
    )
      put(buf, "footage", "video/mp4");
    else {
      const image = sharp(buf, {
        limitInputPixels: 20000000,
        failOn: "warning",
      });
      const meta = await image.metadata();
      if (
        !["jpeg", "png", "webp"].includes(meta.format || "") ||
        (meta.pages && meta.pages > 1)
      )
        throw Error("Unsupported image");
      put(
        await image
          .rotate()
          .resize({
            width: 2048,
            height: 2048,
            fit: "inside",
            withoutEnlargement: true,
          })
          .png()
          .toBuffer(),
        "photo",
        "image/png",
      );
      if (companyPhoto) inputs[inputs.length - 1].companyPhoto = true;
    }
  }
  for (const upload of [...uploads]) {
    if (upload.ref.kind !== "photo") continue;
    const alpha = (await appleMatte(upload.data).catch(() => undefined)) ??
      await portableMatte(upload.data).catch(() => undefined);
    if (!alpha) continue;
    const mask = { key: upload.ref.key + "-alpha", hash: digest(alpha) };
    upload.ref.mask = mask;
    uploads.push({
      ref: { ...mask, kind: "photo" },
      data: alpha,
      mime: "image/png",
    });
  }
  if (body.voice && !prior)
    put(await decodeVoice(body.voice, 8), "voice", "audio/pcm");
  if (inputs.length > 4) throw Error("Too many files");
  const history = prior
    ? [
        ...prior.history,
        ...(prior.result?.signature ? [prior.result.signature] : []),
      ].slice(-5)
    : [];
  const spec: Spec = {
    format: "director-v1",
    businessId: business,
    prompt,
    brand: prior?.brand || profile?.brand || "Advertiser",
    profile,
    parent: prior ? String(parent) : undefined,
    edit,
    replay,
    inputs,
    history,
    previous: prior?.result?.treatment,
    library:
      prior && (edit || replay)
        ? [
            ...(prior.library || []),
            ...(prior.result?.generated || []).map((g) => ({
              ...g,
              key: customer + "/" + parent + "-" + g.id + ".png",
            })),
          ]
        : [],
  };
  return transaction(async (q) => {
    for (const u of uploads)
      await q(
        "insert into media_objects(storage_key,mime_type,byte_size,bytes) values($1,$2,$3,$4)",
        [u.ref.key, u.mime, u.data.length, u.data],
      );
    await q(
      `insert into video_studio_jobs(id,customer_id,business_id,request_key,fingerprint,spec,status) values($1,$2,$3,$4,$5,$6::jsonb,'queued')`,
      [id, customer, business, key, fp, JSON.stringify(spec)],
    );
    return id;
  });
}

export async function runDirector(j: Claim) {
  const { id, customer_id: customer, lease, spec: s } = j;
  const dir = await mkdtemp(join(tmpdir(), "director-"));
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    if (!directorEnabled() || j.generation_id || s.format !== "director-v1")
      throw Error("Disabled");
    const assets: Asset[] = [];
    let narration;
    for (const f of s.inputs) {
      if (!f.key.startsWith(customer + "/")) throw Error("Wrong owner");
      const data = await readUpload(f.key);
      if (digest(data) !== f.hash) throw Error("Changed evidence");
      if (f.kind === "voice") {
        narration = data;
        continue;
      }
      let alpha;
      if (f.mask) {
        if (!f.mask.key.startsWith(customer + "/") || f.kind !== "photo")
          throw Error("Wrong matte");
        alpha = await readUpload(f.mask.key);
        if (digest(alpha) !== f.mask.hash) throw Error("Changed matte");
      }
      assets.push({
        matte: alpha,
        id: (f.kind === "photo" ? "P" : "V") + (assets.length + 1),
        workspace: s.businessId,
        kind: f.kind,
        bytes: data,
        origin: "customer",
        cleared: true,
        visualReview: "accepted",
        allowDirector: false,
        provenance: f.companyPhoto ? "saved business photo" : "customer-selected local preview",
        composition: f.companyPhoto
          ? "Optional company product reference. Use only if it matches the request. The request and supplied materials take priority."
          : undefined,
        protected: [],
      });
    }
    for (const g of s.library || []) {
      if (!g.key.startsWith(customer + "/") || !/^G[1-9]\d*$/.test(g.id))
        throw Error("Wrong library");
      const bytes = await readUpload(g.key);
      if (digest(bytes) !== g.hash) throw Error("Changed generated media");
      assets.push({
        bytes,
        id: g.id,
        workspace: s.businessId,
        kind: "photo",
        origin: "generated-image",
        cleared: true,
        visualReview: "accepted",
        allowDirector: false,
        provenance: g.provenance,
        protected: [],
      });
    }
    const brief = {
      workspace: s.businessId,
      request: id,
      brand: s.brand,
      independent: true,
      subject: "",
      identity: "",
      audience: "",
      objective: "",
      locale: /[\u0600-\u06ff]/u.test(s.prompt) ? "ar" : "en",
      colors: [],
      ...s.profile,
      direction: s.prompt,
      copy: {},
      previous: [],
      music: true,
      effects: true,
    };
    await writeFile(
      join(dir, "request.bin"),
      serialize({
        brief,
        assets,
        narration,
        edit: s.edit,
        history: s.history,
        parent: s.previous,
        replay: s.replay,
      }),
      { mode: 0o600 },
    );
    timer = setInterval(async () => {
      try {
        const step = await readFile(join(dir, "step"), "utf8");
        await sql(
          "update video_studio_jobs set next_run=now()+interval '6 minutes',spec=jsonb_set(spec,'{step}',to_jsonb($3::text)) where id=$1 and lease=$2",
          [id, lease, step],
        );
      } catch {}
    }, 3000);
    await promisify(execFile)(
      process.execPath,
      [
        "--experimental-strip-types",
        resolve("scripts/director-engine.mjs"),
        dir,
      ],
      {
        timeout: 810000,
        env: {
          NODE_ENV: "development",
          PATH: "/usr/bin:/bin",
          DIRECTOR_TOKEN: process.env.DIRECTOR_TOKEN,
          // Never forward cloud credentials or grants into local web previews.
          TMPDIR: dir,
          HOME: dir,
          NODE_NO_WARNINGS: "1",
        },
      },
    );
    const result = JSON.parse(
      await readFile(join(dir, "output.json"), "utf8"),
    ) as Result;
    const mp4 = result.hasPreview
      ? await readFile(join(dir, "result.mp4"))
      : null;
    await transaction(async (q) => {
      const rows = await q(
        `update video_studio_jobs set status=$3,lease=null,spec=jsonb_set(spec,'{result}',$4::jsonb) where id=$1 and lease=$2 and customer_id=$5 returning id`,
        [
          id,
          lease,
          result.state === "preview" && mp4 ? "ready" : "failed",
          JSON.stringify(result),
          customer,
        ],
      );
      if (rows.length)
        for (const g of result.generated || []) {
          if (!/^G[1-9]\d*$/.test(g.id)) throw Error("Wrong image id");
          const bytes = await readFile(join(dir, g.id + ".png"));
          if (digest(bytes) !== g.hash) throw Error("Image not bound");
          await q(
            "insert into media_objects(storage_key,mime_type,byte_size,bytes) values($1,'image/png',$2,$3)",
            [customer + "/" + id + "-" + g.id + ".png", bytes.length, bytes],
          );
        }
      if (rows.length && mp4)
        await q(
          "insert into media_objects(storage_key,mime_type,byte_size,bytes) values($1,'video/mp4',$2,$3)",
          [customer + "/" + id + ".director.mp4", mp4.length, mp4],
        );
    });
  } catch {
    const retained = await readFile(join(dir, "planned.json"), "utf8")
      .then((x) => JSON.parse(x))
      .catch(() => ({}));
    const reason = await readFile(join(dir, "failure.txt"), "utf8").catch(
      () => "",
    );
    const stage = await readFile(join(dir, "step"), "utf8").catch(
      () => "input",
    );
    const diagnostic =
      reason.match(/(?:Error: |error: )[^\n]{1,130}/)?.[0] || "worker stopped";
    console.warn(
      "Local director",
      stage,
      diagnostic.replace(/\/Users\/[^ ]*/g, "[path]"),
    );
    await sql(
      "update video_studio_jobs set status='failed',lease=null,spec=jsonb_set(spec,'{result}',$3::jsonb) where id=$1 and lease=$2",
      [
        id,
        lease,
        JSON.stringify({
          ...retained,
          state: "failed",
          message: "توقف التنفيذ المحلي في مرحلة " + stage,
        }),
      ],
    );
  } finally {
    clearInterval(timer);
    await rm(dir, { recursive: true, force: true });
  }
}
