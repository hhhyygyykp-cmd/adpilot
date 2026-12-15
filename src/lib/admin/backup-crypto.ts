import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const BACKUP_ENCRYPTION_VERSION = 1 as const;
const MAGIC = Buffer.from("ADPBK1\0", "utf8");

/** Key material stays on the server and in the admin's session cookie only; never sent in the response body. */
export function deriveBackupKey(csrfToken: string, sessionId: string): Buffer {
  return createHash("sha256")
    .update("adpilot-admin-backup-v1\0")
    .update(sessionId)
    .update("\0")
    .update(csrfToken)
    .digest();
}

export function encryptBackupPayload(gzipBody: Buffer, csrfToken: string, sessionId: string): Buffer {
  const key = deriveBackupKey(csrfToken, sessionId);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(gzipBody), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, Buffer.from([BACKUP_ENCRYPTION_VERSION]), iv, tag, encrypted]);
}

export function decryptBackupPayload(blob: Buffer, csrfToken: string, sessionId: string): Buffer {
  if (blob.length < MAGIC.length + 1 + 12 + 16 + 1) throw new Error("backup_too_short");
  if (!blob.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("backup_bad_magic");
  if (blob[MAGIC.length] !== BACKUP_ENCRYPTION_VERSION) throw new Error("backup_bad_version");
  const iv = blob.subarray(MAGIC.length + 1, MAGIC.length + 1 + 12);
  const tag = blob.subarray(MAGIC.length + 1 + 12, MAGIC.length + 1 + 12 + 16);
  const data = blob.subarray(MAGIC.length + 1 + 12 + 16);
  const key = deriveBackupKey(csrfToken, sessionId);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}