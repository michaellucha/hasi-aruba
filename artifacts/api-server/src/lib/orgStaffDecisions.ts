/**
 * Lucha staff decisions, shared by the org API endpoints and the Lucha staff flow on the Hasi WhatsApp
 * number (slice D): approve entry, verify work, decide a handover, mark a staff action done. Moved out
 * of routes/org-api-case-control.ts, org-api-money.ts and org-api-staff.ts without changing what they
 * do, so a button on WhatsApp runs exactly the checks and effects of the API call (the verified staff
 * member is the actor). The only addition is `channel`, which `staff_action.resolved` reports.
 *
 * Each function returns the HTTP status and body the endpoint answers with, or the contract error.
 * Body validation stays in the routes (the WhatsApp flow builds valid input itself).
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentsTable, directCaseStaffActionsTable, directCasesTable, directEntryApprovalsTable,
  providerProfilesTable, type DirectCase, type DirectCaseStaffAction,
} from "@workspace/db";
import {
  apiActorTag, appendCaseEvent, caseView, caseVisits, checkStaffActor, currentVisit, insertCaseVisit, orgCaseVisit, stageFor,
  verifiedForCurrentReport, type ApiActor,
} from "./orgCases";

type Assignment = typeof directAssignmentsTable.$inferSelect;
import { stateOf, syncCase } from "./orgCaseSync";
import { cancelDirectAssignment } from "./directCancel";
import { formatWindow, resolveGuestsStaying, type OccupancySnapshot } from "./orgOccupancy";
import { ACCESS_SHOWN_STATUSES, encryptAccess, openEntryAccess } from "./entryApprovals";
import { providerEnabledForOrg } from "./directAccess";
import { masked } from "./customerPrivacy";
import { publishJobEvent } from "./chatService";
import { notifyAdmin } from "./notify";
import { generateId } from "./tokens";
import { logger } from "./logger";
import {
  requireStaffAction, resolveOpenStaffActions, resolveStaffAction, restartStaffActionClock, staffActionSettled, staffActionView, type StaffActionKind,
} from "./orgStaffActions";

export type DecisionChannel = "portal" | "whatsapp";
export type DecisionOutcome =
  | { ok: true; status: number; body: Record<string, unknown> }
  | { ok: false; status: number; error: string; message: string; details?: unknown };

const fail = (status: number, error: string, message: string, details?: unknown): DecisionOutcome => ({ ok: false, status, error, message, ...(details !== undefined ? { details } : {}) });
const done = (body: Record<string, unknown>, status = 200): DecisionOutcome => ({ ok: true, status, body });
const fresh = async (caseId: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1))[0];
const MANAGERS = ["property_manager", "operations_manager"] as const;

// ─── Entry approval (POST /visits/:visitId/entry-approvals) ──────────────────
// Actor: canApproveEntry with the home; when guests are staying (Lucha says so, the stays overlap
// the window, or Hasi cannot tell because the occupancy is missing, failed or older than D1) only a
// property or operations manager. The access, if any, needs a confirmed provider.

const ENTRY_OPEN_STATUSES = ["draft", "invited", "accepted", "in_progress", "changes_requested", "completion_rejected"];

export interface EntryInput {
  from: Date;
  to: Date;
  guestsStaying: boolean;
  access: { method: string; code: string | null; instructions: string | null } | null;
}

export async function approveEntry(orgId: string, visitId: string, actor: ApiActor, p: EntryInput, channel: DecisionChannel = "portal"): Promise<DecisionOutcome> {
  const { from, to, access } = p;
  const v = await orgCaseVisit(orgId, visitId);
  if (!v) return fail(404, "not_found", "No such visit.");
  const { a, c } = v;
  const occ = c.occupancy as OccupancySnapshot | null;
  const resolved = await resolveGuestsStaying(a.luchaPropertyId, occ, from, to);
  const during = resolved.guestsStaying;
  // For a Hostfully-linked home, never let the request body override the map's operational status.
  const requestedGuests = resolved.authoritative ? false : p.guestsStaying === true;
  const needManager = requestedGuests || during !== false;
  const staying = requestedGuests || during === true;
  const staff = await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId, { permission: "canApproveEntry", ...(needManager ? { roles: [...MANAGERS] } : {}) });
  if (!staff) {
    return fail(403, "forbidden", needManager
      ? "Guests are staying (or Hasi cannot confirm the home is empty): only a property or operations manager with canApproveEntry and this home may approve entry."
      : "This person may not approve entry for this home.");
  }
  if (c.cancelledAt) return fail(409, "case_closed", "The case is cancelled.");
  if (!ENTRY_OPEN_STATUSES.includes(a.status)) return fail(409, "stale_state", "This visit has ended or its work is already reported.");
  if (access && (!a.assignedProviderId || !ACCESS_SHOWN_STATUSES.includes(a.status))) {
    return fail(409, "conflict", "Access can be given once a provider confirmed this visit. Approve entry without access now, or send it after the provider accepts.");
  }

  const id = `ea_${generateId().replace(/-/g, "")}`;
  const [row] = await db.insert(directEntryApprovalsTable).values({
    id, orgId, caseId: c.id, assignmentId: a.id, windowFrom: from, windowTo: to, guestsStaying: staying,
    accessMethod: access?.method ?? null, accessEnc: access ? encryptAccess(access.code, access.instructions) : null,
    providerId: a.assignedProviderId ?? null, approvedByLuchaUserId: actor.luchaUserId, approvedByName: actor.displayName,
  }).returning();
  const win = formatWindow(from, to);
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: a.id, actor: apiActorTag(actor), actorRole: "org_api", action: "org_entry_approved",
    description: `Organization approved entry for ${win}${staying ? " (guests staying)" : ""}${access ? `, with access (${access.method.replace("_", " ")})` : ""}${channel === "whatsapp" ? " on WhatsApp" : ""}`,
  });
  publishJobEvent({
    directAssignmentId: a.id, side: "provider", eventKey: `entry_approved:${id}`,
    body: `Lucha approved entry for ${win}.${staying ? " Guests are staying: knock first and keep noise low." : ""}${access ? " The access details appear here when the window opens." : ""}`,
    notificationLevel: "normal",
  }).catch(() => {});
  // A window that is already open shows the access card now; later ones open with the 15 s job.
  await openEntryAccess(row);
  // Entry asked for this visit (staff actions) whose window this approval overlaps is settled.
  await resolveOpenStaffActions(c.id, {
    kind: "entry_approval", visitId: a.id,
    match: (sa) => {
      const d = (sa.data ?? {}) as { window?: { from?: string; to?: string }; guestsStaying?: boolean };
      if (d.guestsStaying && !staying) return false;
      return !d.window?.from || !d.window?.to || (Date.parse(d.window.from) < to.getTime() && from.getTime() < Date.parse(d.window.to));
    },
  }, { outcome: "approved", by: actor.displayName, luchaUserId: actor.luchaUserId, channel });
  return done({ approvalId: id }, 201);
}

// ─── Verification (POST /visits/:visitId/verification) ───────────────────────
// After Hasi approved the work (case stage verifying). confirm → the case closes; request_evidence →
// Hasi admins collect it from the provider; not_fixed → a corrective visit for the same provider
// (draft, like a new case, for an admin to send). The approved visit's money is never touched.

const APPROVED = new Set(["admin_approved", "ready_for_invoice", "invoiced"]);

export interface VerificationInput {
  result: "confirm" | "request_evidence" | "not_fixed";
  /** request_evidence: 1 to 20 items (checked by the caller). */
  evidenceItems?: string[];
  /** Required for not_fixed (checked by the caller). */
  reason?: string | null;
  /**
   * confirm only, hands-off at the report: "fixed, and this price is right" in one step (Michael, 18 Nov:
   * approving should be one tap, in the chat). The total the manager saw; it must still be the current
   * total, and the person needs canConfirmPrice too. Without it the price is confirmed separately as before.
   */
  confirmTotal?: number;
}

