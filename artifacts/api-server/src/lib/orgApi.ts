/**
 * Server-to-server API between an organization's system (Lucha Portal) and Hasi.
 * Contract: Shared\hasi-team\contract\hasi-lucha-v1.yaml (auth, signing, replay, idempotency).
 *
 * Lucha → Hasi: `Authorization: Bearer <org API key>` and an HMAC-SHA256 signature with the org's
 * `lucha_signing` secret over five lines:
 *   <timestamp>\n<METHOD>\n<path + query exactly as sent>\n<Idempotency-Key or empty>\n<raw body>
 * Hasi → Lucha: the same signature with the `hasi_signing` secret (`signOrgRequest`).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { and, eq, isNull, or, gt, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { directClientOrganizationsTable, orgApiKeysTable } from "@workspace/db/schema";
import { decryptCredential, encryptCredential } from "./credential-crypto";
import { logger } from "./logger";

export const SIGNATURE_WINDOW_SECONDS = 300;
export const REPLAY_MEMORY_SECONDS = 600;
export const IDEMPOTENCY_DAYS = 7;
export const ROTATION_OVERLAP_DAYS = 7;

export type OrgApiKeyKind = "api_key" | "lucha_signing" | "hasi_signing";

export interface OrgApiContext {
  orgId: string;
  apiKeyId: string;
  signingKeyId: string;
}

export interface OrgApiRequest extends Request {
  orgApi: OrgApiContext;
  rawBody?: Buffer;
}

export function orgApiError(res: Response, status: number, error: string, message: string, details?: unknown): void {
  res.status(status).json(details === undefined ? { error, message } : { error, message, details });
}

/** PostgreSQL unique_violation (23505); Drizzle wraps driver errors, so check err and err.cause. */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

const sha256Hex = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

