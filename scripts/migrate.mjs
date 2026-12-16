import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { postgresConnectionString } from "../src/lib/db-connection.mjs";

const url = process.env.DATABASE_URL?.trim() ?? "";
const files = (await readdir("migrations").catch(() => []))
  .filter((f) => f.endsWith(".sql"))
  .sort();
const requireRestore = process.argv.includes("--restored");
if (requireRestore && (!url || !files.includes("025_media_spending.sql"))) {
  throw new Error("Missing database or migrations");
}
if (url === "" || files.length === 0) {
  console.log("migrate: nothing to do");
  process.exit(0);
}
// The session lock needs a direct connection: DATABASE_URL may go through a
// transaction pooler, which would keep the lock after this script exits.
const client = new pg.Client({
  connectionString: postgresConnectionString(process.env.DATABASE_URL_UNPOOLED?.trim() || url),
});
await client.connect();
try {
  await client.query("set lock_timeout = '60s'");
  await client.query("select pg_advisory_lock(7272741)");
  if (process.env.ADPILOT_TRIAL_PREVIEW === "1") {
    // Never seed public, which must remain empty for the real backup restore.
    const existing = await client.query("select 1 from pg_tables where schemaname='public' limit 1");
    if (existing.rowCount) throw new Error("Preview requires an empty public schema");
    await client.query("create schema if not exists adpilot_trial");
    const schema = await client.query("select current_schema() as name");
    if (schema.rows[0].name !== "adpilot_trial") throw new Error("Incorrect preview schema");
  } else if (requireRestore) {
    const { rows } = await client.query("select name from public.schema_migrations order by name");
    if (!rows.some(row => row.name === "024_official_instagram_distribution.sql") ||
        rows.some((row, index) => row.name !== files[index])) {
      throw new Error("Expected a verified AD Pilot restore before deployment");
    }
  }
  await client.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set(
    (await client.query("select name from schema_migrations")).rows.map(
      (r) => r.name,
    ),
  );
  for (const file of files.filter((f) => !done.has(f))) {
    await client.query("begin");
    try {
      await client.query(await readFile(`migrations/${file}`, "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [
        file,
      ]);
      await client.query("commit");
      console.log(`migrate: applied ${file}`);
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }
} finally {
  await client.end();
}
