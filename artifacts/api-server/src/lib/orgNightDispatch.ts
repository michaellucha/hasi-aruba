/**
 * Night dispatch by phone (plan §11.0, Michael 16 Nov 2026; contract POST /api/integrations/hasi/dispatch-calls
 * and POST /cases/{id}/dispatch-calls/{attemptId}/outcome; events.md dispatch_call.result, offer.*,
 * provider.confirmed via night_call, escalation.raised dispatch_exhausted).
 *
 * When: a Lucha case's current visit is ready to offer (a draft: a new case, or a new visit after Lucha
 * released the provider; nobody invited by an admin yet), it was made during tonight's window
 * (17:00–08:00 Aruba time, every day, no quiet hours) and the urgency is one Michael dials for (urgent).
 * Daytime visits stay with Hasi admins as today (admin invites), or, for a hands-off organization, with
 * Hasi's WhatsApp offers (lib/orgHandsOff); there the night calls also take an urgent draft from before
 * the window, and when the window ends the WhatsApp offers carry on instead of dispatch_exhausted.
 *
 * Who: providers on the organization's enabled list, Direct-approved, with a provider account, who agreed to
 * night calls (provider_profiles.night_calls_at), on their VERIFIED WhatsApp number only, not paused and
 * not on another urgent job. Each provider is called once per visit, one call at a time per case.
 * Ranking (recorded here, see `rankCandidates`): Lucha's preferred provider first; then those who serve the
 * case's area (or all Aruba); then the most past jobs of this trade (Direct category) for this organization;
 * then the fewest open Direct jobs; then name.
 *
 * Keypad 1: Hasi runs the provider's own accept (POST /api/provider/direct/assignments/{id}/accept, the same
 * endpoint the portal and the WhatsApp Accept button use, with its allowlist and race checks) after creating
 * the invite, and answers `accepted` within 3000 ms. The provider then gets the job card on WhatsApp (address,
 * map, location note, guests line). Someone else first: `accepted: false`. Hasi too slow or a technical
 * failure: 503 (Lucha says "we will confirm on WhatsApp") and Hasi settles it on WhatsApp (the job card,
 * with Accept / Decline when the accept did not go through).
 * 2, no answer, voicemail, failed: the next provider. Nobody (left): escalation.raised dispatch_exhausted,
 * a bell (and WhatsApp to HASI_ADMIN_WHATSAPP numbers) for Hasi admins; Lucha tells its own staff. No call
 * to anyone at Lucha.
 *
 * Settings (environment; Michael can change them): NIGHT_DISPATCH_ENABLED (default true),
 * NIGHT_DISPATCH_HOURS (default "17:00-08:00", Aruba time), NIGHT_DISPATCH_URGENCIES (default "urgent"),
 * NIGHT_DISPATCH_MAX_ATTEMPTS (default 10 providers per visit), NIGHT_DISPATCH_ATTEMPT_TIMEOUT_SECONDS
 * (default 180: a call without an outcome counts as failed), HASI_ADMIN_WHATSAPP (numbers, comma-separated).
 */
import { randomBytes } from "crypto";
import { and, asc, eq, gt, gte, inArray, isNull, sql } from "drizzle-orm";
import {
  db, pool, directAssignmentAuditTable, directAssignmentInvitesTable, directAssignmentsTable, directCaseCallsTable, directCaseEventsTable,
  directCasesTable, providerProfilesTable, type DirectCase, type DirectCaseCall,
} from "@workspace/db";
import { appendCaseEvent, areaToAreaId, caseVisits, currentVisit } from "./orgCases";
import { DISPATCH_CALLS_PATH, e164, postSignedToLucha, providerWaContact, verifiedProviderNumber } from "./orgCalls";
import { providerEnabledForOrg } from "./directAccess";
import { whatsappVerified } from "./providerWhatsapp";
import { currentHasiSigningKey } from "./orgApi";
import { masked } from "./customerPrivacy";
import { notify, notifyAdmin } from "./notify";
import { generateId } from "./tokens";
import { logger } from "./logger";

type Assignment = typeof directAssignmentsTable.$inferSelect;

// ─── Settings ────────────────────────────────────────────────────────────────

export interface NightDispatchSettings {
  enabled: boolean; fromMin: number; toMin: number; urgencies: string[]; maxAttempts: number; attemptTimeoutMs: number;
}

const hhmm = (s: string | undefined, fallback: number) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec((s ?? "").trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
};