export function canonicalString(timestamp: string, method: string, pathWithQuery: string, idempotencyKey: string, rawBody: Buffer | string): Buffer {
  const head = `${timestamp}\n${method.toUpperCase()}\n${pathWithQuery}\n${idempotencyKey}\n`;
  return Buffer.concat([Buffer.from(head, "utf8"), Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8")]);
}

export function computeSignature(secret: string, canonical: Buffer): string {
  return createHmac("sha256", secret).update(canonical).digest("hex");
}

/** Headers for a signed request (Hasi → Lucha, and in tests Lucha → Hasi). */
export function signOrgRequest(opts: {
  secret: string; keyId: string; method: string; pathWithQuery: string;
  idempotencyKey?: string; body?: string; timestamp?: number;
}): Record<string, string> {
  const ts = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  const sig = computeSignature(opts.secret, canonicalString(ts, opts.method, opts.pathWithQuery, opts.idempotencyKey ?? "", opts.body ?? ""));
  const headers: Record<string, string> = {
    "X-Hasi-Timestamp": ts,
    "X-Hasi-Key-Id": opts.keyId,
    "X-Hasi-Signature": `v1=${sig}`,
  };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  return headers;
}

// ─── Issuing, rotating, revoking (Hasi admin) ────────────────────────────────

function newId(kind: OrgApiKeyKind): string {
  const p = kind === "api_key" ? "hak" : kind === "lucha_signing" ? "lsk" : "hsk";
  return `${p}_${randomBytes(8).toString("hex")}`;
}

/**
 * Issue a new key of one kind. When `rotate` is set, the organization's current active key of that
 * kind keeps working for ROTATION_OVERLAP_DAYS (signing secrets) or stops at once (`rotate: "now"`).
 * Returns the secret ONCE; Hasi keeps only a hash (API key) or an encrypted copy (signing secret).
 */
export async function issueOrgKey(orgId: string, kind: OrgApiKeyKind, createdBy: string, rotate: "overlap" | "now" | false = false): Promise<{ id: string; secret: string; prefix: string }> {
  const id = newId(kind);
  const secret = kind === "api_key" ? `hasi_${randomBytes(32).toString("base64url")}` : randomBytes(32).toString("base64url");
  const prefix = secret.slice(0, kind === "api_key" ? 12 : 6);
  await db.transaction(async (tx) => {
    if (rotate) {
      const until = rotate === "now" ? new Date() : new Date(Date.now() + ROTATION_OVERLAP_DAYS * 86_400_000);
      await tx.update(orgApiKeysTable)
        .set({ expiresAt: until })
        .where(and(eq(orgApiKeysTable.orgId, orgId), eq(orgApiKeysTable.kind, kind), isNull(orgApiKeysTable.revokedAt),
          or(isNull(orgApiKeysTable.expiresAt), gt(orgApiKeysTable.expiresAt, until))));
    }
    await tx.insert(orgApiKeysTable).values({
      id, orgId, kind, prefix, createdBy,
      keyHash: kind === "api_key" ? sha256Hex(secret) : null,
      secretEnc: kind === "api_key" ? null : encryptCredential(secret),
    });
  });
  return { id, secret, prefix };
}

export async function revokeOrgKey(orgId: string, keyId: string): Promise<boolean> {
  const rows = await db.update(orgApiKeysTable).set({ revokedAt: new Date() })
    .where(and(eq(orgApiKeysTable.id, keyId), eq(orgApiKeysTable.orgId, orgId), isNull(orgApiKeysTable.revokedAt)))
    .returning({ id: orgApiKeysTable.id });
  return rows.length > 0;
}

const usable = () => and(isNull(orgApiKeysTable.revokedAt), or(isNull(orgApiKeysTable.expiresAt), gt(orgApiKeysTable.expiresAt, new Date())));

/** The newest usable `hasi_signing` secret of an organization, for signing Hasi → Lucha requests. */
export async function currentHasiSigningKey(orgId: string): Promise<{ keyId: string; secret: string } | null> {
  const [row] = await db.select().from(orgApiKeysTable)
    .where(and(eq(orgApiKeysTable.orgId, orgId), eq(orgApiKeysTable.kind, "hasi_signing"), usable()))
    .orderBy(sql`${orgApiKeysTable.createdAt} DESC`).limit(1);
  const secret = row ? decryptCredential(row.secretEnc) : null;
  return row && secret ? { keyId: row.id, secret } : null;
}

// ─── Middleware: key + signature + replay ────────────────────────────────────

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

let lastCleanup = 0;
async function cleanupMaybe(): Promise<void> {
  if (Date.now() - lastCleanup < 10 * 60_000) return;
  lastCleanup = Date.now();
  try {
    await db.execute(sql`DELETE FROM org_request_signatures WHERE seen_at < now() - make_interval(secs => ${REPLAY_MEMORY_SECONDS})`);
    await db.execute(sql`DELETE FROM org_idempotency_keys WHERE created_at < now() - make_interval(days => ${IDEMPOTENCY_DAYS})`);
  } catch (err) {
    logger.warn({ err }, "org API cleanup failed");
  }
}

/**
 * Requires a valid org API key and a valid signature from the same organization. Writes are also
 * refused when the same signature was already accepted in the last REPLAY_MEMORY_SECONDS.
 */
export function requireOrgApi() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const auth = req.headers.authorization ?? "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      if (!token) return orgApiError(res, 401, "unauthorized", "API key missing.");

      const [key] = await db.select({ id: orgApiKeysTable.id, orgId: orgApiKeysTable.orgId, lastUsedAt: orgApiKeysTable.lastUsedAt })
        .from(orgApiKeysTable)
        .where(and(eq(orgApiKeysTable.keyHash, sha256Hex(token)), eq(orgApiKeysTable.kind, "api_key"), usable()))
        .limit(1);
      if (!key) return orgApiError(res, 401, "unauthorized", "API key not valid.");

      const [org] = await db.select({ isActive: directClientOrganizationsTable.isActive })
        .from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, key.orgId)).limit(1);
      if (!org?.isActive) return orgApiError(res, 401, "unauthorized", "Organization not active.");

      const ts = String(req.headers["x-hasi-timestamp"] ?? "");
      const keyId = String(req.headers["x-hasi-key-id"] ?? "");
      const sigHeader = String(req.headers["x-hasi-signature"] ?? "");
      if (!/^\d{9,11}$/.test(ts) || !keyId || !sigHeader.startsWith("v1=")) {
        return orgApiError(res, 401, "bad_signature", "Signature headers missing or malformed.");
      }
      if (Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > SIGNATURE_WINDOW_SECONDS) {
        return orgApiError(res, 401, "stale_signature", "Timestamp outside the 300 second window.");
      }

      const [signing] = await db.select({ id: orgApiKeysTable.id, secretEnc: orgApiKeysTable.secretEnc })
        .from(orgApiKeysTable)
        .where(and(eq(orgApiKeysTable.id, keyId), eq(orgApiKeysTable.orgId, key.orgId), eq(orgApiKeysTable.kind, "lucha_signing"), usable()))
        .limit(1);
      const secret = signing ? decryptCredential(signing.secretEnc) : null;
      if (!secret) return orgApiError(res, 401, "bad_signature", "Unknown signing key.");

      const raw = (req as OrgApiRequest).rawBody ?? Buffer.alloc(0);
      const idem = String(req.headers["idempotency-key"] ?? "");
      const expected = computeSignature(secret, canonicalString(ts, req.method, req.originalUrl, idem, raw));
      const given = sigHeader.slice(3);
      const a = Buffer.from(expected, "hex"), b = Buffer.from(given, "hex");
      if (given.length !== expected.length || a.length !== b.length || !timingSafeEqual(a, b)) {
        return orgApiError(res, 401, "bad_signature", "Signature does not match.");
      }

      if (WRITE_METHODS.has(req.method)) {
        const inserted = await db.execute(sql`
          INSERT INTO org_request_signatures (signature, org_id) VALUES (${given}, ${key.orgId})
          ON CONFLICT (signature) DO UPDATE SET seen_at = org_request_signatures.seen_at
            WHERE org_request_signatures.seen_at < now() - make_interval(secs => ${REPLAY_MEMORY_SECONDS})
          RETURNING signature`);
        if (inserted.rows.length === 0) return orgApiError(res, 401, "replayed", "This signed request was already used.");
      }

      if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
        void db.update(orgApiKeysTable).set({ lastUsedAt: new Date() }).where(eq(orgApiKeysTable.id, key.id)).catch(() => {});
      }
      void cleanupMaybe();

      (req as OrgApiRequest).orgApi = { orgId: key.orgId, apiKeyId: key.id, signingKeyId: signing!.id };
      next();
    } catch (err) {
      logger.error({ err }, "org API auth failed");
      orgApiError(res, 503, "unavailable", "Try again shortly.");
    }
  };
}

