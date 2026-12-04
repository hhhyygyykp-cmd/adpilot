/**
 * Customer ad dashboard values.
 * Counts come only from insights stored for that customer's published agency post.
 * A missing count stays unavailable. Zero is kept only when Instagram measured zero.
 * Clicks are taps on the customer's username in that ad's caption.
 * Instagram media insights do not include that count. profile_visits, link_clicks,
 * follows, and a generic clicks field are different measurements and are not used.
 */

export type MeasuredMetric = { available: true; value: number } | { available: false };

export type AdFormat = "photo" | "reel";

/** Instagram's media insights list has no metric for taps on an @username in the caption. */
export const CAPTION_USERNAME_TAPS_UNREPORTED = "instagram_does_not_report_caption_username_taps";

export type CustomerAd = {
  id: string;
  campaignId: string;
  title: string;
  workspace: "business" | "personal";
  businessName: string | null;
  status: string;
  format: AdFormat | null;
  dates: {
    createdAt: string | null;
    requestedAt: string | null;
    approvedAt: string | null;
    publishedAt: string | null;
  };
  instagramPost: string | null;
  metrics: {
    views: MeasuredMetric;
    clicks: MeasuredMetric;
    reach: MeasuredMetric;
    saves: MeasuredMetric;
    shares: MeasuredMetric;
    likes: MeasuredMetric;
    comments: MeasuredMetric;
    impressions: MeasuredMetric;
  };
  metricsNote: string | null;
  /** Set when a published post has no caption-username tap count from Instagram. */
  clicksNote: typeof CAPTION_USERNAME_TAPS_UNREPORTED | null;
};

export type DashboardSource = {
  customerId: string;
  businessCustomerId: string;
  publicationCustomerId: string | null;
  campaignId: string;
  productName: string | null;
  originalPrompt: string;
  campaignStatus: string;
  formatPreference: string | null;
  createdAt: string | null;
  personalWorkspace: boolean;
  businessName: string | null;
  publicationId: string | null;
  publicationKind: string | null;
  publishStatus: string | null;
  requestedAt: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  permalink: string | null;
  insights: Record<string, unknown> | null;
  insightsUnavailable: string | null;
  hasImage: boolean;
  hasVideo: boolean;
};

export const CUSTOMER_ADS_SQL = `
select
  c.id as campaign_id,
  c.customer_id,
  c.product_name,
  c.original_prompt,
  c.status as campaign_status,
  c.format_preference,
  c.created_at as campaign_created_at,
  b.customer_id as business_customer_id,
  b.name as business_name,
  b.personal_workspace,
  p.id as publication_id,
  p.customer_id as publication_customer_id,
  p.kind as publication_kind,
  p.publish_status,
  p.requested_at,
  p.customer_approved_at,
  p.published_at,
  p.permalink,
  p.ig_media_id,
  p.insights,
  p.insights_unavailable,
  p.insights_fetched_at,
  cr.has_image,
  cr.has_video
from campaigns c
join businesses b
  on b.id = c.business_id
 and b.customer_id = c.customer_id
left join instagram_publications p
  on p.campaign_id = c.id
 and p.customer_id = c.customer_id
 and p.business_id = c.business_id
left join lateral (
  select
    bool_or(kind = 'image') as has_image,
    bool_or(kind = 'video') as has_video
  from campaign_creatives
  where campaign_id = c.id
    and customer_id = c.customer_id
) cr on true
where c.customer_id = $1
order by coalesce(p.published_at, p.created_at, c.updated_at) desc
`;

const INSTAGRAM_HOSTS = new Set(["instagram.com", "www.instagram.com"]);

export function measuredMetric(value: unknown): MeasuredMetric {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    return { available: false };
  }
  return { available: true, value };
}

