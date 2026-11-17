/**
 * Calls between Lucha and the provider (plan "Calls between Lucha and the provider", §14
 * direct_case_calls; contract tag Calls, Privacy). Lucha's Telnyx number places and bridges every call;
 * Hasi never has a phone line.
 *
 * - call-target (Lucha staff → provider): the current provider's VERIFIED WhatsApp number, handed to
 *   Lucha's server once for one call (120 s, single use, 10 per case per hour), audited on the visit.
 * - "Call Lucha" (provider → Lucha): Hasi POSTs {integration_base_url}/api/integrations/hasi/calls
 *   (signed, requestId = Idempotency-Key); Lucha answers 202 + callId and rings the provider, then staff.
 * - Outcomes come back on POST /cases/{id}/calls/{luchaCallId}/outcome: stored, `call.*` events (never a
 *   number), and for an unanswered "Call Lucha" a `call_back` staff action plus "Lucha will call you back".
 *
 * Privacy: a number is never stored (last 4 digits only), never in an event, a log line or a stored
 * idempotent answer.
 */
import { createHash, randomBytes } from "crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import {
  db, pool, directAssignmentAuditTable, directAssignmentsTable, directCaseCallsTable, directCasesTable, directClientOrganizationsTable,
  providerProfilesTable, type DirectCase, type DirectCaseCall,
} from "@workspace/db";
import { currentHasiSigningKey, isUniqueViolation, signOrgRequest } from "./orgApi";
import { appendCaseEvent, apiActorTag, caseVisits, currentVisit, stageFor, type ApiActor } from "./orgCases";
import { PROVIDER_ON_CASE } from "./orgCaseMessages";
import { requireStaffAction, resolveOpenStaffActions } from "./orgStaffActions";
import { whatsappVerified } from "./providerWhatsapp";
import { masked } from "./customerPrivacy";
import { generateId } from "./tokens";
import { logger } from "./logger";

export const CALLS_PATH = "/api/integrations/hasi/calls";
export const DISPATCH_CALLS_PATH = "/api/integrations/hasi/dispatch-calls";
/** Contract: a call target is valid 120 s. */
export const CALL_TARGET_TTL_MS = 120_000;
/** Contract: call-target 10 per case per hour. */
export const CALL_TARGETS_PER_CASE_HOUR = 10;
/** After Lucha's 202, how long Hasi waits for an "at once" outcome (outside hours) before saying "calling you now". */
let callOutcomeWaitMs = 2_000;
export function setCallOutcomeWaitForTests(ms?: number) { callOutcomeWaitMs = ms ?? 2_000; }

const last4 = (digits: string) => digits.replace(/\D/g, "").slice(-4);
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const e164 = (digits: string) => `+${digits.replace(/\D/g, "")}`;

// ─── Calling Lucha (signed, injectable for tests) ────────────────────────────

type Fetcher = typeof fetch;
let fetcher: Fetcher = (...a) => fetch(...a);
export function setCallsFetcherForTests(f?: Fetcher) { fetcher = f ?? ((...a) => fetch(...a)); }

export type LuchaAnswer = { kind: "answer"; status: number; body: any } | { kind: "error"; error: string } | { kind: "not_configured" };

/** POSTs to {integration_base_url}{path}, signed with the org's hasi_signing key (https only). */
export async function postSignedToLucha(orgId: string, path: string, payload: unknown, idempotencyKey: string, timeoutMs: number): Promise<LuchaAnswer> {
  const [org] = await db.select({ url: directClientOrganizationsTable.integrationBaseUrl, active: directClientOrganizationsTable.isActive })
    .from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, orgId)).limit(1);
  if (!org?.url || !org.active) return { kind: "not_configured" };
  let base: URL;
  try { base = new URL(org.url); } catch { return { kind: "not_configured" }; }
  if (base.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && base.hostname === "127.0.0.1")) return { kind: "not_configured" };
  const key = await currentHasiSigningKey(orgId);
  if (!key) return { kind: "not_configured" };
  const body = JSON.stringify(payload);
  try {
    const res = await fetcher(new URL(path, base).toString(), {
      method: "POST", body, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json", ...signOrgRequest({ secret: key.secret, keyId: key.keyId, method: "POST", pathWithQuery: path, idempotencyKey, body }) },
    });
    let json: any = null;
    try { json = await res.json(); } catch { json = null; }
    return { kind: "answer", status: res.status, body: json };
  } catch (err) {
    const e = err as { name?: string; message?: string } | null;
    return { kind: "error", error: e?.name === "TimeoutError" || e?.name === "AbortError" ? "timeout" : String(e?.message ?? "network error").slice(0, 200) };
  }
}

