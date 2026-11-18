/**
 * Staff actions (plan §8.2 "When staff do not respond", §14 direct_case_staff_actions; events.md
 * `staff_action.*`, `verification.requested`, `handover.decision_needed`, `scope_change.requested`).
 *
 * Whenever a Lucha person must decide (entry approval, verification after Hasi's approval, a price to
 * confirm, a scope change, a handover after a missed arrival, a code change), Hasi records one action
 * with a named owner and a deadline and tells Lucha (`staff_action.required`). A tick in the 15 s case
 * loop reminds the owner half-way (`staff_action.reminded`), hands it to the backup at the deadline
 * (`staff_action.escalated`), and after a second silent period raises `escalation.raised`
 * (`staff_silent`) for the owner and every operations manager, with a bell for Hasi admins. Silence
 * never decides anything. An action resolves (`staff_action.resolved`) when the matching API call
 * happens, when Hasi sees the decision was taken another way (org portal, admin), or when it is no
 * longer needed.
 *
 * Owner: the home's property manager (with the permission the decision needs); else an operations
 * manager. Backup: the home's operations managers (D5b: "all Operations Managers"; no named backup yet).
 * Deadlines (D1): verification urgent 4 h, priority 24 h, routine 48 h; any other action urgent 15 min,
 * priority 2 h, routine 1 working day.
 *
 * WhatsApp to staff is slice D (lib/whatsapp/staffNotify.ts), registered with `registerStaffActionNotifier`;
 * every notice (required / reminded / escalated / resolved / staff_silent) is passed to it. For required,
 * reminded and escalated the notice goes out first and the event says where it went: `channel`
 * "whatsapp" when every person it is for got it on WhatsApp (Lucha then sends no portal notice for it:
 * one channel per action), else "portal" (Lucha's own bell covers it), with `whatsappLuchaUserIds` for
 * those who did get it on WhatsApp.
 */
import { randomBytes } from "crypto";
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
  db, directAssignmentsTable, directCaseStaffActionsTable, directCasesTable, directEntryApprovalsTable, directLabourPriceRequestsTable,
  orgStaffMembersTable, type DirectCase, type DirectCaseStaffAction, type OrgStaffMember,
} from "@workspace/db";
import { appendCaseEvent, verifiedForCurrentReport, type StaffPermission } from "./orgCases";
import { orgPriceConfirmation, orgPriceConfirmationRequired } from "./directPriceConfirm";
import { masked } from "./customerPrivacy";
import { notifyAdmin } from "./notify";
import { logger } from "./logger";

type Assignment = typeof directAssignmentsTable.$inferSelect;

/**
 * `question`: Lucha's coordinator asks a named staff member something (proposal ask_staff, slice F).
 * `case_review`: the coordinator is unavailable, so a person looks at the case instead (slice F).
 * `call_back`: the provider tapped "Call Lucha" and nobody at Lucha took the call (outside 08:00–17:00
 * or no answer); someone calls the provider back ("Call provider" in Lucha Portal) and marks it done (slice E).
 * `no_provider`: hands-off offers (lib/orgHandsOff) reached every eligible provider and nobody accepted;
 * the property manager decides the next step and marks it done (it closes by itself once a provider has it).
 */
export const STAFF_ACTION_KINDS = ["entry_approval", "verification", "price_confirmation", "scope_change", "handover", "code_change", "question", "case_review", "call_back", "no_provider"] as const;
export type StaffActionKind = typeof STAFF_ACTION_KINDS[number];

const MIN = 60_000, HOUR = 60 * MIN;
const ARUBA = "America/Aruba";

/** What each kind asks, and what happens if nobody answers (plan §8.2: every notice says both). */
const WHAT: Record<StaffActionKind, { decision: string; consequence: string }> = {
  entry_approval: { decision: "Approve entry for this visit's time, or arrange another time.", consequence: "The provider does not enter the home until entry is approved." },
  verification: { decision: "Confirm the work, ask for more evidence, or report it not fixed.", consequence: "The case stays open; it is never confirmed by silence." },
  price_confirmation: { decision: "Confirm the provider's price.", consequence: "Hasi cannot approve the work or invoice it until the price is confirmed." },
  scope_change: { decision: "Approve or decline the extra work the provider asked for.", consequence: "The provider does not do the extra work until it is approved." },
  handover: { decision: "Keep the provider or release them so Hasi offers the job to another provider.", consequence: "No other provider is sent while the current one is still on the job." },
  code_change: { decision: "Change the home's access code and mark this done.", consequence: "The old code keeps working for whoever saw it." },
  question: { decision: "Answer the question (the coordinator's in the Hasi AI conversation, the provider's in the Provider conversation) and mark this done.", consequence: "Whoever asked waits for the answer; nothing is decided without it." },
  case_review: { decision: "Lucha's AI coordinator is unavailable: read the case's latest updates, decide the next step and mark this done.", consequence: "Hasi's reminders keep running, but nothing else is decided on this case until a person or the coordinator does." },
  call_back: { decision: "Call the provider back (Call provider on the case) and mark this done.", consequence: "The provider was told Lucha will call back and waits for the call." },
  no_provider: { decision: "Nobody accepted this job. Decide the next step (a provider to ask, another time, or cancel the case) and mark this done.", consequence: "Hasi does not offer the job again by itself; it waits for Lucha." },
};

