import crypto from "crypto";

/**
 * Generate a cryptographically secure random token.
 * Used for customer status links, provider invite links, completion links, review links.
 */
export function generateSecureToken(length = 32): string {
  return crypto.randomBytes(length).toString("hex");
}

/**
 * Generate a human-friendly request number like HA-1042
 */
export function formatRequestNumber(n: number): string {
  return `HA-${n}`;
}

/**
 * Generate a human-friendly job number like JOB-1042
 */
export function formatJobNumber(n: number): string {
  return `JOB-${n}`;
}

/**
 * Generate a human-friendly statement number like HS-2026-0001
 */
export function formatStatementNumber(year: number, n: number): string {
  return `HS-${year}-${String(n).padStart(4, "0")}`;
}

/**
 * Generate a short unique ID (not for security, for internal IDs)
 */
export function generateId(): string {
  return crypto.randomUUID();
}
