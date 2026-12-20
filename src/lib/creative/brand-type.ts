import "server-only";
import { sql } from "../db";

// A store's latest approved layout is a fallback, never a cross-store preference.
export async function approvedFont(customer: string, business: string): Promise<"sans" | "editorial" | undefined> {
  const [row] = await sql<{ family: string }>(
    `select c.marketing_plan #>> '{referenceRenderCopy,brandFont}' as family
     from campaigns c join campaign_creatives a
       on a.campaign_id=c.id and a.customer_id=c.customer_id
     where c.customer_id=$1 and c.business_id=$2 and a.kind='image'
       and a.preview_approved_at is not null
       and c.marketing_plan #>> '{referenceRenderCopy,brandFont}' in ('editorial','sans')
       and a.id=(select last_image.id from campaign_creatives last_image
                 where last_image.campaign_id=c.id and last_image.customer_id=c.customer_id
                   and last_image.kind='image' order by last_image.created_at desc limit 1)
     order by a.preview_approved_at desc limit 1`,
    [customer,business],
  );
  const family = row?.family;
  return family === "editorial" || family === "sans" ? family : undefined;
}