// ─── Middleware: Idempotency-Key ─────────────────────────────────────────────

const STORED_409 = new Set(["conflict", "stale_state", "undo_approval_first"]);
/** Final answers are stored; 401, 429, 409 in_progress and 5xx are not, so the same key can be retried. */
export function isFinalAnswer(status: number, body: unknown): boolean {
  if (status >= 200 && status < 300) return true;
  if ([400, 403, 404, 422].includes(status)) return true;
  if (status === 409) {
    const code = (body as { error?: unknown } | null)?.error;
    return typeof code === "string" && STORED_409.has(code);
  }
  return false;
}

/** A first call still "in progress" this long is treated as crashed and may be taken over. */
const IN_PROGRESS_TAKEOVER_MS = 2 * 60_000;

/** Must run after requireOrgApi. Every write needs an Idempotency-Key. */
export function orgIdempotency() {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!WRITE_METHODS.has(req.method)) return next();
    const { orgId } = (req as OrgApiRequest).orgApi;
    const key = String(req.headers["idempotency-key"] ?? "").trim();
    if (!key || key.length > 200) return orgApiError(res, 400, "invalid", "Idempotency-Key header is required (at most 200 characters).");

    const path = `${req.baseUrl}${req.path}`;
    const query = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
    const requestHash = sha256Hex(Buffer.concat([Buffer.from(`${query}\n`), (req as OrgApiRequest).rawBody ?? Buffer.alloc(0)]));

    try {
      const claimed = await db.execute(sql`
        INSERT INTO org_idempotency_keys (org_id, method, path, key, request_hash)
        VALUES (${orgId}, ${req.method}, ${path}, ${key}, ${requestHash})
        ON CONFLICT (org_id, method, path, key) DO UPDATE SET created_at = now(), request_hash = EXCLUDED.request_hash
          WHERE org_idempotency_keys.state = 'in_progress'
            AND org_idempotency_keys.request_hash = EXCLUDED.request_hash
            AND org_idempotency_keys.created_at < now() - make_interval(secs => ${IN_PROGRESS_TAKEOVER_MS / 1000})
        RETURNING id`);
      if (claimed.rows.length === 0) {
        const existing = await db.execute(sql`
          SELECT request_hash, state, response_status, response_body FROM org_idempotency_keys
          WHERE org_id = ${orgId} AND method = ${req.method} AND path = ${path} AND key = ${key}`);
        const row = existing.rows[0] as { request_hash: string; state: string; response_status: number | null; response_body: unknown } | undefined;
        if (!row) return orgApiError(res, 409, "in_progress", "Retry this request.");
        if (row.request_hash !== requestHash) {
          return orgApiError(res, 409, "idempotency_conflict", "This Idempotency-Key was used for a different request.");
        }
        if (row.state !== "done" || row.response_status == null) {
          return orgApiError(res, 409, "in_progress", "The first request with this key is still running.");
        }
        res.setHeader("Idempotent-Replayed", "true");
        res.status(row.response_status).json(row.response_body);
        return;
      }
      const id = (claimed.rows[0] as { id: string | number }).id;

      const originalJson = res.json.bind(res);
      let settled = false;
      res.json = ((body: unknown) => {
        if (!settled) {
          settled = true;
          const status = res.statusCode;
          // An answer carrying a secret Hasi keeps only as a hash (e.g. a staff WhatsApp code) is not
          // stored: the route answers a retry with the same key the same way without keeping a copy.
          const done = isFinalAnswer(status, body) && res.locals.orgIdempotencyNoStore !== true
            ? db.execute(sql`UPDATE org_idempotency_keys SET state = 'done', response_status = ${status}, response_body = ${JSON.stringify(body ?? null)}::jsonb, completed_at = now() WHERE id = ${id}`)
            : db.execute(sql`DELETE FROM org_idempotency_keys WHERE id = ${id}`);
          // Store before answering, so a retry that arrives right after the answer sees the result.
          void done.then(() => originalJson(body), (err) => {
            logger.error({ err }, "org API idempotency store failed");
            originalJson(body);
          });
          return res;
        }
        return originalJson(body);
      }) as Response["json"];
      res.on("close", () => {
        if (!settled) void db.execute(sql`DELETE FROM org_idempotency_keys WHERE id = ${id} AND state = 'in_progress'`).catch(() => {});
      });
      next();
    } catch (err) {
      logger.error({ err }, "org API idempotency failed");
      orgApiError(res, 503, "unavailable", "Try again shortly.");
    }
  };
}
