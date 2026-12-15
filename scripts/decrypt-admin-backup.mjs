#!/usr/bin/env node
/**
 * Decrypt a backup downloaded while signed in as admin. Pass the session id and CSRF
 * cookie values from the same browser session — never paste them into chat.
 *
 * Session id: response header x-adpilot-backup-session-id from the same GET (DevTools → Network).
 * CSRF: adpilot_csrf cookie or GET /api/auth/me field "csrf".
 *
 *   node scripts/decrypt-admin-backup.mjs <file.enc> <session_id> <csrf_token> > backup.json.gz
 *   gunzip -c backup.json.gz > backup.json
 */
import { createDecipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [file, sessionId, csrf] = process.argv.slice(2);
if (!file || !sessionId || !csrf) {
  console.error("Usage: node scripts/decrypt-admin-backup.mjs <file.enc> <session_id> <csrf_token>");
  process.exit(1);
}

const MAGIC = Buffer.from("ADPBK1\0", "utf8");
const blob = readFileSync(file);
if (!blob.subarray(0, MAGIC.length).equals(MAGIC)) {
  console.error("Not an AdPilot encrypted backup file.");
  process.exit(1);
}
const iv = blob.subarray(MAGIC.length + 1, MAGIC.length + 1 + 12);
const tag = blob.subarray(MAGIC.length + 1 + 12, MAGIC.length + 1 + 12 + 16);
const data = blob.subarray(MAGIC.length + 1 + 12 + 16);
const key = createHash("sha256")
  .update("adpilot-admin-backup-v1\0")
  .update(sessionId)
  .update("\0")
  .update(csrf)
  .digest();
const decipher = createDecipheriv("aes-256-gcm", key, iv);
decipher.setAuthTag(tag);
process.stdout.write(Buffer.concat([decipher.update(data), decipher.final()]));