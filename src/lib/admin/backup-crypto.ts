import "server-only";

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

export const BACKUP_ENCRYPTION_VERSION_SESSION = 1 as const;
export const BACKUP_ENCRYPTION_VERSION_RECOVERY = 2 as const;
const MAGIC = Buffer.from("ADPBK1\0", "utf8");
const SALT_BYTES = 16;

/** Recovery passphrase chosen at download time; never stored server-side. */
export function deriveBackupKeyFromPassphrase(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
}

export function encryptBackupPayloadWithPassphrase(gzipBody: Buffer, passphrase: string): Buffer {
  const salt = randomBytes(SALT_BYTES);
  const key = deriveBackupKeyFromPassphrase(passphrase, salt);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(gzipBody), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([
    MAGIC,
    Buffer.from([BACKUP_ENCRYPTION_VERSION_RECOVERY]),
    salt,
    iv,
    tag,
    encrypted,
  ]);
}

export function decryptBackupPayloadWithPassphrase(blob: Buffer, passphrase: string): Buffer {
  if (blob.length < MAGIC.length + 1 + SALT_BYTES + 12 + 16 + 1) throw new Error("backup_too_short");
  if (!blob.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("backup_bad_magic");
  const version = blob[MAGIC.length];
  if (version !== BACKUP_ENCRYPTION_VERSION_RECOVERY) throw new Error("backup_bad_version");
  const salt = blob.subarray(MAGIC.length + 1, MAGIC.length + 1 + SALT_BYTES);
  const iv = blob.subarray(MAGIC.length + 1 + SALT_BYTES, MAGIC.length + 1 + SALT_BYTES + 12);
  const tag = blob.subarray(
    MAGIC.length + 1 + SALT_BYTES + 12,
    MAGIC.length + 1 + SALT_BYTES + 12 + 16,
  );
  const data = blob.subarray(MAGIC.length + 1 + SALT_BYTES + 12 + 16);
  const key = deriveBackupKeyFromPassphrase(passphrase, salt);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}