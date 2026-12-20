import "server-only";

import { gzipSync } from "node:zlib";
import { sql } from "../db";
import { assertProductionDatabase, databaseUrls, embeddedDatabaseAllowed } from "../db-recovery";

export const LOGICAL_BACKUP_FORMAT = "adpilot-logical-backup-v1" as const;

/** Public-schema tables only; discovery order is alphabetical for stable output. */
export async function listPublicTables(): Promise<string[]> {
  const rows = await sql<{ tablename: string }>(
    `select tablename from pg_tables where schemaname = 'public' order by tablename`,
  );
  return rows.map((row) => row.tablename).filter((name) => /^[a-z_][a-z0-9_]*$/.test(name));
}

function encodeCell(value: unknown): unknown {
  if (value == null) return null;
  if (Buffer.isBuffer(value)) return { __bytea: true, base64: value.toString("base64") };
  if (value instanceof Uint8Array) return { __bytea: true, base64: Buffer.from(value).toString("base64") };
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(encodeCell);
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, cell]) => [key, encodeCell(cell)]));
  }
  return value;
}

export type LogicalBackupManifest = {
  format: typeof LOGICAL_BACKUP_FORMAT;
  generatedAt: string;
  tableCount: number;
  rowCounts: Record<string, number>;
  migrations: string[];
  requiredTables: {
    media_objects: boolean;
    agency_social_accounts: boolean;
  };
  sensitiveColumns: string[];
  bytesCompressed: number;
};

export type LogicalBackupResult = {
  manifest: LogicalBackupManifest;
  body: Buffer;
  filename: string;
};

export function verifyLogicalBackupManifest(manifest: LogicalBackupManifest): {
  ok: boolean;
  issues: string[];
} {
  const issues: string[] = [];
  if (manifest.format !== LOGICAL_BACKUP_FORMAT) issues.push("unknown_format");
  if (manifest.tableCount < 1) issues.push("empty_schema");
  if (!manifest.requiredTables.media_objects) issues.push("missing_media_objects");
  if (!manifest.requiredTables.agency_social_accounts) issues.push("missing_agency_social_accounts");
  if (manifest.bytesCompressed < 32) issues.push("empty_payload");
  return { ok: issues.length === 0, issues };
}

export async function buildLogicalBackup(now = new Date()): Promise<LogicalBackupResult> {
  const urls = databaseUrls();
  if (!urls.primary && !urls.direct) {
    assertProductionDatabase();
    if (!embeddedDatabaseAllowed()) {
      throw new Error("backup_unavailable");
    }
  }

  const tables = await listPublicTables();
  const rowsByTable: Record<string, unknown[]> = {};
  const rowCounts: Record<string, number> = {};

  for (const table of tables) {
    const quoted = `"${table.replace(/"/g, "")}"`;
    const rows = await sql<Record<string, unknown>>(`select * from ${quoted}`);
    rowCounts[table] = rows.length;
    rowsByTable[table] = rows.map((row) => encodeCell(row) as Record<string, unknown>);
  }

  const migrationRows = await sql<{ name: string }>(
    `select name from schema_migrations order by name`,
  );
  const payload = {
    format: LOGICAL_BACKUP_FORMAT,
    generatedAt: now.toISOString(),
    tables: rowsByTable,
  };
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  const body = gzipSync(json, { level: 6 });

  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const manifest: LogicalBackupManifest = {
    format: LOGICAL_BACKUP_FORMAT,
    generatedAt: now.toISOString(),
    tableCount: tables.length,
    rowCounts,
    migrations: migrationRows.map((row) => row.name),
    requiredTables: {
      media_objects: tables.includes("media_objects"),
      agency_social_accounts: tables.includes("agency_social_accounts"),
    },
    sensitiveColumns: ["customers.password_hash", "company_registrations.sealed_details", "agency_social_accounts.token_ciphertext", "sessions.csrf_token"],
    bytesCompressed: body.byteLength,
  };

  return {
    manifest,
    body,
    filename: `adpilot-logical-backup-${stamp}.json.gz`,
  };
}

function decodeCell(value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const row = value as Record<string, unknown>;
    if (row.__bytea === true && typeof row.base64 === "string") {
      return Buffer.from(row.base64, "base64");
    }
  }
  return value;
}

/** Restore selected tables from a logical backup payload (test / disaster-recovery tooling). */
export async function restoreLogicalBackupTables(
  tables: Record<string, unknown[]>,
  onlyTables?: string[],
): Promise<void> {
  const selected = onlyTables ?? Object.keys(tables);
  for (const table of selected) {
    const rows = tables[table];
    if (!rows?.length) continue;
    const safe = table.replace(/"/g, "");
    await sql(`delete from "${safe}"`);
    for (const raw of rows) {
      const row = raw as Record<string, unknown>;
      const keys = Object.keys(row);
      const columns = keys.map((key) => `"${key.replace(/"/g, "")}"`).join(", ");
      const placeholders = keys.map((_, index) => `$${index + 1}`).join(", ");
      const values = keys.map((key) => decodeCell(row[key]));
      await sql(`insert into "${safe}" (${columns}) values (${placeholders})`, values);
    }
  }
}
