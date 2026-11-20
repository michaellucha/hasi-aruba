/**
 * Lucha's AI coordinator (plan §5 "Lucha's AI as coordinator", §6 "AI-proposed actions and the checks
 * Hasi enforces", §14 `ai_coordination_requests`; contract `POST {Lucha}/api/integrations/hasi/coordinate`,
 * `POST /cases/{id}/coordination`, `POST /proposals/{id}/decision`; events `ai.*`, `commitment.changed`,
 * `followup.cancelled`, `case.next_action_changed`). Cost rule (Michael, 16 Nov): the model runs on
 * Lucha's AI and budget; Hasi only asks and checks.
 *
 * - **Asking (case_update, asynchronous):** the 15 s case loop looks at each open case's new events. A
 *   provider or staff message, a report, evidence, a problem, a stage change, a missed arrival, staff
 *   silence (escalations) and similar are triggers; a passed next-action deadline or a missed
 *   commitment is one too. A burst becomes ONE request: Hasi waits until the case has been quiet for
 *   20 s (at most 2 min after the first trigger), and never asks again while Lucha is still thinking
 *   about the last request (2 min). The request carries the CaseContext snapshot; Lucha answers 202 and
 *   later posts the decision to POST /cases/{id}/coordination.
 * - **Asking (staff_question, synchronous):** `askLuchaCoordinator` for slice D (a Lucha staff member
 *   asks on the Hasi WhatsApp number). Waits up to 45 s; returns the answer or "unavailable".
 * - **Outage:** one pending request per case, retried with backoff. Lucha's 503 `unavailable` (switched
 *   off or over budget) counts at once; other failures after LUCHA_AI_OUTAGE_MINUTES (default 5) of
 *   failing. Then each waiting case gets `ai.unavailable` once and a `case_review` staff action (a
 *   person looks instead); Hasi admins are told once. Hasi's reminders and escalations keep running.
 *   When Lucha answers again: `ai.restored` on those cases, the queue is sent. Nothing is decided by silence.
 * - **Deciding:** the decision is refused (409 stale_state) when it is based on an older case state.
 *   Commitments and the next action are stored on the case; follow-ups the coordinator itself created
 *   can be cancelled; every proposal goes through the action checker below. Supervised mode: each
 *   proposal waits for a Lucha person (POST /proposals/{id}/decision). Routine mode: the low-risk ones
 *   (message the provider, ask for evidence, ask a staff member) run at once; the rest still wait.
 * - **Never by the AI (plan §6, Michael):** money (prices, charges, approvals), cancellation, releasing
 *   a provider, entry or access, verification, scope. These are not actions the checker knows; any
 *   such proposal is refused with the reason, and the rest of the decision still applies.
 */
import { createHash, randomBytes } from "crypto";
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import {
  db, pool, aiCoordinationProposalsTable, aiCoordinationRequestsTable, directAssignmentAuditTable, directAssignmentsTable, directCaseStaffActionsTable, directCasesTable,
  directClientOrganizationsTable, directEntryApprovalsTable, providerProfilesTable, type AiCoordinationProposal, type DirectCase,
} from "@workspace/db";
import { currentHasiSigningKey, isUniqueViolation, signOrgRequest } from "./orgApi";
import { apiActorTag, appendCaseEvent, caseVisits, checkStaffActor, currentVisit, stageFor, type ApiActor } from "./orgCases";
import { buildCaseContext, commitmentsOf, type StoredCommitments } from "./orgCaseContext";
import { MESSAGE_SUBJECTS, PROVIDER_ON_CASE, recentOrgMessages, sendCaseMessage } from "./orgCaseMessages";
import { requireStaffAction, resolveOpenStaffActions, resolveStaffAction, staffActionView } from "./orgStaffActions";
import { formatWindow, resolveGuestsStaying, type OccupancySnapshot } from "./orgOccupancy";
import { backoffMs } from "./orgEventDelivery";
import { providerEnabledForOrg } from "./directAccess";
import { masked } from "./customerPrivacy";
import { publishJobEvent } from "./chatService";
import { notifyAdmin } from "./notify";
import { generateId } from "./tokens";
import { logger } from "./logger";

type Assignment = Awaited<ReturnType<typeof caseVisits>>[number];

export const COORDINATE_PATH = "/api/integrations/hasi/coordinate";

// ─── Settings ────────────────────────────────────────────────────────────────

export const AI_MODES = ["off", "supervised", "routine"] as const;
export type AiMode = typeof AI_MODES[number];
const modeOf = (v: unknown): AiMode => (AI_MODES.includes(v as AiMode) ? (v as AiMode) : "off");

/** The contract's proposal actions (CoordinationDecision.proposals[].action). Nothing else is ever executed. */
export const PROPOSAL_ACTIONS = ["message_provider", "offer_next_provider", "request_evidence", "ask_staff", "schedule_visit", "mark_blocked", "set_deadline"] as const;
/** Low-risk: in routine mode these run at once when they pass every check. The others always wait for a person. */
export const ROUTINE_ACTIONS: ReadonlySet<string> = new Set(["message_provider", "request_evidence", "ask_staff"]);
/**
 * Proposed in answer to a manager's own instruction ("give it to …", "it must be done by Friday"): approved in
 * that person's name at once (Michael, 18 Nov 2026: Lucha's people are the coordinator's boss). Every coordinator
 * action; Hasi's checks still apply, and money, cancelling, releasing, entry and verification stay outside them.
 */
export const STAFF_ASKED_ACTIONS: ReadonlySet<string> = new Set(PROPOSAL_ACTIONS);
/** Visit statuses whose deadline can still change. */
const DEADLINE_OPEN = ["draft", "invited", "accepted", "in_progress", "changes_requested", "completion_rejected"];
const arubaDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(d);
const arubaWhen = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/Aruba", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

/** Case events that mean the case may need a next decision (plan §15: after every provider message, staff message, deadline or status change). */
export const TRIGGER_TYPES = [
  "message.created", "visit.started", "visit.report_submitted", "evidence.added", "problem.reported", "provider.confirmed",
  "provider.released", "offer.declined", "offer.expired", "case.stage_changed", "case.reopened", "case.details_changed",
  "handover.decision_needed", "scope_change.requested", "staff_action.resolved", "staff_action.escalated", "escalation.raised",
  "occupancy.conflict", "dispatch_call.result",
  // The coordinator follows everything up (Michael, 18 Nov 2026): a price or a check waiting for Lucha's people,
  // and a provider who is late (Hasi's reminder goes to the coordinator first; lib/directNudges).
  "price.confirmation_needed", "verification.requested", "provider.followup_due",
];

/** Debounce: the case must be quiet this long… */
export const DEBOUNCE_QUIET_MS = 20_000;
/** …but never wait longer than this after the first trigger of a burst. */
export const DEBOUNCE_MAX_WAIT_MS = 2 * 60_000;
/** While Lucha thinks about a sent request (5–30 s per the contract), the case is not asked again for up to this long. */
export const DECISION_WAIT_MS = 2 * 60_000;
/** Contract: Hasi waits up to 45 s for a staff_question answer. */
export const STAFF_QUESTION_TIMEOUT_MS = 45_000;
const CASE_UPDATE_TIMEOUT_MS = 15_000;
/** A missed arrival commitment asks the coordinator this long after the promised time. */
export const COMMITMENT_GRACE_MS = 15 * 60_000;
/** Failures (other than Lucha's own 503 `unavailable`) count as an outage after this long. */
export function outageAfterMs(): number {
  const m = Number(process.env.LUCHA_AI_OUTAGE_MINUTES);
  return (Number.isFinite(m) && m > 0 ? m : 5) * 60_000;
}
/** Lucha staff hold at most this many messages per case per hour (contract rate limit, as POST /messages). */
const MESSAGES_PER_CASE_HOUR = 60;
/** Plan §6: evidence is asked at most twice per item; then the owner decides. */
const EVIDENCE_ASKS_PER_ITEM = 2;

type Fetcher = typeof fetch;
let fetcher: Fetcher = (...a) => fetch(...a);
export function setCoordinatorFetcherForTests(f?: Fetcher) { fetcher = f ?? ((...a) => fetch(...a)); }

const newRequestId = () => `acr_${randomBytes(8).toString("hex")}`;
const newProposalRowId = () => `acp_${randomBytes(8).toString("hex")}`;
const arubaTime = (iso: string | Date) => `${new Intl.DateTimeFormat("en-US", { timeZone: "America/Aruba", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso))} (Aruba time)`;
const isDate = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;

// ─── Organization state ──────────────────────────────────────────────────────

interface AiState { failingSince?: string; unavailableSince?: string }
interface OrgAi { id: string; url: string | null; mode: AiMode; state: AiState; isActive: boolean }

async function orgAi(orgId: string): Promise<OrgAi | null> {
  const [o] = await db.select({
    id: directClientOrganizationsTable.id, url: directClientOrganizationsTable.integrationBaseUrl, mode: directClientOrganizationsTable.aiCoordinationMode,
    state: directClientOrganizationsTable.aiCoordinationState, isActive: directClientOrganizationsTable.isActive,
  }).from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, orgId)).limit(1);
  return o ? { id: o.id, url: o.url, mode: modeOf(o.mode), state: (o.state as AiState | null) ?? {}, isActive: o.isActive } : null;
}

/** "Unavailable since …" for an organization, or null while Lucha's coordinator answers. */
export async function coordinatorUnavailableSince(orgId: string): Promise<string | null> {
  return (await orgAi(orgId))?.state.unavailableSince ?? null;
}

/** Lucha's coordinator is on for this organization and answering: it can follow a case up itself. */
export async function coordinatorActive(orgId: string | null | undefined): Promise<boolean> {
  if (!orgId) return false;
  const o = await orgAi(orgId);
  return Boolean(o && o.isActive && o.url && o.mode !== "off" && !o.state.unavailableSince);
}

// ─── Calling Lucha ───────────────────────────────────────────────────────────

type LuchaReply = { kind: "answer"; status: number; body: any } | { kind: "error"; error: string; timeout: boolean };