// ─── The provider on the case ────────────────────────────────────────────────

type Assignment = typeof directAssignmentsTable.$inferSelect;

/** The provider's verified number as digits, or null (the profile number alone proves nothing). */
export async function verifiedProviderNumber(providerId: string): Promise<{ digits: string; displayName: string } | null> {
  const [p] = await db.select({ whatsapp: providerProfilesTable.whatsapp, verified: providerProfilesTable.whatsappVerifiedNumber, displayName: providerProfilesTable.displayName })
    .from(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).limit(1);
  if (!p || !whatsappVerified({ whatsapp: p.whatsapp, whatsappVerifiedNumber: p.verified })) return null;
  return { digits: p.verified!, displayName: p.displayName };
}

const caseOpen = (c: DirectCase, cur: Assignment | undefined) => !c.cancelledAt && !["closed", "cancelled"].includes(stageFor(c, cur));

// ─── call-target ─────────────────────────────────────────────────────────────

export type CallTargetResult =
  | { ok: true; body: { callTargetId: string; providerNumber: string; providerDisplayName: string; expiresAt: string } }
  | { ok: false; status: number; error: string; message: string; retryAfter?: number };

/**
 * Lucha staff → provider: the current provider's verified number for one call. The same Idempotency-Key
 * gets the same target while it is valid (a retried request is the same hand-over); after 120 s a new
 * request is needed. The hand-over is audited on the visit (who asked, last 4 digits).
 */
export async function issueCallTarget(c: DirectCase, actor: ApiActor, idempotencyKey: string, now = new Date()): Promise<CallTargetResult> {
  const visits = await caseVisits(c.id);
  const cur = currentVisit(visits);
  if (!caseOpen(c, cur)) return { ok: false, status: 409, error: "case_closed", message: "The case is closed." };
  if (!cur?.assignedProviderId || !PROVIDER_ON_CASE.includes(cur.status)) {
    return { ok: false, status: 409, error: "conflict", message: "No provider is on this case yet." };
  }
  const num = await verifiedProviderNumber(cur.assignedProviderId);
  if (!num) return { ok: false, status: 409, error: "conflict", message: "The provider's WhatsApp number is not verified; send them a message instead." };
  const keyHash = sha256(`call-target:${c.id}:${idempotencyKey}`);
  const view = (row: DirectCaseCall) => ({
    ok: true as const,
    body: { callTargetId: row.id, providerNumber: e164(num.digits), providerDisplayName: masked(num.displayName) ?? "", expiresAt: row.expiresAt!.toISOString() },
  });

  const [same] = await db.select().from(directCaseCallsTable).where(and(
    eq(directCaseCallsTable.caseId, c.id), eq(directCaseCallsTable.direction, "staff_to_provider"), eq(directCaseCallsTable.requestKey, keyHash))).limit(1);
  if (same) {
    if (same.providerId !== cur.assignedProviderId || same.numberLast4 !== last4(num.digits) || same.luchaCallId
        || !same.expiresAt || same.expiresAt.getTime() <= now.getTime()) {
      return { ok: false, status: 409, error: "conflict", message: "This call target was already used or has expired; ask again with a new Idempotency-Key." };
    }
    return view(same);
  }

  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(directCaseCallsTable).where(and(
    eq(directCaseCallsTable.caseId, c.id), eq(directCaseCallsTable.direction, "staff_to_provider"),
    sql`${directCaseCallsTable.requestKey} IS NOT NULL`, gt(directCaseCallsTable.createdAt, new Date(now.getTime() - 3600_000))));
  if (n >= CALL_TARGETS_PER_CASE_HOUR) {
    const [oldest] = await db.select({ at: directCaseCallsTable.createdAt }).from(directCaseCallsTable).where(and(
      eq(directCaseCallsTable.caseId, c.id), eq(directCaseCallsTable.direction, "staff_to_provider"),
      sql`${directCaseCallsTable.requestKey} IS NOT NULL`, gt(directCaseCallsTable.createdAt, new Date(now.getTime() - 3600_000))))
      .orderBy(directCaseCallsTable.createdAt).limit(1);
    const retryAfter = oldest ? Math.max(1, Math.ceil((oldest.at.getTime() + 3600_000 - now.getTime()) / 1000)) : 3600;
    return { ok: false, status: 429, error: "rate_limited", message: `At most ${CALL_TARGETS_PER_CASE_HOUR} call targets per case per hour.`, retryAfter };
  }

  const id = `ct_${randomBytes(8).toString("hex")}`;
  const [row] = await db.insert(directCaseCallsTable).values({
    id, orgId: c.orgId, caseId: c.id, assignmentId: cur.id, providerId: cur.assignedProviderId, direction: "staff_to_provider",
    requestKey: keyHash, requestedByLuchaUserId: actor.luchaUserId, requestedByName: actor.displayName, numberLast4: last4(num.digits),
    status: "target_issued", expiresAt: new Date(now.getTime() + CALL_TARGET_TTL_MS), createdAt: now, updatedAt: now,
  }).returning();
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: cur.id, actor: apiActorTag(actor), actorRole: "org_api", action: "org_call_target",
    description: `Provider's number (…${last4(num.digits)}) handed to Lucha's server for one call, asked by ${actor.displayName} (call target ${id})`,
  });
  logger.info({ caseId: c.id, callTargetId: id, last4: last4(num.digits), luchaUserId: actor.luchaUserId }, "call target issued");
  return view(row);
}

