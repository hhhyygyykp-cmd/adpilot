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
    if (specifier === "server-only") {
      return { shortCircuit: true, url: "data:text/javascript,export%20default%20%7B%7D" };
    }
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.includes("/src/lib/")) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

let dataDir = "";

test.before(async () => {
  process.env.NODE_ENV = "test";
  dataDir = await mkdtemp(path.join(tmpdir(), "adpilot-db-backup."));
  process.env.ADPILOT_PGLITE_DIR = dataDir;
  const { sql } = await import("../src/lib/db.ts");
  await sql(`select 1`);
  const customer = randomUUID();
  await sql(
    `insert into media_objects (storage_key, mime_type, byte_size, bytes) values ($1, 'image/png', 4, $2)`,
    [`${customer}/sample.png`, Buffer.from([0x89, 0x50, 0x4e, 0x47])],
  );
  await sql(
    `insert into agency_social_accounts (id, platform, ig_user_id, username, status, permissions, token_ciphertext)
     values ($1, 'instagram', '17841459945097389', 'adpilot.ae', 'connected', '[]'::jsonb, 'ciphertext-not-a-secret-value-for-test')
     on conflict (platform) do update set
       ig_user_id = excluded.ig_user_id,
       username = excluded.username,
       status = excluded.status`,
    [randomUUID()],
  );
});

test.after(async () => {
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

test("logical backup encrypts with recovery passphrase", async () => {
  const {
    decryptBackupPayloadWithPassphrase,
    encryptBackupPayloadWithPassphrase,
  } = await import("../src/lib/admin/backup-crypto.ts");
  const { buildLogicalBackup, verifyLogicalBackupManifest } = await import("../src/lib/admin/logical-backup.ts");
  const backup = await buildLogicalBackup(new Date("2026-12-15T18:00:00.000Z"));
  const verified = verifyLogicalBackupManifest(backup.manifest);
  assert.equal(verified.ok, true, verified.issues.join(", "));
  assert.ok(backup.manifest.rowCounts.media_objects >= 1);
  assert.ok(backup.manifest.rowCounts.agency_social_accounts >= 1);
  assert.ok(!backup.manifest.migrations.some((name) => /^02[0-4]_/.test(name)));

  const passphrase = "fixture-recovery-passphrase";
  const encrypted = encryptBackupPayloadWithPassphrase(backup.body, passphrase);
  assert.throws(() => gunzipSync(encrypted), /invalid|unknown|incorrect/i);
  assert.throws(() => decryptBackupPayloadWithPassphrase(encrypted, "wrong-passphrase"));
  const decrypted = decryptBackupPayloadWithPassphrase(encrypted, passphrase);
  const parsed = JSON.parse(gunzipSync(decrypted).toString("utf8"));
  assert.equal(parsed.format, "adpilot-logical-backup-v1");

  const storePath = "/cursor/stores/bc-722a992e-d34d-4782-bc02-e756a3cc0598/internal/adpilot-logical-backup-fixture-sample.json.gz";
  await writeFile(storePath, backup.body);
});

test("isolated restore preserves media_objects and agency_social_accounts", async () => {
  const { decryptBackupPayloadWithPassphrase, encryptBackupPayloadWithPassphrase } = await import(
    "../src/lib/admin/backup-crypto.ts"
  );
  const {
    buildLogicalBackup,
    restoreLogicalBackupTables,
  } = await import("../src/lib/admin/logical-backup.ts");
  const { sql } = await import("../src/lib/db.ts");

  const backup = await buildLogicalBackup(new Date("2026-12-15T19:00:00.000Z"));
  const passphrase = "isolated-restore-passphrase-12";
  const encrypted = encryptBackupPayloadWithPassphrase(backup.body, passphrase);
  const parsed = JSON.parse(
    gunzipSync(decryptBackupPayloadWithPassphrase(encrypted, passphrase)).toString("utf8"),
  );

  const mediaKey = parsed.tables.media_objects[0].storage_key;
  const agencyUser = parsed.tables.agency_social_accounts[0].username;

  await sql(`delete from media_objects`);
  await sql(`delete from agency_social_accounts`);
  const afterDelete = await sql(`select count(*)::int as c from media_objects`);
  assert.equal(afterDelete[0].c, 0);

  await restoreLogicalBackupTables(parsed.tables, ["media_objects", "agency_social_accounts"]);

  const mediaRows = await sql(`select storage_key from media_objects`);
  const agencyRows = await sql(`select username from agency_social_accounts`);
  assert.equal(mediaRows[0].storage_key, mediaKey);
  assert.equal(agencyRows[0].username, agencyUser);
  assert.equal(agencyUser, "adpilot.ae");
});