export async function verifyVisit(orgId: string, visitId: string, actor: ApiActor, p: VerificationInput, channel: DecisionChannel = "portal"): Promise<DecisionOutcome> {
  const v = await orgCaseVisit(orgId, visitId);
  if (!v) return fail(404, "not_found", "No such visit.");
  const { a, c } = v;
  if (!(await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId, { permission: "canVerify" }))) {
    return fail(403, "forbidden", "This person may not verify work for this home.");
  }
  if (c.cancelledAt) return fail(409, "case_closed", "The case is cancelled.");
  const visits = await caseVisits(c.id);
  if (currentVisit(visits)?.id !== a.id) return fail(409, "stale_state", "A newer visit exists for this case; verify that one.");
  // Hands-off organizations verify as soon as the provider reported the work (lib/orgHandsOffApproval).
  if (!APPROVED.has(a.status)) {
    const { handsOffOn } = await import("./orgHandsOff");
    const on = await handsOffOn(orgId);
    if (on && a.status === "provider_marked_complete") return verifyAtReport(a, c, actor, p, channel);
    return fail(409, "stale_state", on ? "The provider has not reported this visit's work yet." : "Hasi has not approved this visit's work yet.");
  }
  if (a.orgVerification === "confirmed") return fail(409, "stale_state", "This visit's work was already confirmed.");

  const by = apiActorTag(actor);
  const reason = typeof p.reason === "string" && p.reason.trim() ? masked(p.reason.trim())! : null;
  const via = channel === "whatsapp" ? " (on WhatsApp)" : "";

  if (p.result === "confirm") {
    const ok = await db.transaction(async (tx) => {
      const rows = await tx.update(directAssignmentsTable).set({ orgVerification: "confirmed", orgVerifiedAt: new Date() })
        .where(and(eq(directAssignmentsTable.id, a.id), sql`${directAssignmentsTable.orgVerification} IS DISTINCT FROM 'confirmed'`))
        .returning({ id: directAssignmentsTable.id });
      if (rows.length === 0) return false;
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId: a.id, actor: by, actorRole: "org_api", action: "org_verification:confirmed",
        description: `Property manager confirmed the work${reason ? `: ${reason}` : ""}${via}`,
      });
      return true;
    });
    if (!ok) return fail(409, "stale_state", "This visit's work was already confirmed.");
    await appendCaseEvent(c.id, {
      type: "verification.confirmed", data: { visitId: a.id, by: actor.displayName }, actorKind: "staff", actorId: actor.luchaUserId,
    });
    await resolveOpenStaffActions(c.id, { kind: "verification", visitId: a.id }, { outcome: "confirmed", by: actor.displayName, luchaUserId: actor.luchaUserId, channel });
    return done({ visitId: a.id, result: "confirm", case: await caseView(await fresh(c.id)) });
  }

  if (p.result === "request_evidence") {
    const items = (p.evidenceItems ?? []).map((i) => masked(i.trim())!);
    await db.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: a.id, actor: by, actorRole: "org_api", action: "org_verification:evidence_requested",
      description: `Property manager asked for more evidence: ${items.join("; ")}${reason ? ` (${reason})` : ""}${via}`,
    });
    await appendCaseEvent(c.id, {
      type: "verification.evidence_requested", data: { visitId: a.id, items, ...(reason ? { reason } : {}), by: actor.displayName },
      actorKind: "staff", actorId: actor.luchaUserId,
    });
    // The verification is still to come: its deadline starts again while Hasi collects the evidence.
    await restartStaffActionClock(c.id, "verification", a.id);
    // Hands-off: Lucha's request goes to the provider in the job chat (masked), so the bell is a notice only.
    const { handsOffOn } = await import("./orgHandsOff");
    const auto = await handsOffOn(orgId);
    if (auto) {
      publishJobEvent({
        directAssignmentId: a.id, side: "provider", eventKey: `lucha_evidence:${a.id}:${Date.now()}`,
        body: `Lucha asks for more evidence for ${a.assignmentNumber}: ${items.join("; ")}${reason ? ` (${reason})` : ""}. Please send it in this chat.`,
        notificationLevel: "normal",
      }).catch(() => {});
    }
    notifyAdmin({
      eventKey: `org-api:evidence:${a.id}:${Date.now()}`,
      title: "Lucha asks for more evidence",
      body: `${a.assignmentNumber}: ${items.join("; ")}. ${auto ? "Hasi asked the provider in the job chat (hands-off); nothing to do." : "Ask the provider and add it to the job."}`,
      linkPath: `/admin/direct/assignments/${a.id}`,
    }).catch(() => {});
    return done({ visitId: a.id, result: "request_evidence", case: await caseView(await fresh(c.id)) });
  }

  // not_fixed: the approved visit keeps its approval, invoice line and fee; a corrective visit follows.
  const sameProvider = a.assignedProviderId && (await providerEnabledForOrg(a.assignedProviderId, orgId)) ? a.assignedProviderId : null;
  const made = await db.transaction(async (tx) => {
    const rows = await tx.update(directAssignmentsTable).set({ orgVerification: "not_fixed", orgVerifiedAt: new Date() })
      .where(and(eq(directAssignmentsTable.id, a.id), sql`${directAssignmentsTable.orgVerification} IS DISTINCT FROM 'confirmed'`))
      .returning({ id: directAssignmentsTable.id });
    if (rows.length === 0) return null;
    const visit = await insertCaseVisit(tx, {
      caseId: c.id, orgId, from: a, kind: "corrective", followsAssignmentId: a.id,
      title: `Return visit: ${a.title}`, description: `${a.description}\n\nNot fixed after ${a.assignmentNumber} (Lucha): ${reason}`,
      // No agreed price: any charge for the return visit needs Lucha's price confirmation (corrective-work policy D3).
      labourPrice: null, assignedProviderId: sameProvider, createdBy: `Lucha Portal (${actor.displayName})`, auditActor: by,
      auditDescription: (number) => `${number} created as a corrective visit after ${a.assignmentNumber} was reported not fixed (case ${c.id})`,
    });
    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: a.id, actor: by, actorRole: "org_api", action: "org_verification:not_fixed", description: `Property manager reported not fixed: ${reason}. Corrective visit ${visit.number}.${via}`,
    });
    return visit;
  });
  if (!made) return fail(409, "stale_state", "This visit's work was already confirmed.");
  const correctiveId = made.id, created = made.number;
  await appendCaseEvent(c.id, {
    type: "verification.not_fixed", data: { visitId: a.id, reason, correctiveVisitId: correctiveId, by: actor.displayName },
    actorKind: "staff", actorId: actor.luchaUserId,
  });
  await resolveOpenStaffActions(c.id, { kind: "verification", visitId: a.id }, { outcome: "not_fixed", by: actor.displayName, luchaUserId: actor.luchaUserId, channel });
  // Hands-off: Hasi offers the corrective visit itself, so the bell is a notice only.
  const handsOff = await import("./orgHandsOff");
  const auto = await handsOff.handsOffOn(orgId);
  notifyAdmin({
    eventKey: `org-api:not-fixed:${a.id}:${correctiveId}`,
    title: "Lucha: not fixed",
    body: `${a.assignmentNumber} was reported not fixed: ${reason}. Corrective visit ${created} is a draft${sameProvider ? " for the same provider" : " (the provider is no longer on the list)"}; ${auto ? handsOff.HANDS_OFF_NOTICE : "send it."}`,
    linkPath: `/admin/direct/assignments/${correctiveId}`,
  }).catch(() => {});
  return done({ visitId: a.id, result: "not_fixed", correctiveVisitId: correctiveId, case: await caseView(await fresh(c.id)) });
}

