const HOSTED_ORIGIN = "https://adpilot.apps.grok.bot";
const FACEBOOK_GRAPH_HOST = "https://graph.facebook.com";
const FACEBOOK_GRAPH_VERSION = "v27.0";
const FACEBOOK_LOGIN_VERSION = "v22.0";
const FACEBOOK_OAUTH_DIALOG = `https://www.facebook.com/${FACEBOOK_LOGIN_VERSION}/dialog/oauth`;

export const CUSTOMER_CALLBACK_PATH = "/api/instagram/customer/callback";
export const HOSTED_CUSTOMER_CALLBACK = `${HOSTED_ORIGIN}${CUSTOMER_CALLBACK_PATH}`;
export const APP_CUSTOMER_HOST = "instagram-customer";
export const META_CUSTOMER_CONFIGURATION_ID_NAME = "META_CUSTOMER_CONFIGURATION_ID";

/**
 * Analysis permissions for a second Facebook Login for Business configuration.
 * Unified Login grants the configuration’s permissions. Do not send a scope list.
 * Publishing stays off. Meta may lock instagram_manage_messages on; that grant is stored and never used.
 */
export const CUSTOMER_INSTAGRAM_PERMISSIONS = [
  "instagram_basic",
  "instagram_manage_insights",
] as const;

/** Present when Meta locks messaging on. Accepted, never called. */
export const CUSTOMER_LOCKED_PERMISSIONS = [
  "instagram_manage_messages",
  "instagram_business_manage_messages",
] as const;

export const CUSTOMER_FORBIDDEN_PERMISSIONS = [
  "instagram_content_publish",
  "instagram_business_content_publish",
  "pages_manage_posts",
  "publish_video",
] as const;

export const INSTAGRAM_LOGIN_PROFILE_FIELDS = [
  "user_id",
  "username",
  "name",
  "account_type",
  "profile_picture_url",
  "followers_count",
  "follows_count",
  "media_count",
  "biography",
  "website",
];

const PUBLISH_PATH = /media_publish|content_publish|pages_manage_posts|publish_video/i;

export function customerInstagramRedirectUri(origin = process.env.META_PUBLIC_ORIGIN): string {
  if (!origin?.trim()) return HOSTED_CUSTOMER_CALLBACK;
  const url = new URL(origin.trim());
  if (url.protocol !== "https:" || url.origin !== origin.trim().replace(/\/$/, "") ||
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.hostname.endsWith(".local")) {
    throw new Error("Invalid META_PUBLIC_ORIGIN");
  }
  return url.origin + CUSTOMER_CALLBACK_PATH;
}

export function assertSeparateCustomerConfig(customerConfigId: string, agencyConfigId: string): string {
  const customer = customerConfigId.trim();
  const agency = agencyConfigId.trim();
  if (!customer) {
    throw new Error("META_CUSTOMER_CONFIGURATION_ID is required for customer analysis login.");
  }
  if (agency && customer === agency) {
    throw new Error("Do not reuse META_CONFIGURATION_ID for customers.");
  }
  return customer;
}

export function buildCustomerAuthorizationUrl(input: {
  clientId: string;
  configId: string;
  redirectUri: string;
  state: string;
  agencyConfigId?: string;
}): string {
  const url = new URL(FACEBOOK_OAUTH_DIALOG);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("config_id", assertSeparateCustomerConfig(input.configId, input.agencyConfigId ?? ""));
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("override_default_response_type", "true");
  url.searchParams.set("state", input.state);
  // Do not reuse the Facebook session already signed into the agency portfolio.
  url.searchParams.set("auth_type", "reauthenticate");
  url.searchParams.set("prompt", "login");
  return assertCustomerAnalysisLoginUrl(url.toString());
}

export function isAgencyInstagramUsername(username: string): boolean {
  return username.trim().replace(/^@/, "").toLowerCase() === "adpilot.ae";
}