export function nightDispatchSettings(): NightDispatchSettings {
  const [from, to] = (process.env.NIGHT_DISPATCH_HOURS ?? "17:00-08:00").split("-");
  const max = Number(process.env.NIGHT_DISPATCH_MAX_ATTEMPTS);
  const timeout = Number(process.env.NIGHT_DISPATCH_ATTEMPT_TIMEOUT_SECONDS);
  return {
    enabled: process.env.NIGHT_DISPATCH_ENABLED !== "false",
    fromMin: hhmm(from, 17 * 60), toMin: hhmm(to, 8 * 60),
    urgencies: (process.env.NIGHT_DISPATCH_URGENCIES ?? "urgent").split(",").map((u) => u.trim()).filter(Boolean),
    maxAttempts: Number.isInteger(max) && max > 0 ? max : 10,
    attemptTimeoutMs: (Number.isFinite(timeout) && timeout > 0 ? timeout : 180) * 1000,
  };
}

/** Minutes after midnight, Aruba time (UTC−4 all year). */
export const arubaMinutes = (d: Date) => (d.getUTCHours() * 60 + d.getUTCMinutes() - 240 + 1440) % 1440;

export function isNight(d: Date, s = nightDispatchSettings()): boolean {
  const m = arubaMinutes(d);
  if (s.fromMin === s.toMin) return true; // e.g. "00:00-00:00": the whole day
  return s.fromMin > s.toMin ? m >= s.fromMin || m < s.toMin : m >= s.fromMin && m < s.toMin;
}

/** When tonight's window started (only meaningful while isNight(now)). */
export function nightStart(now: Date, s = nightDispatchSettings()): Date {
  const since = (arubaMinutes(now) - s.fromMin + 1440) % 1440;
  const d = new Date(now.getTime() - since * 60_000);
  d.setUTCSeconds(0, 0);
  return d;
}

// ─── Background work (answers go first; tests can wait for the rest) ─────────

const pending = new Set<Promise<unknown>>();
function later(fn: () => Promise<unknown>) {
  const p = fn().catch((err) => logger.error({ err }, "night dispatch background step failed")).finally(() => pending.delete(p));
  pending.add(p);
}
/** Tests: wait until the steps that run after an answer are done. */
export async function nightDispatchIdle(): Promise<void> {
  while (pending.size) await Promise.all([...pending]);
}

// ─── Candidates ──────────────────────────────────────────────────────────────

export interface Candidate { id: string; displayName: string; digits: string }

/**
 * Providers Hasi may dial for this visit, best first. Eligible: on the organization's enabled list,
 * Direct-approved, a provider account (the accept runs as them), night calls agreed, verified WhatsApp
 * number, not paused, not on another urgent job right now, not called for this visit before.
 * Hands-off daytime offers (lib/orgHandsOff) use the same list and order without the night-call
 * consent (`nightCalls: false`), with the provider already on a draft visit (`first`, e.g. the same
 * provider for a corrective visit) ahead of everyone.
 */
export async function rankCandidates(c: DirectCase, a: Assignment, exclude: Set<string>, opts: { nightCalls?: boolean; first?: string | null } = {}): Promise<Candidate[]> {
  const rows = (await pool.query(
    `SELECT p.id, p.display_name, p.whatsapp, p.whatsapp_verified_number, p.serves_all_aruba
       FROM direct_client_org_providers op JOIN provider_profiles p ON p.id = op.provider_id
      WHERE op.client_org_id = $1 AND op.enabled AND p.has_direct_approved AND NOT p.is_paused
        ${opts.nightCalls === false ? "" : "AND p.night_calls_at IS NOT NULL"} AND p.account_id IS NOT NULL AND p.whatsapp_verified_number IS NOT NULL`, [c.orgId],
  )).rows as { id: string; display_name: string; whatsapp: string | null; whatsapp_verified_number: string; serves_all_aruba: boolean }[];
  const ok = rows.filter((r) => !exclude.has(r.id) && whatsappVerified({ whatsapp: r.whatsapp, whatsappVerifiedNumber: r.whatsapp_verified_number }));
  if (ok.length === 0) return [];
  const ids = ok.map((r) => r.id);
  const busy = new Set(((await pool.query(
    `SELECT DISTINCT assigned_provider_id AS id FROM direct_assignments
      WHERE assigned_provider_id = ANY($1) AND id <> $2 AND priority = 'urgent' AND status IN ('accepted', 'in_progress')`, [ids, a.id])).rows as { id: string }[]).map((r) => r.id));
  const areaId = c.area === "anywhere" ? null : areaToAreaId(c.area);
  const inArea = new Set(areaId ? ((await pool.query("SELECT DISTINCT provider_id AS id FROM provider_areas WHERE provider_id = ANY($1) AND area_id = $2", [ids, areaId])).rows as { id: string }[]).map((r) => r.id) : ids);
  const count = async (q: string, params: unknown[]) => new Map(((await pool.query(q, params)).rows as { id: string; n: number }[]).map((r) => [r.id, Number(r.n)]));
  const trade = await count(
    `SELECT assigned_provider_id AS id, count(*) AS n FROM direct_assignments
      WHERE assigned_provider_id = ANY($1) AND client_org_id = $2 AND direct_category_id = $3
        AND status NOT IN ('draft', 'invited', 'declined', 'cancelled') GROUP BY assigned_provider_id`, [ids, c.orgId, a.directCategoryId ?? ""]);
  const load = await count(
    `SELECT assigned_provider_id AS id, count(*) AS n FROM direct_assignments
      WHERE assigned_provider_id = ANY($1) AND status IN ('accepted', 'in_progress', 'changes_requested', 'completion_rejected')
      GROUP BY assigned_provider_id`, [ids]);
  return ok.filter((r) => !busy.has(r.id))
    .map((r) => ({
      r, key: [opts.first && r.id === opts.first ? 0 : 1, r.id === c.preferredProviderId ? 0 : 1, inArea.has(r.id) || r.serves_all_aruba ? 0 : 1, -(trade.get(r.id) ?? 0), load.get(r.id) ?? 0],
    }))
    .sort((x, y) => {
      for (let i = 0; i < x.key.length; i++) if (x.key[i] !== y.key[i]) return x.key[i] - y.key[i];
      return x.r.display_name.localeCompare(y.r.display_name);
    })
    .map(({ r }) => ({ id: r.id, displayName: r.display_name, digits: r.whatsapp_verified_number }));
}