/** The permission (and for guests staying, the roles) a person needs to take this decision. */
function needs(kind: StaffActionKind, data: Record<string, unknown>): { permission?: StaffPermission; roles?: OrgStaffMember["role"][] } {
  switch (kind) {
    case "entry_approval": return { permission: "canApproveEntry", ...(data.guestsStaying ? { roles: ["property_manager", "operations_manager"] } : {}) };
    case "verification": return { permission: "canVerify" };
    case "price_confirmation": return { permission: "canConfirmPrice" };
    // Approving extra work raises the price Lucha pays, so it needs the price permission (decline does not).
    case "scope_change": return { permission: "canConfirmPrice" };
    default: return {};
  }
}

// ─── Deadlines (D1) ──────────────────────────────────────────────────────────

const arubaWeekday = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: ARUBA, weekday: "short" }).format(d);

/** One working day later: the same time on the next weekday (Aruba time). */
export function addWorkingDay(from: Date): Date {
  let d = new Date(from.getTime() + 24 * HOUR);
  while (["Sat", "Sun"].includes(arubaWeekday(d))) d = new Date(d.getTime() + 24 * HOUR);
  return d;
}

/** The deadline for a step that starts at `from`. */
export function staffActionDeadline(kind: StaffActionKind, urgency: string, from: Date): Date {
  if (kind === "verification") {
    return new Date(from.getTime() + (urgency === "urgent" ? 4 * HOUR : urgency === "priority" ? 24 * HOUR : 48 * HOUR));
  }
  if (urgency === "urgent") return new Date(from.getTime() + 15 * MIN);
  if (urgency === "priority") return new Date(from.getTime() + 2 * HOUR);
  return addWorkingDay(from);
}

/** The reminder goes half-way to the deadline. */
const halfWay = (from: Date, due: Date) => new Date(from.getTime() + Math.floor((due.getTime() - from.getTime()) / 2));

// ─── Who ─────────────────────────────────────────────────────────────────────

async function eligibleStaff(orgId: string, home: string | null, kind: StaffActionKind, data: Record<string, unknown>): Promise<OrgStaffMember[]> {
  const rows = await db.select().from(orgStaffMembersTable).where(eq(orgStaffMembersTable.orgId, orgId)).orderBy(asc(orgStaffMembersTable.name));
  const n = needs(kind, data);
  // A case without a linked home ("") goes to operations managers only (permissions are per home).
  return rows.filter((s) => (home !== "" || s.role === "operations_manager")
    && (!home || (Array.isArray(s.homes) && (s.homes as string[]).includes(home)))
    && (!n.permission || s[n.permission]) && (!n.roles || n.roles.includes(s.role)));
}

/** May this person take this decision (listed, the home in scope, the permission)? */
export async function staffMayTake(orgId: string, home: string | null, kind: StaffActionKind, data: Record<string, unknown>, luchaUserId: string): Promise<OrgStaffMember | null> {
  return (await eligibleStaff(orgId, home, kind, data)).find((s) => s.luchaUserId === luchaUserId) ?? null;
}

async function ownerAndBackups(orgId: string, home: string | null, kind: StaffActionKind, data: Record<string, unknown>) {
  const staff = await eligibleStaff(orgId, home, kind, data);
  const owner = staff.find((s) => s.role === "property_manager") ?? staff.find((s) => s.role === "operations_manager") ?? staff[0] ?? null;
  const backups = staff.filter((s) => s.role === "operations_manager" && s.luchaUserId !== owner?.luchaUserId).map((s) => s.luchaUserId);
  return { owner: owner?.luchaUserId ?? null, backups };
}

// ─── Hook for slice D (WhatsApp to staff) ────────────────────────────────────

export interface StaffActionNotice {
  step: "required" | "reminded" | "escalated" | "resolved" | "staff_silent";
  action: DirectCaseStaffAction;
  /** The people this notice is for (empty when nobody on the list can take it). */
  forLuchaUserIds: string[];
}
/** What the notifier did: the people who got the notice on WhatsApp. */
export interface StaffNoticeResult { whatsappLuchaUserIds: string[] }
type Notifier = (n: StaffActionNotice) => Promise<StaffNoticeResult | void> | StaffNoticeResult | void;
let notifier: Notifier | null = null;

/** Slice D: register the sender that tells staff on WhatsApp. Pass nothing to remove it. */
export function registerStaffActionNotifier(fn?: Notifier | null) { notifier = fn ?? null; }

async function staffActionNoticeHook(n: StaffActionNotice): Promise<StaffNoticeResult> {
  if (!notifier) return { whatsappLuchaUserIds: [] };
  try {
    const r = await notifier(n);
    return { whatsappLuchaUserIds: r?.whatsappLuchaUserIds ?? [] };
  } catch (err) {
    logger.warn({ err: String(err), staffActionId: n.action.id }, "staff action notifier failed");
    return { whatsappLuchaUserIds: [] };
  }
}