// ─── Telling the provider on WhatsApp ────────────────────────────────────────

type Lang = "en" | "es" | "pap";
/** The provider's linked WhatsApp contact (most recent), if any. */
export async function providerWaContact(providerId: string, preferWaId?: string | null): Promise<{ waId: string; language: Lang; lastInboundAt: Date | null } | null> {
  const { providerLinkSql } = await import("./whatsapp/providerLink");
  const r = await pool.query(
    `SELECT wa_id, language, last_inbound_at FROM wa_contacts WHERE provider_id = $1 AND ${providerLinkSql()}
      ORDER BY (wa_id = $2) DESC, last_inbound_at DESC NULLS LAST LIMIT 1`, [providerId, preferWaId ?? ""]);
  const x = r.rows[0] as { wa_id: string; language: string; last_inbound_at: string | null } | undefined;
  if (!x) return null;
  return { waId: x.wa_id, language: (["en", "es", "pap"].includes(x.language) ? x.language : "en") as Lang, lastInboundAt: x.last_inbound_at ? new Date(x.last_inbound_at) : null };
}

/** A short text to the provider inside WhatsApp's 24-hour window (no paid template for this). */
async function tellProvider(providerId: string, key: "dj.call_back", vars: Record<string, string>): Promise<boolean> {
  try {
    const { whatsappEnabled } = await import("./whatsapp/config");
    if (!whatsappEnabled()) return false;
    const c = await providerWaContact(providerId);
    const { windowOpen, sendText } = await import("./whatsapp/cloudApi");
    if (!c || !windowOpen(c.lastInboundAt)) return false;
    const { t } = await import("./whatsapp/bot/messages");
    const { claimForHasi } = await import("./whatsapp/service");
    await claimForHasi(c.waId);
    await sendText(c.waId, t(c.language, key, vars));
    return true;
  } catch (err) {
    logger.warn({ err: String(err), providerId }, "WhatsApp to provider about a call failed");
    return false;
  }
}

// ─── "Call Lucha" (provider → Lucha) ─────────────────────────────────────────

export type CallLuchaResult =
  | { ok: true; callId: string; status: "calling" | "call_back" }
  | { ok: false; reason: "not_found" | "closed" | "not_verified" | "limit" | "unavailable" | "failed" };

/**
 * The provider asks Lucha to call. Only the visit's assigned provider, while the case is open, on their
 * verified number. Lucha answers 202 + callId; outside its hours it posts the outcome (not answered) at
 * once, so Hasi waits a moment for that before saying "Lucha is calling you now".
 */
