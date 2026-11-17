/**
 * Lucha ↔ Hasi server API, case control, occupancy and entry (contract hasi-lucha-v1, tags Cases and
 * Occupancy and entry):
 *   POST   /cases/:caseId/cancel                        reason required; the admin cancel path (lib/directCancel)
 *   POST   /cases/:caseId/reopen                        reason required; a closed or cancelled case gets a new draft visit
 *   POST   /cases/:caseId/occupancy                     the home's occupancy from Lucha (no guest names); older asOf → 409
 *   POST   /visits/:visitId/entry-approvals             approve entry for one visit and window, optionally with its access
 *   DELETE /visits/:visitId/entry-approvals/:approvalId revoke (?actorLuchaUserId=); the access is dropped at once
 *
 * Mounted inside routes/org-api.ts (auth, signature, replay and Idempotency-Key already applied).
 * Access codes are stored encrypted (lib/entryApprovals) and are never in a response, event or log.
 */
import { Router, type Request, type Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, directAssignmentAuditTable, directAssignmentsTable, directCasesTable, directEntryApprovalsTable, type DirectCase } from "@workspace/db";
import { orgApiError, type OrgApiRequest } from "../lib/orgApi";
import {
  apiActorOf, apiActorTag, appendCaseEvent, caseView, caseVisits, checkStaffActor, currentVisit, insertCaseVisit, orgCaseVisit, stageFor,
  type ApiActor,
} from "../lib/orgCases";
import { stateOf, syncCase } from "../lib/orgCaseSync";
import { CANCEL_NEEDS_UNDO_STATUSES, cancelDirectAssignment } from "../lib/directCancel";
import { formatWindow, guestsStayingDuring, recheckOccupancy, sanitizeOccupancy, type OccupancySnapshot } from "../lib/orgOccupancy";
import { ACCESS_METHODS, ACCESS_SHOWN_STATUSES, encryptAccess, endEntryApproval, openEntryAccess } from "../lib/entryApprovals";
import { providerEnabledForOrg } from "../lib/directAccess";
import { masked } from "../lib/customerPrivacy";
import { publishJobEvent } from "../lib/chatService";
import { notifyAdmin } from "../lib/notify";
import { generateId } from "../lib/tokens";
import { resolveOpenStaffActions } from "../lib/orgStaffActions";

const router = Router();

const orgOf = (req: Request) => (req as OrgApiRequest).orgApi.orgId;
const bad = (res: Response, message: string, details?: unknown) => orgApiError(res, 400, "invalid", message, details);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const isDate = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const MANAGERS = ["property_manager", "operations_manager"] as const;

async function orgCase(req: Request): Promise<DirectCase | null> {
  const [c] = await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.id, String(req.params.caseId)), eq(directCasesTable.orgId, orgOf(req)))).limit(1);
  return c ?? null;
}
const fresh = async (caseId: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1))[0];

/** Body checks shared by cancel and reopen (ReasonWithActor). */
function reasonWithActor(req: Request, res: Response): { actor: ApiActor; reason: string } | null {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const actor = apiActorOf(b.actor);
  if (!actor) { bad(res, "actor needs luchaUserId and displayName."); return null; }
  if (!str(b.reason, 1000)) { bad(res, "reason is required (at most 1000 characters)."); return null; }
  return { actor, reason: masked(b.reason.trim())! };
}

/**
 * Records a stage event with the reason and who (case.cancelled / case.reopened) and marks it as
 * told, so the 15 s sync (lib/orgCaseSync) does not send a second, reason-less one. The caller ran
 * syncCase before changing anything, so earlier changes went out first.
 */
async function recordStageEvent(caseId: string, from: string, type: string, data: Record<string, unknown>, actor: ApiActor) {
  const after = await caseView(await fresh(caseId));
  await appendCaseEvent(caseId, {
    type, stateKind: "stage", data: { from, to: after.stage, ...data }, actorKind: "staff", actorId: actor.luchaUserId,
  });
  const view = await caseView(await fresh(caseId));
  await db.update(directCasesTable).set({ syncState: stateOf(view), syncedAt: new Date() }).where(eq(directCasesTable.id, caseId));
  return view;
}

// ─── POST /cases/:caseId/cancel ──────────────────────────────────────────────
// The admin cancel path for every open visit: invites locked out, property access revoked, the
// provider told (bell, email, job chat). Approved work is refused (409 undo_approval_first): only a
// Hasi admin can undo an approval, which removes its invoice line and Hasi fee.

const NOT_CANCELLABLE = ["cancelled", "invoiced", "admin_approved", "ready_for_invoice"];