/** The URL the iPhone opens. Unified Login, analysis configuration only. */
export function assertCustomerAnalysisLoginUrl(value: string): string {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || host !== "www.facebook.com" || url.pathname !== `/${FACEBOOK_LOGIN_VERSION}/dialog/oauth`) {
    throw new Error("Customer analysis login must open Facebook Login for Business.");
  }
  if (!url.searchParams.get("config_id")?.trim() || url.searchParams.has("scope")) {
    throw new Error("Customer analysis login requires its own configuration and must not send scopes.");
  }
  const scope = (url.searchParams.get("scope") ?? "").toLowerCase();
  if (scope.includes("publish")) {
    throw new Error("Customer analysis login cannot request publishing permission.");
  }
  if (url.searchParams.get("redirect_uri")?.includes("/api/admin/instagram")) {
    throw new Error("Customer analysis login cannot use the agency callback.");
  }
  return url.toString();
}

export function customerInstagramAppReturnUrl(input: {
  status: string;
  businessId?: string | null;
  state?: string | null;
  error?: string | null;
  username?: string | null;
}): string {
  const url = new URL(`adpilot://${APP_CUSTOMER_HOST}`);
  url.searchParams.set("instagram", input.status);
  if (input.businessId?.trim()) url.searchParams.set("business", input.businessId.trim());
  if (input.state?.trim()) url.searchParams.set("state", input.state.trim().slice(0, 128));
  if (input.username?.trim()) url.searchParams.set("username", input.username.trim().replace(/^@/, ""));
  if (input.error?.trim()) url.searchParams.set("error", input.error.trim().slice(0, 180));
  return url.toString();
}

export function customerPermissionsSafe(permissions: string[]): boolean {
  const granted = permissions.map((item) => item.toLowerCase());
  return !CUSTOMER_FORBIDDEN_PERMISSIONS.some((denied) => granted.includes(denied));
}

export function permissionsToStore(granted: string[]): string[] {
  const list = granted.map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (!customerPermissionsSafe(list)) {
    throw new Error("Instagram returned a publishing permission. AdPilot did not save this connection.");
  }
  if (!list.includes("instagram_basic")) {
    throw new Error("Meta could not verify the account's read access. Please reconnect and try again.");
  }
  const allowed = new Set<string>([...CUSTOMER_INSTAGRAM_PERMISSIONS, ...CUSTOMER_LOCKED_PERMISSIONS]);
  const kept = list.filter((item) => allowed.has(item));
  return kept;
}

export function isCustomerPublishRequest(url: string): boolean {
  return PUBLISH_PATH.test(url);
}

export function isCustomerMessageRequest(path: string): boolean {
  return /\/conversations|\/messages/i.test(path);
}

export function customerGraphUrl(path: string): string {
  if (isCustomerPublishRequest(path)) {
    throw new Error("Customer Instagram cannot publish.");
  }
  if (path.startsWith("http://") || path.startsWith("https://")) {
    const url = new URL(path);
    if (url.protocol !== "https:" || url.hostname !== "graph.facebook.com" || url.port || url.username || url.password || isCustomerPublishRequest(url.toString())) {
      throw new Error("Customer analysis reads graph.facebook.com only.");
    }
    return url.toString();
  }
  const trimmed = path.startsWith("/") ? path : `/${path}`;
  if (isCustomerPublishRequest(trimmed)) {
    throw new Error("Customer Instagram cannot publish.");
  }
  return `${FACEBOOK_GRAPH_HOST}/${FACEBOOK_GRAPH_VERSION}${trimmed}`;
}

export function customerGraphReadPlan(igUserId: string): Array<{ method: "GET"; url: string }> {
  const id = igUserId.trim();
  return [
    { method: "GET", url: customerGraphUrl(`/${id}`) },
    { method: "GET", url: customerGraphUrl(`/${id}/media`) },
    { method: "GET", url: customerGraphUrl("/{media-id}/insights") },
  ];
}

