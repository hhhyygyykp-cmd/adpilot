const HOSTED_ORIGIN = "https://adpilot.apps.grok.bot";

/** Instagram API with Instagram Login. Customers never use the Facebook dialog. */
export const INSTAGRAM_OAUTH_AUTHORIZE = "https://www.instagram.com/oauth/authorize";
export const INSTAGRAM_TOKEN_URL = "https://api.instagram.com/oauth/access_token";
export const INSTAGRAM_GRAPH_HOST = "https://graph.instagram.com";
/** Keep aligned with FACEBOOK_GRAPH_VERSION in oauth.ts. */
export const INSTAGRAM_GRAPH_VERSION = "v22.0";
export const INSTAGRAM_LONG_LIVED_URL = `${INSTAGRAM_GRAPH_HOST}/access_token`;
export const INSTAGRAM_REFRESH_URL = `${INSTAGRAM_GRAPH_HOST}/refresh_access_token`;

export const CUSTOMER_CALLBACK_PATH = "/api/instagram/customer/callback";
export const HOSTED_CUSTOMER_CALLBACK = `${HOSTED_ORIGIN}${CUSTOMER_CALLBACK_PATH}`;
export const APP_CUSTOMER_HOST = "instagram-customer";

/** Instagram product credentials. Never the Facebook app id from META_APP_ID. */
export const INSTAGRAM_APP_ID_NAME = "INSTAGRAM_APP_ID";
export const INSTAGRAM_APP_SECRET_NAME = "INSTAGRAM_APP_SECRET";

/**
 * Read scopes for Instagram Login. instagram_business_basic reads the professional
 * account and its media. Insights stay optional for analysis. Publishing is absent.
 */
export const CUSTOMER_INSTAGRAM_PERMISSIONS = [
  "instagram_business_basic",
  "instagram_business_manage_insights",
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

export function customerInstagramRedirectUri(): string {
  return HOSTED_CUSTOMER_CALLBACK;
}

export function instagramLoginClientId(env: Record<string, string | undefined>): string {
  return (env.INSTAGRAM_APP_ID ?? "").trim();
}

export function instagramLoginClientSecret(env: Record<string, string | undefined>): string {
  return (env.INSTAGRAM_APP_SECRET ?? "").trim();
}

export function missingInstagramLoginSecrets(env: Record<string, string | undefined>): string[] {
  const missing: string[] = [];
  if (!instagramLoginClientId(env)) missing.push(INSTAGRAM_APP_ID_NAME);
  if (!instagramLoginClientSecret(env)) missing.push(INSTAGRAM_APP_SECRET_NAME);
  return missing;
}

/** Instagram Login rejects META_APP_ID with “Invalid platform app”. Do not substitute it. */
export function customerInstagramClientId(env: Record<string, string | undefined>): string {
  const id = instagramLoginClientId(env);
  if (!id) {
    throw new Error("INSTAGRAM_APP_ID is required for Instagram Login. Do not use META_APP_ID.");
  }
  return id;
}

export function buildCustomerAuthorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(INSTAGRAM_OAUTH_AUTHORIZE);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", CUSTOMER_INSTAGRAM_PERMISSIONS.join(","));
  url.searchParams.set("state", input.state);
  // Hide the Facebook login option. Customers sign in with Instagram.
  url.searchParams.set("enable_fb_login", "false");
  url.searchParams.set("force_reauth", "true");
  return assertCustomerInstagramLoginUrl(url.toString());
}

/** The URL the iPhone opens. It must be Instagram's own login page. */
export function assertCustomerInstagramLoginUrl(value: string): string {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  const serialized = url.toString().toLowerCase();
  if (url.protocol !== "https:" || host !== "www.instagram.com" || url.pathname !== "/oauth/authorize") {
    throw new Error("Customer Instagram login must open https://www.instagram.com/oauth/authorize.");
  }
  if (url.searchParams.has("config_id") || url.searchParams.get("enable_fb_login") !== "false") {
    throw new Error("Customer Instagram login cannot use Facebook Login.");
  }
  if (serialized.includes("facebook.com") || serialized.includes("business.facebook.com")) {
    throw new Error("Customer Instagram login cannot open Facebook.");
  }
  const scope = url.searchParams.get("scope") ?? "";
  if (scope.toLowerCase().includes("publish")) {
    throw new Error("Customer Instagram login cannot request publishing permission.");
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
  const allowed = new Set<string>(CUSTOMER_INSTAGRAM_PERMISSIONS);
  const kept = list.filter((item) => allowed.has(item));
  return kept.length ? kept : [...CUSTOMER_INSTAGRAM_PERMISSIONS];
}

export function isCustomerPublishRequest(url: string): boolean {
  return PUBLISH_PATH.test(url);
}

export function customerGraphUrl(path: string): string {
  if (isCustomerPublishRequest(path)) {
    throw new Error("Customer Instagram cannot publish.");
  }
  if (path.startsWith("http://") || path.startsWith("https://")) {
    const url = new URL(path);
    if (url.hostname !== "graph.instagram.com" || isCustomerPublishRequest(url.toString())) {
      throw new Error("Customer Instagram reads graph.instagram.com only.");
    }
    return url.toString();
  }
  const trimmed = path.startsWith("/") ? path : `/${path}`;
  if (isCustomerPublishRequest(trimmed)) {
    throw new Error("Customer Instagram cannot publish.");
  }
  return `${INSTAGRAM_GRAPH_HOST}/${INSTAGRAM_GRAPH_VERSION}${trimmed}`;
}

export function customerGraphReadPlan(igUserId: string): Array<{ method: "GET"; url: string }> {
  const id = igUserId.trim();
  return [
    { method: "GET", url: customerGraphUrl("/me") },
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