/** The event's channel: whatsapp only when everyone the notice is for got it there. */
function channelOf(forIds: string[], sent: StaffNoticeResult) {
  const on = forIds.filter((id) => sent.whatsappLuchaUserIds.includes(id));
  return { channel: forIds.length > 0 && on.length === forIds.length ? "whatsapp" : "portal", ...(on.length ? { whatsappLuchaUserIds: on } : {}) };
}

// ─── Records and events ──────────────────────────────────────────────────────

const newActionId = () => `sa_${randomBytes(8).toString("hex")}`;

function noticeData(a: DirectCaseStaffAction, forLuchaUserId: string | null, via: ReturnType<typeof channelOf> = { channel: "portal" }) {
  const d = (a.data ?? {}) as Record<string, unknown>;
  return {
    staffActionId: a.id, kind: a.kind, ...(a.assignmentId ? { visitId: a.assignmentId } : {}),
    ...(forLuchaUserId ? { forLuchaUserId } : {}), dueAt: a.dueAt.toISOString(), ...via,
    text: typeof d.text === "string" ? d.text : null,
    decision: WHAT[a.kind as StaffActionKind]?.decision ?? null,
    consequence: WHAT[a.kind as StaffActionKind]?.consequence ?? null,
  };
}

/** The contract-facing view (CaseContext follow-ups, responses). */
export function staffActionView(a: DirectCaseStaffAction) {
  const d = (a.data ?? {}) as Record<string, unknown>;
  return {
    staffActionId: a.id, kind: a.kind, visitId: a.assignmentId ?? null, status: a.status,
    forLuchaUserId: a.assignedLuchaUserId ?? null, ownerLuchaUserId: a.ownerLuchaUserId ?? null,
    subject: typeof d.text === "string" ? d.text : WHAT[a.kind as StaffActionKind]?.decision ?? a.kind,
    dueAt: a.dueAt.toISOString(), reminders: a.reminderCount, escalations: a.escalationCount,
    ...(a.status !== "open" ? { outcome: a.outcome, resolvedBy: a.resolvedBy, resolvedAt: a.resolvedAt?.toISOString() ?? null } : {}),
  };
}

export interface RequireInput {
  kind: StaffActionKind;
  /** One open action per subject, e.g. `verification:<visitId>`. */
  subjectKey: string;
  visitId?: string | null;
  refId?: string | null;
  /** Shown to Lucha: `text` (what happened), plus details such as window or total. Never codes or contacts. */
  data?: Record<string, unknown>;
  /** Resolve an open action on the same subject first (outcome superseded), e.g. a price that changed. */
  replaceOpen?: boolean;
  /** A named owner (e.g. the person the coordinator asks); used only if they may take it. */
  ownerLuchaUserId?: string | null;
  now?: Date;
}

/**
 * Records a staff action for a decision Lucha must take and emits `staff_action.required`. When an
 * action on the same subject is already open it is returned (created false) and nothing is emitted.
 */
export async function requireStaffAction(c: DirectCase, p: RequireInput): Promise<{ action: DirectCaseStaffAction; created: boolean }> {
  const now = p.now ?? new Date();
  const data = p.data ?? {};
  if (p.replaceOpen) {
    const [old] = await db.select().from(directCaseStaffActionsTable)
      .where(and(eq(directCaseStaffActionsTable.subjectKey, p.subjectKey), eq(directCaseStaffActionsTable.status, "open"))).limit(1);
    if (old) await resolveStaffAction(old, { outcome: "superseded", by: "Hasi" });
  }
  const picked = await ownerAndBackups(c.orgId, c.externalPropertyId, p.kind, data);
  let { owner, backups } = picked;
  if (p.ownerLuchaUserId && (await staffMayTake(c.orgId, c.externalPropertyId, p.kind, data, p.ownerLuchaUserId))) {
    owner = p.ownerLuchaUserId;
    backups = [...new Set([...(picked.owner && picked.owner !== owner ? [picked.owner] : []), ...picked.backups])].filter((b) => b !== owner);
  }
  const due = staffActionDeadline(p.kind, c.urgency, now);
  const [row] = await db.insert(directCaseStaffActionsTable).values({
    id: newActionId(), orgId: c.orgId, caseId: c.id, assignmentId: p.visitId ?? null, kind: p.kind, subjectKey: p.subjectKey,
    refId: p.refId ?? null, data, ownerLuchaUserId: owner, backupLuchaUserIds: backups, assignedLuchaUserId: owner,
    remindAt: halfWay(now, due), dueAt: due, createdAt: now, updatedAt: now,
  }).onConflictDoNothing().returning();
  if (!row) {
    const [open] = await db.select().from(directCaseStaffActionsTable)
      .where(and(eq(directCaseStaffActionsTable.subjectKey, p.subjectKey), eq(directCaseStaffActionsTable.status, "open"))).limit(1);
    if (open) return { action: open, created: false };
    throw new Error(`staff action ${p.subjectKey} could not be recorded`);
  }
  const forIds = owner ? [owner] : [];
  const sent = await staffActionNoticeHook({ step: "required", action: row, forLuchaUserIds: forIds });
  await appendCaseEvent(c.id, {
    type: "staff_action.required", data: noticeData(row, owner, channelOf(forIds, sent)), uniqueKey: `staff_action.required:${row.id}:1`,
  });
  if (!owner) {
    // Never silently unowned: a case without a linked home ("", operations managers only) and no operations
    // manager on the list is also raised to Lucha as an escalation (its own WhatsApp + bell to its managers).
    // Hasi admins get a notice to ask Lucha to complete its staff list (any action without an owner, as before).
    if (c.externalPropertyId === "") {
      await appendCaseEvent(c.id, {
        type: "escalation.raised",
        data: { reason: "no_owner", staffActionId: row.id, kind: p.kind, ...(p.visitId ? { visitId: p.visitId } : {}) },
        uniqueKey: `escalation.raised:no_owner:${row.id}`,
      });
    }
    notifyAdmin({
      eventKey: `org-api:staff-action-no-owner:${row.id}`,
      title: "Lucha decision without an owner",
      body: `Nobody on Lucha's staff list can take this decision for case ${c.id} (${p.kind.replace(/_/g, " ")}). Ask Lucha to update its staff list.`,
      linkPath: p.visitId ? `/admin/direct/assignments/${p.visitId}` : "/admin/direct",
    }).catch(() => {});
  }
  return { action: row, created: true };
}