/** POSTs to {integration_base_url}/api/integrations/hasi/coordinate, signed with hasi_signing; null when not configured. */
async function postToLucha(org: OrgAi, payload: unknown, timeoutMs: number): Promise<LuchaReply | null> {
  if (!org.url) return null;
  let base: URL;
  try { base = new URL(org.url); } catch { return null; }
  if (base.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && base.hostname === "127.0.0.1")) return null;
  const key = await currentHasiSigningKey(org.id);
  if (!key) return null;
  const body = JSON.stringify(payload);
  try {
    const res = await fetcher(new URL(COORDINATE_PATH, base).toString(), {
      method: "POST", body, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json", ...signOrgRequest({ secret: key.secret, keyId: key.keyId, method: "POST", pathWithQuery: COORDINATE_PATH, body }) },
    });
    let json: any = null;
    try { json = await res.json(); } catch { json = null; }
    return { kind: "answer", status: res.status, body: json };
  } catch (err) {
    const e = err as { name?: string; message?: string } | null;
    const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
    return { kind: "error", error: timeout ? "timeout" : String(e?.message ?? "network error").slice(0, 200), timeout };
  }
}

const isUnavailable = (r: LuchaReply) => r.kind === "answer" && r.status === 503;
const luchaSince = (r: LuchaReply): string => {
  if (r.kind !== "answer") return "";
  const v = r.body?.since ?? r.body?.details?.since;
  return isDate(v) ? new Date(v).toISOString() : "";
};
const errorText = (r: LuchaReply) => (r.kind === "error" ? r.error : `HTTP ${r.status}${typeof r.body?.error === "string" ? ` ${r.body.error.slice(0, 40)}` : ""}`);

// ─── Outage ──────────────────────────────────────────────────────────────────

/** Lucha answered: clears the failure clock; ends an outage once (ai.restored on its cases, admins told). */
async function noteSuccess(orgId: string, now: Date): Promise<void> {
  const org = await orgAi(orgId);
  if (!org || (!org.state.unavailableSince && !org.state.failingSince)) return;
  const since = org.state.unavailableSince;
  if (!since) {
    await pool.query("UPDATE direct_client_organizations SET ai_coordination_state = NULL WHERE id = $1 AND ai_coordination_state->>'unavailableSince' IS NULL", [orgId]);
    return;
  }
  const won = await pool.query("UPDATE direct_client_organizations SET ai_coordination_state = NULL WHERE id = $1 AND ai_coordination_state->>'unavailableSince' = $2 RETURNING id", [orgId, since]);
  if (!won.rowCount) return;
  const told = await pool.query(
    `SELECT DISTINCT e.case_id FROM direct_case_events e JOIN direct_cases c ON c.id = e.case_id
     WHERE c.org_id = $1 AND e.type = 'ai.unavailable' AND e.unique_key = 'ai.unavailable:' || e.case_id || ':' || $2`,
    [orgId, since],
  );
  for (const r of told.rows as { case_id: string }[]) {
    await appendCaseEvent(r.case_id, { type: "ai.restored", data: { since, restoredAt: now.toISOString() }, uniqueKey: `ai.restored:${r.case_id}:${since}` });
  }
  // The waiting requests go out at once.
  await db.update(aiCoordinationRequestsTable).set({ nextAttemptAt: now })
    .where(and(eq(aiCoordinationRequestsTable.orgId, orgId), eq(aiCoordinationRequestsTable.status, "pending")));
  notifyAdmin({
    eventKey: `org-ai-restored:${orgId}:${since}`,
    title: "Lucha's AI coordinator is back",
    body: `Lucha's AI coordinator answers again (unavailable since ${arubaTime(since)}). Cases that waited are being sent to it now.`,
    linkPath: `/admin/direct/client-orgs/${orgId}`,
  }).catch(() => {});
}

/** A failed call. Lucha's 503 `unavailable` is an outage at once; anything else after outageAfterMs() of failing. */
async function noteFailure(orgId: string, now: Date, error: string, unavailableAnswer: { since: string } | null): Promise<void> {
  const org = await orgAi(orgId);
  if (!org || org.state.unavailableSince) return;
  if (unavailableAnswer) return declareUnavailable(orgId, unavailableAnswer.since || org.state.failingSince || now.toISOString(), error);
  const failingSince = org.state.failingSince ?? now.toISOString();
  if (!org.state.failingSince) {
    await pool.query(
      `UPDATE direct_client_organizations SET ai_coordination_state = jsonb_build_object('failingSince', $2::text)
       WHERE id = $1 AND (ai_coordination_state IS NULL OR ai_coordination_state->>'failingSince' IS NULL)`,
      [orgId, failingSince],
    );
  }
  if (now.getTime() - Date.parse(failingSince) >= outageAfterMs()) await declareUnavailable(orgId, failingSince, error);
}

async function declareUnavailable(orgId: string, since: string, error: string): Promise<void> {
  const won = await pool.query(
    `UPDATE direct_client_organizations
     SET ai_coordination_state = jsonb_build_object('unavailableSince', $2::text, 'failingSince', coalesce(ai_coordination_state->>'failingSince', $2::text))
     WHERE id = $1 AND (ai_coordination_state IS NULL OR ai_coordination_state->>'unavailableSince' IS NULL) RETURNING id`,
    [orgId, since],
  );
  if (!won.rowCount) return;
  notifyAdmin({
    eventKey: `org-ai-unavailable:${orgId}:${since}`,
    title: "Lucha's AI coordinator is unavailable",
    body: `Hasi cannot get decisions from Lucha's AI coordinator since ${arubaTime(since)} (${error}). Hasi's reminders and escalations continue; each case waiting for a decision gets a staff action for Lucha's people. Nothing is decided by silence. Lucha switches the coordinator on and sets its budget.`,
    linkPath: `/admin/direct/client-orgs/${orgId}`,
  }).catch(() => {});
}

const TRIGGER_TEXT: Record<string, string> = {
  "message.created": "a new message in the provider conversation", "visit.report_submitted": "the provider reported the work",
  "visit.started": "the provider started", "evidence.added": "new evidence", "problem.reported": "the provider reported a problem",
  "provider.confirmed": "a provider accepted", "provider.released": "the provider was released", "offer.declined": "a provider declined",
  "offer.expired": "an offer expired", "case.stage_changed": "the case moved on", "case.reopened": "the case was reopened",
  "handover.decision_needed": "the provider has not arrived", "staff_action.escalated": "a Lucha decision is late",
  "escalation.raised": "an escalation", "next_action_due": "the next step is overdue", "commitment_missed": "a commitment was missed",
  "price.confirmation_needed": "a price waits for Lucha's confirmation", "verification.requested": "the work waits for Lucha's check",
  "provider.followup_due": "the provider is late: follow up",
};
const triggerText = (t: string | null) => TRIGGER_TEXT[t ?? ""] ?? (t ? t.replace(/[._]/g, " ") : "a change");

/** While unavailable: each case with a waiting request gets ai.unavailable once and a person to look at it. */
async function outageFallback(org: OrgAi, now: Date): Promise<number> {
  const since = org.state.unavailableSince;
  if (!since) return 0;
  const waiting = await db.select().from(aiCoordinationRequestsTable)
    .where(and(eq(aiCoordinationRequestsTable.orgId, org.id), eq(aiCoordinationRequestsTable.status, "pending"), isNotNull(aiCoordinationRequestsTable.caseId)));
  let n = 0;
  for (const r of waiting) {
    const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, r.caseId!)).limit(1);
    if (!c || c.cancelledAt) continue;
    const told = await appendCaseEvent(c.id, { type: "ai.unavailable", data: { since }, uniqueKey: `ai.unavailable:${c.id}:${since}` });
    if (!told) continue;
    n++;
    await requireStaffAction(c, {
      kind: "case_review", subjectKey: `ai_fallback:${c.id}:${since}`, now,
      data: { text: `Lucha's AI coordinator is unavailable since ${arubaTime(since)}, and this case needs a next step (${triggerText(r.trigger)}). Please look at it. Hasi's reminders continue.`, trigger: r.trigger },
    });
  }
  return n;
}

// ─── Triggers and the queue ──────────────────────────────────────────────────

async function watermark(caseId: string): Promise<number> {
  const r = await pool.query("SELECT coalesce(max(trigger_sequence), 0)::int AS w FROM ai_coordination_requests WHERE case_id = $1", [caseId]);
  return (r.rows[0] as { w: number }).w;
}

async function inFlight(caseId: string, now: Date): Promise<boolean> {
  const [r] = await db.select({ id: aiCoordinationRequestsTable.id }).from(aiCoordinationRequestsTable)
    .where(and(eq(aiCoordinationRequestsTable.caseId, caseId), eq(aiCoordinationRequestsTable.status, "sent"),
      gt(aiCoordinationRequestsTable.sentAt, new Date(now.getTime() - DECISION_WAIT_MS)))).limit(1);
  return Boolean(r);
}

/** The case's one pending request: created, or updated with the newer trigger (one burst = one request). */
async function upsertPending(orgId: string, caseId: string, p: { trigger: string; triggerSequence?: number; triggerKey?: string }, now: Date): Promise<void> {
  for (let i = 0; i < 2; i++) {
    const [open] = await db.select().from(aiCoordinationRequestsTable)
      .where(and(eq(aiCoordinationRequestsTable.caseId, caseId), eq(aiCoordinationRequestsTable.status, "pending"))).limit(1);
    if (open) {
      const keys = (open.triggerKeys as string[] | null) ?? [];
      await db.update(aiCoordinationRequestsTable).set({
        trigger: p.trigger, triggerSequence: Math.max(open.triggerSequence, p.triggerSequence ?? 0),
        triggerKeys: p.triggerKey && !keys.includes(p.triggerKey) ? [...keys, p.triggerKey] : keys, updatedAt: now,
      }).where(eq(aiCoordinationRequestsTable.id, open.id));
      return;
    }
    try {
      await db.insert(aiCoordinationRequestsTable).values({
        id: newRequestId(), orgId, caseId, mode: "case_update", trigger: p.trigger, triggerKeys: p.triggerKey ? [p.triggerKey] : [],
        triggerSequence: p.triggerSequence ?? (await watermark(caseId)), status: "pending", nextAttemptAt: now, createdAt: now, updatedAt: now,
      });
      return;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err; // another worker created it: update that one
    }
  }
}