/** The voice language: the provider's WhatsApp language (Papiamento → Spanish: no Papiamento voice), else their account's. */
async function voiceLanguage(providerId: string, digits: string): Promise<"en" | "es"> {
  const wa = (await pool.query("SELECT language FROM wa_contacts WHERE wa_id = $1 AND provider_id = $2 LIMIT 1", [digits, providerId])).rows[0] as { language?: string } | undefined;
  const lang = wa?.language ?? ((await pool.query(
    "SELECT a.preferred_language AS l FROM provider_profiles p JOIN provider_accounts a ON a.id = p.account_id WHERE p.id = $1", [providerId])).rows[0] as { l?: string } | undefined)?.l;
  return lang === "es" || lang === "pap" ? "es" : "en";
}

// ─── One step for one visit ──────────────────────────────────────────────────

const attemptsOf = (assignmentId: string) => db.select().from(directCaseCallsTable)
  .where(and(eq(directCaseCallsTable.assignmentId, assignmentId), eq(directCaseCallsTable.direction, "night_dispatch")))
  .orderBy(asc(directCaseCallsTable.createdAt));

async function escalated(assignmentId: string): Promise<boolean> {
  const [e] = await db.select({ id: directCaseEventsTable.id }).from(directCaseEventsTable)
    .where(eq(directCaseEventsTable.uniqueKey, `escalation.raised:dispatch_exhausted:${assignmentId}`)).limit(1);
  return !!e;
}

/** Hands-off is on for the organization (lib/orgHandsOff). */
async function handsOffOrg(orgId: string): Promise<boolean> {
  const r = await pool.query("SELECT hands_off FROM direct_client_organizations WHERE id = $1", [orgId]);
  return (r.rows[0] as { hands_off?: boolean } | undefined)?.hands_off === true;
}

async function luchaConfigured(orgId: string): Promise<boolean> {
  const r = await pool.query("SELECT integration_base_url, is_active FROM direct_client_organizations WHERE id = $1", [orgId]);
  const o = r.rows[0] as { integration_base_url: string | null; is_active: boolean } | undefined;
  return !!o?.integration_base_url && o.is_active && !!(await currentHasiSigningKey(orgId));
}

const providerName = async (id: string | null) => id
  ? masked((await db.select({ n: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, id)).limit(1))[0]?.n ?? null)
  : null;

/**
 * Moves one visit's night dispatch on: ends a call that never got an outcome, dials the next provider,
 * or raises dispatch_exhausted. Does nothing once the visit is no longer a draft (someone took it, or an
 * admin invited providers), after Lucha refused to place a call, or after the escalation.
 */
