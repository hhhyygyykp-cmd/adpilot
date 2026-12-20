import { readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { decryptBackupPayloadWithPassphrase } from "../src/lib/admin/backup-crypto.ts";
import { postgresConnectionString } from "../src/lib/db-connection.mjs";

const migrations = readdirSync("migrations").filter(f => f.endsWith(".sql")).sort();
const spending = "025_media_spending.sql";
const tables = async db => (await db.query(
  "select tablename from pg_tables where schemaname='public' order by tablename"
)).rows.map(row => row.tablename);
const sameKeys = (row, names) => JSON.stringify(Object.keys(row).sort()) === JSON.stringify(names);
const requireValid = (condition, message) => { if (!condition) throw new Error(message); };

async function importRows(db, name, rows) {
  // Only identifiers discovered in the freshly created schema reach SQL.
  requireValid(/^[a-z_]+$/.test(name) && Array.isArray(rows), "Invalid table");
  const columns = (await db.query(
    "select column_name from information_schema.columns where table_schema='public' and table_name=$1",
    [name]
  )).rows.map(c => c.column_name).sort();
  // Bound round trips on private tunnels. Keep binary files out of JSON and
  // validate their returned digest in the same transaction as the import.
  // Import the source policy before applying any later migrations.
  const conflict = name === "media_spending_policy"
    ? " on conflict(id) do update set ceiling=excluded.ceiling" +
      (columns.includes("retired_ceiling") ? ",retired_ceiling=excluded.retired_ceiling" : "")
    : "";
  const sql = "insert into " + name + " overriding system value select * from jsonb_populate_recordset(null::" +
    name + ", $1)" + conflict;
  let batch = [], size = 0;
  async function flush() {
    if (!batch.length) return;
    await db.query(sql, ["[" + batch.join(",") + "]"]);
    batch = [];
    size = 0;
  }
  for (const original of rows) {
    requireValid(sameKeys(original, columns), "Column mismatch in " + name);
    const row = { ...original };
    if (name === "campaigns" && "assistant_conversation_id" in row) row.assistant_conversation_id = null;
    if (name === "media_objects") {
      requireValid(row.bytes?.__bytea === true, "Missing binary data");
      const bytes = Buffer.from(row.bytes.base64, "base64");
      requireValid(bytes.length === row.byte_size && bytes.toString("base64") === row.bytes.base64, "Invalid media");
      const result = await db.query(
        "insert into media_objects(storage_key,mime_type,byte_size,bytes,created_at) values($1,$2,$3,$4,$5) returning sha256(bytes) as digest",
        [row.storage_key,row.mime_type,row.byte_size,bytes,row.created_at]
      );
      requireValid(result.rows[0].digest.equals(createHash("sha256").update(bytes).digest()), "Media digest mismatch");
      continue;
    }
    const encoded = JSON.stringify(row);
    batch.push(encoded);
    size += Buffer.byteLength(encoded);
    if (batch.length >= 250 || size >= 512 * 1024) await flush();
  }
  await flush();
  const count = (await db.query("select count(*) from " + name)).rows[0].count;
  requireValid(Number(count) === rows.length, "Count mismatch in " + name);
}

export async function restore(db, encrypted, passphrase, apply = false) {
  const gzip = decryptBackupPayloadWithPassphrase(encrypted, passphrase);
  const { format, tables: data } = JSON.parse(gunzipSync(gzip).toString("utf8"));
  requireValid(format === "adpilot-logical-backup-v1" && Array.isArray(data?.schema_migrations), "Invalid backup");
  const source = data.schema_migrations.map(row => row.name).sort();
  requireValid(source.includes("009_media_objects.sql") && source.every((f, i) => f === migrations[i]) &&
    migrations.includes(spending), "Unknown migration history");
  await db.query("begin");
  try {
    await db.query("set local search_path = public, pg_catalog");
    await db.query("select pg_advisory_xact_lock(7272741)");
    requireValid(!(await tables(db)).length, "Target must be empty");
    await db.query("create table schema_migrations(name text primary key, applied_at timestamptz not null default now())");
    let journal;
    for (const file of source) {
      let sql = readFileSync("migrations/" + file, "utf8");
      if (file === spending) {
        // Replay the historical ledger verbatim. Install the event trigger after loading history.
        const at = sql.indexOf("create trigger media_charge_events");
        requireValid(at > 0, "Unexpected spending migration");
        journal = sql.slice(at);
        sql = sql.slice(0, at);
      }
      await db.query(sql);
    }
    const names = (await tables(db)).sort();
    requireValid(sameKeys(data, names), "Backup tables do not match the source migrations");
    const edges = (await db.query("select conrelid::regclass::text as child, confrelid::regclass::text as parent from pg_constraint where contype='f' and connamespace='public'::regnamespace")).rows;
    const pending = new Set(names);
    while (pending.size) {
      const name = [...pending].find(table => !edges.some(({ child, parent }) =>
        child === table && pending.has(parent) && !(child === "campaigns" && parent === "assistant_conversations")));
      requireValid(name, "Unexpected foreign key cycle");
      await importRows(db, name, data[name]);
      pending.delete(name);
    }
    const links = data.campaigns.filter(c => c.assistant_conversation_id)
      .map(({id, assistant_conversation_id}) => ({id, assistant_conversation_id}));
    if (links.length) {
      const linked = await db.query(
        "update campaigns c set assistant_conversation_id=l.assistant_conversation_id " +
        "from jsonb_to_recordset($1) as l(id uuid, assistant_conversation_id uuid) where c.id=l.id", [JSON.stringify(links)]);
      requireValid(linked.rowCount === links.length, "Conversation link mismatch");
    }
    if (journal) {
      requireValid(data.media_spending_policy.length === 1, "Missing spending policy");
      await db.query("select setval(pg_get_serial_sequence('media_spending_ledger','id'),coalesce(max(id),1),count(*)>0) from media_spending_ledger");
      await db.query(journal);
    }
    for (const file of migrations.slice(source.length)) {
      await db.query(readFileSync("migrations/" + file, "utf8"));
      await db.query("insert into schema_migrations(name) values ($1)", [file]);
    }
    const missing = await db.query(
      "select 1 from (select storage_key from business_assets union all select storage_key from campaign_creatives " +
      "union all select storage_key from campaign_media_sources " +
      "union all select settings->>'rawStorageKey' from fal_generations where settings->>'rawStorageKey' is not null) " +
      "refs left join media_objects using(storage_key) " +
      "where media_objects.storage_key is null limit 1"
    );
    requireValid(!missing.rowCount, "Referenced media missing");
    const result = { applied: apply, tables: names.length, media: data.media_objects.length, source: source.at(-1), target: migrations.at(-1) };
    await db.query(apply ? "commit" : "rollback");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

async function main() {
  const [file, mode = "--check", ...extra] = process.argv.slice(2);
  const url = process.env.RESTORE_DATABASE_URL;
  if (!url || !file || process.stdin.isTTY || !["--check", "--apply"].includes(mode) || extra.length) {
    throw new Error("Supply RESTORE_DATABASE_URL, an encrypted backup and a passphrase on stdin");
  }
  const db = new pg.Client({ connectionString: postgresConnectionString(url, { NODE_ENV: "production", ADPILOT_PG_ROOT_CERT: process.env.ADPILOT_PG_ROOT_CERT }), connectionTimeoutMillis: 10000 });
  try {
    const key = readFileSync(0, "utf8").replace(/\r?\n$/, "");
    await db.connect();
    console.log(await restore(db, readFileSync(file), key, mode === "--apply"));
  } finally {
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error("Restore failed. Check the encrypted v2 backup, passphrase, TLS, source schema, media and empty target. Verify target state before retrying.");
    process.exitCode = 1;
  });
}