/** New trigger events per case (after its watermark), debounced; plus passed deadlines and missed commitments. */
async function enqueueTriggers(org: OrgAi, now: Date): Promise<number> {
  let n = 0;
  const r = await pool.query(
    `SELECT e.case_id, max(e.sequence)::int AS max_seq, max(e.occurred_at) AS last_at, min(e.occurred_at) AS first_at,
            (array_agg(e.type ORDER BY e.sequence DESC))[1] AS last_type
     FROM direct_case_events e JOIN direct_cases c ON c.id = e.case_id
     WHERE c.org_id = $1 AND c.cancelled_at IS NULL AND coalesce(c.sync_state->>'stage', '') NOT IN ('closed', 'cancelled')
       AND e.type = ANY($2) AND e.actor_kind <> 'ai'
       AND NOT (e.type = 'message.created' AND e.actor_kind = 'system')
       AND NOT (e.type = 'staff_action.resolved' AND e.actor_kind = 'system')
       AND e.occurred_at > $3
       AND e.sequence > coalesce((SELECT max(q.trigger_sequence) FROM ai_coordination_requests q WHERE q.case_id = e.case_id), 0)
     GROUP BY e.case_id`,
    [org.id, TRIGGER_TYPES, new Date(now.getTime() - 24 * 3600_000)],
  );
  for (const row of r.rows as { case_id: string; max_seq: number; last_at: Date; first_at: Date; last_type: string }[]) {
    if (await inFlight(row.case_id, now)) continue;
    const quiet = now.getTime() - new Date(row.last_at).getTime() >= DEBOUNCE_QUIET_MS;
    const waitedLongEnough = now.getTime() - new Date(row.first_at).getTime() >= DEBOUNCE_MAX_WAIT_MS;
    if (!quiet && !waitedLongEnough) continue;
    await upsertPending(org.id, row.case_id, { trigger: row.last_type, triggerSequence: row.max_seq }, now);
    n++;
  }

  // Deadlines: the coordinator's next step is overdue, or a commitment was missed (once per time).
  const open = await db.select().from(directCasesTable).where(and(
    eq(directCasesTable.orgId, org.id), isNull(directCasesTable.cancelledAt),
    sql`coalesce(${directCasesTable.syncState}->>'stage', '') NOT IN ('closed', 'cancelled')`,
    or(isNotNull(directCasesTable.nextAction), isNotNull(directCasesTable.commitments)),
  )).limit(500);
  for (const c of open) {
    const due: [string, string][] = [];
    const na = c.nextAction as { dueAt?: unknown } | null;
    if (na && isDate(na.dueAt) && Date.parse(na.dueAt) <= now.getTime()) due.push(["next_action_due", `next_action_due:${na.dueAt}`]);
    const cm = commitmentsOf(c);
    if (cm.visitId && (cm.arrivalBy || cm.completeBy)) {
      const cur = currentVisit(await caseVisits(c.id));
      if (cur?.id === cm.visitId) {
        if (cm.arrivalBy && Date.parse(cm.arrivalBy) + COMMITMENT_GRACE_MS <= now.getTime() && cur.status === "accepted") {
          due.push(["commitment_missed", `commitment_missed:arrival:${cm.arrivalBy}`]);
        }
        if (cm.completeBy && Date.parse(cm.completeBy) <= now.getTime() && ["accepted", "in_progress", "changes_requested", "completion_rejected"].includes(cur.status)) {
          due.push(["commitment_missed", `commitment_missed:completion:${cm.completeBy}`]);
        }
      }
    }
    for (const [trigger, key] of due) {
      const seen = await pool.query("SELECT 1 FROM ai_coordination_requests WHERE case_id = $1 AND trigger_keys @> $2::jsonb LIMIT 1", [c.id, JSON.stringify([key])]);
      if (seen.rowCount) continue;
      await upsertPending(org.id, c.id, { trigger, triggerKey: key }, now);
      n++;
    }
  }
  return n;
}

/** The snapshot's fingerprint, without short-lived links, delivery states or sequence numbers. */
export function snapshotHash(snapshot: unknown): string {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as object).sort()) {
        if (["url", "delivery", "sequence", "updatedAt"].includes(k)) continue;
        out[k] = strip((v as Record<string, unknown>)[k]);
      }
      return out;
    }
    return v;
  };
  return createHash("sha256").update(JSON.stringify(strip(snapshot))).digest("hex");
}

/** Sends the due pending requests (oldest first). While failing, one probe per run. */
async function sendPending(org: OrgAi, now: Date): Promise<number> {
  const rows = await db.select().from(aiCoordinationRequestsTable).where(and(
    eq(aiCoordinationRequestsTable.orgId, org.id), eq(aiCoordinationRequestsTable.status, "pending"),
    or(isNull(aiCoordinationRequestsTable.nextAttemptAt), lte(aiCoordinationRequestsTable.nextAttemptAt, now)),
  )).orderBy(aiCoordinationRequestsTable.createdAt).limit(25);
  let sent = 0;
  for (const r of rows) {
    const skip = (why: string) => db.update(aiCoordinationRequestsTable).set({ status: "skipped", lastError: why, updatedAt: now }).where(eq(aiCoordinationRequestsTable.id, r.id));
    const [c] = r.caseId ? await db.select().from(directCasesTable).where(eq(directCasesTable.id, r.caseId)).limit(1) : [];
    if (!c || c.cancelledAt) { await skip("case closed"); continue; }
    if (await inFlight(c.id, now)) continue;
    const snapshot = await buildCaseContext(c);
    if (["closed", "cancelled"].includes(snapshot.case.stage)) { await skip("case closed"); continue; }
    const hash = snapshotHash(snapshot);
    const [last] = await db.select({ h: aiCoordinationRequestsTable.inputHash }).from(aiCoordinationRequestsTable)
      .where(and(eq(aiCoordinationRequestsTable.caseId, c.id), isNotNull(aiCoordinationRequestsTable.sentAt), eq(aiCoordinationRequestsTable.mode, "case_update")))
      .orderBy(desc(aiCoordinationRequestsTable.sentAt)).limit(1);
    if (last?.h === hash) { await skip("unchanged since the last request"); continue; }

    const reply = await postToLucha(org, { caseId: c.id, mode: "case_update", trigger: r.trigger, snapshot }, CASE_UPDATE_TIMEOUT_MS);
    if (!reply) return sent; // not configured (no https URL or no hasi_signing key): nothing is sent
    if (reply.kind === "answer" && (reply.status === 202 || reply.status === 200)) {
      await db.update(aiCoordinationRequestsTable).set({
        status: "sent", sentAt: now, basedOnSequence: snapshot.sequence, inputHash: hash, attempts: r.attempts + 1, lastError: null, nextAttemptAt: null, updatedAt: now,
      }).where(eq(aiCoordinationRequestsTable.id, r.id));
      sent++;
      await noteSuccess(org.id, now);
      // Lucha's coordinator has the case again: a person no longer needs to stand in for it.
      await resolveOpenStaffActions(c.id, { kind: "case_review" }, { outcome: "coordinator_back", by: "Hasi" });
      continue;
    }
    if (reply.kind === "answer" && [400, 404, 409, 422].includes(reply.status)) {
      // Lucha refused this request itself (not an outage); a later trigger asks again.
      logger.warn({ caseId: c.id, status: reply.status }, "coordinator refused a case_update");
      await db.update(aiCoordinationRequestsTable).set({ status: "rejected", attempts: r.attempts + 1, lastError: errorText(reply), updatedAt: now }).where(eq(aiCoordinationRequestsTable.id, r.id));
      continue;
    }
    const attempts = r.attempts + 1;
    await db.update(aiCoordinationRequestsTable).set({
      attempts, lastError: errorText(reply), nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)), updatedAt: now,
    }).where(eq(aiCoordinationRequestsTable.id, r.id));
    await noteFailure(org.id, now, errorText(reply), isUnavailable(reply) ? { since: luchaSince(reply) } : null);
    break;
  }
  return sent;
}

/**
 * The 15 s case loop (`opts.orgId` limits it to one organization, for tests; `now` is injectable):
 * for each organization with the coordinator switched on, queue triggers, send what is due, and while
 * the coordinator is unavailable hand the waiting cases to a person.
 */
export async function coordinationTick(now = new Date(), opts: { orgId?: string } = {}): Promise<{ queued: number; sent: number; fallbacks: number }> {
  const orgs = await db.select({ id: directClientOrganizationsTable.id }).from(directClientOrganizationsTable).where(and(
    eq(directClientOrganizationsTable.isActive, true), isNotNull(directClientOrganizationsTable.integrationBaseUrl),
    sql`${directClientOrganizationsTable.aiCoordinationMode} IN ('supervised', 'routine')`,
    ...(opts.orgId ? [eq(directClientOrganizationsTable.id, opts.orgId)] : []),
  ));
  const total = { queued: 0, sent: 0, fallbacks: 0 };
  for (const { id } of orgs) {
    try {
      const org = (await orgAi(id))!;
      total.queued += await enqueueTriggers(org, now);
      total.sent += await sendPending(org, now);
      total.fallbacks += await outageFallback((await orgAi(id))!, now);
    } catch (err) {
      logger.error({ err, orgId: id }, "coordination tick failed");
    }
  }
  return total;
}

// ─── Staff question (slice D) ────────────────────────────────────────────────

export interface StaffActionResult {
  proposalId: string;
  action: string;
  status: "applied" | "queued_for_approval" | "refused";
  reason?: string;
  completeBy?: string;
  providerNotified?: boolean;
  window?: { from: string; to: string };
  provider?: string;
  number?: string;
}

export type StaffAnswer =
  | {
      ok: true;
      answer: string;
      results: ProposalResult[];
      caseId?: string;
      actions?: StaffActionResult[];
      decisionError?: { kind: "stale" | "ahead" | "closed" | "invalid"; message: string };
      offered?: { number: string; provider: string }[];
    }
  | { ok: false; reason: "not_enabled" | "not_configured" | "forbidden" | "invalid" | "unavailable" | "timeout" | "failed"; since?: string; message: string };

/**
 * A Lucha staff member asked Hasi AI something on the Hasi WhatsApp number (slice D). Hasi checks the
 * person (listed; the case's home in their scope), sends the question with the case snapshot to Lucha's
 * coordinator (mode staff_question) and waits up to 45 s. Returns the answer to send back, or why
 * there is none. Decisions in the answer go through the same action checker. Hasi keeps no copy of the
 * question or answer beyond the `ai.staff_exchange` event Lucha logs (events.md).
 */