/**
 * Hands-off organizations (lib/orgHandsOffApproval): the verification at the provider's report, before
 * Hasi's approval. confirm → recorded for this report; Hasi approves the work at once through the admin
 * approve path when the price is settled and no charge is questioned, else when the last of those comes
 * (`approval` in the answer says which). request_evidence / not_fixed → the admin "request changes" path
 * (changes_requested; the provider is told on WhatsApp and the portal, with Lucha's masked words as the
 * notes) instead of a corrective visit; the provider reports again and the manager is asked again.
 */
/**
 * "Fixed" with the price (VerificationInput.confirmTotal): the same rules as POST /visits/{id}/price-confirmation
 * (canConfirmPrice, the exact current total), recorded before the work is confirmed so Hasi's approval runs
 * once. Returns a refusal, or null to go on. Nothing to confirm (an agreed price, or already confirmed): go on.
 */
async function confirmPriceWithFix(a: Assignment, c: DirectCase, actor: ApiActor, total: number, channel: DecisionChannel): Promise<DecisionOutcome | null> {
  const { orgPriceConfirmation, orgPriceConfirmationRequired, orgPriceToConfirm, recordOrgPriceConfirmation } = await import("./directPriceConfirm");
  if (!(await orgPriceConfirmationRequired(a)) || (await orgPriceConfirmation(a))) return null;
  if (!(await checkStaffActor(c.orgId, actor.luchaUserId, c.externalPropertyId, { permission: "canConfirmPrice" }))) {
    return fail(403, "forbidden", "This person may not confirm prices for this home. Say fixed without the price; a manager who may confirm prices does that.");
  }
  const amounts = await orgPriceToConfirm(a);
  if (!amounts) return fail(409, "stale_state", "The provider has not given a price yet.");
  if (Math.abs(amounts.total - total) >= 0.005) {
    return fail(409, "stale_state", `The price changed to AWG ${amounts.total.toFixed(2)} since it was shown. Check it and confirm again.`);
  }
  await recordOrgPriceConfirmation(a, amounts, apiActorTag(actor), channel === "whatsapp" ? "org_whatsapp" : "org_api");
  await resolveOpenStaffActions(c.id, { kind: "price_confirmation", visitId: a.id }, { outcome: "confirmed", by: actor.displayName, luchaUserId: actor.luchaUserId, channel });
  return null;
}

