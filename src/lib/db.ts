import "server-only";

import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { postgresConnectionString } from "./db-connection.mjs";
import {
  assertProductionDatabase,
  databaseRequiredError,
  databaseUrls,
  embeddedDatabaseAllowed,
  isFilesystemError,
  recoverDatabaseQuery,
} from "./db-recovery";

type GlobalDb = {
  pools?: Map<string, pg.Pool>;
  local?: Promise<PGlite>;
  schema?: Promise<void>;
};

const globalForDb = globalThis as typeof globalThis & { __adpilotDb?: GlobalDb };
const store: GlobalDb = globalForDb.__adpilotDb ?? {};
globalForDb.__adpilotDb = store;

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const urls = databaseUrls();
  if (urls.primary || urls.direct) {
    return recoverDatabaseQuery({
      urls,
      run: (connectionString) => queryPool<T>(connectionString, text, params),
      migrate: ensureSchema,
    });
  }
  assertProductionDatabase();
  store.local ??= startLocal().catch((error: unknown) => {
    store.local = undefined;
    throw error;
  });
  return (await (await store.local).query<T>(text, params)).rows;
}

function queryPool<T>(connectionString: string, text: string, params: unknown[]): Promise<T[]> {
  const pool = poolFor(connectionString);
  return pool.query(text, params).then((result) => result.rows as T[]);
}

function poolFor(connectionString: string): pg.Pool {
  store.pools ??= new Map();
  const existing = store.pools.get(connectionString);
  if (existing) return existing;
  const pool = new pg.Pool({ connectionString: postgresConnectionString(connectionString), max: 5, connectionTimeoutMillis: 8_000 });
  // An idle client error has no request to reject. Leave it unlogged so a URL cannot reach the logs.
  pool.on("error", () => undefined);
  store.pools.set(connectionString, pool);
  return pool;
}

async function ensureSchema(connectionString: string): Promise<void> {
  store.schema ??= applySchema(connectionString).catch((error: unknown) => {
    store.schema = undefined;
    throw error;
  });
  await store.schema;
}

async function applySchema(connectionString: string): Promise<void> {
  const client = new pg.Client({ connectionString: postgresConnectionString(connectionString) });
  await client.connect();
  try {
    await client.query("set lock_timeout = '60s'");
    await client.query("select pg_advisory_lock(7272741)");
    await client.query(
      "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const done = new Set(
      (await client.query<{ name: string }>("select name from schema_migrations")).rows.map((row) => row.name),
    );
    const files = (await readdir("migrations").catch(() => [])).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      await client.query("begin");
      try {
        await client.query(await readFile(path.join("migrations", file), "utf8"));
        await client.query("insert into schema_migrations (name) values ($1)", [file]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
    }
  } finally {
    await client.end();
  }
}

async function startLocal(): Promise<PGlite> {
  if (!embeddedDatabaseAllowed()) throw databaseRequiredError();
  const dataDir = process.env.ADPILOT_PGLITE_DIR?.trim() || path.join(process.cwd(), "data", "pglite");
  try {
    await mkdir(dataDir, { recursive: true });
    return await openLocal(new PGlite(dataDir));
  } catch (error) {
    // A local disk can be read-only. That copy stays on the developer machine.
    if (process.env.ADPILOT_LOCAL_TEST_MODE === "full-live" || !isFilesystemError(error) || !embeddedDatabaseAllowed()) throw error;
    return await openLocal(new PGlite());
  }
}

async function openLocal(db: PGlite): Promise<PGlite> {
  await db.waitReady;
  await db.exec(`
    create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `);
  const files = (await readdir("migrations").catch(() => []))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const applied = await db.query<{ name: string }>(
      "select name from schema_migrations where name = $1",
      [file],
    );
    if (applied.rows.length > 0) continue;
    await db.exec(await readFile(path.join("migrations", file), "utf8"));
    await db.query("insert into schema_migrations (name) values ($1)", [file]);
  }
  return db;
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

// Never replay a transaction after a lost connection or an ambiguous commit.
export async function transaction<T>(run: (query: typeof sql) => Promise<T>): Promise<T> {
  const urls = databaseUrls();
  const url = urls.primary || urls.direct;
  if (!url) {
    await sql("select 1");
    return (await store.local!).transaction(async tx =>
      run(async <Row = Record<string, unknown>>(text: string, params: unknown[] = []) =>
        (await tx.query<Row>(text, params)).rows));
  }
  const client = await poolFor(url).connect();
  try {
    await client.query("begin isolation level read committed");
    const result = await run(async <Row = Record<string, unknown>>(text: string, params: unknown[] = []) =>
      (await client.query(text, params)).rows as Row[]);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally { client.release(); }
}