export interface ResolveInput {
  outcome: string;
  /** Display name, or "Hasi" when Hasi saw the decision was taken another way or is no longer needed. */
  by: string;
  luchaUserId?: string | null;
  note?: string | null;
  channel?: "portal" | "whatsapp";
}

/** Resolves an open action once (guarded) and emits `staff_action.resolved`. False when already resolved. */
export async function resolveStaffAction(a: DirectCaseStaffAction, r: ResolveInput, now = new Date()): Promise<boolean> {
  const [done] = await db.update(directCaseStaffActionsTable).set({
    status: "resolved", resolvedAt: now, resolvedBy: r.by, resolvedByLuchaUserId: r.luchaUserId ?? null, outcome: r.outcome,
    note: r.note ?? null, updatedAt: now,
  }).where(and(eq(directCaseStaffActionsTable.id, a.id), eq(directCaseStaffActionsTable.status, "open"))).returning();
  if (!done) return false;
  await appendCaseEvent(a.caseId, {
    type: "staff_action.resolved",
    data: {
      staffActionId: a.id, kind: a.kind, ...(a.assignmentId ? { visitId: a.assignmentId } : {}), dueAt: a.dueAt.toISOString(),
      resolvedBy: r.by, outcome: r.outcome, channel: r.channel ?? "portal", ...(r.note ? { note: r.note } : {}),
    },
    actorKind: r.luchaUserId ? "staff" : "system", actorId: r.luchaUserId ?? null, uniqueKey: `staff_action.resolved:${a.id}`,
  });
  await staffActionNoticeHook({ step: "resolved", action: done, forLuchaUserIds: done.assignedLuchaUserId ? [done.assignedLuchaUserId] : [] });
  return true;
}

/** Resolves the case's open actions of a kind (optionally one visit, one ref, or a row filter). Returns how many. */
export async function resolveOpenStaffActions(caseId: string, f: {
  kind: StaffActionKind; visitId?: string; refId?: string; match?: (a: DirectCaseStaffAction) => boolean;
}, r: ResolveInput): Promise<number> {
  const rows = await db.select().from(directCaseStaffActionsTable).where(and(
    eq(directCaseStaffActionsTable.caseId, caseId), eq(directCaseStaffActionsTable.kind, f.kind), eq(directCaseStaffActionsTable.status, "open"),
    ...(f.visitId ? [eq(directCaseStaffActionsTable.assignmentId, f.visitId)] : []),
    ...(f.refId ? [eq(directCaseStaffActionsTable.refId, f.refId)] : []),
  ));
  let n = 0;
  for (const a of rows) if ((!f.match || f.match(a)) && (await resolveStaffAction(a, r))) n++;
  return n;
}

/** Hands an open action to another person: new deadline, reminder and escalation steps start again. */
export async function reassignStaffAction(a: DirectCaseStaffAction, to: string, by: { luchaUserId: string; displayName: string }, note: string | null, now = new Date()): Promise<DirectCaseStaffAction | null> {
  const c = (await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1))[0];
  const due = staffActionDeadline(a.kind as StaffActionKind, c?.urgency ?? "routine", now);
  const [row] = await db.update(directCaseStaffActionsTable).set({
    assignedLuchaUserId: to, generation: sql`${directCaseStaffActionsTable.generation} + 1`, reminderCount: 0, escalationCount: 0,
    remindedAt: null, escalatedAt: null, remindAt: halfWay(now, due), dueAt: due, updatedAt: now,
  }).where(and(eq(directCaseStaffActionsTable.id, a.id), eq(directCaseStaffActionsTable.status, "open"), eq(directCaseStaffActionsTable.generation, a.generation))).returning();
  if (!row) return null;
  const sent = await staffActionNoticeHook({ step: "required", action: row, forLuchaUserIds: [to] });
  await appendCaseEvent(a.caseId, {
    type: "staff_action.required",
    data: { ...noticeData(row, to, channelOf([to], sent)), reassignedBy: by.displayName, ...(note ? { note } : {}) },
    actorKind: "staff", actorId: by.luchaUserId, uniqueKey: `staff_action.required:${row.id}:${row.generation}`,
  });
  return row;
}