router.post("/cases/:caseId/cancel", async (req, res) => {
  const orgId = orgOf(req);
  const body = reasonWithActor(req, res);
  if (!body) return;
  const { actor, reason } = body;
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  if (!(await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId))) {
    return orgApiError(res, 403, "forbidden", "This person is not on the staff list for this home.");
  }
  const visits = await caseVisits(c.id);
  const cur = currentVisit(visits);
  const stage = stageFor(c, cur);
  if (stage === "cancelled") return orgApiError(res, 409, "case_closed", "The case is already cancelled.");
  if (cur && CANCEL_NEEDS_UNDO_STATUSES.includes(cur.status)) {
    return orgApiError(res, 409, "undo_approval_first", "This visit's work is approved. Only a Hasi admin can undo the approval (that removes its invoice line and Hasi fee); then cancel.");
  }
  if (cur?.status === "invoiced") return orgApiError(res, 409, "case_closed", "The work is approved and invoiced; the case is closed.");

  await syncCase(c);
  for (const v of visits.filter((x) => !NOT_CANCELLABLE.includes(x.status))) {
    const done = await cancelDirectAssignment(v.id, {
      actor: apiActorTag(actor), actorRole: "org_api", description: `Organization cancelled the case: ${reason}`,
      chatBody: (n) => `${n} has been cancelled by the organization.`,
    });
    if (!done) {
      const [now] = await db.select({ status: directAssignmentsTable.status }).from(directAssignmentsTable).where(eq(directAssignmentsTable.id, v.id)).limit(1);
      if (now && CANCEL_NEEDS_UNDO_STATUSES.includes(now.status)) {
        return orgApiError(res, 409, "undo_approval_first", "This visit's work was approved meanwhile. Only a Hasi admin can undo the approval; then cancel.");
      }
      if (now?.status !== "cancelled") return orgApiError(res, 409, "conflict", "The visit changed meanwhile; read the case and try again.");
    }
  }
  await db.update(directCasesTable).set({ cancelledAt: new Date() }).where(and(eq(directCasesTable.id, c.id), sql`${directCasesTable.cancelledAt} IS NULL`));
  const view = await recordStageEvent(c.id, stage, "case.cancelled", { reason, by: actor.displayName }, actor);
  notifyAdmin({
    eventKey: `org-api:case-cancelled:${c.id}:${Date.now()}`,
    title: "Lucha cancelled a case",
    body: `${view.number ?? c.id}: ${reason}`,
    linkPath: cur ? `/admin/direct/assignments/${cur.id}` : "/admin/direct",
  }).catch(() => {});
  res.json({ caseId: c.id, cancelled: true, case: view });
});

// ─── POST /cases/:caseId/reopen ──────────────────────────────────────────────
// Plan §4.2: a failed repair stays under the same case (Reopened → new visit). A closed case gets a
// corrective visit after the approved one (same provider if still on the list, no agreed price so
// Lucha confirms any charge); a cancelled case gets its visit again (normal, or corrective if the
// cancelled one was). The visit is a draft for a Hasi admin to send. Issued invoices and payments
// are never touched.

