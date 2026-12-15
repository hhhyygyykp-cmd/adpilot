#!/usr/bin/env node
/**
 * Decrypt a recovery-encrypted backup (v2). Pass the same passphrase you chose at download.
 *
 *   node scripts/decrypt-admin-backup.mjs <file.enc> '<your-recovery-passphrase>' > backup.json.gz
 *   gunzip -c backup.json.gz > backup.json
 */
import { createDecipheriv, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";

const [file, passphrase] = process.argv.slice(2);
if (!file || !passphrase) {
  console.error("Usage: node scripts/decrypt-admin-backup.mjs <file.enc> '<recovery-passphrase>'");
  process.exit(1);
}

const MAGIC = Buffer.from("ADPBK1\0", "utf8");
const SALT_BYTES = 16;
const blob = readFileSync(file);
if (!blob.subarray(0, MAGIC.length).equals(MAGIC)) {
  console.error("Not an AdPilot encrypted backup file.");
  process.exit(1);
}
const version = blob[MAGIC.length];
if (version !== 2) {
  console.error("This backup requires recovery passphrase encryption (v2). Re-download from Agency settings.");
  process.exit(1);
}
const salt = blob.subarray(MAGIC.length + 1, MAGIC.length + 1 + SALT_BYTES);
const iv = blob.subarray(MAGIC.length + 1 + SALT_BYTES, MAGIC.length + 1 + SALT_BYTES + 12);
const tag = blob.subarray(
  MAGIC.length + 1 + SALT_BYTES + 12,
  MAGIC.length + 1 + SALT_BYTES + 12 + 16,
);
const data = blob.subarray(MAGIC.length + 1 + SALT_BYTES + 12 + 16);
const key = scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
const decipher = createDecipheriv("aes-256-gcm", key, iv);
decipher.setAuthTag(tag);
process.stdout.write(Buffer.concat([decipher.update(data), decipher.final()]));