/** Restarts the clock of the open actions of a kind for a visit (e.g. more evidence was asked for). */
export async function restartStaffActionClock(caseId: string, kind: StaffActionKind, visitId: string, now = new Date()): Promise<void> {
  const rows = await db.select().from(directCaseStaffActionsTable).where(and(
    eq(directCaseStaffActionsTable.caseId, caseId), eq(directCaseStaffActionsTable.kind, kind),
    eq(directCaseStaffActionsTable.assignmentId, visitId), eq(directCaseStaffActionsTable.status, "open")));
  const c = (await db.select().from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1))[0];
  for (const a of rows) {
    const due = staffActionDeadline(kind, c?.urgency ?? "routine", now);
    await db.update(directCaseStaffActionsTable).set({
      generation: sql`${directCaseStaffActionsTable.generation} + 1`, reminderCount: 0, escalationCount: 0, remindedAt: null, escalatedAt: null,
      assignedLuchaUserId: a.ownerLuchaUserId ?? a.assignedLuchaUserId, remindAt: halfWay(now, due), dueAt: due, updatedAt: now,
    }).where(and(eq(directCaseStaffActionsTable.id, a.id), eq(directCaseStaffActionsTable.status, "open")));
  }
}

export async function openStaffActions(caseId: string): Promise<DirectCaseStaffAction[]> {
  return db.select().from(directCaseStaffActionsTable)
    .where(and(eq(directCaseStaffActionsTable.caseId, caseId), eq(directCaseStaffActionsTable.status, "open")))
    .orderBy(asc(directCaseStaffActionsTable.dueAt));
}

// ─── Is it still needed? ─────────────────────────────────────────────────────

const ENTRY_OPEN = ["draft", "invited", "accepted", "in_progress", "changes_requested", "completion_rejected"];
const APPROVED = ["admin_approved", "ready_for_invoice", "invoiced"];
const overlaps = (aFrom: number, aTo: number, bFrom: number, bTo: number) => aFrom < bTo && bFrom < aTo;

/**
 * Null while the decision is still needed; otherwise how it ended (outcome and who), as Hasi can see it
 * from its own records (whatever path took the decision: Lucha API, org portal, Hasi admin).
 */
export async function staffActionSettled(a: DirectCaseStaffAction, c: DirectCase, v: Assignment | undefined, now = new Date()): Promise<{ outcome: string; by: string } | null> {
  const hasi = (outcome: string) => ({ outcome, by: "Hasi" });
  if (c.cancelledAt) return hasi("case_cancelled");
  const d = (a.data ?? {}) as Record<string, unknown>;
  switch (a.kind as StaffActionKind) {
    case "price_confirmation": {
      if (!v || v.status !== "provider_marked_complete") return hasi("not_needed");
      // A hands-off agreed-price job whose materials went away (a new report): nothing to confirm any more.
      if (!(await orgPriceConfirmationRequired(v))) return hasi("not_needed");
      const conf = await orgPriceConfirmation(v);
      return conf ? { outcome: "confirmed", by: conf.by.replace(/^lucha:\S+\s*/, "") || "Lucha" } : null;
    }
    case "verification": {
      // Asked at the report (hands-off): needed until the manager confirms this report; a newer report asks again.
      if (v && d.stage === "work_reported" && v.status === "provider_marked_complete") {
        if (verifiedForCurrentReport(v)) return { outcome: "confirmed", by: "Lucha" };
        if (typeof d.reportedAt === "string" && v.completionSubmittedAt && v.completionSubmittedAt.toISOString() !== d.reportedAt) return hasi("superseded");
        return null;
      }
      if (!v || !APPROVED.includes(v.status)) return hasi("not_needed");
      if (v.orgVerification === "confirmed") return { outcome: "confirmed", by: "Lucha" };
      if (v.orgVerification === "not_fixed") return { outcome: "not_fixed", by: "Lucha" };
      return null;
    }
    case "entry_approval": {
      if (!v || !ENTRY_OPEN.includes(v.status)) return hasi("not_needed");
      const w = d.window as { from?: string; to?: string } | undefined;
      if (w?.to && Date.parse(w.to) <= now.getTime()) return hasi("expired");
      const approvals = await db.select().from(directEntryApprovalsTable)
        .where(and(eq(directEntryApprovalsTable.assignmentId, v.id), isNull(directEntryApprovalsTable.endedAt)));
      const ok = approvals.find((ap) => (!d.guestsStaying || ap.guestsStaying)
        && (!w?.from || !w?.to || overlaps(ap.windowFrom.getTime(), ap.windowTo.getTime(), Date.parse(w.from), Date.parse(w.to))));
      return ok ? { outcome: "approved", by: ok.approvedByName } : null;
    }
    case "scope_change": {
      if (!a.refId) return hasi("not_needed");
      const [pcr] = await db.select().from(directLabourPriceRequestsTable).where(eq(directLabourPriceRequestsTable.id, a.refId)).limit(1);
      if (!pcr) return hasi("not_needed");
      if (pcr.status === "pending") return null;
      const by = pcr.resolvedByAdminEmail?.startsWith("lucha:") ? pcr.resolvedByAdminEmail.replace(/^lucha:\S+\s*/, "") : "Hasi";
      return { outcome: pcr.status === "approved" ? "approved" : pcr.status === "rejected" ? "declined" : pcr.status, by };
    }
    case "handover": {
      if (!v || v.status !== "accepted" || (d.providerId && v.assignedProviderId !== d.providerId)) return hasi("not_needed");
      return null;
    }
    case "call_back": {
      // "Call the provider" after unanswered reminders (lib/directNudges): no longer needed once the visit moved on.
      if (d.reason !== "provider_unresponsive") return null;
      if (!v || v.status === "cancelled") return hasi("not_needed");
      if (v.status !== d.status || (d.providerId && v.assignedProviderId !== d.providerId)) return hasi("provider_responded");
      return null;
    }
    case "question": {
      // The provider asked (lib/orgProviderReports): answered once the organization wrote in that conversation.
      if (d.source !== "provider") return null;
      if (!v || v.status === "cancelled") return hasi("not_needed");
      const { providerQuestionAnswered } = await import("./orgProviderReports");
      return (await providerQuestionAnswered(v.id, a.createdAt)) ? { outcome: "answered", by: "Lucha" } : null;
    }
    case "no_provider": {
      // A provider took the visit after all (an offer the coordinator or an admin sent), or it ended.
      if (!v || ["cancelled"].includes(v.status)) return hasi("not_needed");
      if (!["draft", "invited", "declined"].includes(v.status)) return hasi("provider_found");
      return null;
    }
    default:
      return null;
  }
}