router.post("/cases/:caseId/reopen", async (req, res) => {
  const orgId = orgOf(req);
  const body = reasonWithActor(req, res);
  if (!body) return;
  const { actor, reason } = body;
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  if (!(await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId))) {
    return orgApiError(res, 403, "forbidden", "This person is not on the staff list for this home.");
  }
  const visits = await caseVisits(c.id);
  const base = currentVisit(visits);
  const stage = stageFor(c, base);
  if (stage !== "closed" && stage !== "cancelled") {
    return orgApiError(res, 409, "conflict", stage === "verifying"
      ? "The case is waiting for verification; report it not fixed through the verification instead."
      : "Only a closed or cancelled case can be reopened.");
  }
  if (!base) return orgApiError(res, 409, "conflict", "The case has no visit to reopen.");

  await syncCase(c);
  const corrective = stage === "closed" || base.visitKind === "corrective";
  const provider = base.assignedProviderId && (await providerEnabledForOrg(base.assignedProviderId, orgId)) ? base.assignedProviderId : null;
  const by = apiActorTag(actor);
  const made = await db.transaction(async (tx) => {
    // One reopen at a time: the case row is locked and the newest visit must still be the one we saw.
    await tx.execute(sql`SELECT id FROM direct_cases WHERE id = ${c.id} FOR UPDATE`);
    const [newest] = await tx.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable)
      .where(eq(directAssignmentsTable.caseId, c.id)).orderBy(sql`${directAssignmentsTable.createdAt} DESC`).limit(1);
    if (newest?.id !== visits[visits.length - 1]?.id) return null;
    const visit = await insertCaseVisit(tx, {
      caseId: c.id, orgId, from: base, kind: corrective ? "corrective" : "normal",
      followsAssignmentId: stage === "closed" ? base.id : corrective ? base.followsAssignmentId : null,
      title: stage === "closed" ? `Return visit: ${base.title}` : base.title,
      description: `${base.description}\n\nReopened by Lucha${stage === "closed" ? ` after ${base.assignmentNumber}` : ""}: ${reason}`,
      // A return visit has no agreed price (corrective-work policy D3); a cancelled visit keeps Lucha's agreed price.
      labourPrice: corrective ? null : base.labourPrice,
      assignedProviderId: provider, createdBy: `Lucha Portal (${actor.displayName})`, auditActor: by,
      auditDescription: (n) => `${n} created when Lucha reopened the case (${stage}) after ${base.assignmentNumber} (case ${c.id})`,
    });
    if (stage === "cancelled") await tx.update(directCasesTable).set({ cancelledAt: null }).where(eq(directCasesTable.id, c.id));
    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: base.id, actor: by, actorRole: "org_api", action: "org_case_reopened",
      description: `Organization reopened the case: ${reason}. New visit ${visit.number}.`,
    });
    return visit;
  });
  if (!made) return orgApiError(res, 409, "conflict", "The case changed meanwhile; read it and try again.");
  const view = await recordStageEvent(c.id, stage, "case.reopened", { reason, by: actor.displayName, visitId: made.id }, actor);
  notifyAdmin({
    eventKey: `org-api:case-reopened:${c.id}:${made.id}`,
    title: "Lucha reopened a case",
    body: `${view.number ?? c.id}: ${reason}. Visit ${made.number} is a draft${provider ? " for the same provider" : ""}; send it.`,
    linkPath: `/admin/direct/assignments/${made.id}`,
  }).catch(() => {});
  res.json({ caseId: c.id, visitId: made.id, case: view });
});

// ─── POST /cases/:caseId/occupancy ───────────────────────────────────────────
// Stored as the case's latest snapshot. An older asOf than the stored one is refused (409
// stale_state); the same asOf replaces it. Every open visit is then rechecked (occupancy.conflict,
// entry_approval.needed, a line to the provider that guests are staying).

router.post("/cases/:caseId/occupancy", async (req, res) => {
  const parsed = sanitizeOccupancy(req.body);
  if (!parsed.ok) return bad(res, parsed.message);
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  const occ = parsed.value;
  const stored = await db.update(directCasesTable)
    // updatedAt kept: occupancy is not part of the Case, so the catch-up list does not move.
    .set({ occupancy: occ, updatedAt: c.updatedAt })
    .where(and(eq(directCasesTable.id, c.id), sql`(${directCasesTable.occupancy} IS NULL OR (${directCasesTable.occupancy}->>'asOf') IS NULL OR (${directCasesTable.occupancy}->>'asOf')::timestamptz <= ${occ.asOf}::timestamptz)`))
    .returning({ id: directCasesTable.id });
  if (stored.length === 0) {
    const prev = (await fresh(c.id)).occupancy as OccupancySnapshot | null;
    return orgApiError(res, 409, "stale_state", "A newer occupancy is already stored.", { asOf: prev?.asOf ?? null });
  }
  await recheckOccupancy(await fresh(c.id), occ);
  res.status(204).json(null);
});

// ─── POST /visits/:visitId/entry-approvals ───────────────────────────────────
// Actor: canApproveEntry with the home; when guests are staying (Lucha says so, the stays overlap
// the window, or Hasi cannot tell because the occupancy is missing, failed or older than D1) only a
// property or operations manager. The access, if any, needs a confirmed provider.

const ENTRY_OPEN_STATUSES = ["draft", "invited", "accepted", "in_progress", "changes_requested", "completion_rejected"];
const MAX_WINDOW_MS = 7 * 24 * 3600_000;