export async function stepVisit(c: DirectCase, a: Assignment, now = new Date(), s = nightDispatchSettings()): Promise<"dialed" | "exhausted" | "waiting" | "done"> {
  const visits = await caseVisits(c.id);
  if (c.cancelledAt || a.status !== "draft" || currentVisit(visits)?.id !== a.id) return "done";
  const attempts = await attemptsOf(a.id);
  const live = attempts.find((x) => x.status === "dialing");
  if (live) {
    if (now.getTime() - live.createdAt.getTime() < s.attemptTimeoutMs) return "waiting";
    // No outcome in time: counted as failed, and the next provider is called.
    const [ended] = await db.update(directCaseCallsTable).set({ status: "timeout", result: "failed", resultAt: now, lastError: "no outcome", updatedAt: now })
      .where(and(eq(directCaseCallsTable.id, live.id), eq(directCaseCallsTable.status, "dialing"), isNull(directCaseCallsTable.result))).returning();
    if (!ended) return "waiting";
    const name = await providerName(live.providerId);
    await appendCaseEvent(c.id, { type: "dispatch_call.result", data: { attemptId: live.id, providerDisplayName: name, result: "failed" }, uniqueKey: `dispatch_call.result:${live.id}` });
    await appendCaseEvent(c.id, { type: "offer.expired", data: { providerDisplayName: name, channel: "call", reason: "no_outcome" }, uniqueKey: `offer.closed:${live.id}` });
    attempts.splice(attempts.indexOf(live), 1, ended);
  }
  if (attempts.some((x) => x.status === "refused") || attempts.some((x) => x.accepted !== null && x.result === "accept")) return "done";
  if (await escalated(a.id)) return "done";
  if (!isNight(now, s)) {
    // Hands-off organization: the daytime WhatsApp offers (lib/orgHandsOff) carry on from here.
    if (await handsOffOrg(c.orgId)) return "done";
    // The window ended while providers were still being called: nobody took it tonight.
    return attempts.length > 0 ? (await exhausted(c, a, attempts.length, true), "exhausted") : "done";
  }
  if (attempts.length >= s.maxAttempts) return (await exhausted(c, a, attempts.length, false), "exhausted");
  // Not called before, and (hands-off) not offered this visit on WhatsApp before (declined or withdrawn).
  const offered = await db.select({ p: directAssignmentInvitesTable.providerId }).from(directAssignmentInvitesTable).where(eq(directAssignmentInvitesTable.assignmentId, a.id));
  const next = (await rankCandidates(c, a, new Set([...attempts.map((x) => x.providerId ?? ""), ...offered.map((x) => x.p)])))[0];
  if (!next) return (await exhausted(c, a, attempts.length, false), "exhausted");
  return (await dial(c, a, next, attempts.length + 1)) ? "dialed" : "done";
}

async function dial(c: DirectCase, a: Assignment, p: Candidate, attempt: number): Promise<boolean> {
  const id = `dc_${randomBytes(8).toString("hex")}`;
  try {
    await db.insert(directCaseCallsTable).values({
      id, orgId: c.orgId, caseId: c.id, assignmentId: a.id, providerId: p.id, direction: "night_dispatch", status: "dialing",
      attempt, numberLast4: p.digits.slice(-4), requestKey: id,
    });
  } catch {
    return false; // another call on this case is live (one at a time)
  }
  const language = await voiceLanguage(p.id, p.digits);
  const answer = await postSignedToLucha(c.orgId, DISPATCH_CALLS_PATH, {
    caseId: c.id, attemptId: id, providerNumber: e164(p.digits), language, trade: c.trade, area: c.area,
  }, id, 10_000);
  if (answer.kind === "answer" && answer.status === 202) {
    await appendCaseEvent(c.id, { type: "offer.sent", data: { providerDisplayName: masked(p.displayName), channel: "call" }, uniqueKey: `offer.sent:${id}` });
    logger.info({ caseId: c.id, attemptId: id, attempt, last4: p.digits.slice(-4) }, "night dispatch call placed");
    return true;
  }
  // Lucha did not place the call (outside its window, case unknown, its error): stop and tell Hasi admins.
  const error = answer.kind === "answer" ? `HTTP ${answer.status}${typeof answer.body?.error === "string" ? ` ${answer.body.error.slice(0, 40)}` : ""}` : answer.kind === "error" ? answer.error : "not configured";
  await db.update(directCaseCallsTable).set({ status: "refused", lastError: error, resultAt: new Date(), updatedAt: new Date() }).where(eq(directCaseCallsTable.id, id));
  logger.warn({ caseId: c.id, attemptId: id, error }, "night dispatch call not placed");
  const auto = await handsOffOrg(c.orgId);
  notifyAdmin({
    eventKey: `night-dispatch-refused:${a.id}`, title: "Night calls stopped",
    body: `${a.assignmentNumber}: Lucha could not place the night call (${error}). ${auto ? "Hasi offers it on WhatsApp from the morning (hands-off); nothing to do." : "Offer the job by hand."}`,
    linkPath: `/admin/direct/assignments/${a.id}`, type: "quote",
  }).catch(() => {});
  return false;
}