export async function askLuchaCoordinator(orgId: string, caseId: string | null, luchaUserId: string, question: string,
  opts: { timeoutMs?: number; now?: Date } = {}): Promise<StaffAnswer> {
  const now = opts.now ?? new Date();
  const org = await orgAi(orgId);
  if (!org || !org.isActive || org.mode === "off") return { ok: false, reason: "not_enabled", message: "Hasi AI is not switched on for this organization." };
  if (!str(question, 2000)) return { ok: false, reason: "invalid", message: "The question is empty or longer than 2000 characters." };
  const [c] = caseId ? await db.select().from(directCasesTable).where(and(eq(directCasesTable.id, caseId), eq(directCasesTable.orgId, orgId))).limit(1) : [];
  if (caseId && !c) return { ok: false, reason: "forbidden", message: "This case is not one of your organization's cases." };
  const who = await checkStaffActor(orgId, luchaUserId, c?.externalPropertyId ?? null);
  if (!who) {
    return { ok: false, reason: "forbidden", message: "You are not on Lucha's staff list for this home." };
  }
  if (org.state.unavailableSince) {
    return { ok: false, reason: "unavailable", since: org.state.unavailableSince, message: `Hasi AI is unavailable since ${arubaTime(org.state.unavailableSince)}. Hasi's reminders continue; try again later.` };
  }
  const snapshot = c ? await buildCaseContext(c) : null;
  const record = (status: string, error: string | null, recordedCaseId: string | null = c?.id ?? null) => db.insert(aiCoordinationRequestsTable).values({
    id: newRequestId(), orgId, caseId: recordedCaseId, mode: "staff_question", trigger: "staff_question", status, attempts: 1, lastError: error,
    basedOnSequence: snapshot?.sequence ?? null, sentAt: now, ...(status === "answered" ? { decidedAt: new Date(), decidedBy: "ai" } : {}), createdAt: now, updatedAt: now,
  }).catch((err) => logger.warn({ err }, "staff question record failed"));

  // Contract: caseId and snapshot are required; a question without a case sends null for both (reading noted for Lucha Lead).
  // A question without a case: the person's open cases go with it, so "which of my cases…" can be answered.
  const openCases = c ? null : await openCasesFor(orgId, who);
  const reply = await postToLucha(org, {
    caseId: c?.id ?? null, mode: "staff_question", snapshot, staff: { luchaUserId, question, ...(openCases ? { openCases } : {}) },
  }, opts.timeoutMs ?? STAFF_QUESTION_TIMEOUT_MS);
  if (!reply) return { ok: false, reason: "not_configured", message: "Hasi AI is not connected yet." };
  if (reply.kind === "answer" && reply.status === 200 && (typeof reply.body?.answer === "string" || reply.body?.decision)) {
    const answer = typeof reply.body.answer === "string" ? reply.body.answer.slice(0, 4000) : "";
    let targetCase: DirectCase | undefined = c;
    let whoForCase = who;
    let resolvedCaseId: string | undefined;
    if (typeof reply.body.caseId === "string" && reply.body.caseId.trim()) {
      const rid = reply.body.caseId.trim();
      if (!targetCase || rid !== targetCase.id) {
        const [picked] = await db.select().from(directCasesTable)
          .where(and(eq(directCasesTable.id, rid), eq(directCasesTable.orgId, orgId))).limit(1);
        if (picked) {
          const checked = await checkStaffActor(orgId, luchaUserId, picked.externalPropertyId);
          if (checked) {
            targetCase = picked;
            whoForCase = checked;
            resolvedCaseId = picked.id;
          } else {
            logger.warn({ orgId, luchaUserId, caseId: rid }, "staff question: reply caseId outside staff home scope; ignored");
          }
        } else {
          logger.warn({ orgId, caseId: rid }, "staff question: reply caseId not found in org; ignored");
        }
      }
    }
    await record("answered", null, targetCase?.id ?? null);
    await noteSuccess(orgId, now);
    let results: ProposalResult[] = [];
    const actions: StaffActionResult[] = [];
    let decisionError: { kind: "stale" | "ahead" | "closed" | "invalid"; message: string } | undefined;
    const offered: { number: string; provider: string }[] = [];
    if (targetCase && reply.body.decision) {
      const parsed = parseDecision(reply.body.decision);
      if (parsed.ok) {
        const applied = await applyDecision(targetCase, parsed.value, { source: "staff_question" });
        if (applied.kind === "applied") {
          results = applied.results;
          const byId = new Map(parsed.value.proposals.map((p) => [p.proposalId, p]));
          const actionRows = new Map<string, AiCoordinationProposal>();
          if (results.length) {
            const rows = await db.select().from(aiCoordinationProposalsTable)
              .where(and(eq(aiCoordinationProposalsTable.orgId, orgId), inArray(aiCoordinationProposalsTable.proposalId, results.map((r) => r.proposalId))));
            for (const row of rows) actionRows.set(row.proposalId, row);
          }
          // The person is the coordinator's boss (Michael, 18 Nov: "I need to be able to talk to the AI or any Lucha
          // staff to assign a provider or invite"; "we are the boss of the coordinator"): what the coordinator
          // proposed in answer to a manager of this home is approved in that person's name at once, through the
          // same checks as a person's approval in Lucha Portal.
          if (whoForCase.role === "property_manager" || whoForCase.role === "operations_manager") {
            for (const r of results) {
              if (r.status !== "queued_for_approval") continue;
              const row = actionRows.get(r.proposalId);
              if (!row || !STAFF_ASKED_ACTIONS.has(row.action)) continue;
              const d = await decideProposal(orgId, r.proposalId, { decision: "approve", reason: "Asked for by this person on Hasi AI", actor: { luchaUserId, displayName: whoForCase.name.slice(0, 80) } });
              if (d.kind === "rule" || d.kind === "failed") {
                if (d.kind === "rule") {
                  await db.update(aiCoordinationProposalsTable)
                    .set({ status: "refused", refusal: d.reason, updatedAt: new Date() })
                    .where(and(eq(aiCoordinationProposalsTable.id, row.id), eq(aiCoordinationProposalsTable.status, "queued_for_approval")));
                }
                r.status = "refused";
                r.reason = d.reason;
                continue;
              }
              if (d.kind === "case_closed") {
                r.status = "refused";
                r.reason = "The case is closed.";
                continue;
              }
              if (d.kind !== "ok") continue;
              actionRows.set(r.proposalId, d.proposal);
              // Say what really happened: a check can still refuse it when it runs.
              const view = proposalView(d.proposal as AiCoordinationProposal);
              if (view.status !== "applied") { r.status = "refused"; if (view.reason) r.reason = view.reason; continue; }
              r.status = "applied";
              if (row.action !== "offer_next_provider") continue;
              const pid = (d.proposal.result as { providerId?: string } | null)?.providerId ?? (row.params as { providerId?: string } | null)?.providerId ?? null;
              const [p] = pid ? await db.select({ name: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1) : [];
              const v = currentVisit(await caseVisits(targetCase.id));
              offered.push({ number: v?.assignmentNumber ?? "", provider: p?.name ?? "" });
            }
          }
          const visitNumber = results.length ? (currentVisit(await caseVisits(targetCase.id))?.assignmentNumber ?? "") : "";
          for (const r of results) {
            const row = actionRows.get(r.proposalId);
            const parsedProp = byId.get(r.proposalId);
            const actionName = row?.action ?? parsedProp?.action;
            if (!actionName) continue;
            const params = (row?.params ?? parsedProp?.params ?? {}) as Record<string, unknown>;
            const resObj = (row?.result ?? {}) as Record<string, unknown>;
            const item: StaffActionResult = {
              proposalId: r.proposalId,
              action: actionName,
              status: r.status,
              ...(r.reason ? { reason: r.reason } : {}),
            };
            if (actionName === "set_deadline") {
              const cb = typeof resObj.completeBy === "string" ? resObj.completeBy : typeof params.completeBy === "string" ? params.completeBy : undefined;
              if (cb) item.completeBy = cb;
              if (typeof resObj.providerNotified === "boolean") item.providerNotified = resObj.providerNotified;
            } else if (actionName === "schedule_visit") {
              const win = (resObj.window ?? params.window) as { from?: unknown; to?: unknown } | undefined;
              if (win && isDate(win.from) && isDate(win.to)) {
                item.window = { from: new Date(win.from).toISOString(), to: new Date(win.to).toISOString() };
              }
              if (r.status === "applied") item.providerNotified = true;
            } else if (actionName === "offer_next_provider") {
              if (resObj.handledBy !== "hasi_admin") {
                const pid = (typeof resObj.providerId === "string" ? resObj.providerId : null)
                  ?? (typeof params.providerId === "string" ? params.providerId : null);
                if (pid) {
                  const [p] = await db.select({ name: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
                  if (p?.name) item.provider = p.name;
                }
              }
              if (visitNumber) item.number = visitNumber;
            }
            actions.push(item);
          }
        } else {
          decisionError = {
            kind: applied.kind,
            message: applied.kind === "stale"
              ? "The case changed while Hasi AI was answering; ask again so Hasi uses the latest case state."
              : applied.kind === "closed"
                ? "This case is already closed or cancelled."
                : "The coordinator's decision sequence did not match the case state.",
          };
          logger.warn({ caseId: targetCase.id, kind: applied.kind }, "staff question: decision not applied");
        }
      } else {
        decisionError = { kind: "invalid", message: parsed.message };
        logger.warn({ caseId: targetCase.id, message: parsed.message }, "staff question: decision not valid; ignored");
      }
    }
    if (targetCase) {
      // A failed save must not put the question or answer in a log (a database error can carry the
      // query's values): log only where and which error, and still send the answer.
      await appendCaseEvent(targetCase.id, { type: "ai.staff_exchange", data: { luchaUserId, question, answer }, actorKind: "ai", actorId: luchaUserId })
        .catch((err: unknown) => logger.error({ caseId: targetCase.id, code: (err as { code?: string })?.code ?? null }, "ai.staff_exchange event could not be saved"));
    }
    return {
      ok: true,
      answer,
      results,
      ...(resolvedCaseId ? { caseId: resolvedCaseId } : {}),
      ...(actions.length ? { actions } : {}),
      ...(decisionError ? { decisionError } : {}),
      ...(offered.length ? { offered } : {}),
    };
  }
  if (isUnavailable(reply)) {
    const since = luchaSince(reply) || now.toISOString();
    await record("unavailable", errorText(reply));
    await noteFailure(orgId, now, errorText(reply), { since });
    const s = (await coordinatorUnavailableSince(orgId)) ?? since;
    return { ok: false, reason: "unavailable", since: s, message: `Hasi AI is unavailable since ${arubaTime(s)}. Hasi's reminders continue; try again later.` };
  }
  await record(reply.kind === "error" && reply.timeout ? "timeout" : "failed", errorText(reply));
  await noteFailure(orgId, now, errorText(reply), null);
  if (reply.kind === "error" && reply.timeout) return { ok: false, reason: "timeout", message: "Hasi AI did not answer in time. Try again in a moment." };
  return { ok: false, reason: "failed", message: "Hasi AI could not answer just now. Try again in a moment." };
}

// ─── AI-written provider messages (POST /cases/{id}/messages, author.kind ai) ─

/**
 * A message Lucha posts as its AI must come from a `message_provider` proposal of this case that a Lucha
 * person approved (approve / override), or that the organization's mode runs at once (routine: message_provider
 * is a low-risk action). Without this, supervised mode could be bypassed by writing to the provider directly.
 * Refused, rejected and superseded proposals never count; with the coordinator off nothing does.
 */
export async function aiMessageAllowed(orgId: string, caseId: string, proposalId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const org = await orgAi(orgId);
  if (!org || org.mode === "off") return { ok: false, reason: "Lucha's AI coordinator is switched off for this organization." };
  const [p] = await db.select().from(aiCoordinationProposalsTable)
    .where(and(eq(aiCoordinationProposalsTable.orgId, orgId), eq(aiCoordinationProposalsTable.proposalId, proposalId))).limit(1);
  if (!p || p.caseId !== caseId) return { ok: false, reason: "No proposal with this id for this case." };
  if (p.action !== "message_provider") return { ok: false, reason: "This proposal is not a message to the provider." };
  if (["refused", "rejected", "superseded"].includes(p.status)) return { ok: false, reason: `This proposal is ${p.status}.` };
  const approved = p.decision === "approve" || p.decision === "override";
  const auto = org.mode === "routine" && ROUTINE_ACTIONS.has(p.action);
  if (!approved && !auto) return { ok: false, reason: "This proposal waits for a Lucha person's approval (supervised mode)." };
  return { ok: true };
}

// ─── Decisions ───────────────────────────────────────────────────────────────

export interface NextAction { kind: string; who: "provider" | "lucha_staff" | "hasi" | "ai"; dueAt?: string; text?: string }
export interface ParsedProposal { proposalId: string; action: string; params: Record<string, unknown>; reason: string | null }
export interface ParsedDecision {
  basedOnSequence: number;
  commitments?: { arrivalBy?: string; completeBy?: string };
  /** undefined: unchanged; null: cleared. */
  nextAction?: NextAction | null;
  cancelFollowUps: string[];
  proposals: ParsedProposal[];
}
export interface ProposalResult { proposalId: string; status: "applied" | "queued_for_approval" | "refused"; reason?: string }

const WHO = ["provider", "lucha_staff", "hasi", "ai"];

/** CoordinationDecision → checked values. An unknown action is not an error here (it is refused per proposal). */
export function parseDecision(v: unknown): { ok: true; value: ParsedDecision } | { ok: false; message: string } {
  const b = v as Record<string, any> | null;
  if (!b || typeof b !== "object" || Array.isArray(b)) return { ok: false, message: "The decision must be an object." };
  if (!Number.isInteger(b.basedOnSequence) || b.basedOnSequence < 0) return { ok: false, message: "basedOnSequence must be a whole number (the snapshot's sequence)." };
  const out: ParsedDecision = { basedOnSequence: b.basedOnSequence, cancelFollowUps: [], proposals: [] };
  if (b.commitments !== undefined && b.commitments !== null) {
    if (typeof b.commitments !== "object" || Array.isArray(b.commitments)) return { ok: false, message: "commitments must be an object." };
    const cm: { arrivalBy?: string; completeBy?: string } = {};
    for (const k of ["arrivalBy", "completeBy"] as const) {
      const x = b.commitments[k];
      if (x === undefined || x === null) continue;
      if (!isDate(x)) return { ok: false, message: `commitments.${k} must be a date-time.` };
      cm[k] = new Date(x).toISOString();
    }
    out.commitments = cm;
  }
  if (b.nextAction === null) out.nextAction = null;
  else if (b.nextAction !== undefined) {
    const na = b.nextAction;
    if (!na || typeof na !== "object" || Array.isArray(na)) return { ok: false, message: "nextAction must be an object or null." };
    if (!str(na.kind, 60)) return { ok: false, message: "nextAction.kind is required (at most 60 characters)." };
    if (!WHO.includes(na.who)) return { ok: false, message: "nextAction.who must be provider, lucha_staff, hasi or ai." };
    if (na.dueAt !== undefined && na.dueAt !== null && !isDate(na.dueAt)) return { ok: false, message: "nextAction.dueAt must be a date-time." };
    if (na.text !== undefined && na.text !== null && (typeof na.text !== "string" || na.text.length > 500)) return { ok: false, message: "nextAction.text: at most 500 characters." };
    out.nextAction = {
      kind: na.kind.trim(), who: na.who, ...(isDate(na.dueAt) ? { dueAt: new Date(na.dueAt).toISOString() } : {}),
      ...(typeof na.text === "string" && na.text.trim() ? { text: na.text.trim() } : {}),
    };
  }
  if (b.cancelFollowUps !== undefined && b.cancelFollowUps !== null) {
    if (!Array.isArray(b.cancelFollowUps) || b.cancelFollowUps.length > 20 || !b.cancelFollowUps.every((x: unknown) => str(x, 100))) {
      return { ok: false, message: "cancelFollowUps: at most 20 follow-up ids (staffActionId from the context)." };
    }
    out.cancelFollowUps = [...new Set((b.cancelFollowUps as string[]).map((x) => x.trim()))];
  }
  if (b.proposals !== undefined && b.proposals !== null) {
    if (!Array.isArray(b.proposals) || b.proposals.length > 20) return { ok: false, message: "proposals: a list of at most 20." };
    const seen = new Set<string>();
    for (const [i, p] of (b.proposals as any[]).entries()) {
      if (!p || typeof p !== "object" || !str(p.proposalId, 100) || !str(p.action, 60)) return { ok: false, message: `proposals[${i}] needs proposalId and action.` };
      if (p.params !== undefined && p.params !== null && (typeof p.params !== "object" || Array.isArray(p.params))) return { ok: false, message: `proposals[${i}].params must be an object.` };
      const pid = p.proposalId.trim();
      if (seen.has(pid)) return { ok: false, message: `proposals[${i}]: proposalId ${pid} appears twice.` };
      seen.add(pid);
      out.proposals.push({ proposalId: pid, action: p.action.trim(), params: (p.params ?? {}) as Record<string, unknown>, reason: typeof p.reason === "string" ? p.reason.slice(0, 1000) : null });
    }
  }
  return { ok: true, value: out };
}

/** The highest sequence of the case's stage and next-action events: a decision based on less is stale. */
export async function latestStateSequence(caseId: string): Promise<number> {
  const r = await pool.query("SELECT coalesce(max(sequence), 0)::int AS s FROM direct_case_events WHERE case_id = $1 AND state_kind IN ('stage', 'next_action')", [caseId]);
  return (r.rows[0] as { s: number }).s;
}

/** One decision per case at a time in this process (the check and the changes it makes stay together). */
const caseLocks = new Map<string, Promise<unknown>>();
async function withCaseLock<T>(caseId: string, fn: () => Promise<T>): Promise<T> {
  const prev = caseLocks.get(caseId) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  caseLocks.set(caseId, run);
  try { return await run; } finally { if (caseLocks.get(caseId) === run) caseLocks.delete(caseId); }
}

/** Marks the stage events an action caused through the case sync as the coordinator's, so they do not ask it again. */
async function markOwnEvents(caseId: string, afterSequence: number, actorId: string): Promise<void> {
  await pool.query(
    `UPDATE direct_case_events SET actor_kind = 'ai', actor_id = $3
     WHERE case_id = $1 AND sequence > $2 AND actor_kind = 'system' AND type IN ('case.stage_changed', 'case.blocked', 'visit.scheduled')`,
    [caseId, afterSequence, actorId],
  );
}
const lastSeq = async (caseId: string) => (await db.select({ s: directCasesTable.lastSequence }).from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1))[0]?.s ?? 0;

export type ApplyResult =
  | { kind: "applied"; results: ProposalResult[]; followUps: { id: string; status: string; reason?: string }[]; nextAction: unknown; commitments: unknown; sequence: number }
  | { kind: "stale"; current: number }
  | { kind: "ahead"; current: number }
  | { kind: "closed" };

/** Follow-ups the coordinator may cancel: only its own (questions it asked, stand-ins while it was away). */
const CANCELLABLE_FOLLOW_UPS = ["question", "case_review"];

/**
 * Applies a coordinator decision to a case: stale check, commitments, next action, follow-ups to
 * cancel, then each proposal through the action checker (applied at once in routine mode for the
 * low-risk actions; otherwise queued for a person). Never the decision's conversation text.
 */
export async function applyDecision(c0: DirectCase, d: ParsedDecision, opts: { source: "coordination" | "staff_question" }, now = new Date()): Promise<ApplyResult> {
  return withCaseLock(c0.id, async () => {
    const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, c0.id)).limit(1);
    if (!c) return { kind: "closed" } as const;
    const visits = await caseVisits(c.id);
    const cur = currentVisit(visits);
    const stage = stageFor(c, cur);
    if (stage === "cancelled" || stage === "closed") return { kind: "closed" } as const;
    const current = await latestStateSequence(c.id);
    if (d.basedOnSequence < current) return { kind: "stale", current } as const;
    if (d.basedOnSequence > c.lastSequence) return { kind: "ahead", current: c.lastSequence } as const;
    const org = (await orgAi(c.orgId))!;

    // Commitments (arrival / completion) for the current visit.
    let commitments: StoredCommitments = commitmentsOf(c);
    if (d.commitments && (d.commitments.arrivalBy || d.commitments.completeBy)) {
      const visitId = cur?.id ?? null;
      const same = commitments.visitId === visitId;
      const changed: { arrivalBy?: string; completeBy?: string } = {};
      for (const k of ["arrivalBy", "completeBy"] as const) {
        if (d.commitments[k] && d.commitments[k] !== (same ? commitments[k] : undefined)) changed[k] = d.commitments[k];
      }
      if (Object.keys(changed).length > 0) {
        commitments = { ...(same ? { arrivalBy: commitments.arrivalBy, completeBy: commitments.completeBy } : {}), ...changed, visitId, source: "ai", at: now.toISOString() };
        await db.update(directCasesTable).set({ commitments }).where(eq(directCasesTable.id, c.id));
        await appendCaseEvent(c.id, { type: "commitment.changed", data: { ...changed, source: "ai", ...(visitId ? { visitId } : {}) }, actorKind: "ai" });
      }
    }

    // Next action (a state event: Lucha applies it only if newer).
    let nextAction = c.nextAction ?? null;
    if (d.nextAction !== undefined && JSON.stringify(nextAction) !== JSON.stringify(d.nextAction)) {
      nextAction = d.nextAction;
      await db.update(directCasesTable).set({ nextAction: d.nextAction }).where(eq(directCasesTable.id, c.id));
      await appendCaseEvent(c.id, { type: "case.next_action_changed", stateKind: "next_action", data: { nextAction: d.nextAction }, actorKind: "ai" });
    }

    // Follow-ups to cancel: only the coordinator's own; a decision Hasi waits for stays with a person.
    const followUps: { id: string; status: string; reason?: string }[] = [];
    for (const id of d.cancelFollowUps) {
      const [sa] = await db.select().from(directCaseStaffActionsTable)
        .where(and(eq(directCaseStaffActionsTable.id, id), eq(directCaseStaffActionsTable.caseId, c.id))).limit(1);
      if (!sa) { followUps.push({ id, status: "not_found" }); continue; }
      if (sa.status !== "open") { followUps.push({ id, status: "already_closed" }); continue; }
      if (!CANCELLABLE_FOLLOW_UPS.includes(sa.kind)) {
        followUps.push({ id, status: "refused", reason: "Only a Lucha person can close this: Hasi is waiting for their decision (entry, verification, price, scope, handover or code change)." });
        continue;
      }
      if (await resolveStaffAction(sa, { outcome: "cancelled_by_coordinator", by: "Lucha's coordinator" }, now)) {
        await appendCaseEvent(c.id, { type: "followup.cancelled", data: { staffActionId: sa.id, subject: staffActionView(sa).subject, reason: "cancelled_by_coordinator" }, actorKind: "ai" });
        followUps.push({ id, status: "cancelled" });
      } else followUps.push({ id, status: "already_closed" });
    }

    // The request this answers (the newest one sent with a snapshot at or before basedOnSequence).
    const [req] = await db.select().from(aiCoordinationRequestsTable).where(and(
      eq(aiCoordinationRequestsTable.caseId, c.id), eq(aiCoordinationRequestsTable.status, "sent"),
      lte(aiCoordinationRequestsTable.basedOnSequence, d.basedOnSequence),
    )).orderBy(desc(aiCoordinationRequestsTable.sentAt)).limit(1);
    const requestId = req?.id ?? newRequestId();

    // Proposals: a newer plan replaces the proposals still waiting for a person.
    const results: ProposalResult[] = [];
    if (d.proposals.length > 0) {
      // (A repeated proposal id is not replaced by itself: a retried decision leaves it waiting.)
      await db.update(aiCoordinationProposalsTable).set({ status: "superseded", updatedAt: now })
        .where(and(eq(aiCoordinationProposalsTable.caseId, c.id), eq(aiCoordinationProposalsTable.status, "queued_for_approval"),
          notInArray(aiCoordinationProposalsTable.proposalId, d.proposals.map((p) => p.proposalId))));
    }
    for (const p of d.proposals) results.push(await recordProposal(c, org.mode, p, requestId, now));

    // A blocked case moves on when the coordinator sets a next step (and does not block it again).
    if (c.blockedReason && d.nextAction && !d.proposals.some((p) => p.action === "mark_blocked")) {
      const before = await lastSeq(c.id);
      await db.update(directCasesTable).set({ blockedReason: null }).where(eq(directCasesTable.id, c.id));
      const { syncCase } = await import("./orgCaseSync");
      const [after] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)).limit(1);
      await syncCase(after);
      await markOwnEvents(c.id, before, `decision:${requestId}`);
    }

    // Recorded for audit (never the conversation text); the watermark covers what Hasi did here.
    const summary = { source: opts.source, basedOnSequence: d.basedOnSequence, results, followUps, nextAction, commitments: d.commitments ?? null };
    if (req) {
      await db.update(aiCoordinationRequestsTable).set({ status: "decided", decidedAt: now, decidedBy: "ai", decision: summary, updatedAt: now })
        .where(eq(aiCoordinationRequestsTable.id, req.id));
    } else {
      await db.insert(aiCoordinationRequestsTable).values({
        id: requestId, orgId: c.orgId, caseId: c.id, mode: "case_update", trigger: opts.source === "staff_question" ? "staff_question" : "lucha_decision",
        status: "decided", basedOnSequence: d.basedOnSequence, decidedAt: now, decidedBy: "ai", decision: summary, createdAt: now, updatedAt: now,
      });
    }
    // The coordinator decided: a person no longer needs to stand in for it.
    await resolveOpenStaffActions(c.id, { kind: "case_review" }, { outcome: "coordinator_decided", by: "Hasi" });
    return { kind: "applied", results, followUps, nextAction, commitments: commitmentsView(commitments), sequence: await lastSeq(c.id) } as const;
  });
}

