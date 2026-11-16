import { pgTable, text, timestamp, integer, bigserial, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { directClientOrganizationsTable } from "./direct";

/**
 * Server-to-server API between an organization's own system (Lucha Portal) and Hasi
 * (contract Shared\hasi-team\contract\hasi-lucha-v1.yaml, plan §14 `org_api_keys`).
 *
 * Why new tables: Hasi only had person logins (org_accounts with passwords). A server needs its
 * own revocable key, signing secrets with key ids for rotation, a short replay memory and an
 * idempotency store so a retried write runs once. Created at runtime in seed-startup.ts,
 * declared here so drizzle-kit never proposes dropping them.
 */

export const orgApiKeysTable = pgTable("org_api_keys", {
  /** Key id. For signing secrets this is the value sent in `X-Hasi-Key-Id`. */
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => directClientOrganizationsTable.id),
  /** 'api_key' (Lucha → Hasi bearer key) | 'lucha_signing' (Lucha signs to Hasi) | 'hasi_signing' (Hasi signs to Lucha) */
  kind: text("kind").notNull(),
  /** First characters shown to admins; never enough to use the key. */
  prefix: text("prefix").notNull(),
  /** api_key only: SHA-256 hex of the full key. The key itself is never stored. */
  keyHash: text("key_hash"),
  /** Signing secrets only: encrypted at rest (credential-crypto). */
  secretEnc: text("secret_enc"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Set when a replacement is issued: the old key keeps working until then (at most 7 days). */
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
}, (t) => [
  index("org_api_keys_org_kind_idx").on(t.orgId, t.kind),
  uniqueIndex("org_api_keys_key_hash_idx").on(t.keyHash),
]);

/** Signatures of accepted writes, kept 600 s so a copied request is refused (401 `replayed`). */
export const orgRequestSignaturesTable = pgTable("org_request_signatures", {
  signature: text("signature").primaryKey(),
  orgId: text("org_id").notNull(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("org_request_signatures_seen_idx").on(t.seenAt)]);

/** Idempotency-Key store: scoped to org + method + path, kept 7 days; only final answers stored. */
export const orgIdempotencyKeysTable = pgTable("org_idempotency_keys", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  orgId: text("org_id").notNull(),
  method: text("method").notNull(),
  path: text("path").notNull(),
  key: text("key").notNull(),
  /** SHA-256 of query + raw body: the same key with a different request is 409 `idempotency_conflict`. */
  requestHash: text("request_hash").notNull(),
  /** 'in_progress' | 'done' */
  state: text("state").notNull().default("in_progress"),
  responseStatus: integer("response_status"),
  responseBody: jsonb("response_body"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("org_idempotency_keys_scope_idx").on(t.orgId, t.method, t.path, t.key),
  index("org_idempotency_keys_created_idx").on(t.createdAt),
]);