/**
 * Nobody accepted (or nobody could be called): escalation for Lucha, a bell and WhatsApp for Hasi admins. Once per visit.
 * Hands-off organization (autonomy round, audit C2): no escalation — the daytime WhatsApp offers (lib/orgHandsOff)
 * take the visit from the morning, without the providers who declined it on a call; only when those run out too
 * is dispatch_exhausted raised (with a no_provider staff action for Lucha). Hasi admins get a notice-only bell
 * and no WhatsApp in the night.
 */
async function exhausted(c: DirectCase, a: Assignment, called: number, windowEnded: boolean): Promise<void> {
  if (await handsOffOrg(c.orgId)) {
    await notifyAdmin({
      eventKey: `night-dispatch-exhausted:${a.id}`, title: "Night calls: nobody took the job",
      body: `${a.assignmentNumber} (${a.propertyName}): ${called === 0 ? "no provider could be called tonight" : `nobody took it on the night calls (${called} called)`}. Hasi offers it on WhatsApp from the morning (hands-off); nothing to do.`,
      linkPath: `/admin/direct/assignments/${a.id}`, type: "quote",
    });
    return;
  }
  const e = await appendCaseEvent(c.id, {
    type: "escalation.raised", data: { reason: "dispatch_exhausted", visitId: a.id, called, ...(windowEnded ? { windowEnded: true } : {}) },
    uniqueKey: `escalation.raised:dispatch_exhausted:${a.id}`,
  });
  if (!e) return;
  const text = called === 0
    ? `${a.assignmentNumber} (${a.propertyName}): no provider could be called tonight (none agreed to night calls with a verified number). It stays open; offer it by hand.`
    : `${a.assignmentNumber} (${a.propertyName}): nobody took it on the night calls (${called} called). It stays open for the morning; offer it by hand.`;
  await notifyAdmin({ eventKey: `night-dispatch-exhausted:${a.id}`, title: "Night calls: nobody took the job", body: text, linkPath: `/admin/direct/assignments/${a.id}`, type: "quote" });
  await whatsappAdmins(text);
}

/** HASI_ADMIN_WHATSAPP: a text inside the 24-hour window, else the approved Utility update template. */
async function whatsappAdmins(text: string): Promise<void> {
  const numbers = (process.env.HASI_ADMIN_WHATSAPP ?? "").split(",").map((n) => n.replace(/\D/g, "")).filter((n) => n.length >= 7);
  if (numbers.length === 0) return;
  const { whatsappEnabled } = await import("./whatsapp/config");
  if (!whatsappEnabled()) return;
  const { sendTemplate, sendText, windowOpen } = await import("./whatsapp/cloudApi");
  const { claimForHasi } = await import("./whatsapp/service");
  const { TEMPLATES } = await import("./whatsapp/providerNotify");
  for (const n of numbers) {
    try {
      await claimForHasi(n);
      const r = await pool.query("SELECT last_inbound_at FROM wa_contacts WHERE wa_id = $1", [n]);
      if (windowOpen((r.rows[0] as { last_inbound_at?: string } | undefined)?.last_inbound_at)) await sendText(n, `Hasi Aruba · Lucha\n🌙 ${text}`);
      else await sendTemplate(n, TEMPLATES.update, "en", ["Night calls: nobody took a Lucha job"]);
    } catch (err) {
      logger.warn({ err: String(err) }, "night dispatch: admin WhatsApp failed");
    }
  }
}

// ─── The tick (15 s case loop) ───────────────────────────────────────────────

