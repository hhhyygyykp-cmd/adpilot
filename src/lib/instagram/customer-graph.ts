import "server-only";

import { instagramAppId, instagramAppSecret } from "./config";
import { InstagramApiError, publicInstagramError } from "./meta";
import { nonexistingFieldFromGraphError, withoutGraphField } from "./discovery";
import {
  CUSTOMER_INSTAGRAM_PERMISSIONS,
  INSTAGRAM_LOGIN_PROFILE_FIELDS,
  INSTAGRAM_LONG_LIVED_URL,
  INSTAGRAM_REFRESH_URL,
  INSTAGRAM_TOKEN_URL,
  customerGraphUrl,
  customerPermissionsSafe,
  parseInstagramLoginProfile,
  parseInstagramLoginToken,
  type InstagramLoginProfile,
} from "./customer-oauth";

type GraphErrorBody = {
  error?: { message?: string; type?: string; code?: number; error_user_msg?: string };
  error_message?: string;
};

function stripSecrets(text: string): string {
  return text
    .replace(/access_token=[^&\s]+/gi, "access_token=[redacted]")
    .replace(/client_secret=[^&\s]+/gi, "client_secret=[redacted]");
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new InstagramApiError(
      `Instagram returned a non-JSON response (${response.status}).`,
      response.status,
    );
  }
}

function graphMessage(body: unknown, status: number): string {
  const error = (body as GraphErrorBody)?.error;
  const direct = (body as GraphErrorBody)?.error_message;
  return stripSecrets(
    error?.error_user_msg?.trim() ||
      error?.message?.trim() ||
      direct?.trim() ||
      `Instagram API request failed (${status}).`,
  );
}

export async function customerInstagramGet<T>(
  path: string,
  token: string,
  query: Record<string, string | undefined> = {},
): Promise<T> {
  const url = new URL(customerGraphUrl(path));
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  const response = await fetch(url, {
    method: "GET",
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    cache: "no-store",
  });
  const body = await readJson(response);
  if (!response.ok) {
    throw new InstagramApiError(
      graphMessage(body, response.status),
      response.status,
      (body as GraphErrorBody)?.error?.code,
    );
  }
  return body as T;
}

export async function exchangeCustomerAuthorizationCode(input: {
  code: string;
  redirectUri: string;
}): Promise<{ accessToken: string; userId: string; permissions: string[]; expiresIn: number }> {
  const form = new FormData();
  form.set("client_id", instagramAppId());
  form.set("client_secret", instagramAppSecret());
  form.set("grant_type", "authorization_code");
  form.set("redirect_uri", input.redirectUri);
  form.set("code", input.code.replace(/#_$/, "").split("#")[0]);
  const response = await fetch(INSTAGRAM_TOKEN_URL, {
    method: "POST",
    headers: { accept: "application/json" },
    body: form,
    cache: "no-store",
  });
  const body = await readJson(response);
  if (!response.ok) {
    throw new InstagramApiError(
      graphMessage(body, response.status) || "Instagram did not exchange the authorization code.",
      response.status,
    );
  }
  let parsed: { accessToken: string; userId: string; permissions: string[] };
  try {
    parsed = parseInstagramLoginToken(body);
  } catch (error) {
    throw new InstagramApiError(
      error instanceof Error ? error.message : "Instagram did not exchange the authorization code.",
      502,
    );
  }
  let accessToken = parsed.accessToken;
  let expiresIn = 60 * 60;
  try {
    const longLived = await exchangeLongLivedCustomerToken(accessToken);
    if (longLived?.accessToken) {
      accessToken = longLived.accessToken;
      if (longLived.expiresIn > 0) expiresIn = longLived.expiresIn;
    }
  } catch {
    /* A one-hour token still lets the customer finish connecting. */
  }
  const permissions = parsed.permissions.length ? parsed.permissions : [...CUSTOMER_INSTAGRAM_PERMISSIONS];
  if (!customerPermissionsSafe(permissions)) {
    throw new InstagramApiError("Instagram returned a publishing permission. AdPilot did not save this connection.");
  }
  return { accessToken, userId: parsed.userId, permissions, expiresIn };
}

async function exchangeLongLivedCustomerToken(
  shortLived: string,
): Promise<{ accessToken: string; expiresIn: number } | null> {
  const url = new URL(INSTAGRAM_LONG_LIVED_URL);
  url.searchParams.set("grant_type", "ig_exchange_token");
  url.searchParams.set("client_secret", instagramAppSecret());
  url.searchParams.set("access_token", shortLived);
  const response = await fetch(url, {
    method: "GET",
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  const body = (await readJson(response)) as { access_token?: string; expires_in?: number };
  if (!response.ok || !body.access_token) return null;
  return { accessToken: body.access_token, expiresIn: Number(body.expires_in ?? 0) };
}

export async function refreshCustomerToken(
  token: string,
): Promise<{ accessToken: string; expiresIn: number } | null> {
  const url = new URL(INSTAGRAM_REFRESH_URL);
  url.searchParams.set("grant_type", "ig_refresh_token");
  url.searchParams.set("access_token", token);
  const response = await fetch(url, {
    method: "GET",
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  const body = (await readJson(response)) as { access_token?: string; expires_in?: number };
  if (!response.ok || !body.access_token) return null;
  return { accessToken: body.access_token, expiresIn: Number(body.expires_in ?? 0) };
}

export async function fetchCustomerGraphProfile(
  token: string,
  knownIgUserId?: string | null,
): Promise<InstagramLoginProfile> {
  let fields = INSTAGRAM_LOGIN_PROFILE_FIELDS.join(",");
  let lastError: unknown;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const live = await customerInstagramGet<unknown>("/me", token, { fields });
      const profile = parseInstagramLoginProfile(live, knownIgUserId ?? "");
      if (!profile.userId && knownIgUserId) profile.userId = knownIgUserId;
      return profile;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      const badField = nonexistingFieldFromGraphError(message);
      if (!badField) break;
      const next = withoutGraphField(fields, badField);
      if (!next || next === fields) break;
      fields = next;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new InstagramApiError("Instagram did not return a professional profile.");
}

export function customerGraphPublicError(error: unknown, fallback: string): string {
  return publicInstagramError(error, fallback);
}
