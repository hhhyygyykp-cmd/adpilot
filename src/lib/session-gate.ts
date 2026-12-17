import { createHash } from "node:crypto";
import pg from "pg";
import { postgresConnectionString } from "./db-connection.mjs";
import { isAdminEmail } from "./admin";

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
let pool: pg.Pool | undefined;

const lookup = `select c.email from sessions s join customers c on c.id=s.customer_id
  where s.token_hash = $1 and s.expires_at > now() limit 1`;

export async function hasValidSession(token: string | undefined): Promise<boolean> {
  if (!token || !/^[A-Za-z0-9_-]{20,}$/.test(token)) return false;
  const hash = createHash("sha256").update(token).digest("hex");
  try {
    if (databaseUrl) {
      pool ??= new pg.Pool({ connectionString: postgresConnectionString(databaseUrl), max: 2, connectionTimeoutMillis: 8000 });
      const result = await pool.query(lookup, [hash]);
      return Boolean(result.rows[0]) && (process.env.ADPILOT_RESTORE_VERIFY !== "1" || isAdminEmail(result.rows[0].email));
    }
    const { sql } = await import("./db");
    const rows = await sql<{email:string}>(lookup, [hash]);
    return rows.length > 0 && (process.env.ADPILOT_RESTORE_VERIFY !== "1" || isAdminEmail(rows[0].email));
  } catch {
    return false;
  }
}