/** Starts and moves night dispatch for every visit that needs it. */
export async function nightDispatchTick(now = new Date(), opts: { orgId?: string } = {}): Promise<{ dialed: number; exhausted: number }> {
  const s = nightDispatchSettings();
  if (!s.enabled) return { dialed: 0, exhausted: 0 };
  const ids = new Set<string>();
  if (isNight(now, s) && s.urgencies.length > 0) {
    // Ready tonight: a draft visit of an open Lucha case, made since the window opened, nobody invited.
    // Hands-off organization: also a draft visit from before the window that the daytime WhatsApp
    // offers did not place (no live or accepted invite): the night calls take over until 08:00.
    const ready = await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable)
      .innerJoin(directCasesTable, eq(directCasesTable.id, directAssignmentsTable.caseId))
      .where(and(
        eq(directAssignmentsTable.status, "draft"), isNull(directCasesTable.cancelledAt), isNull(directCasesTable.blockedReason),
        inArray(directCasesTable.urgency, s.urgencies),
        sql`((${directAssignmentsTable.createdAt} >= ${nightStart(now, s).toISOString()}::timestamptz
              AND NOT EXISTS (SELECT 1 FROM direct_assignment_invites i WHERE i.assignment_id = ${directAssignmentsTable.id}))
          OR (EXISTS (SELECT 1 FROM direct_client_organizations o WHERE o.id = ${directCasesTable.orgId} AND o.hands_off)
              AND NOT EXISTS (SELECT 1 FROM direct_assignment_invites i WHERE i.assignment_id = ${directAssignmentsTable.id} AND i.status IN ('invited', 'accepted'))))`,
        ...(opts.orgId ? [eq(directCasesTable.orgId, opts.orgId)] : []),
      )).limit(200);
    for (const r of ready) ids.add(r.id);
  }
  // Visits already being dialled (calls without an outcome, the window ending).
  const going = await db.selectDistinct({ id: directCaseCallsTable.assignmentId }).from(directCaseCallsTable)
    .where(and(eq(directCaseCallsTable.direction, "night_dispatch"), gt(directCaseCallsTable.createdAt, new Date(now.getTime() - 18 * 3600_000)),
      ...(opts.orgId ? [eq(directCaseCallsTable.orgId, opts.orgId)] : [])));
  for (const r of going) if (r.id) ids.add(r.id);

  let dialed = 0, exhaustedN = 0;
  for (const id of ids) {
    try {
      const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, id)).limit(1);
      if (!a?.caseId || a.status !== "draft") continue;
      const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1);
      if (!c || !(await luchaConfigured(c.orgId))) continue;
      const r = await stepVisit(c, a, now, s);
      if (r === "dialed") dialed++;
      if (r === "exhausted") exhaustedN++;
    } catch (err) {
      logger.error({ err, assignmentId: id }, "night dispatch step failed");
    }
  }
  return { dialed, exhausted: exhaustedN };
}

// ─── Keypad outcome (Lucha → Hasi) ───────────────────────────────────────────

export const DISPATCH_RESULTS = ["accept", "decline", "no_answer", "voicemail", "failed"] as const;
export type DispatchResult = typeof DISPATCH_RESULTS[number];
/** Lucha reads `accepted` for 3000 ms; Hasi keeps a margin for the network. */
const ACCEPT_BUDGET_MS = 2_500;

export interface DispatchOutcomeInput { result?: DispatchResult; durationSeconds?: number; cost?: { amount: number; currency: "AWG" | "USD" } }
export type DispatchOutcomeAnswer = { status: number; body: Record<string, unknown> };

/** The provider pressed 1: invite (if needed) and accept as them through the provider's own accept endpoint. */
async function acceptByCall(c: DirectCase, row: DirectCaseCall, deadline: number): Promise<"accepted" | "taken" | "error"> {
  const pid = row.providerId!;
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, row.assignmentId ?? "")).limit(1);
  if (!a || c.cancelledAt || currentVisit(await caseVisits(c.id))?.id !== a.id) return "taken";
  if (a.status !== "draft") {
    return a.assignedProviderId === pid && !["invited", "declined", "cancelled", "draft"].includes(a.status) ? "accepted" : "taken";
  }
  if (!(await providerEnabledForOrg(pid, c.orgId))) return "taken";
  const claimed = await db.transaction(async (tx) => {
    const [u] = await tx.update(directAssignmentsTable).set({ status: "invited", assignedProviderId: pid })
      .where(and(eq(directAssignmentsTable.id, a.id), eq(directAssignmentsTable.status, "draft"))).returning({ id: directAssignmentsTable.id });
    if (!u) return false;
    await tx.insert(directAssignmentInvitesTable).values({ id: generateId(), assignmentId: a.id, providerId: pid, status: "invited" });
    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: a.id, actor: "system:night_dispatch", actorRole: "system", action: "night_dispatch_invite",
      description: `Provider pressed 1 on Lucha's night dispatch call (attempt ${row.id}); invited and accepting for them`,
    });
    return true;
  });
  if (!claimed) return "taken";
  const { providerSession } = await import("./whatsapp/bot/provider");
  const { callApi } = await import("./whatsapp/internalApi");
  const session = await providerSession(pid);
  if (!session) return "error";
  const left = Math.max(deadline - Date.now(), 200);
  const res = await Promise.race([
    callApi("POST", `/provider/direct/assignments/${encodeURIComponent(a.id)}/accept`, { bearer: session.bearer, body: {} }).catch(() => null),
    new Promise<"late">((r) => setTimeout(() => r("late"), left)),
  ]);
  if (res === "late" || res === null) return "error";
  if (res.ok) return "accepted";
  return res.status === 409 || res.status === 403 || res.status === 404 ? "taken" : "error";
}