async function verifyAtReport(a: Assignment, c: DirectCase, actor: ApiActor, p: VerificationInput, channel: DecisionChannel): Promise<DecisionOutcome> {
  if (verifiedForCurrentReport(a)) return fail(409, "stale_state", "This visit's work was already confirmed.");
  const by = apiActorTag(actor);
  const reason = typeof p.reason === "string" && p.reason.trim() ? masked(p.reason.trim())! : null;
  const via = channel === "whatsapp" ? " (on WhatsApp)" : "";

  if (p.result === "confirm") {
    // The price in the same step (checked before anything is recorded, so a refusal changes nothing).
    if (typeof p.confirmTotal === "number") {
      const priced = await confirmPriceWithFix(a, c, actor, p.confirmTotal, channel);
      if (priced) return priced;
    }
    const ok = await db.transaction(async (tx) => {
      const rows = await tx.update(directAssignmentsTable).set({ orgVerification: "confirmed", orgVerifiedAt: new Date() })
        .where(and(
          eq(directAssignmentsTable.id, a.id), eq(directAssignmentsTable.status, "provider_marked_complete"),
          sql`(${directAssignmentsTable.orgVerification} IS DISTINCT FROM 'confirmed' OR ${directAssignmentsTable.orgVerifiedAt} IS NULL OR ${directAssignmentsTable.orgVerifiedAt} < ${directAssignmentsTable.completionSubmittedAt})`,
        ))
        .returning({ id: directAssignmentsTable.id });
      if (rows.length === 0) return false;
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId: a.id, actor: by, actorRole: "org_api", action: "org_verification:confirmed",
        description: `Property manager confirmed the work at the provider's report, before Hasi's approval${reason ? `: ${reason}` : ""}${via}`,
      });
      return true;
    });
    if (!ok) return fail(409, "stale_state", "This visit's work was already confirmed, or its report changed meanwhile.");
    await appendCaseEvent(c.id, {
      type: "verification.confirmed", data: { visitId: a.id, by: actor.displayName, stage: "work_reported" }, actorKind: "staff", actorId: actor.luchaUserId,
    });
    await resolveOpenStaffActions(c.id, { kind: "verification", visitId: a.id }, { outcome: "confirmed", by: actor.displayName, luchaUserId: actor.luchaUserId, channel });
    const { approveAndSync } = await import("./orgHandsOffApproval");
    const r = await approveAndSync(a.id);
    const approval = r.approved
      ? { approved: true, waitingFor: [] as string[] }
      : { approved: false, waitingFor: r.refused ? ["hasi_review"] : r.waitingFor };
    return done({ visitId: a.id, result: "confirm", approval, case: await caseView(await fresh(c.id)) });
  }

  // request_evidence / not_fixed: back to the provider through the admin "request changes" path.
  const items = p.result === "request_evidence" ? (p.evidenceItems ?? []).map((i) => masked(i.trim())!) : [];
  const notes = p.result === "request_evidence"
    ? `Lucha asks for more evidence: ${items.join("; ")}${reason ? ` (${reason})` : ""}`
    : `Lucha says the work is not fixed: ${reason ?? ""}`;
  const { requestDirectCompletionChanges } = await import("./directCompletionReview");
  const r = await requestDirectCompletionChanges(a.id, notes, { actor: by, actorRole: "org_api" });
  if (r.status !== 200) return fail(409, "stale_state", "The provider's report changed meanwhile; read the case and try again.");
  const outcome = p.result === "request_evidence" ? "evidence_requested" : "not_fixed";
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: a.id, actor: by, actorRole: "org_api", action: `org_verification:${outcome}`,
    description: `${p.result === "request_evidence" ? `Property manager asked for more evidence: ${items.join("; ")}${reason ? ` (${reason})` : ""}` : `Property manager reported not fixed: ${reason}`}, before Hasi's approval. Changes requested from the provider.${via}`,
  });
  await appendCaseEvent(c.id, p.result === "request_evidence"
    ? { type: "verification.evidence_requested", data: { visitId: a.id, items, ...(reason ? { reason } : {}), by: actor.displayName, stage: "work_reported", changesRequested: true }, actorKind: "staff", actorId: actor.luchaUserId }
    : { type: "verification.not_fixed", data: { visitId: a.id, reason, correctiveVisitId: null, by: actor.displayName, stage: "work_reported", changesRequested: true }, actorKind: "staff", actorId: actor.luchaUserId });
  await resolveOpenStaffActions(c.id, { kind: "verification", visitId: a.id }, { outcome, by: actor.displayName, luchaUserId: actor.luchaUserId, channel });
  notifyAdmin({
    eventKey: `org-api:changes-by-lucha:${a.id}:${Date.now()}`,
    title: p.result === "request_evidence" ? "Lucha asks for more evidence" : "Lucha: not fixed",
    body: `${a.assignmentNumber}: ${notes}. Hasi sent the report back to the provider (changes requested, hands-off); nothing to do.`,
    linkPath: `/admin/direct/assignments/${a.id}`,
  }).catch(() => {});
  return done({ visitId: a.id, result: p.result, changesRequested: true, case: await caseView(await fresh(c.id)) });
}

