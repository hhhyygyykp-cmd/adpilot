// Decides how to retry a Postgres query after the live API's empty 500.
// The classifiers never return the driver message: that text can include a host.

const CERT_CODES = new Set([
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
]);

const CONNECTION_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "ETIMEDOUT",
  "ECONNRESET",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

export type DatabaseUrls = { primary: string; direct: string };

export function databaseUrls(env: NodeJS.ProcessEnv = process.env): DatabaseUrls {
  return {
    primary: (env.DATABASE_URL ?? "").trim(),
    direct: (env.DATABASE_URL_UNPOOLED ?? "").trim(),
  };
}

// A file-backed or in-memory database is only for a developer machine.
// The public app must not share one process-local database across visitors.
export function embeddedDatabaseAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  const nodeEnv = (env.NODE_ENV ?? "").trim();
  return nodeEnv === "development" || nodeEnv === "test";
}

export function databaseRequiredError(): Error {
  const error = new Error("AdPilot requires its Postgres database.");
  (error as { code?: string }).code = "DATABASE_REQUIRED";
  return error;
}

export function assertProductionDatabase(env: NodeJS.ProcessEnv = process.env): void {
  if (embeddedDatabaseAllowed(env)) return;
  const urls = databaseUrls(env);
  if (urls.primary || urls.direct) return;
  throw databaseRequiredError();
}

export function errorCode(error: unknown): string {
  if (!error || typeof error !== "object" || !("code" in error)) return "";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : "";
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "";
}

export function isSchemaError(error: unknown): boolean {
  // undefined_table, undefined_column, undefined_schema
  const code = errorCode(error);
  return code === "42P01" || code === "42703" || code === "3F000";
}

export function isUniqueViolation(error: unknown): boolean {
  return errorCode(error) === "23505";
}

export function isCertificateError(error: unknown): boolean {
  if (CERT_CODES.has(errorCode(error))) return true;
  const text = errorText(error).toLowerCase();
  return text.includes("self-signed") || text.includes("self signed") || text.includes("sslmode=verify-ca");
}

export function isSslRequiredError(error: unknown): boolean {
  const text = errorText(error).toLowerCase();
  return text.includes("no encryption") || text.includes("ssl connection is required") || text.includes("ssl off");
}

export function isPreparedStatementError(error: unknown): boolean {
  const text = errorText(error).toLowerCase();
  return text.includes("prepared statement") || text.includes("bind message");
}

export function isConnectionError(error: unknown): boolean {
  return CONNECTION_CODES.has(errorCode(error));
}

export function isFilesystemError(error: unknown): boolean {
  const code = errorCode(error);
  return code === "EROFS" || code === "EACCES" || code === "EPERM" || code === "ENOSPC" || code === "ENOENT";
}

// A Postgres timestamp can come back as a Date the driver could not represent.
// Calling toISOString on that value throws, and the phone then sees an empty 500.
export function isoTimestamp(value: unknown): string | null {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(typeof value === "string" || typeof value === "number" ? value : String(value));
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

// Drop certificate-file parameters and require TLS without verifying the platform CA.
// The authority section (user, password, host) is left untouched.
export function relaxedSslUrl(connectionString: string): string {
  const splitAt = connectionString.indexOf("?");
  const base = splitAt === -1 ? connectionString : connectionString.slice(0, splitAt);
  const query = new URLSearchParams(splitAt === -1 ? "" : connectionString.slice(splitAt + 1));
  query.delete("sslrootcert");
  query.delete("sslcert");
  query.delete("sslkey");
  query.set("sslmode", "no-verify");
  const qs = query.toString();
  return qs ? `${base}?${qs}` : base;
}

export function publicDatabaseError(error: unknown): { status: number; message: string; code: string } {
  if (isUniqueViolation(error)) {
    return { status: 409, message: "An account with this email already exists", code: "23505" };
  }
  const code = errorCode(error);
  return { status: 503, message: "AdPilot could not open its database.", code };
}

export async function recoverDatabaseQuery<T>(input: {
  urls: DatabaseUrls;
  run: (connectionString: string) => Promise<T>;
  migrate: (connectionString: string) => Promise<void>;
}): Promise<T> {
  const start = input.urls.primary || input.urls.direct;
  if (!start) throw new Error("missing database url");
  let url = start;
  let insecure = false;
  let migrated = false;
  let usedDirect = false;
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    const target = insecure ? relaxedSslUrl(url) : url;
    try {
      return await input.run(target);
    } catch (error) {
      lastError = error;
      if (isSchemaError(error) && !migrated) {
        migrated = true;
        await input.migrate(target);
        continue;
      }
      const direct = input.urls.direct;
      if (!usedDirect && direct && direct !== url && (isConnectionError(error) || isPreparedStatementError(error))) {
        usedDirect = true;
        insecure = false;
        url = direct;
        continue;
      }
      // verify-ca without a readable CA file throws in-process, before any connection.
      // That is an empty 500 on the phone. Retry with TLS and no certificate file.
      if (!insecure && (isCertificateError(error) || isSslRequiredError(error) || errorCode(error) === "ENOENT")) {
        insecure = true;
        continue;
      }
      throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("database query failed");
}