// ─── Triggers that need Hasi to look (no existing event) ─────────────────────

const arubaTime = (d: Date) => `${new Intl.DateTimeFormat("en-US", { timeZone: ARUBA, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d)} (Aruba time)`;

/** A provider counts as late this long after the visit time; it never releases them (plan §10). */
export const MISSED_ARRIVAL_GRACE_MS = 60 * MIN;

/**
 * Missed arrival: a confirmed visit still not started this long after its visit time. Lucha gets
 * `handover.decision_needed` and a staff action (keep the provider or release them). Once per visit
 * time; a new visit time can raise it again.
 */
export async function detectMissedArrivals(now = new Date(), opts: { orgId?: string } = {}): Promise<number> {
  const { appointmentInstant } = await import("./orgOccupancy");
  const rows = await db.select({ a: directAssignmentsTable, c: directCasesTable }).from(directAssignmentsTable)
    .innerJoin(directCasesTable, eq(directCasesTable.id, directAssignmentsTable.caseId))
    .where(and(eq(directAssignmentsTable.status, "accepted"), isNull(directCasesTable.cancelledAt),
      or(isNotNull(directAssignmentsTable.appointmentDatetime), sql`${directCasesTable.commitments}->>'arrivalBy' IS NOT NULL`),
      ...(opts.orgId ? [eq(directCasesTable.orgId, opts.orgId)] : [])))
    .limit(500);
  let n = 0;
  for (const { a, c } of rows) {
    // The visit time, or the arrival Lucha's coordinator recorded for this visit (slice F): the later
    // one counts, so a provider who agreed a later time is not called late at the old one.
    const visitTime = appointmentInstant(a.appointmentDatetime);
    const committed = (c.commitments as { arrivalBy?: string; visitId?: string } | null);
    const promised = committed?.visitId === a.id && committed.arrivalBy && !Number.isNaN(Date.parse(committed.arrivalBy)) ? new Date(committed.arrivalBy) : null;
    const at = visitTime && promised ? (promised.getTime() > visitTime.getTime() ? promised : visitTime) : visitTime ?? promised;
    if (!at || at.getTime() + MISSED_ARRIVAL_GRACE_MS > now.getTime() || !a.assignedProviderId) continue;
    // Not for visit times long past (data from before the case existed or a forgotten old time).
    if (now.getTime() - at.getTime() > 7 * 24 * HOUR) continue;
    try {
      const subjectKey = `handover:${a.id}:${at.toISOString()}`;
      const [seen] = await db.select({ id: directCaseStaffActionsTable.id }).from(directCaseStaffActionsTable)
        .where(eq(directCaseStaffActionsTable.subjectKey, subjectKey)).limit(1);
      if (seen) continue;
      const { action, created } = await requireStaffAction(c, {
        kind: "handover", subjectKey, visitId: a.id, now,
        data: { text: `The provider has not arrived for the visit at ${arubaTime(at)} and has not started the work.`, reason: "missed_arrival", visitTime: at.toISOString(), providerId: a.assignedProviderId },
      });
      if (!created) continue;
      await appendCaseEvent(c.id, {
        type: "handover.decision_needed", data: { staffActionId: action.id, dueAt: action.dueAt.toISOString(), visitId: a.id, reason: "missed_arrival" },
        uniqueKey: `handover.decision_needed:${subjectKey}`,
      });
      n++;
    } catch (err) {
      logger.warn({ err: String(err), assignmentId: a.id }, "missed arrival check failed");
    }
  }
  return n;
}