const commitmentsView = (cm: StoredCommitments) => ({ ...(cm.arrivalBy ? { arrivalBy: cm.arrivalBy } : {}), ...(cm.completeBy ? { completeBy: cm.completeBy } : {}) });

/** Records one proposal: refused by the checker, run at once (routine, low-risk), or queued for a person. */
async function recordProposal(c: DirectCase, mode: AiMode, p: ParsedProposal, requestId: string, now: Date): Promise<ProposalResult> {
  const check = await checkProposal(c, p.action, p.params, p.proposalId, now);
  const auto = check.ok && mode === "routine" && ROUTINE_ACTIONS.has(p.action);
  const status = !check.ok ? "refused" : auto ? "executing" : "queued_for_approval";
  try {
    await db.insert(aiCoordinationProposalsTable).values({
      id: newProposalRowId(), orgId: c.orgId, caseId: c.id, requestId, proposalId: p.proposalId, action: p.action.slice(0, 60),
      params: p.params, reason: p.reason, status, refusal: check.ok ? null : check.reason, ...(auto ? { decision: "auto", decidedAt: now } : {}),
      createdAt: now, updatedAt: now,
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const [old] = await db.select().from(aiCoordinationProposalsTable)
      .where(and(eq(aiCoordinationProposalsTable.orgId, c.orgId), eq(aiCoordinationProposalsTable.proposalId, p.proposalId))).limit(1);
    return { proposalId: p.proposalId, status: "refused", reason: `This proposal id was already used${old ? ` (it is ${old.status.replace(/_/g, " ")})` : ""}.` };
  }
  const event = (type: string, data: Record<string, unknown>) => appendCaseEvent(c.id, { type, data: { proposalId: p.proposalId, action: p.action, ...data }, actorKind: "ai", actorId: p.proposalId });
  if (!check.ok) {
    await event("ai.proposal_created", { status: "refused", reason: check.reason });
    return { proposalId: p.proposalId, status: "refused", reason: check.reason };
  }
  if (!auto) {
    await event("ai.proposal_created", { status: "queued_for_approval" });
    return { proposalId: p.proposalId, status: "queued_for_approval" };
  }
  const done = await check.run({ kind: "ai" });
  if (!done.ok) {
    await db.update(aiCoordinationProposalsTable).set({ status: "refused", refusal: done.reason, updatedAt: new Date() })
      .where(and(eq(aiCoordinationProposalsTable.orgId, c.orgId), eq(aiCoordinationProposalsTable.proposalId, p.proposalId)));
    await event("ai.proposal_created", { status: "refused", reason: done.reason });
    return { proposalId: p.proposalId, status: "refused", reason: done.reason };
  }
  await db.update(aiCoordinationProposalsTable).set({ status: "applied", executedAt: new Date(), result: done.result, updatedAt: new Date() })
    .where(and(eq(aiCoordinationProposalsTable.orgId, c.orgId), eq(aiCoordinationProposalsTable.proposalId, p.proposalId)));
  await event("ai.proposal_created", { status: "applied" });
  await event("ai.action_executed", { status: "applied", decision: "auto" });
  return { proposalId: p.proposalId, status: "applied" };
}

// ─── The action checker (plan §6) ────────────────────────────────────────────

export type Approver = { kind: "ai" } | ({ kind: "staff" } & ApiActor);
type RunResult = { ok: true; result: Record<string, unknown> } | { ok: false; reason: string };
export type CheckResult = { ok: true; run: (by: Approver) => Promise<RunResult> } | { ok: false; reason: string };

/** Never done by the coordinator (plan §6 "AI never…", Michael): the reason a proposal of that kind is refused. */
const NEVER: [RegExp, string][] = [
  [/price|charge|invoice|pay|fee|money|refund|discount|cost|amount|bill|earning/i, "Money is never decided by Lucha's coordinator: prices, charges and their approval stay with people (plan §6)."],
  [/cancel/i, "Cancelling is never done by Lucha's coordinator: a Lucha person cancels the case (POST /cases/{id}/cancel)."],
  [/release|handover|hand_over|replace|reassign/i, "Releasing a provider is never done by Lucha's coordinator: a Lucha person decides the handover (POST /cases/{id}/handover-decisions)."],
  [/entry|access|code|key|lock|door/i, "Entry and access are never approved or shared by Lucha's coordinator: a Lucha person approves entry for each visit."],
  [/verif|confirm|complet|approve|accept|scope/i, "Approvals (completion, verification, scope) are never given by Lucha's coordinator: a Lucha person decides them."],
  [/guest/i, "Lucha's coordinator never contacts guests."],
];

export function refusalFor(action: string): string | null {
  if ((PROPOSAL_ACTIONS as readonly string[]).includes(action)) return null;
  for (const [re, why] of NEVER) if (re.test(action)) return why;
  return `"${action.slice(0, 60)}" is not an action Hasi lets the coordinator take (allowed: ${PROPOSAL_ACTIONS.join(", ")}).`;
}

const auditActor = (by: Approver, proposalId: string) => (by.kind === "staff" ? apiActorTag(by) : `lucha-ai:${proposalId}`);
const byText = (by: Approver) => (by.kind === "staff" ? `, approved by ${by.displayName}` : "");
const EVIDENCE_STATUSES = ["in_progress", "changes_requested", "completion_rejected", "provider_marked_complete", "admin_approved"];
const arubaLocal = (d: Date) => new Date(d.getTime() - 4 * 3600_000).toISOString().slice(0, 16);

/**
 * Hasi's action checker: the same checks as the human path, in code (permissions, case state, allowed
 * transitions, entry, rate limits, masking). Returns a runner when the proposal may go ahead.
 */
export async function checkProposal(c: DirectCase, action: string, params: Record<string, unknown>, proposalId: string, now = new Date()): Promise<CheckResult> {
  const never = refusalFor(action);
  if (never) return { ok: false, reason: never };
  const [fresh] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)).limit(1);
  if (!fresh || fresh.cancelledAt) return { ok: false, reason: "The case is cancelled." };
  const visits = await caseVisits(c.id);
  const cur = currentVisit(visits);
  const stage = stageFor(fresh, cur);
  if (stage === "closed") return { ok: false, reason: "The case is closed." };
  const providerOnCase = (v: Assignment | undefined): v is Assignment => Boolean(v && v.assignedProviderId && PROVIDER_ON_CASE.includes(v.status));

  switch (action) {
    case "message_provider": {
      if (!str(params.text, 4000)) return { ok: false, reason: "params.text is required (at most 4000 characters)." };
      const subject = params.subject === undefined || params.subject === null ? undefined : params.subject;
      if (subject !== undefined && !MESSAGE_SUBJECTS.includes(subject as never)) return { ok: false, reason: `params.subject must be one of ${MESSAGE_SUBJECTS.join(", ")}.` };
      if (!providerOnCase(cur)) return { ok: false, reason: "No provider is on this case yet." };
      if ((await recentOrgMessages(c.id)).count >= MESSAGES_PER_CASE_HOUR) return { ok: false, reason: `At most ${MESSAGES_PER_CASE_HOUR} messages per case per hour.` };
      const text = String(params.text).trim();
      return {
        ok: true,
        run: async () => {
          // The same path as POST /messages with author ai: contact details hidden from the provider, labelled "Lucha".
          const sent = await sendCaseMessage(fresh, cur, { text, subject: subject as string | undefined, author: { kind: "ai", proposalId }, files: [] });
          if (sent === "closed") return { ok: false, reason: "The provider's chat for this visit is closed." };
          return { ok: true, result: { messageId: sent.messageId } };
        },
      };
    }

    case "request_evidence": {
      const v = visits.find((x) => x.id === params.visitId);
      if (!v) return { ok: false, reason: "params.visitId must be a visit of this case." };
      if (!EVIDENCE_STATUSES.includes(v.status) || !v.assignedProviderId) return { ok: false, reason: "Evidence can be asked for only while the work is in progress or waiting for verification." };
      if (v.status === "admin_approved" && (v.orgVerification === "confirmed" || v.orgVerification === "not_fixed")) return { ok: false, reason: "The work is already verified." };
      const items = Array.isArray(params.items) ? (params.items as unknown[]) : [];
      if (items.length === 0 || items.length > 10 || !items.every((x) => str(x, 200))) return { ok: false, reason: "params.items: 1 to 10 short descriptions of what to send." };
      const list = (items as string[]).map((x) => x.trim());
      const asked = await db.select({ params: aiCoordinationProposalsTable.params }).from(aiCoordinationProposalsTable).where(and(
        eq(aiCoordinationProposalsTable.caseId, c.id), eq(aiCoordinationProposalsTable.action, "request_evidence"), eq(aiCoordinationProposalsTable.status, "applied")));
      const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
      const count = (item: string) => asked.filter((a) => (a.params as { visitId?: string }).visitId === v.id
        && (((a.params as { items?: unknown }).items as unknown[] | undefined) ?? []).some((x) => typeof x === "string" && norm(x) === norm(item))).length;
      const over = list.find((x) => count(x) >= EVIDENCE_ASKS_PER_ITEM);
      if (over) return { ok: false, reason: `"${over.slice(0, 80)}" was asked for ${EVIDENCE_ASKS_PER_ITEM} times already; the property manager decides now (plan §6).` };
      if ((await recentOrgMessages(c.id)).count >= MESSAGES_PER_CASE_HOUR) return { ok: false, reason: `At most ${MESSAGES_PER_CASE_HOUR} messages per case per hour.` };
      return {
        ok: true,
        run: async () => {
          const text = `Lucha asks for more evidence for ${v.assignmentNumber}:\n${list.map((x) => `• ${x}`).join("\n")}\nPlease send the photos in this chat.`;
          const sent = await sendCaseMessage(fresh, v, { text, subject: "evidence", author: { kind: "ai", proposalId }, files: [] });
          if (sent === "closed") return { ok: false, reason: "The provider's chat for this visit is closed." };
          return { ok: true, result: { messageId: sent.messageId, visitId: v.id } };
        },
      };
    }

    case "ask_staff": {
      if (!str(params.luchaUserId, 100)) return { ok: false, reason: "params.luchaUserId is required." };
      if (!str(params.question, 2000)) return { ok: false, reason: "params.question is required (at most 2000 characters)." };
      const who = await checkStaffActor(c.orgId, String(params.luchaUserId).trim(), fresh.externalPropertyId);
      if (!who) return { ok: false, reason: "That person is not on Lucha's staff list with this home." };
      const question = String(params.question).trim();
      return {
        ok: true,
        run: async () => {
          const { action } = await requireStaffAction(fresh, {
            kind: "question", subjectKey: `question:${c.id}:${proposalId}`, ownerLuchaUserId: who.luchaUserId, now: new Date(),
            data: { text: question, proposalId },
          });
          return { ok: true, result: { staffActionId: action.id, forLuchaUserId: action.assignedLuchaUserId } };
        },
      };
    }

    case "schedule_visit": {
      const w = params.window as { from?: unknown; to?: unknown } | undefined;
      if (!w || !isDate(w.from) || !isDate(w.to)) return { ok: false, reason: "params.window needs from and to." };
      const from = new Date(w.from), to = new Date(w.to);
      if (from >= to || to.getTime() - from.getTime() > 12 * 3600_000) return { ok: false, reason: "The window must start before it ends and last at most 12 hours." };
      if (from.getTime() < now.getTime() - 5 * 60_000) return { ok: false, reason: "The window is in the past." };
      if (!cur || cur.status !== "accepted" || !cur.assignedProviderId) return { ok: false, reason: "Only a visit the provider confirmed and has not started can be scheduled." };
      const windows = Array.isArray(fresh.workWindows) ? (fresh.workWindows as { from?: string; to?: string }[]) : [];
      if (windows.length > 0 && !windows.some((x) => isDate(x.from) && isDate(x.to) && Date.parse(x.from) <= from.getTime() && to.getTime() <= Date.parse(x.to))) {
        return { ok: false, reason: "The window is outside the work windows Lucha gave for this case." };
      }
      const guests = (await resolveGuestsStaying(cur.luchaPropertyId, fresh.occupancy as OccupancySnapshot | null, from, to, now)).guestsStaying;
      if (guests !== false) {
        const approvals = await db.select().from(directEntryApprovalsTable)
          .where(and(eq(directEntryApprovalsTable.assignmentId, cur.id), isNull(directEntryApprovalsTable.endedAt)));
        const covered = approvals.some((a) => a.windowFrom.getTime() <= from.getTime() && a.windowTo.getTime() >= to.getTime() && (guests !== true || a.guestsStaying));
        if (!covered) {
          return { ok: false, reason: guests === true
            ? "Guests are staying then and entry is not approved for this window. A Lucha person approves entry first (the coordinator never does)."
            : "Hasi cannot tell whether guests are staying then (occupancy missing or not fresh) and entry is not approved for this window. A Lucha person approves entry first." };
        }
      }
      return {
        ok: true,
        run: async (by) => {
          const before = await lastSeq(c.id);
          const done = await db.update(directAssignmentsTable).set({ appointmentDatetime: arubaLocal(from) })
            .where(and(eq(directAssignmentsTable.id, cur.id), eq(directAssignmentsTable.status, "accepted"))).returning({ id: directAssignmentsTable.id });
          if (done.length === 0) return { ok: false, reason: "The visit changed meanwhile." };
          await db.insert(directAssignmentAuditTable).values({
            id: generateId(), assignmentId: cur.id, actor: auditActor(by, proposalId), actorRole: "org_api", action: "org_ai_schedule_visit",
            description: `Visit time set to ${formatWindow(from, to)} by Lucha's coordinator (proposal ${proposalId}${byText(by)})`,
          });
          publishJobEvent({
            directAssignmentId: cur.id, side: "provider", eventKey: `lucha_ai_schedule:${proposalId}`, notificationLevel: "normal",
            body: `Lucha set your visit time: ${formatWindow(from, to)}. Reply in this chat if this time does not work.`,
          }).catch(() => {});
          // The agreed time is the arrival commitment for this visit.
          const [now2] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)).limit(1);
          const prev = commitmentsOf(now2);
          await db.update(directCasesTable).set({ commitments: { ...(prev.visitId === cur.id ? prev : {}), arrivalBy: from.toISOString(), visitId: cur.id, source: "ai", at: new Date().toISOString() } }).where(eq(directCasesTable.id, c.id));
          await appendCaseEvent(c.id, { type: "commitment.changed", data: { arrivalBy: from.toISOString(), source: "ai", visitId: cur.id }, actorKind: "ai", actorId: proposalId });
          const { syncCase } = await import("./orgCaseSync");
          await syncCase(now2);
          await markOwnEvents(c.id, before, proposalId);
          return { ok: true, result: { visitId: cur.id, window: { from: from.toISOString(), to: to.toISOString() } } };
        },
      };
    }

    case "set_deadline": {
      // The visit's deadline (its due date, the coordinator's completion commitment and Hasi's reminders follow it).
      if (!isDate(params.completeBy)) return { ok: false, reason: "params.completeBy (a date-time) is required." };
      const due = new Date(params.completeBy as string);
      if (due.getTime() < now.getTime() - 5 * 60_000) return { ok: false, reason: "The deadline is in the past." };
      if (due.getTime() - now.getTime() > 90 * 86_400_000) return { ok: false, reason: "The deadline is more than 90 days away." };
      if (!cur || !DEADLINE_OPEN.includes(cur.status)) return { ok: false, reason: "Only an open visit's deadline can change." };
      return {
        ok: true,
        run: async (by) => {
          const before = await lastSeq(c.id);
          const done = await db.update(directAssignmentsTable).set({ requestedCompletionDate: arubaDay(due) })
            .where(and(eq(directAssignmentsTable.id, cur.id), inArray(directAssignmentsTable.status, DEADLINE_OPEN))).returning({ id: directAssignmentsTable.id });
          if (done.length === 0) return { ok: false, reason: "The visit changed meanwhile." };
          await db.insert(directAssignmentAuditTable).values({
            id: generateId(), assignmentId: cur.id, actor: auditActor(by, proposalId), actorRole: "org_api", action: "org_ai_set_deadline",
            description: `Deadline set to ${arubaWhen(due)} by Lucha's coordinator (proposal ${proposalId}${byText(by)})`,
          });
          const [now2] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)).limit(1);
          const prev = commitmentsOf(now2);
          const source = by.kind === "staff" ? "staff" : "ai";
          await db.update(directCasesTable).set({ commitments: { ...(prev.visitId === cur.id ? prev : {}), completeBy: due.toISOString(), visitId: cur.id, source, at: new Date().toISOString() } }).where(eq(directCasesTable.id, c.id));
          await appendCaseEvent(c.id, { type: "commitment.changed", data: { completeBy: due.toISOString(), source, visitId: cur.id }, actorKind: "ai", actorId: proposalId });
          // The provider on the job hears it on WhatsApp (a Lucha message in the job chat).
          let providerNotified = false;
          if (cur.assignedProviderId && PROVIDER_ON_CASE.includes(cur.status)) {
            const sent = await sendCaseMessage(now2, cur, { text: `New deadline for ${cur.assignmentNumber}: ${arubaWhen(due)}. Reply here if this does not work.`, subject: "schedule", author: { kind: "ai", proposalId }, files: [] }).catch(() => "closed" as const);
            providerNotified = sent !== "closed";
          }
          const { syncCase } = await import("./orgCaseSync");
          await syncCase(now2);
          await markOwnEvents(c.id, before, proposalId);
          return { ok: true, result: { visitId: cur.id, completeBy: due.toISOString(), providerNotified } };
        },
      };
    }

    case "mark_blocked": {
      if (!str(params.reason, 1000)) return { ok: false, reason: "params.reason is required (at most 1000 characters)." };
      if (fresh.blockedReason) return { ok: false, reason: "The case is already blocked." };
      const reason = masked(String(params.reason).trim())!;
      return {
        ok: true,
        run: async (by) => {
          const before = await lastSeq(c.id);
          const [row] = await db.update(directCasesTable).set({ blockedReason: reason })
            .where(and(eq(directCasesTable.id, c.id), isNull(directCasesTable.blockedReason))).returning();
          if (!row) return { ok: false, reason: "The case is already blocked." };
          const { syncCase } = await import("./orgCaseSync");
          await syncCase(row);
          await markOwnEvents(c.id, before, proposalId);
          notifyAdmin({
            eventKey: `org-ai-blocked:${proposalId}`,
            title: "Lucha's coordinator marked a case blocked",
            body: `${cur?.assignmentNumber ?? c.id}: ${reason}${byText(by)}. It moves on when the coordinator sets a next step.`,
            linkPath: cur ? `/admin/direct/assignments/${cur.id}` : "/admin/direct",
          }).catch(() => {});
          return { ok: true, result: { blocked: true } };
        },
      };
    }

    case "offer_next_provider": {
      // Plan §6: stage "finding provider" with no live offer or confirmed provider; only Lucha's enabled list.
      if (!cur || cur.status !== "draft") return { ok: false, reason: "The case is not looking for a provider now (no draft visit without a live offer)." };
      let name: string | null = null;
      if (params.providerId !== undefined && params.providerId !== null) {
        if (!str(params.providerId, 100)) return { ok: false, reason: "params.providerId must be a provider id." };
        const pid = String(params.providerId).trim();
        const [p] = await db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName, status: providerProfilesTable.status, direct: providerProfilesTable.hasDirectApproved })
          .from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
        if (!p || p.status !== "active" || !p.direct || !(await providerEnabledForOrg(pid, c.orgId))) {
          return { ok: false, reason: "That provider is not on Lucha's enabled provider list (or not active for Hasi Direct)." };
        }
        name = masked(p.displayName);
      }
      return {
        ok: true,
        run: async (by) => {
          // Hands-off organization: Hasi sends the offer itself (the named provider, or the next one).
          const handsOff = await import("./orgHandsOff");
          if (await handsOff.handsOffOn(c.orgId)) {
            const sent = await handsOff.offerFromProposal(fresh, cur.id, params.providerId ? String(params.providerId).trim() : null);
            if (!sent.ok) return sent;
            return { ok: true, result: sent.result };
          }
          // Otherwise Hasi admins send every offer; the coordinator's choice reaches them as a bell.
          notifyAdmin({
            eventKey: `org-ai-offer:${proposalId}`,
            title: "Lucha's coordinator: offer this job",
            body: `${cur.assignmentNumber}: offer it to ${name ?? "the next provider on Lucha's list"}${byText(by)}.`,
            linkPath: `/admin/direct/assignments/${cur.id}`,
          }).catch(() => {});
          return { ok: true, result: { visitId: cur.id, providerId: params.providerId ?? null, handledBy: "hasi_admin" } };
        },
      };
    }
  }
  return { ok: false, reason: refusalFor("unknown") ?? "Not allowed." };
}

