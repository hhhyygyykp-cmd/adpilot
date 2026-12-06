import "server-only";

import { sql } from "../db";
import { storefrontUrl } from "./catalog-validation";

export { isUuid } from "./catalog-validation";

// The media endpoint and feed use the same visibility gate. Never expose
// briefs, unpublished creatives, account emails, or customer Instagram data.
const published = `from instagram_publications p
  join campaigns c on (c.id, c.customer_id, c.business_id) = (p.campaign_id, p.customer_id, p.business_id)
  join campaign_creatives a on (a.id, a.campaign_id, a.customer_id) = (p.creative_id, p.campaign_id, p.customer_id)
  join businesses b on (b.id, b.customer_id) = (p.business_id, p.customer_id)
  where p.publish_status = 'published' and p.published_at is not null
    and p.customer_approved_at is not null and p.admin_authorized_at is not null
    and nullif(p.ig_media_id, '') is not null and a.provider <> 'local'`;

type ReelRow = {
  id: string; kind: string; caption: string; advertiser_id: string; advertiser_name: string;
  storefront_url: string; like_count: number; comment_count: number; liked: boolean;
};

const reelFields = `p.id, a.kind, p.caption, b.id as advertiser_id, b.name as advertiser_name, b.storefront_url`;

function reelDetails(row: Pick<ReelRow, "id" | "kind" | "caption" | "advertiser_id" | "advertiser_name" | "storefront_url">) {
  return { id: row.id, kind: row.kind, caption: row.caption, advertiserId: row.advertiser_id,
    advertiserName: row.advertiser_name, orderUrl: storefrontUrl(row.storefront_url) };
}

export async function listReels(advertiserId: string | null, before: string | null, viewerId: string | null = null) {
  const rows = await sql<ReelRow>(
    `with page as (
     select ${reelFields}, p.published_at ${published}
     and ($1::uuid is null or b.id = $1)
     and ($2::uuid is null or (p.published_at, p.id) <
       (select published_at, id from instagram_publications where id = $2 and publish_status = 'published'))
     order by p.published_at desc, p.id desc limit 25)
     select page.*,
       (select count(*)::int from reel_likes l where l.publication_id = page.id) as like_count,
       (select count(*)::int from reel_comments m where m.publication_id = page.id) as comment_count,
       exists(select 1 from reel_likes l where l.publication_id = page.id and l.customer_id = $3) as liked
     from page order by published_at desc, id desc`,
    [advertiserId, before, viewerId],
  );
  const page = rows.slice(0, 24);
  return {
    reels: page.map((row) => ({
      ...reelDetails(row), likeCount: row.like_count, commentCount: row.comment_count, liked: row.liked,
    })),
    next: rows.length > page.length ? page.at(-1)?.id : null,
  };
}

export async function sharedReel(id: string) {
  const [row] = await sql<ReelRow>(`select ${reelFields} ${published} and p.id = $1 limit 1`, [id]);
  return row ? reelDetails(row) : null;
}

export async function advertiserProfile(id: string) {
  const [advertiser] = await sql<{ name: string; personal_workspace: boolean; storefront_url: string }>(
    `select b.name, b.personal_workspace, b.storefront_url ${published} and b.id = $1 limit 1`, [id],
  );
  if (!advertiser) return null;
  const products = advertiser.personal_workspace ? [] : await sql<{ id: string; name: string; description: string }>(
    `select id, name, description from business_products where business_id = $1 order by created_at desc, id desc limit 50`, [id],
  );
  return { name: advertiser.name, isIndividual: advertiser.personal_workspace, orderUrl: storefrontUrl(advertiser.storefront_url), products };
}

export async function setReelLike(id: string, customerId: string, liked: boolean) {
  if (liked) {
    await sql(`insert into reel_likes (publication_id, customer_id) select p.id, $2 ${published} and p.id = $1 on conflict do nothing`, [id, customerId]);
  } else {
    await sql(`delete from reel_likes where publication_id = $1 and customer_id = $2`, [id, customerId]);
  }
  const [state] = await sql<{ liked: boolean; likeCount: number }>(
    `select exists(select 1 from reel_likes where publication_id = p.id and customer_id = $2) as liked,
      (select count(*)::int from reel_likes where publication_id = p.id) as "likeCount"
      ${published} and p.id = $1`, [id, customerId],
  );
  return state ?? null;
}

type CommentRow = { id: string; body: string; author: string; created_at: string | Date };

export async function listReelComments(id: string, before: string | null) {
  const [reel] = await sql<{ count: number }>(
    `select (select count(*)::int from reel_comments where publication_id = p.id) as count ${published} and p.id = $1`, [id],
  );
  if (!reel) return null;
  const rows = await sql<CommentRow>(
    `select m.id, m.body, u.name as author, m.created_at from reel_comments m
     join customers u on u.id = m.customer_id where m.publication_id = $1
     and ($2::uuid is null or (m.created_at, m.id) <
       (select created_at, id from reel_comments where id = $2 and publication_id = $1))
     order by m.created_at desc, m.id desc limit 31`, [id, before],
  );
  const page = rows.slice(0, 30);
  return {
    comments: page.map((row) => ({ id: row.id, body: row.body, author: row.author, createdAt: new Date(row.created_at).toISOString() })),
    next: rows.length > page.length ? page.at(-1)?.id : null,
    commentCount: reel.count,
  };
}

export async function addReelComment(id: string, customerId: string, commentId: string, body: string) {
  await sql(
    `insert into reel_comments (id, publication_id, customer_id, body)
     select $3, p.id, $2, $4 ${published} and p.id = $1 on conflict (id) do nothing`, [id, customerId, commentId, body],
  );
  return listReelComments(id, null);
}

export async function publishedReelMedia(id: string) {
  const [media] = await sql<{ storage_key: string; mime_type: string }>(
    `select a.storage_key, a.mime_type ${published} and p.id = $1 limit 1`, [id],
  );
  return media;
}