// ─── Handover (POST /cases/:caseId/handover-decisions) ───────────────────────
// keep_provider: recorded; the provider is asked in the job chat to confirm the arrival time.
// released (provider confirmed, work not started): the visit is cancelled through the admin cancel
// path (provider told, access dropped) and a new draft visit with the same agreed price waits for a
// Hasi admin to offer it to another provider; the case is back to received. Started work is a
// controlled handover by a Hasi admin (422 rule): the first provider's report, evidence and charge stay.

const PROVIDER_ON_CASE = ["accepted", "in_progress", "changes_requested", "completion_rejected"];

/** The case of this organization with the actor on the staff list for its home; the error otherwise. */
async function caseForActor(orgId: string, caseId: string, actor: ApiActor): Promise<{ c: DirectCase; error?: undefined } | { c?: undefined; error: DecisionOutcome }> {
  const [c] = await db.select().from(directCasesTable).where(and(eq(directCasesTable.id, caseId), eq(directCasesTable.orgId, orgId))).limit(1);
  if (!c) return { error: fail(404, "not_found", "No such case.") };
  if (!(await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId))) {
    return { error: fail(403, "forbidden", "This person is not on the staff list for this home.") };
  }
  return { c };
}

export async function decideHandover(orgId: string, caseId: string, actor: ApiActor, p: { decision: "released" | "keep_provider"; reason: string | null }, channel: DecisionChannel = "portal"): Promise<DecisionOutcome> {
  const found = await caseForActor(orgId, caseId, actor);
  if (!found.c) return found.error!;
  const { c } = found;
  if (c.cancelledAt) return fail(409, "case_closed", "The case is cancelled.");
  const visits = await caseVisits(c.id);
  const cur = currentVisit(visits);
  if (!cur || !cur.assignedProviderId || !PROVIDER_ON_CASE.includes(cur.status)) {
    return fail(409, "conflict", "No provider is confirmed on this case now.");
  }
  const reason = p.reason;
  const by = apiActorTag(actor);

  if (p.decision === "keep_provider") {
    await db.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: cur.id, actor: by, actorRole: "org_api", action: "org_handover_keep",
      description: `Organization keeps the provider${reason ? `: ${reason}` : ""}${channel === "whatsapp" ? " (on WhatsApp)" : ""}`,
    });
    await resolveOpenStaffActions(c.id, { kind: "handover", visitId: cur.id }, { outcome: "keep_provider", by: actor.displayName, luchaUserId: actor.luchaUserId, note: reason, channel });
    if (cur.status === "accepted") {
      publishJobEvent({
        directAssignmentId: cur.id, side: "provider", eventKey: `lucha_keep_provider:${cur.id}:${Date.now()}`,
        body: "Lucha keeps you on this job. Please confirm in this chat when you will arrive.", notificationLevel: "normal",
      }).catch(() => {});
    }
    return done({ caseId: c.id, decision: "keep_provider", case: await caseView(await fresh(c.id)) });
  }

  if (cur.status !== "accepted") {
    notifyAdmin({
      eventKey: `org-api:handover-started:${cur.id}:${Date.now()}`,
      title: "Lucha wants to release a provider who started",
      body: `${cur.assignmentNumber}: ${reason ?? "no reason given"}. The work has started: hand it over by hand (ask the provider for a visit report; their evidence and charge stay).`,
      linkPath: `/admin/direct/assignments/${cur.id}`,
    }).catch(() => {});
    return fail(422, "rule", "The provider has started the work: only a Hasi admin can hand it over (their report, evidence and charge are kept). Hasi has been told.");
  }
  await syncCase(c);
  const stage = stageFor(c, cur);
  const releasedProvider = cur.assignedProviderId;
  const cancelled = await cancelDirectAssignment(cur.id, {
    actor: by, actorRole: "org_api", description: `Organization released the provider${reason ? `: ${reason}` : ""}`,
    chatBody: (n) => `Lucha released you from ${n}. Please do not go to the home. Thank you.`,
  });
  if (!cancelled) return fail(409, "conflict", "The visit changed meanwhile; read the case and try again.");
  const made = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM direct_cases WHERE id = ${c.id} FOR UPDATE`);
    const visit = await insertCaseVisit(tx, {
      caseId: c.id, orgId: c.orgId, from: cur, kind: cur.visitKind === "corrective" ? "corrective" : "normal",
      followsAssignmentId: cur.followsAssignmentId ?? null, title: cur.title,
      description: `${cur.description}\n\nThe previous provider was released by Lucha${reason ? `: ${reason}` : ""}.`,
      // The agreed price (if any) stays; nothing about money changes.
      labourPrice: cur.labourPrice, assignedProviderId: null, createdBy: `Lucha Portal (${actor.displayName})`, auditActor: by,
      auditDescription: (n) => `${n} created when Lucha released the provider of ${cur.assignmentNumber} (case ${c.id})`,
    });
    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: cur.id, actor: by, actorRole: "org_api", action: "org_provider_released",
      description: `Organization released the provider${reason ? `: ${reason}` : ""}. New visit ${visit.number} for another provider.`,
    });
    return visit;
  });
  await resolveOpenStaffActions(c.id, { kind: "handover", visitId: cur.id }, { outcome: "released", by: actor.displayName, luchaUserId: actor.luchaUserId, note: reason, channel });
  const [prov] = await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, releasedProvider)).limit(1);
  await appendCaseEvent(c.id, {
    type: "provider.released",
    data: { visitId: cur.id, providerId: releasedProvider, providerDisplayName: masked(prov?.displayName ?? null), ...(reason ? { reason } : {}), by: actor.displayName, newVisitId: made.id },
    actorKind: "staff", actorId: actor.luchaUserId,
  });
  // The stage event with its reason, marked as told so the 15 s sync does not send a reason-less one.
  const after = await caseView(await fresh(c.id));
  await appendCaseEvent(c.id, {
    type: "case.stage_changed", stateKind: "stage", data: { from: stage, to: after.stage, reason: "provider_released" }, actorKind: "staff", actorId: actor.luchaUserId,
  });
  const view = await caseView(await fresh(c.id));
  await db.update(directCasesTable).set({ syncState: stateOf(view), syncedAt: new Date() }).where(eq(directCasesTable.id, c.id));
  // Hands-off: Hasi offers the new visit to another provider itself, so the bell is a notice only.
  const handsOff = await import("./orgHandsOff");
  const auto = await handsOff.handsOffOn(c.orgId);
  notifyAdmin({
    eventKey: `org-api:provider-released:${cur.id}`,
    title: "Lucha released the provider",
    body: `${cur.assignmentNumber}: ${reason ?? "no reason given"}. Visit ${made.number} is a draft; ${auto ? handsOff.HANDS_OFF_NOTICE : "offer it to another provider."}`,
    linkPath: `/admin/direct/assignments/${made.id}`,
  }).catch(() => {});
  return done({ caseId: c.id, decision: "released", visitId: made.id, case: view });
}

/**
 * Lucha closed an entry request without approving entry (hands-off organizations): the provider is asked for
 * another time (a note in the case conversation, the bell and WhatsApp), and Lucha's property manager gets a
 * new entry_approval staff action for the visit, which closes once entry is approved for a time. True when
 * this took over from the Hasi admin.
 */
async function retimeEntryHandsOff(c: DirectCase, v: typeof directAssignmentsTable.$inferSelect, sa: DirectCaseStaffAction, note: string | null): Promise<boolean> {
  const { handsOffOn } = await import("./orgHandsOff");
  if (!(await handsOffOn(c.orgId)) || !v.assignedProviderId || !["accepted", "in_progress", "changes_requested", "completion_rejected"].includes(v.status)) return false;
  const { notify } = await import("./notify");
  const why = note ? ` (${masked(note)})` : "";
  await publishJobEvent({
    directAssignmentId: v.id, providerId: v.assignedProviderId, side: "provider", eventKey: `entry-retime:${sa.id}`,
    body: `Lucha could not approve entry for the time you planned${why}. Please propose another visit time here. Lucha will then approve entry for the new time.`,
    notificationLevel: "normal",
  });
  await notify({
    recipientType: "provider", recipientId: v.assignedProviderId, eventKey: `direct:${v.id}:entry-retime:${sa.id}`,
    title: "Choose another visit time",
    body: `${v.assignmentNumber}: Lucha could not approve entry for the time you planned. Propose another time in the job chat.`,
    linkPath: `/provider/direct/${v.id}`, type: "quote",
  });
  await requireStaffAction(c, {
    kind: "entry_approval", subjectKey: `entry_retime:${v.id}:${sa.id}`, visitId: v.id,
    data: { text: `Entry was not approved for the provider's time. Agree a new time with the provider in the Provider conversation, then approve entry for it.`, reason: "time_refused" },
  });
  return true;
}

