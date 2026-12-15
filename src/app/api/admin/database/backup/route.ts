import { audit } from "@/lib/audit";
import { encryptBackupPayload } from "@/lib/admin/backup-crypto";
import { buildLogicalBackup, verifyLogicalBackupManifest } from "@/lib/admin/logical-backup";
import { requireAdmin } from "@/lib/auth";
import { errorJson } from "@/lib/http";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth && auth.error) return auth.error;

  const limited = await rateLimit(clientKey(request, `admin-db-backup:${auth.customer.id}`), 3, 60 * 60 * 1000);
  if (!limited.ok) return errorJson("Too many backup requests. Try again later.", 429);

  let backup;
  try {
    backup = await buildLogicalBackup();
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "backup_unavailable" || (error as { code?: string }).code === "DATABASE_REQUIRED") {
      return errorJson("Database backup is only available on the published app with Postgres.", 503);
    }
    throw error;
  }

  const verified = verifyLogicalBackupManifest(backup.manifest);
  await audit({
    actorCustomerId: auth.customer.id,
    action: "admin.database_backup",
    entityType: "database",
    metadata: {
      ok: verified.ok,
      tableCount: backup.manifest.tableCount,
      bytesCompressed: backup.manifest.bytesCompressed,
      migrations: backup.manifest.migrations.length,
      issues: verified.issues,
    },
  });

  if (!verified.ok) {
    return errorJson("Backup snapshot failed validation.", 500, { issues: verified.issues });
  }

  const encrypted = encryptBackupPayload(backup.body, auth.session.csrf_token, auth.session.id);
  const filename = backup.filename.replace(/\.json\.gz$/, ".json.gz.enc");

  return new Response(new Uint8Array(encrypted), {
    status: 200,
    headers: {
      "content-type": "application/octet-stream",
      "content-encoding": "identity",
      "cache-control": "private, no-store, max-age=0, must-revalidate",
      "pragma": "no-cache",
      "content-disposition": `attachment; filename="${filename.replace(/"/g, "")}"`,
      "x-adpilot-backup-format": backup.manifest.format,
      "x-adpilot-backup-tables": String(backup.manifest.tableCount),
      "x-adpilot-backup-encrypted": "aes-256-gcm-session",
      // Session row id for local decrypt with CSRF (not key material).
      "x-adpilot-backup-session-id": auth.session.id,
    },
  });
}