export async function requestLuchaCall(providerId: string, assignmentId: string): Promise<CallLuchaResult> {
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
  if (!a?.caseId || a.assignedProviderId !== providerId || !PROVIDER_ON_CASE.includes(a.status)) return { ok: false, reason: "not_found" };
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1);
  if (!c) return { ok: false, reason: "not_found" };
  const cur = currentVisit(await caseVisits(c.id));
  if (!caseOpen(c, cur) || cur?.id !== a.id) return { ok: false, reason: "closed" };
  const num = await verifiedProviderNumber(providerId);
  if (!num) return { ok: false, reason: "not_verified" };

  const id = `cl_${randomBytes(8).toString("hex")}`;
  await db.insert(directCaseCallsTable).values({
    id, orgId: c.orgId, caseId: c.id, assignmentId: a.id, providerId, direction: "provider_to_lucha", requestKey: id,
    numberLast4: last4(num.digits), status: "requested",
  });
  const answer = await postSignedToLucha(c.orgId, CALLS_PATH, {
    requestId: id, caseId: c.id, providerNumber: e164(num.digits), providerDisplayName: masked(num.displayName) ?? "",
  }, id, 15_000);
  const callId = answer.kind === "answer" && answer.status === 202 && typeof answer.body?.callId === "string" && answer.body.callId.trim()
    ? answer.body.callId.trim().slice(0, 200) : null;
  if (!callId) {
    const status = answer.kind === "answer" ? answer.status : 0;
    const error = answer.kind === "answer" ? `HTTP ${status}${typeof answer.body?.error === "string" ? ` ${answer.body.error.slice(0, 40)}` : ""}` : answer.kind === "error" ? answer.error : "not configured";
    await db.update(directCaseCallsTable).set({ status: "refused", lastError: error, updatedAt: new Date() }).where(eq(directCaseCallsTable.id, id));
    logger.warn({ caseId: c.id, requestId: id, error }, "Call Lucha refused");
    if (status === 429) return { ok: false, reason: "limit" };
    if (status === 409) return { ok: false, reason: "closed" };
    return { ok: false, reason: answer.kind === "not_configured" ? "unavailable" : "failed" };
  }
  // Lucha's outcome may already have arrived (and claimed this row by its call id).
  try {
    await db.update(directCaseCallsTable).set({ luchaCallId: callId, status: sql`CASE WHEN ${directCaseCallsTable.status} = 'requested' THEN 'started' ELSE ${directCaseCallsTable.status} END`, updatedAt: new Date() })
      .where(eq(directCaseCallsTable.id, id));
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    logger.warn({ caseId: c.id, requestId: id }, "Call Lucha: call id already used on another row");
  }
  await appendCaseEvent(c.id, {
    type: "call.started", data: { callId, direction: "provider_to_lucha" }, actorKind: "provider", actorId: providerId,
    uniqueKey: `call.started:${c.id}:${callId}`,
  });
  // Outside Lucha's hours the outcome (not answered) comes at once: then the provider hears "call back".
  const deadline = Date.now() + callOutcomeWaitMs;
  for (;;) {
    const [row] = await db.select({ answered: directCaseCallsTable.answered, resultAt: directCaseCallsTable.resultAt }).from(directCaseCallsTable).where(eq(directCaseCallsTable.id, id)).limit(1);
    if (row?.resultAt) return { ok: true, callId, status: row.answered ? "calling" : "call_back" };
    if (Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  return { ok: true, callId, status: "calling" };
}

// ─── Outcomes (Lucha → Hasi) ─────────────────────────────────────────────────

export interface CallOutcomeInput {
  direction: "staff_to_provider" | "provider_to_lucha";
  answered: boolean;
  answeredBy?: string;
  durationSeconds?: number;
  cost?: { amount: number; currency: "AWG" | "USD" };
}

export type OutcomeResult = { ok: true } | { ok: false; status: number; error: string; message: string };

/** Finds (or creates) the row for Lucha's call id: a call target or a pending "Call Lucha" request is claimed once. */
async function rowForLuchaCall(c: DirectCase, luchaCallId: string, o: CallOutcomeInput): Promise<DirectCaseCall> {
  const byId = async () => (await db.select().from(directCaseCallsTable)
    .where(and(eq(directCaseCallsTable.orgId, c.orgId), eq(directCaseCallsTable.luchaCallId, luchaCallId))).limit(1))[0];
  const found = await byId();
  if (found) return found;
  const since = new Date(Date.now() - (o.direction === "staff_to_provider" ? 3600_000 : 10 * 60_000));
  // staff_to_provider: the newest unused call target (single use); provider_to_lucha: a request still in flight.
  const [pending] = await db.select({ id: directCaseCallsTable.id }).from(directCaseCallsTable).where(and(
    eq(directCaseCallsTable.caseId, c.id), eq(directCaseCallsTable.direction, o.direction), isNull(directCaseCallsTable.luchaCallId),
    eq(directCaseCallsTable.status, o.direction === "staff_to_provider" ? "target_issued" : "requested"), gt(directCaseCallsTable.createdAt, since),
  )).orderBy(desc(directCaseCallsTable.createdAt)).limit(1);
  try {
    if (pending) {
      const [claimed] = await db.update(directCaseCallsTable).set({ luchaCallId, updatedAt: new Date() })
        .where(and(eq(directCaseCallsTable.id, pending.id), isNull(directCaseCallsTable.luchaCallId))).returning();
      if (claimed) return claimed;
    }
    const cur = currentVisit(await caseVisits(c.id));
    const [row] = await db.insert(directCaseCallsTable).values({
      id: `cl_${randomBytes(8).toString("hex")}`, orgId: c.orgId, caseId: c.id, assignmentId: cur?.id ?? null,
      providerId: cur?.assignedProviderId ?? null, direction: o.direction, luchaCallId, status: "started",
    }).returning();
    return row;
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const again = await byId();
    if (again) return again;
    throw err;
  }
}

/** POST /cases/{id}/calls/{luchaCallId}/outcome. Repeats (same call id) update the row; events are run-once. */
export async function recordCallOutcome(c: DirectCase, luchaCallId: string, o: CallOutcomeInput): Promise<OutcomeResult> {
  const row = await rowForLuchaCall(c, luchaCallId, o);
  if (row.caseId !== c.id || row.direction !== o.direction) {
    return { ok: false, status: 409, error: "conflict", message: "This call id belongs to another case or direction." };
  }
  const first = !row.resultAt;
  const now = new Date();
  await db.update(directCaseCallsTable).set({
    answered: o.answered, status: o.answered ? "completed" : "failed",
    ...(o.answeredBy !== undefined ? { answeredBy: o.answeredBy } : {}),
    ...(o.durationSeconds !== undefined ? { durationSeconds: o.durationSeconds } : {}),
    ...(o.cost ? { costAmount: o.cost.amount, costCurrency: o.cost.currency } : {}),
    resultAt: row.resultAt ?? now, updatedAt: now,
  }).where(eq(directCaseCallsTable.id, row.id));

  const actorKind = o.direction === "provider_to_lucha" ? "provider" as const : "staff" as const;
  const actorId = o.direction === "provider_to_lucha" ? row.providerId : row.requestedByLuchaUserId;
  await appendCaseEvent(c.id, {
    type: "call.started", data: { callId: luchaCallId, direction: o.direction }, actorKind, actorId, uniqueKey: `call.started:${c.id}:${luchaCallId}`,
  });
  await appendCaseEvent(c.id, {
    type: o.answered ? "call.completed" : "call.failed",
    data: {
      callId: luchaCallId, direction: o.direction, answered: o.answered,
      ...(o.durationSeconds !== undefined ? { durationSeconds: o.durationSeconds } : {}),
      ...(o.cost ? { cost: o.cost } : {}),
    },
    actorKind, actorId, uniqueKey: `call.ended:${c.id}:${luchaCallId}`,
  });
  if (!first) return { ok: true };

  if (o.answered) {
    // A provider and Lucha talked: an open call-back request is done.
    await resolveOpenStaffActions(c.id, { kind: "call_back" }, { outcome: "talked", by: "Hasi" });
    return { ok: true };
  }
  if (o.direction === "provider_to_lucha") {
    const [p] = row.providerId ? await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable)
      .where(eq(providerProfilesTable.id, row.providerId)).limit(1) : [];
    // Settled at sign-off (events.md 1): nobody rung outside 08:00–17:00 → "Lucha will call back" + a staff action.
    await requireStaffAction(c, {
      kind: "call_back", subjectKey: `call_back:${c.id}`, visitId: row.assignmentId,
      data: { text: `${masked(p?.displayName ?? "The provider")} tried to call Lucha and nobody took the call. Call them back.` },
    });
    const [told] = await db.update(directCaseCallsTable).set({ providerToldAt: now })
      .where(and(eq(directCaseCallsTable.id, row.id), isNull(directCaseCallsTable.providerToldAt))).returning({ id: directCaseCallsTable.id });
    if (told && row.providerId) {
      const [a] = row.assignmentId ? await db.select({ number: directAssignmentsTable.assignmentNumber }).from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, row.assignmentId)).limit(1) : [];
      await tellProvider(row.providerId, "dj.call_back", { number: a?.number ?? "" });
    }
  }
  return { ok: true };
}
