import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return next(new URL("./fixtures/empty-server-only.mjs", import.meta.url).href, context);
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.includes("/src/lib/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

process.env.NODE_ENV = "test";
process.env.ADPILOT_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "adpilot-db-backup."));
const { marketingValidationStore } = await import("./fixtures/marketing-validation-store.mjs");
const seeded = await marketingValidationStore(process.env.ADPILOT_PGLITE_DIR);

test.before(async () => {
  const customer = randomUUID();
  await seeded.query(
    `insert into media_objects (storage_key, mime_type, byte_size, bytes) values ($1, 'image/png', 4, $2)`,
    [`${customer}/sample.png`, Buffer.from([0x89, 0x50, 0x4e, 0x47])],
  );
  await seeded.query(
    `insert into agency_social_accounts (id, platform, ig_user_id, username, status, permissions, token_ciphertext)
     values ($1, 'instagram', '17841459945097389', 'adpilot.ae', 'connected', '[]'::jsonb, 'ciphertext-not-a-secret-value-for-test')`,
    [randomUUID()],
  );
  await seeded.close();
});

test.after(async () => {
  await rm(process.env.ADPILOT_PGLITE_DIR, { recursive: true, force: true });
});

test("logical backup is non-empty and includes media and agency tables", async () => {
  const { buildLogicalBackup, verifyLogicalBackupManifest } = await import("../src/lib/admin/logical-backup.ts");
  const backup = await buildLogicalBackup(new Date("2026-12-15T18:00:00.000Z"));
  const verified = verifyLogicalBackupManifest(backup.manifest);
  assert.equal(verified.ok, true, verified.issues.join(", "));
  assert.ok(backup.body.byteLength > 32);
  assert.ok(backup.manifest.rowCounts.media_objects >= 1);
  assert.ok(backup.manifest.rowCounts.agency_social_accounts >= 1);
  assert.ok(backup.manifest.migrations.length >= 1);

  const parsed = JSON.parse(gunzipSync(backup.body).toString("utf8"));
  assert.equal(parsed.format, "adpilot-logical-backup-v1");
  assert.ok(Array.isArray(parsed.tables.media_objects));
  assert.ok(Array.isArray(parsed.tables.agency_social_accounts));

  const storePath = "/cursor/stores/bc-722a992e-d34d-4782-bc02-e756a3cc0598/internal/adpilot-logical-backup-fixture-sample.json.gz";
  await writeFile(storePath, backup.body);
});