/**
 * A provider asked for more work (a pending labour price change request on a case's visit): Lucha gets
 * `scope_change.requested` (scopeId = the request id) and a staff action. Called from the case sync.
 */
export async function raiseScopeChanges(c: DirectCase, visits: Assignment[], now = new Date()): Promise<number> {
  if (visits.length === 0) return 0;
  const pending = await db.select().from(directLabourPriceRequestsTable)
    .where(and(inArray(directLabourPriceRequestsTable.assignmentId, visits.map((v) => v.id)), eq(directLabourPriceRequestsTable.status, "pending")));
  let n = 0;
  for (const pcr of pending) {
    const description = masked(`${pcr.extraWorkDescription.trim()}${pcr.reason.trim() ? ` (${pcr.reason.trim()})` : ""}`);
    const money = (x: number) => Math.round(x * 100) / 100;
    const added = await appendCaseEvent(c.id, {
      type: "scope_change.requested",
      data: { scopeId: pcr.id, visitId: pcr.assignmentId, description, additionalWork: { amount: money(pcr.additionalAmount), currency: "AWG" }, workTotal: { amount: money(pcr.proposedTotal), currency: "AWG" } },
      actorKind: "provider", actorId: pcr.requestedByProviderId, uniqueKey: `scope_change.requested:${pcr.id}`,
    });
    if (!added) continue;
    await requireStaffAction(c, {
      kind: "scope_change", subjectKey: `scope:${pcr.id}`, visitId: pcr.assignmentId, refId: pcr.id, now,
      data: { text: `The provider asks to do more work: ${description}`, scopeId: pcr.id, additionalWork: money(pcr.additionalAmount), currency: "AWG" },
    });
    n++;
  }
  return n;
}

/**
 * Verification after Hasi's approval: a staff action and `verification.requested` (once per visit).
 * `atReport` (hands-off organizations, lib/orgHandsOffApproval): asked as soon as the provider reports the
 * work, before Hasi's approval; once per report (stage work_reported in the event and the action's data).
 */
export async function requestVerification(c: DirectCase, v: Assignment, now = new Date(), opts: { atReport?: boolean } = {}): Promise<boolean> {
  if (opts.atReport) {
    if (v.status !== "provider_marked_complete" || !v.completionSubmittedAt || verifiedForCurrentReport(v)) return false;
  } else if (!APPROVED.includes(v.status) || v.orgVerification === "confirmed" || v.orgVerification === "not_fixed") return false;
  const reportedAt = v.completionSubmittedAt?.toISOString() ?? null;
  const { action, created } = await requireStaffAction(c, {
    kind: "verification", subjectKey: `verification:${v.id}`, visitId: v.id, now,
    data: opts.atReport
      ? { text: "The provider reported the work done. Check it and confirm it is fixed: Hasi approves the work once you confirm, the price is confirmed and no charge is questioned.", stage: "work_reported", reportedAt }
      : { text: "Hasi approved the provider's work. Check it and confirm it is fixed." },
  });
  if (!created) return false;
  await appendCaseEvent(c.id, {
    type: "verification.requested",
    data: { visitId: v.id, staffActionId: action.id, dueAt: action.dueAt.toISOString(), ...(opts.atReport ? { stage: "work_reported" } : {}) },
    uniqueKey: opts.atReport ? `verification.requested:${v.id}:${v.completionSubmittedAt!.getTime()}` : `verification.requested:${v.id}`,
  });
  return true;
}

// ─── The tick ────────────────────────────────────────────────────────────────

/**
 * In the 15 s case loop (`opts.orgId` limits it to one organization, for tests): raise missed arrivals, resolve actions Hasi sees were decided or are no longer
 * needed, hand actions on when their person left the list, then remind, escalate and raise staff
 * silence on time. Each step is claimed with a guarded update (several workers never repeat one) and
 * its event has a run-once key per step and generation. After downtime only the latest step runs.
 */
export async function staffActionTick(now = new Date(), opts: { orgId?: string } = {}): Promise<number> {
  let n = await detectMissedArrivals(now, opts);
  const open = await db.select().from(directCaseStaffActionsTable)
    .where(and(eq(directCaseStaffActionsTable.status, "open"), ...(opts.orgId ? [eq(directCaseStaffActionsTable.orgId, opts.orgId)] : [])))
    .orderBy(asc(directCaseStaffActionsTable.dueAt)).limit(500);
  for (const a of open) {
    try {
      const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1);
      if (!c) continue;
      const [v] = a.assignmentId ? await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, a.assignmentId)).limit(1) : [];
      const settled = await staffActionSettled(a, c, v, now);
      if (settled) { if (await resolveStaffAction(a, settled, now)) n++; continue; }
      n += await stepStaffAction(a, c, now);
    } catch (err) {
      logger.warn({ err: String(err), staffActionId: a.id }, "staff action tick failed");
    }
  }
  return n;
}