router.post("/visits/:visitId/entry-approvals", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  const actor = apiActorOf(b.actor);
  if (!actor) return bad(res, "actor needs luchaUserId and displayName.");
  const w = b.window as { from?: unknown; to?: unknown } | undefined;
  if (!w || !isDate(w.from) || !isDate(w.to) || Date.parse(w.from) >= Date.parse(w.to)) return bad(res, "window needs from before to (date-times).");
  const from = new Date(w.from), to = new Date(w.to);
  if (to.getTime() <= Date.now()) return bad(res, "window has already ended.");
  if (to.getTime() - from.getTime() > MAX_WINDOW_MS) return bad(res, "window: at most 7 days.");
  if (b.guestsStaying !== undefined && b.guestsStaying !== null && typeof b.guestsStaying !== "boolean") return bad(res, "guestsStaying must be true or false.");
  let access: { method: string; code: string | null; instructions: string | null } | null = null;
  if (b.access !== undefined && b.access !== null) {
    const x = b.access as Record<string, unknown>;
    if (typeof x !== "object" || !ACCESS_METHODS.includes(x.method as never)) return bad(res, "access.method must be smart_lock, keybox, key_pickup or person.");
    if (x.code !== undefined && x.code !== null && !str(x.code, 100)) return bad(res, "access.code: 1 to 100 characters.");
    if (x.instructions !== undefined && x.instructions !== null && (typeof x.instructions !== "string" || x.instructions.length > 1000)) return bad(res, "access.instructions: at most 1000 characters.");
    access = {
      method: x.method as string,
      code: typeof x.code === "string" ? x.code.trim() : null,
      // Text from Lucha that reaches a provider has contact details hidden (the code itself is kept as sent).
      instructions: typeof x.instructions === "string" && x.instructions.trim() ? masked(x.instructions.trim()) : null,
    };
  }

  const v = await orgCaseVisit(orgId, String(req.params.visitId));
  if (!v) return orgApiError(res, 404, "not_found", "No such visit.");
  const { a, c } = v;
  const occ = c.occupancy as OccupancySnapshot | null;
  const staying = b.guestsStaying === true || guestsStayingDuring(occ, from, to) !== false;
  const staff = await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId, { permission: "canApproveEntry", ...(staying ? { roles: [...MANAGERS] } : {}) });
  if (!staff) {
    return orgApiError(res, 403, "forbidden", staying
      ? "Guests are staying (or Hasi cannot confirm the home is empty): only a property or operations manager with canApproveEntry and this home may approve entry."
      : "This person may not approve entry for this home.");
  }
  if (c.cancelledAt) return orgApiError(res, 409, "case_closed", "The case is cancelled.");
  if (!ENTRY_OPEN_STATUSES.includes(a.status)) return orgApiError(res, 409, "stale_state", "This visit has ended or its work is already reported.");
  if (access && (!a.assignedProviderId || !ACCESS_SHOWN_STATUSES.includes(a.status))) {
    return orgApiError(res, 409, "conflict", "Access can be given once a provider confirmed this visit. Approve entry without access now, or send it after the provider accepts.");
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
    description: `Organization approved entry for ${win}${staying ? " (guests staying)" : ""}${access ? `, with access (${access.method.replace("_", " ")})` : ""}`,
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
  }, { outcome: "approved", by: actor.displayName, luchaUserId: actor.luchaUserId });
  res.status(201).json({ approvalId: id });
});

// ─── DELETE /visits/:visitId/entry-approvals/:approvalId ─────────────────────

router.delete("/visits/:visitId/entry-approvals/:approvalId", async (req, res) => {
  const orgId = orgOf(req);
  const who = req.query.actorLuchaUserId;
  if (!str(who, 100)) return bad(res, "actorLuchaUserId is required in the query.");
  const v = await orgCaseVisit(orgId, String(req.params.visitId));
  if (!v) return orgApiError(res, 404, "not_found", "No such visit.");
  const [ap] = await db.select().from(directEntryApprovalsTable)
    .where(and(eq(directEntryApprovalsTable.id, String(req.params.approvalId)), eq(directEntryApprovalsTable.assignmentId, v.a.id), eq(directEntryApprovalsTable.orgId, orgId))).limit(1);
  if (!ap) return orgApiError(res, 404, "not_found", "No such entry approval.");
  const staff = await checkStaffActor(orgId, who.trim(), v.c.externalPropertyId, { permission: "canApproveEntry", ...(ap.guestsStaying ? { roles: [...MANAGERS] } : {}) });
  if (!staff) return orgApiError(res, 403, "forbidden", "This person may not change entry approvals for this home.");
  if (await endEntryApproval(ap, "revoked", `lucha:${staff.luchaUserId} ${staff.name}`)) {
    await db.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: v.a.id, actor: `lucha:${staff.luchaUserId} ${staff.name}`, actorRole: "org_api", action: "org_entry_revoked",
      description: `Organization revoked the entry approval for ${formatWindow(ap.windowFrom, ap.windowTo)}`,
    });
  }
  res.status(204).json(null);
});

export default router;