// ─── Mark a staff action done (POST /cases/:caseId/staff-actions/:actionId, result completed) ──
// For a decision Hasi can see (price, verification, scope, handover) only once it was taken (409
// otherwise, with the endpoint that takes it: silence or a tick never decides); entry requests and
// code changes are closed by the person (entry closed without an approval is told to Hasi admins).

const DECIDED_ELSEWHERE: Partial<Record<StaffActionKind, (caseId: string, visitId: string | null, refId: string | null) => string>> = {
  price_confirmation: (_c, v) => `The price is not confirmed yet. Confirm it with POST /api/v1/org/visits/${v}/price-confirmation.`,
  verification: (_c, v) => `The work is not verified yet. Verify it with POST /api/v1/org/visits/${v}/verification.`,
  scope_change: (c, _v, r) => `The extra work is not decided yet. Decide it with POST /api/v1/org/cases/${c}/scope-decisions/${r}.`,
  handover: (c) => `The handover is not decided yet. Decide it with POST /api/v1/org/cases/${c}/handover-decisions.`,
};

export async function completeStaffAction(orgId: string, caseId: string, actionId: string, actor: ApiActor, note: string | null, channel: DecisionChannel = "portal"): Promise<DecisionOutcome> {
  const found = await caseForActor(orgId, caseId, actor);
  if (!found.c) return found.error!;
  const { c } = found;
  const [sa] = await db.select().from(directCaseStaffActionsTable)
    .where(and(eq(directCaseStaffActionsTable.id, actionId), eq(directCaseStaffActionsTable.caseId, c.id))).limit(1);
  if (!sa) return fail(404, "not_found", "No such staff action.");
  if (sa.status !== "open") return fail(409, "conflict", "This staff action is already resolved.", { outcome: sa.outcome });
  const kind = sa.kind as StaffActionKind;

  const [v] = sa.assignmentId ? await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, sa.assignmentId)).limit(1) : [];
  const elsewhere = DECIDED_ELSEWHERE[kind];
  if (elsewhere) {
    const settled = await staffActionSettled(sa, c, v);
    if (!settled) return fail(409, "conflict", elsewhere(c.id, sa.assignmentId, sa.refId));
    await resolveStaffAction(sa, settled);
  } else {
    if (!(await resolveStaffAction(sa, { outcome: "completed", by: actor.displayName, luchaUserId: actor.luchaUserId, note, channel }))) {
      return fail(409, "conflict", "This staff action is already resolved.");
    }
    await db.insert(directAssignmentAuditTable).values(sa.assignmentId ? [{
      id: generateId(), assignmentId: sa.assignmentId, actor: apiActorTag(actor), actorRole: "org_api", action: `org_staff_action_completed:${kind}`,
      description: `Organization marked done: ${kind.replace(/_/g, " ")}${note ? ` (${note})` : ""}${channel === "whatsapp" ? " on WhatsApp" : ""}`,
    }] : []).catch(() => {});
    if (kind === "entry_approval") {
      const [approved] = sa.assignmentId ? await db.select({ id: directEntryApprovalsTable.id }).from(directEntryApprovalsTable)
        .where(and(eq(directEntryApprovalsTable.assignmentId, sa.assignmentId), isNull(directEntryApprovalsTable.endedAt))).limit(1) : [];
      if (!approved) {
        // Hands-off (autonomy round, audit C6): no Hasi admin arranges the new time. The provider is asked for
        // another time in the case conversation, and Lucha's property manager gets a new entry approval to take.
        // The action is already resolved: a failure here must not answer 500. The admin bell then asks a person.
        const auto = v ? await retimeEntryHandsOff(c, v, sa, note).catch((err) => {
          logger.warn({ err: String(err), staffActionId: sa.id }, "hands-off: new entry time could not be asked; Hasi admins arrange it");
          return false;
        }) : false;
        notifyAdmin({
          eventKey: `org-api:entry-closed:${sa.id}`,
          title: "Lucha closed an entry request without approving entry",
          body: `Case ${c.id}${v ? ` (${v.assignmentNumber})` : ""}: ${note ?? "no note"}. Entry is not approved; ${auto
            ? "the provider was asked for another time and Lucha's property manager approves entry for it (hands-off); nothing to do."
            : "agree another time with Lucha and the provider."}`,
          linkPath: sa.assignmentId ? `/admin/direct/assignments/${sa.assignmentId}` : "/admin/direct",
        }).catch(() => {});
      }
    }
  }
  const [after] = await db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.id, sa.id)).limit(1);
  return done({ result: "completed", staffAction: staffActionView(after) });
}
