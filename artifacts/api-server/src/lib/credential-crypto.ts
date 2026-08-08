/**
 * At-rest encryption for Lucha property credentials.
 *
 * Uses AES-256-GCM with a random 96-bit IV per value. The encryption key is
 * derived from the SESSION_SECRET environment variable via HKDF-SHA256 with a
 * purpose-specific info label, so it is cryptographically independent of the
 * session signing key while reusing the same root secret.
 *
 * Ciphertext format (all stored as a single base64url string):
 *   <12-byte IV> || <ciphertext> || <16-byte auth-tag>
 *
 * Null/empty inputs are stored as null (no encryption overhead for absent values).
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

const ALGO = "aes-256-gcm";
const IV_LEN = 12;  // 96-bit IV recommended for GCM
const TAG_LEN = 16; // 128-bit auth tag (GCM default)

/**
 * Derive a 32-byte AES-256 key from SESSION_SECRET using HKDF-SHA256.
 * Called lazily once and cached.
 */
let _cachedKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  if (_cachedKey) return _cachedKey;

  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.trim().length < 16) {
    throw new Error(
      "SESSION_SECRET is not set or is too short — cannot derive credential encryption key"
    );
  }

  // HKDF: salt = empty (standard for deterministic key derivation), info = purpose label
  const key = Buffer.from(
    hkdfSync("sha256", secret, Buffer.alloc(32), "lucha-property-credentials-v1", 32)
  );
  _cachedKey = key;
  return key;
}

/**
 * Encrypt a plaintext string. Returns a base64url-encoded ciphertext string,
 * or null if the input is null/empty.
 */
export function encryptCredential(plaintext: string | null | undefined): string | null {
  if (!plaintext || plaintext.trim() === "") return null;
  const key = getEncryptionKey();
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext.trim(), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  // Layout: IV || ciphertext || tag
  const combined = Buffer.concat([iv, encrypted, tag]);
  return combined.toString("base64url");
}

/**
 * Decrypt a base64url-encoded ciphertext string previously produced by
 * encryptCredential. Returns null if the input is null/empty.
 * Throws on authentication failure (tampered data).
 */
export function decryptCredential(ciphertext: string | null | undefined): string | null {
  if (!ciphertext || ciphertext.trim() === "") return null;
  const key = getEncryptionKey();
  const buf = Buffer.from(ciphertext, "base64url");
  if (buf.length < IV_LEN + TAG_LEN + 1) {
    throw new Error("Invalid credential ciphertext: too short");
  }
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(buf.length - TAG_LEN);
  const encrypted = buf.subarray(IV_LEN, buf.length - TAG_LEN);
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}

/**
 * Decrypt all credential fields from a DB row. Safe to call with null values.
 * Returns a plain object with decrypted strings (or null).
 */
export function decryptCredentials(row: {
  id: string;
  propertyId: string;
  smartLockCode: string | null;
  keyboxCode: string | null;
  alarmCode: string | null;
  sensitiveNotes: string | null;
  updatedBy: string | null;
  updatedAt: Date | string | null;
} | null | undefined): {
  id: string;
  propertyId: string;
  smartLockCode: string | null;
  keyboxCode: string | null;
  alarmCode: string | null;
  sensitiveNotes: string | null;
  updatedBy: string | null;
  updatedAt: Date | string | null;
} | null {
  if (!row) return null;
  return {
    ...row,
    smartLockCode: decryptCredential(row.smartLockCode),
    keyboxCode: decryptCredential(row.keyboxCode),
    alarmCode: decryptCredential(row.alarmCode),
    sensitiveNotes: decryptCredential(row.sensitiveNotes),
  };
}