// ─── Supervised decisions (POST /proposals/{id}/decision) ────────────────────

export type ProposalDecisionResult =
  | { kind: "ok"; proposal: AiCoordinationProposal }
  | { kind: "not_found" } | { kind: "forbidden" } | { kind: "case_closed" }
  | { kind: "not_waiting"; status: string } | { kind: "superseded" }
  | { kind: "rule"; reason: string } | { kind: "failed"; reason: string };

/** A Lucha person approves, overrides (new params, same checks) or rejects a waiting proposal. */
export async function decideProposal(orgId: string, proposalId: string, input: {
  decision: "approve" | "override" | "reject"; override?: Record<string, unknown>; reason?: string | null; actor: ApiActor;
}): Promise<ProposalDecisionResult> {
  const [p] = await db.select().from(aiCoordinationProposalsTable)
    .where(and(eq(aiCoordinationProposalsTable.orgId, orgId), eq(aiCoordinationProposalsTable.proposalId, proposalId))).limit(1);
  if (!p) return { kind: "not_found" };
  const [c] = await db.select().from(directCasesTable).where(and(eq(directCasesTable.id, p.caseId), eq(directCasesTable.orgId, orgId))).limit(1);
  if (!c) return { kind: "not_found" };
  if (!(await checkStaffActor(orgId, input.actor.luchaUserId, c.externalPropertyId))) return { kind: "forbidden" };
  return withCaseLock(c.id, async () => {
    const [now0] = await db.select().from(aiCoordinationProposalsTable).where(eq(aiCoordinationProposalsTable.id, p.id)).limit(1);
    if (now0.status === "superseded") return { kind: "superseded" } as const;
    if (now0.status !== "queued_for_approval") return { kind: "not_waiting", status: now0.status } as const;
    const [fresh] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)).limit(1);
    if (fresh.cancelledAt) return { kind: "case_closed" } as const;
    const now = new Date();
    const who = { decidedByLuchaUserId: input.actor.luchaUserId, decidedByName: input.actor.displayName, decidedAt: now, updatedAt: now };
    const event = (data: Record<string, unknown>) => appendCaseEvent(c.id, {
      type: "ai.action_executed", data: { proposalId, action: p.action, ...data, by: input.actor.displayName }, actorKind: "staff", actorId: input.actor.luchaUserId,
    });

    if (input.decision === "reject") {
      const [row] = await db.update(aiCoordinationProposalsTable).set({ status: "rejected", decision: "reject", refusal: input.reason ?? null, ...who })
        .where(and(eq(aiCoordinationProposalsTable.id, p.id), eq(aiCoordinationProposalsTable.status, "queued_for_approval"))).returning();
      if (!row) return { kind: "not_waiting", status: "decided" } as const;
      await event({ status: "rejected", decision: "reject", ...(input.reason ? { reason: input.reason } : {}) });
      return { kind: "ok", proposal: row } as const;
    }

    const params = input.decision === "override" ? (input.override ?? {}) : ((p.params ?? {}) as Record<string, unknown>);
    const check = await checkProposal(fresh, p.action, params, proposalId, now);
    if (!check.ok) return { kind: "rule", reason: check.reason } as const;
    const [claimed] = await db.update(aiCoordinationProposalsTable).set({ status: "executing", decision: input.decision, ...(input.decision === "override" ? { params } : {}), ...who })
      .where(and(eq(aiCoordinationProposalsTable.id, p.id), eq(aiCoordinationProposalsTable.status, "queued_for_approval"))).returning();
    if (!claimed) return { kind: "not_waiting", status: "decided" } as const;
    const done = await check.run({ kind: "staff", ...input.actor });
    if (!done.ok) {
      await db.update(aiCoordinationProposalsTable).set({ status: "refused", refusal: done.reason, updatedAt: new Date() }).where(eq(aiCoordinationProposalsTable.id, p.id));
      await event({ status: "refused", decision: input.decision, reason: done.reason });
      return { kind: "failed", reason: done.reason } as const;
    }
    const [row] = await db.update(aiCoordinationProposalsTable).set({ status: "applied", executedAt: new Date(), result: done.result, updatedAt: new Date() })
      .where(eq(aiCoordinationProposalsTable.id, p.id)).returning();
    await event({ status: "applied", decision: input.decision, ...(input.reason ? { reason: input.reason } : {}) });
    return { kind: "ok", proposal: row } as const;
  });
}