export function instagramPermalink(status: string | null, permalink: string | null): string | null {
  if (status !== "published" || !permalink) return null;
  let url: URL;
  try {
    url = new URL(permalink.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!INSTAGRAM_HOSTS.has(url.hostname.toLowerCase())) return null;
  return url.toString();
}

export function publicMetricsNote(value: string | null): string | null {
  if (!value) return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (/token|secret|bearer|app_secret|access_token|password/i.test(text)) {
    return "Instagram insights could not be loaded.";
  }
  return text.slice(0, 240);
}

export function ownsDashboardSource(row: DashboardSource, customerId: string): boolean {
  if (!customerId || row.customerId !== customerId) return false;
  if (row.businessCustomerId !== customerId) return false;
  if (row.publicationId && row.publicationCustomerId !== customerId) return false;
  return true;
}

function adFormat(row: DashboardSource): AdFormat | null {
  if (row.publicationKind === "image") return "photo";
  if (row.publicationKind === "video") return "reel";
  if (row.hasImage && !row.hasVideo) return "photo";
  if (row.hasVideo && !row.hasImage) return "reel";
  if (row.formatPreference === "image") return "photo";
  if (row.formatPreference === "video") return "reel";
  return null;
}

function adTitle(row: DashboardSource): string {
  const named = (row.productName ?? "").trim();
  if (named) return named.slice(0, 120);
  const prompt = (row.originalPrompt ?? "").trim();
  const brief = prompt.split("\n").find((line) => line.startsWith("Ad brief:"));
  const text = (brief ? brief.slice("Ad brief:".length) : prompt).trim();
  if (!text) return "Ad";
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

function metric(insights: Record<string, unknown> | null, key: string): MeasuredMetric {
  if (!insights) return { available: false };
  return measuredMetric(insights[key]);
}

function savesMetric(insights: Record<string, unknown> | null): MeasuredMetric {
  const saves = metric(insights, "saves");
  if (saves.available) return saves;
  return metric(insights, "saved");
}

function captionUsernameTaps(insights: Record<string, unknown> | null): MeasuredMetric {
  if (!insights) return { available: false };
  return measuredMetric(insights.captionUsernameTaps);
}

export function presentCustomerAd(row: DashboardSource, customerId: string): CustomerAd | null {
  if (!ownsDashboardSource(row, customerId)) return null;
  const status = row.publicationId && row.publishStatus ? row.publishStatus : row.campaignStatus;
  const published = status === "published";
  const insights = published ? row.insights : null;
  const taps = captionUsernameTaps(insights);
  const personal = row.personalWorkspace === true;
  const businessName = personal ? null : (row.businessName ?? "").trim() || null;
  return {
    id: row.publicationId ?? `campaign:${row.campaignId}`,
    campaignId: row.campaignId,
    title: adTitle(row),
    workspace: personal ? "personal" : "business",
    businessName,
    status,
    format: adFormat(row),
    dates: {
      createdAt: row.createdAt,
      requestedAt: row.requestedAt,
      approvedAt: row.approvedAt,
      publishedAt: row.publishedAt,
    },
    instagramPost: instagramPermalink(status, row.permalink),
    metrics: {
      views: metric(insights, "views"),
      clicks: taps,
      reach: metric(insights, "reach"),
      saves: savesMetric(insights),
      shares: metric(insights, "shares"),
      likes: metric(insights, "likes"),
      comments: metric(insights, "comments"),
      impressions: metric(insights, "impressions"),
    },
    metricsNote: status === "published" ? publicMetricsNote(row.insightsUnavailable) : null,
    clicksNote: published && !taps.available ? CAPTION_USERNAME_TAPS_UNREPORTED : null,
  };
}

function isoValue(value: unknown): string | null {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function insightObject(value: unknown): Record<string, unknown> | null {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

export function dashboardSourceFromQueryRow(row: Record<string, unknown>): DashboardSource {
  return {
    customerId: typeof row.customer_id === "string" ? row.customer_id : "",
    businessCustomerId: typeof row.business_customer_id === "string" ? row.business_customer_id : "",
    publicationCustomerId: typeof row.publication_customer_id === "string" ? row.publication_customer_id : null,
    campaignId: typeof row.campaign_id === "string" ? row.campaign_id : "",
    productName: typeof row.product_name === "string" ? row.product_name : null,
    originalPrompt: typeof row.original_prompt === "string" ? row.original_prompt : "",
    campaignStatus: typeof row.campaign_status === "string" ? row.campaign_status : "",
    formatPreference: typeof row.format_preference === "string" ? row.format_preference : null,
    createdAt: isoValue(row.campaign_created_at),
    personalWorkspace: row.personal_workspace === true,
    businessName: typeof row.business_name === "string" ? row.business_name : null,
    publicationId: typeof row.publication_id === "string" ? row.publication_id : null,
    publicationKind: typeof row.publication_kind === "string" ? row.publication_kind : null,
    publishStatus: typeof row.publish_status === "string" ? row.publish_status : null,
    requestedAt: isoValue(row.requested_at),
    approvedAt: isoValue(row.customer_approved_at),
    publishedAt: isoValue(row.published_at),
    permalink: typeof row.permalink === "string" ? row.permalink : null,
    insights: insightObject(row.insights),
    insightsUnavailable: typeof row.insights_unavailable === "string" ? row.insights_unavailable : null,
    hasImage: row.has_image === true,
    hasVideo: row.has_video === true,
  };
}