/** After an accept answer: provider.confirmed (via night_call) and the job card on WhatsApp, or the settlement. */
async function afterAccept(c: DirectCase, row: DirectCaseCall, outcome: "accepted" | "taken" | "error"): Promise<void> {
  const pid = row.providerId!;
  const aId = row.assignmentId!;
  if (outcome === "error") {
    // Settle on WhatsApp: did the accept go through after all?
    await new Promise((r) => setTimeout(r, 1500));
    const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, aId)).limit(1);
    if (a?.assignedProviderId === pid && a.status === "accepted") outcome = "accepted";
    await db.update(directCaseCallsTable).set({ accepted: outcome === "accepted" ? true : null, updatedAt: new Date() }).where(eq(directCaseCallsTable.id, row.id));
    if (outcome === "error") {
      notifyAdmin({
        eventKey: `night-dispatch-accept-failed:${row.id}`, title: "Night call accept not completed",
        body: `${a?.assignmentNumber ?? aId}: the provider pressed 1 but Hasi could not complete the accept. They got the job card on WhatsApp to accept there.`,
        linkPath: `/admin/direct/assignments/${aId}`, type: "quote",
      }).catch(() => {});
      await sendJobCardOnWhatsapp(pid, aId);
      return;
    }
  }
  if (outcome === "accepted") {
    const { syncCase } = await import("./orgCaseSync");
    const [fresh] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)).limit(1);
    if (fresh) await syncCase(fresh);
    await notify({
      recipientType: "provider", recipientId: pid, whatsapp: false, eventKey: `direct:${aId}:night-accepted:${pid}`,
      title: "New Hasi Direct Assignment", body: "You took this job on the night call. The details are in the job.", linkPath: `/provider/direct/${aId}`, type: "quote",
    });
    await sendJobCardOnWhatsapp(pid, aId);
    return;
  }
  // Someone else had it (the call said so); WhatsApp says it too.
  await appendCaseEvent(c.id, { type: "offer.withdrawn", data: { providerDisplayName: await providerName(pid), channel: "call", reason: "taken" }, uniqueKey: `offer.closed:${row.id}` });
  const [a] = await db.select({ n: directAssignmentsTable.assignmentNumber }).from(directAssignmentsTable).where(eq(directAssignmentsTable.id, aId)).limit(1);
  await sendTextOnWhatsapp(pid, "dj.night_taken", { number: a?.n ?? "" });
}

/** The job card (after accept: address, map, location note, guests line) on the provider's verified number. */
async function sendJobCardOnWhatsapp(pid: string, aId: string): Promise<void> {
  try {
    const { whatsappEnabled } = await import("./whatsapp/config");
    if (!whatsappEnabled()) return;
    const num = await verifiedProviderNumber(pid);
    const contact = await providerWaContact(pid, num?.digits);
    const waId = contact?.waId ?? num?.digits;
    if (!waId) return;
    const lang = contact?.language ?? "en";
    const { sendTemplate, templateLang, windowOpen } = await import("./whatsapp/cloudApi");
    const { claimForHasi } = await import("./whatsapp/service");
    const { sendDirectCard } = await import("./whatsapp/bot/direct");
    const { TEMPLATES } = await import("./whatsapp/providerNotify");
    const { titleFor } = await import("./whatsapp/bot/messages");
    await claimForHasi(waId);
    if (windowOpen(contact?.lastInboundAt)) await sendDirectCard(waId, lang, pid, aId);
    // Outside the 24-hour window: the Utility update template; its "Show me" opens the card.
    else await sendTemplate(waId, TEMPLATES.update, templateLang(lang, TEMPLATES.update), [titleFor(templateLang(lang, TEMPLATES.update), "New Hasi Direct Assignment")], { quickReplyPayloads: [`dj:view:${aId}`] });
  } catch (err) {
    logger.warn({ err: String(err), assignmentId: aId }, "night dispatch: WhatsApp job card failed");
  }
}

async function sendTextOnWhatsapp(pid: string, key: "dj.night_taken", vars: Record<string, string>): Promise<void> {
  try {
    const { whatsappEnabled } = await import("./whatsapp/config");
    if (!whatsappEnabled()) return;
    const num = await verifiedProviderNumber(pid);
    const contact = await providerWaContact(pid, num?.digits);
    const { sendText, windowOpen } = await import("./whatsapp/cloudApi");
    if (!contact || !windowOpen(contact.lastInboundAt)) return; // the call already told them; no paid template for this
    const { t } = await import("./whatsapp/bot/messages");
    await sendText(contact.waId, t(contact.language, key, vars));
  } catch (err) {
    logger.warn({ err: String(err) }, "night dispatch: WhatsApp text failed");
  }
}