async function stepStaffAction(a: DirectCaseStaffAction, c: DirectCase, now: Date): Promise<number> {
  const data = (a.data ?? {}) as Record<string, unknown>;
  const kind = a.kind as StaffActionKind;
  const backups = (a.backupLuchaUserIds as string[] | null) ?? [];
  const claim = async (set: Partial<typeof directCaseStaffActionsTable.$inferInsert>) => (await db.update(directCaseStaffActionsTable)
    .set({ ...set, updatedAt: now })
    .where(and(eq(directCaseStaffActionsTable.id, a.id), eq(directCaseStaffActionsTable.status, "open"), eq(directCaseStaffActionsTable.generation, a.generation),
      eq(directCaseStaffActionsTable.reminderCount, a.reminderCount), eq(directCaseStaffActionsTable.escalationCount, a.escalationCount)))
    .returning())[0];

  // The person it is with left the staff list (or lost the home or permission): hand it to the next one.
  if (a.assignedLuchaUserId && !(await staffMayTake(c.orgId, c.externalPropertyId, kind, data, a.assignedLuchaUserId))) {
    const { owner, backups: now_backups } = await ownerAndBackups(c.orgId, c.externalPropertyId, kind, data);
    const next = owner ?? now_backups[0] ?? null;
    const row = await claim({ assignedLuchaUserId: next, ownerLuchaUserId: owner, backupLuchaUserIds: now_backups });
    if (row && next) {
      const sent = await staffActionNoticeHook({ step: "required", action: row, forLuchaUserIds: [next] });
      await appendCaseEvent(c.id, {
        type: "staff_action.required", data: { ...noticeData(row, next, channelOf([next], sent)), reason: "previous_person_not_listed" },
        uniqueKey: `staff_action.required:${row.id}:${row.generation}:${next}`,
      });
    }
    return row ? 1 : 0;
  }

  if (now.getTime() >= a.dueAt.getTime()) {
    if (a.escalationCount === 0) {
      // To the backup (operations managers); a fresh deadline for them.
      const to = backups.find((b) => b !== a.assignedLuchaUserId) ?? backups[0] ?? a.assignedLuchaUserId ?? null;
      const due = staffActionDeadline(kind, c.urgency, now);
      const row = await claim({ escalationCount: 1, escalatedAt: now, assignedLuchaUserId: to, dueAt: due, reminderCount: Math.max(a.reminderCount, 1) });
      if (!row) return 0;
      const forIds = backups.length ? backups : to ? [to] : [];
      const sent = await staffActionNoticeHook({ step: "escalated", action: row, forLuchaUserIds: forIds });
      await appendCaseEvent(c.id, {
        type: "staff_action.escalated",
        data: { ...noticeData(row, to, channelOf(forIds, sent)), fromLuchaUserId: a.assignedLuchaUserId ?? null, backupLuchaUserIds: backups },
        uniqueKey: `staff_action.escalated:${a.id}:${a.generation}:1`,
      });
      return 1;
    }
    if (a.escalationCount === 1) {
      const row = await claim({ escalationCount: 2, escalatedAt: now });
      if (!row) return 0;
      const everyone = [...new Set([a.ownerLuchaUserId, ...backups, a.assignedLuchaUserId].filter((x): x is string => Boolean(x)))];
      await appendCaseEvent(c.id, {
        type: "escalation.raised",
        data: { reason: "staff_silent", staffActionId: a.id, kind: a.kind, ...(a.assignmentId ? { visitId: a.assignmentId } : {}), forLuchaUserIds: everyone },
        uniqueKey: `escalation.raised:staff_silent:${a.id}:${a.generation}`,
      });
      notifyAdmin({
        eventKey: `org-api:staff-silent:${a.id}:${a.generation}`,
        title: "Lucha has not decided",
        body: `Case ${c.id}: nobody at Lucha answered "${WHAT[kind]?.decision ?? a.kind}" after a reminder and an escalation. ${WHAT[kind]?.consequence ?? ""}`,
        linkPath: a.assignmentId ? `/admin/direct/assignments/${a.assignmentId}` : "/admin/direct",
      }).catch(() => {});
      await staffActionNoticeHook({ step: "staff_silent", action: row, forLuchaUserIds: everyone });
      return 1;
    }
    return 0;
  }

  if (a.reminderCount === 0 && a.escalationCount === 0 && a.remindAt && now.getTime() >= a.remindAt.getTime()) {
    const row = await claim({ reminderCount: 1, remindedAt: now });
    if (!row) return 0;
    const forIds = a.assignedLuchaUserId ? [a.assignedLuchaUserId] : [];
    const sent = await staffActionNoticeHook({ step: "reminded", action: row, forLuchaUserIds: forIds });
    await appendCaseEvent(c.id, {
      type: "staff_action.reminded", data: noticeData(row, a.assignedLuchaUserId, channelOf(forIds, sent)), uniqueKey: `staff_action.reminded:${a.id}:${a.generation}:1`,
    });
    return 1;
  }
  return 0;
}
