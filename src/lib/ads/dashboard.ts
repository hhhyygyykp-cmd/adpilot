import "server-only";

import { sql } from "../db";
import { refreshPublicationInsights } from "../instagram/publications";
import {
  CUSTOMER_ADS_SQL,
  dashboardSourceFromQueryRow,
  presentCustomerAd,
  type CustomerAd,
} from "./metrics";

const STALE_MS = 15 * 60 * 1000;
const REFRESH_CAP = 6;

type DashboardRow = {
  campaign_id: string;
  customer_id: string;
  product_name: string | null;
  original_prompt: string;
  campaign_status: string;
  format_preference: string | null;
  campaign_created_at: string | Date;
  business_customer_id: string;
  business_name: string | null;
  personal_workspace: boolean;
  publication_id: string | null;
  publication_customer_id: string | null;
  publication_kind: string | null;
  publish_status: string | null;
  requested_at: string | Date | null;
  customer_approved_at: string | Date | null;
  published_at: string | Date | null;
  permalink: string | null;
  ig_media_id: string | null;
  insights: unknown;
  insights_unavailable: string | null;
  insights_fetched_at: string | Date | null;
  has_image: boolean | null;
  has_video: boolean | null;
};

function sourceFromRow(row: DashboardRow): ReturnType<typeof dashboardSourceFromQueryRow> {
  return dashboardSourceFromQueryRow(row as unknown as Record<string, unknown>);
}

async function loadRows(customerId: string): Promise<DashboardRow[]> {
  return sql<DashboardRow>(CUSTOMER_ADS_SQL, [customerId]);
}

function owned(rows: DashboardRow[], customerId: string): DashboardRow[] {
  return rows.filter(
    (row) =>
      row.customer_id === customerId &&
      row.business_customer_id === customerId &&
      (!row.publication_id || row.publication_customer_id === customerId),
  );
}

function isStale(row: DashboardRow): boolean {
  if (row.publish_status !== "published" || !row.publication_id || !row.ig_media_id) return false;
  const fetched = row.insights_fetched_at;
  if (fetched == null || fetched === "") return true;
  const at = fetched instanceof Date ? fetched : new Date(fetched);
  if (Number.isNaN(at.getTime())) return true;
  return Date.now() - at.getTime() > STALE_MS;
}

export async function customerAdsDashboard(
  customerId: string,
  refresh: boolean,
): Promise<{ ads: CustomerAd[]; source: "agency_instagram"; account: "@adpilot.ae"; refreshLimited: boolean }> {
  let rows = owned(await loadRows(customerId), customerId);
  let refreshLimited = false;
  if (refresh) {
    const stale = rows.filter(isStale);
    refreshLimited = stale.length > REFRESH_CAP;
    for (const row of stale.slice(0, REFRESH_CAP)) {
      if (!row.publication_id || !row.ig_media_id) continue;
      await refreshPublicationInsights({
        id: row.publication_id,
        igMediaId: row.ig_media_id,
        status: "published",
      });
    }
    if (stale.length > 0) rows = owned(await loadRows(customerId), customerId);
  }
  const ads = rows
    .map(sourceFromRow)
    .map((row) => presentCustomerAd(row, customerId))
    .filter((item): item is CustomerAd => item !== null);
  return {
    ads,
    source: "agency_instagram",
    account: "@adpilot.ae",
    refreshLimited,
  };
}