/**
 * POST /cases/{id}/dispatch-calls/{attemptId}/outcome. `accept` is answered within 3000 ms; other
 * results move on to the next provider after the answer. A repeat of the same result gets the same
 * answer; `cost` may come later on its own.
 */
export async function recordDispatchOutcome(c: DirectCase, attemptId: string, o: DispatchOutcomeInput, startedAt = Date.now()): Promise<DispatchOutcomeAnswer> {
  const [row] = await db.select().from(directCaseCallsTable).where(and(
    eq(directCaseCallsTable.id, attemptId), eq(directCaseCallsTable.caseId, c.id), eq(directCaseCallsTable.direction, "night_dispatch"))).limit(1);
  if (!row) return { status: 404, body: { error: "not_found", message: "No such dispatch call on this case." } };
  const extra = {
    ...(o.durationSeconds !== undefined ? { durationSeconds: o.durationSeconds } : {}),
    ...(o.cost ? { costAmount: o.cost.amount, costCurrency: o.cost.currency } : {}),
  };
  const replay = async (r: DirectCaseCall) => {
    if (Object.keys(extra).length) await db.update(directCaseCallsTable).set({ ...extra, updatedAt: new Date() }).where(eq(directCaseCallsTable.id, r.id));
    return { status: 200, body: r.result === "accept" ? { accepted: r.accepted === true } : {} };
  };
  if (!o.result) return replay(row);
  if (row.result && row.status !== "timeout") {
    if (row.result !== o.result) return { status: 409, body: { error: "conflict", message: `This call already has the result ${row.result}.` } };
    return replay(row);
  }
  if (row.status === "refused") return { status: 409, body: { error: "conflict", message: "Hasi did not place this call." } };
  // A late outcome after Hasi stopped waiting (timeout) still counts: the race rules decide an accept.
  const [claimed] = await db.update(directCaseCallsTable).set({ result: o.result, status: "done", resultAt: new Date(), updatedAt: new Date(), lastError: null, ...extra })
    .where(and(eq(directCaseCallsTable.id, row.id), sql`(${directCaseCallsTable.result} IS NULL OR ${directCaseCallsTable.status} = 'timeout')`)).returning();
  if (!claimed) {
    const [again] = await db.select().from(directCaseCallsTable).where(eq(directCaseCallsTable.id, row.id)).limit(1);
    return again.result === o.result ? replay(again) : { status: 409, body: { error: "conflict", message: `This call already has the result ${again.result}.` } };
  }
  const name = await providerName(row.providerId);
  if (row.status !== "timeout") {
    await appendCaseEvent(c.id, { type: "dispatch_call.result", data: { attemptId: row.id, providerDisplayName: name, result: o.result }, uniqueKey: `dispatch_call.result:${row.id}` });
  } else {
    await appendCaseEvent(c.id, { type: "dispatch_call.result", data: { attemptId: row.id, providerDisplayName: name, result: o.result, late: true }, uniqueKey: `dispatch_call.result:${row.id}:late` });
  }

  if (o.result === "accept") {
    const outcome = await acceptByCall(c, claimed, startedAt + ACCEPT_BUDGET_MS).catch((err) => {
      logger.error({ err, attemptId: row.id }, "night dispatch accept failed");
      return "error" as const;
    });
    await db.update(directCaseCallsTable).set({ accepted: outcome === "accepted" ? true : outcome === "taken" ? false : null, updatedAt: new Date() })
      .where(eq(directCaseCallsTable.id, row.id));
    const elapsed = Date.now() - startedAt;
    if (elapsed > 3000) logger.warn({ attemptId: row.id, elapsed }, "night dispatch accept answered after 3 s; settled on WhatsApp");
    later(() => afterAccept(c, claimed, outcome));
    if (outcome === "error") return { status: 503, body: { error: "unavailable", message: "The accept is not confirmed yet; Hasi confirms it on WhatsApp." } };
    return { status: 200, body: { accepted: outcome === "accepted" } };
  }

  await appendCaseEvent(c.id, {
    type: o.result === "decline" ? "offer.declined" : "offer.expired",
    data: { providerDisplayName: name, channel: "call", ...(o.result === "decline" ? {} : { reason: o.result }) },
    uniqueKey: `offer.closed:${row.id}`,
  });
  // The next provider at once (the 15 s loop would also do it).
  later(async () => {
    const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, row.assignmentId ?? "")).limit(1);
    const [fresh] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)).limit(1);
    if (a && fresh) await stepVisit(fresh, a);
  });
  return { status: 200, body: {} };
}
