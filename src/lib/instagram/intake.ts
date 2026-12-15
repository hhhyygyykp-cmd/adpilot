import "server-only";

import { audit } from "../audit";
import { newId } from "../crypto";
import { sql } from "../db";
import { readUpload, saveUpload, sniffImageMime } from "../storage";
import { TEXT_PREVIEW_PROVIDER } from "../creative/reference-image";
import { hostedOrigin, originIsPublicHttps } from "./config";
import { localInstagramPublishBlocked } from "./distribution";
import { getPublicationRow, mapPublication } from "./publications";
import { publishAuthorizedAd } from "./publish";
import type { CampaignPublication } from "../types";

export type OfficialIntake = {
  publication: CampaignPublication;
  published: boolean;
  permalink: string | null;
};

type OwnedCreative = {
  id: string;
  customer_id: string;
  campaign_id: string;
  business_id: string;
  kind: "image" | "video";
  provider: string;
  mime_type: string;
  storage_key: string;
  preview_approved_at: string | null;
};

export async function submitOfficialIntake(input: {
  request: Request;
  adminCustomerId: string;
  creativeId: string;
  caption: string;
  confirm: boolean;
  image?: Buffer;
}): Promise<OfficialIntake | { error: string; status: number }> {
  const caption = input.caption.trim().slice(0, 2200);
  if (!caption) return { error: "Enter the caption before sending it to Instagram.", status: 400 };
  const owned = await ownedCreative(input.creativeId);
  if (!owned) return { error: "This advertisement was not found for its owner.", status: 404 };
  if (owned.kind !== "image") return { error: "Only an approved image can be published this way.", status: 409 };
  if (owned.provider === TEXT_PREVIEW_PROVIDER && !owned.preview_approved_at) {
    return { error: "Approve the advertisement preview before publishing.", status: 409 };
  }
  if (input.image) {
    const mime = sniffImageMime(input.image);
    if (!mime) return { error: "The advertisement image must be a JPEG, PNG, WEBP, or GIF.", status: 400 };
    try {
      const saved = await saveUpload({ customerId: owned.customer_id, buffer: input.image, mimeType: mime });
      await sql(
        `update campaign_creatives set storage_key = $2, mime_type = $3, byte_size = $4 where id = $1 and customer_id = $5`,
        [owned.id, saved.storageKey, saved.mimeType, input.image.byteLength, owned.customer_id],
      );
      owned.storage_key = saved.storageKey;
    } catch {
      return { error: "The advertisement image could not be stored.", status: 500 };
    }
  }
  try {
    const stored = await readUpload(owned.storage_key);
    if (!stored.byteLength || !sniffImageMime(stored)) {
      return { error: "The stored advertisement image is not readable.", status: 409 };
    }
  } catch {
    return { error: "The advertisement image is not in hosted media storage.", status: 409 };
  }

  const existing = await sql<{ id: string; publish_status: string; ig_media_id: string | null; permalink: string | null }>(
    `select id, publish_status, ig_media_id, permalink from instagram_publications where creative_id = $1 limit 1`,
    [owned.id],
  );
  const current = existing[0];
  if (current?.ig_media_id || current?.publish_status === "published") {
    const row = await getPublicationRow(current.id);
    const permalink = row?.permalink ?? current.permalink;
    if (!row || !permalink) {
      return { error: "This advertisement may already have been sent. It will not be submitted again without a permalink.", status: 409 };
    }
    return { publication: mapPublication(row), published: true, permalink };
  }
  if (current?.publish_status === "publishing") {
    return { error: "This advertisement is already being sent. It will not be submitted again.", status: 409 };
  }

  const id = current?.id ?? newId();
  if (current) {
    await sql(
      `update instagram_publications set
         caption = $2, customer_approved_at = coalesce(customer_approved_at, now()),
         admin_authorized_at = now(), admin_authorized_by = $3, publish_status = 'authorized',
         last_error = '', updated_at = now()
       where id = $1 and creative_id = $4 and ig_media_id is null`,
      [id, caption, input.adminCustomerId, owned.id],
    );
  } else {
    await sql(
      `insert into instagram_publications (
         id, customer_id, business_id, campaign_id, creative_id, kind, caption,
         customer_approved_at, admin_authorized_at, admin_authorized_by, publish_status
       ) values ($1,$2,$3,$4,$5,'image',$6, now(), now(), $7, 'authorized')`,
      [id, owned.customer_id, owned.business_id, owned.campaign_id, owned.id, caption, input.adminCustomerId],
    );
  }
  await audit({
    actorCustomerId: input.adminCustomerId,
    action: input.confirm ? "instagram.intake_confirm" : "instagram.intake_prepare",
    entityType: "instagram_publication",
    entityId: id,
    metadata: { creativeId: owned.id, customerId: owned.customer_id },
  });
  if (!input.confirm) {
    const prepared = await getPublicationRow(id);
    if (!prepared) return { error: "The publication record was not saved.", status: 500 };
    return { publication: mapPublication(prepared), published: false, permalink: null };
  }
  if (localInstagramPublishBlocked()) {
    return { error: "Live Instagram dispatch is disabled in local testing. Nothing was posted.", status: 409 };
  }
  if (!originIsPublicHttps(hostedOrigin())) {
    return { error: "Instagram must download the image from a public HTTPS address. Nothing was posted.", status: 409 };
  }
  const result = await publishAuthorizedAd({
    request: input.request,
    adminCustomerId: input.adminCustomerId,
    publicationId: id,
  });
  if ("error" in result) return result;
  const permalink = result.permalink;
  if (!permalink) {
    return { error: "Instagram did not return a permalink. Nothing is shown as published.", status: 502 };
  }
  return { publication: result, published: true, permalink };
}

async function ownedCreative(creativeId: string): Promise<OwnedCreative | null> {
  const rows = await sql<OwnedCreative>(
    `select cr.id, cr.customer_id, cr.campaign_id, c.business_id, cr.kind, cr.provider, cr.mime_type,
            cr.storage_key, cr.preview_approved_at
     from campaign_creatives cr
     join campaigns c on c.id = cr.campaign_id and c.customer_id = cr.customer_id
     where cr.id = $1
     limit 1`,
    [creativeId],
  );
  return rows[0] ?? null;
}