export function proposalView(p: AiCoordinationProposal) {
  return {
    proposalId: p.proposalId, caseId: p.caseId, action: p.action, params: p.params, status: p.status,
    ...(p.refusal ? { reason: p.refusal } : {}), decision: p.decision ?? null, decidedBy: p.decidedByName ?? null,
    decidedAt: p.decidedAt?.toISOString() ?? null, executedAt: p.executedAt?.toISOString() ?? null, result: p.result ?? null,
  };
}

/**
 * The open cases of one staff member's homes (operations managers: every case of the organization, also
 * those without a linked home), newest change first, at most 20: what a general Hasi AI question is about.
 */
export async function openCasesFor(orgId: string, who: { role: string; homes: unknown }): Promise<Array<{ caseId: string; number: string; home: string; stage: string; title: string }>> {
  const homes = Array.isArray(who.homes) ? (who.homes as string[]) : [];
  const ops = who.role === "operations_manager";
  if (!ops && homes.length === 0) return [];
  const rows = await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.orgId, orgId), isNull(directCasesTable.cancelledAt), ...(ops ? [] : [inArray(directCasesTable.externalPropertyId, homes)])))
    .orderBy(desc(directCasesTable.updatedAt)).limit(80);
  const out: Array<{ caseId: string; number: string; home: string; stage: string; title: string }> = [];
  for (const cs of rows) {
    const visits = await caseVisits(cs.id);
    const cur = currentVisit(visits);
    const stage = stageFor(cs, cur);
    if (stage === "closed" || stage === "cancelled") continue;
    const v = cur ?? visits[visits.length - 1];
    out.push({ caseId: cs.id, number: v?.assignmentNumber ?? "", home: v?.propertyName ?? "", stage, title: (masked(v?.title ?? "") ?? "").slice(0, 120) });
    if (out.length >= 20) break;
  }
  return out;
}