function asPermissionList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(/[,\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function unwrapNode(body: unknown): Record<string, unknown> {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const wrapped = Array.isArray(record.data) ? record.data[0] : record;
  return wrapped && typeof wrapped === "object" ? (wrapped as Record<string, unknown>) : {};
}

export function parseInstagramLoginToken(body: unknown): {
  accessToken: string;
  userId: string;
  permissions: string[];
} {
  const node = unwrapNode(body);
  const accessToken = typeof node.access_token === "string" ? node.access_token : "";
  const userId = node.user_id == null ? "" : String(node.user_id);
  const permissions = asPermissionList(node.permissions);
  if (!accessToken) {
    const message = typeof node.error_message === "string" ? node.error_message : "";
    throw new Error(message || "Instagram did not return an access token.");
  }
  if (!customerPermissionsSafe(permissions)) {
    throw new Error("Instagram returned a publishing permission. AdPilot did not save this connection.");
  }
  return { accessToken, userId, permissions };
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export type InstagramLoginProfile = {
  userId: string;
  username: string;
  name: string;
  biography: string;
  website: string;
  profilePictureUrl: string;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
  accountType: string;
};

export function parseInstagramLoginProfile(body: unknown, fallbackId = ""): InstagramLoginProfile {
  const node = unwrapNode(body);
  return {
    userId: String(node.user_id || node.id || fallbackId || ""),
    username: typeof node.username === "string" ? node.username.trim().replace(/^@/, "") : "",
    name: typeof node.name === "string" ? node.name.trim() : "",
    biography: typeof node.biography === "string" ? node.biography.trim() : "",
    website: typeof node.website === "string" ? node.website.trim() : "",
    profilePictureUrl: typeof node.profile_picture_url === "string" ? node.profile_picture_url : "",
    followersCount: numberOrNull(node.followers_count),
    followsCount: numberOrNull(node.follows_count),
    mediaCount: numberOrNull(node.media_count),
    accountType: typeof node.account_type === "string" ? node.account_type : "",
  };
}

export type InstagramLoginMediaItem = {
  id: string;
  caption: string;
  mediaType: string;
  mediaProductType: string;
  permalink: string | null;
  timestamp: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  thumbnailUrl: string | null;
};

export function parseInstagramLoginMedia(body: unknown): {
  items: InstagramLoginMediaItem[];
  next: string | null;
} {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const data = Array.isArray(record.data) ? record.data : [];
  const paging = record.paging && typeof record.paging === "object" ? (record.paging as Record<string, unknown>) : {};
  const next = typeof paging.next === "string" ? paging.next : null;
  const items = data
    .map((entry) => {
      const node = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
      const id = node.id == null ? "" : String(node.id);
      if (!id) return null;
      return {
        id,
        caption: typeof node.caption === "string" ? node.caption : "",
        mediaType: typeof node.media_type === "string" ? node.media_type : "",
        mediaProductType: typeof node.media_product_type === "string" ? node.media_product_type : "",
        permalink: typeof node.permalink === "string" ? node.permalink : null,
        timestamp: typeof node.timestamp === "string" ? node.timestamp : null,
        likeCount: numberOrNull(node.like_count),
        commentsCount: numberOrNull(node.comments_count),
        thumbnailUrl:
          (typeof node.thumbnail_url === "string" && node.thumbnail_url) ||
          (typeof node.media_url === "string" && node.media_url) ||
          null,
      } satisfies InstagramLoginMediaItem;
    })
    .filter((item): item is InstagramLoginMediaItem => item !== null);
  return { items, next };
}

export type ConnectedAnalysis = {
  overview: string;
  productsServices: string;
  contentThemes: string;
  preliminary: boolean;
  source: "connected-instagram";
  canPublish: false;
};

/** Analysis uses only the connected account's profile and posts. It cannot publish. */
export function analyzeConnectedAccount(input: {
  username: string;
  name: string;
  biography: string;
  posts: Array<{ caption: string; mediaType: string }>;
}): ConnectedAnalysis {
  const username = input.username.trim().replace(/^@/, "");
  const captions = input.posts.map((post) => post.caption.trim()).filter(Boolean);
  const types = new Map<string, number>();
  for (const post of input.posts) {
    const key = (post.mediaType || "unknown").toLowerCase() || "unknown";
    types.set(key, (types.get(key) ?? 0) + 1);
  }
  const formatLine = [...types.entries()].map(([key, count]) => `${key}: ${count}`).join(", ");
  const who = input.name.trim() || (username ? `@${username}` : "This Instagram account");
  const overview = [who, input.biography.trim()].filter(Boolean).join(". ");
  const handle = username ? `@${username}` : "the connected account";
  return {
    overview: overview || `Connected Instagram account ${handle}.`,
    productsServices: captions.slice(0, 3).join(" ") || "Not enough retrieved captions to name products yet.",
    contentThemes: formatLine
      ? `Retrieved formats from ${handle} — ${formatLine}.`
      : `Not enough posts from ${handle} to describe themes.`,
    preliminary: input.posts.length < 5,
    source: "connected-instagram",
    canPublish: false,
  };
}
