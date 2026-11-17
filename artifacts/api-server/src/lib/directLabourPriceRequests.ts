/**
 * Labour price change requests (a provider asks for more work at a higher labour price while the job
 * is in progress): approve and reject. Moved out of routes/admin-direct.ts unchanged so the Lucha API's
 * scope decision (POST /api/v1/org/cases/{caseId}/scope-decisions/{scopeId}) uses the same path; the
 * price maths (approvedLabourPrice = the request's proposed total, originalLabourPrice frozen on the
 * first approval) is exactly the admin's.
 *
 * CONCURRENCY PROTOCOL: every action acquires SELECT ... FOR UPDATE on the assignment row at the start
 * of its transaction (as completion approval does), so the two workflows are serialized per assignment.
 */
import { and, eq } from "drizzle-orm";
import { db, directAssignmentAuditTable, directAssignmentsTable, directLabourPriceRequestsTable } from "@workspace/db";
import { notify } from "./notify";
import { generateId } from "./tokens";

export const VALID_PCR_LIFECYCLE_STATES = ["in_progress", "changes_requested", "provider_marked_complete"];

export class PcrConflictError extends Error {}
export class PcrNotFoundError extends Error {}
export class PcrTerminalStateError extends Error {}

/**
 * Approves a pending request: the assignment's approvedLabourPrice becomes the proposed total. Throws
 * PcrNotFoundError / PcrConflictError (no longer pending) / PcrTerminalStateError (job completed or
 * cancelled); the caller maps them. Returns null when the assignment does not exist.
 */
export async function approveLabourPriceRequest(p: {
  assignmentId: string; requestId: string; actor: string; actorRole: string;
}): Promise<{ approvedTotal: number } | null> {
  const [preCheck] = await db
    .select({ id: directAssignmentsTable.id, assignedProviderId: directAssignmentsTable.assignedProviderId, assignmentNumber: directAssignmentsTable.assignmentNumber })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, p.assignmentId))
    .limit(1);
  if (!preCheck) return null;
  const now = new Date();

  let approvedTotal!: number;
  await db.transaction(async (tx) => {
    // 1. Lock assignment row — serializes with concurrent completion approval.
    const [current] = await tx
      .select()
      .from(directAssignmentsTable)
      .where(eq(directAssignmentsTable.id, p.assignmentId))
      .for("update")
      .limit(1);

    // 2. Lifecycle check on the locked row (not the pre-tx snapshot).
    if (!current || !VALID_PCR_LIFECYCLE_STATES.includes(current.status)) {
      throw new PcrTerminalStateError();
    }

    // 3. Conditionally mark PCR pending → approved; get full row back atomically.
    const [updated] = await tx
      .update(directLabourPriceRequestsTable)
      .set({ status: "approved", resolvedByAdminEmail: p.actor, resolvedAt: now, updatedAt: now })
      .where(and(
        eq(directLabourPriceRequestsTable.id, p.requestId),
        eq(directLabourPriceRequestsTable.assignmentId, p.assignmentId),
        eq(directLabourPriceRequestsTable.status, "pending"),
      ))
      .returning();

    if (!updated) {
      const [exists] = await tx
        .select({ id: directLabourPriceRequestsTable.id })
        .from(directLabourPriceRequestsTable)
        .where(and(
          eq(directLabourPriceRequestsTable.id, p.requestId),
          eq(directLabourPriceRequestsTable.assignmentId, p.assignmentId),
        ))
        .limit(1);
      throw exists ? new PcrConflictError() : new PcrNotFoundError();
    }

    approvedTotal = updated.proposedTotal;

    // 4. Update assignment — originalLabourPrice frozen on first approval only.
    //    Uses current.originalLabourPrice from the locked row (not the pre-tx snapshot).
    const originalLabourPrice =
      current.originalLabourPrice ?? current.labourPrice ?? updated.currentLabourPrice;
    await tx
      .update(directAssignmentsTable)
      .set({ approvedLabourPrice: updated.proposedTotal, originalLabourPrice })
      .where(eq(directAssignmentsTable.id, p.assignmentId));

    // 5. Audit.
    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: p.assignmentId, actor: p.actor, actorRole: p.actorRole,
      action: "price_change_approved",
      description: `Labour price change approved. Original: ${originalLabourPrice}, Additional: ${updated.additionalAmount}, Approved total: ${updated.proposedTotal}`,
    });
  });

  // Notify — best-effort, outside tx.
  if (preCheck.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: preCheck.assignedProviderId,
      eventKey: `direct:${p.assignmentId}:price-change-approved:${now.getTime()}`,
      title: "Labour Price Increase Approved",
      body: `${preCheck.assignmentNumber} — your labour price change request has been approved`,
      linkPath: `/provider/direct/${p.assignmentId}`,
    }).catch(() => {});
  }
  return { approvedTotal };
}

/** Rejects a pending request (same errors as approve). Returns null when the assignment does not exist. */
export async function rejectLabourPriceRequest(p: {
  assignmentId: string; requestId: string; actor: string; actorRole: string; adminNotes?: string;
}): Promise<{ proposedTotal: number } | null> {
  const [preCheck] = await db
    .select({ id: directAssignmentsTable.id, assignedProviderId: directAssignmentsTable.assignedProviderId, assignmentNumber: directAssignmentsTable.assignmentNumber })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, p.assignmentId))
    .limit(1);
  if (!preCheck) return null;
  const { adminNotes } = p;
  const now = new Date();

  let resolvedProposedTotal!: number;
  await db.transaction(async (tx) => {
    // 1. Lock assignment row.
    const [current] = await tx
      .select({ status: directAssignmentsTable.status })
      .from(directAssignmentsTable)
      .where(eq(directAssignmentsTable.id, p.assignmentId))
      .for("update")
      .limit(1);

    // 2. Lifecycle check on the locked row.
    if (!current || !VALID_PCR_LIFECYCLE_STATES.includes(current.status)) {
      throw new PcrTerminalStateError();
    }

    // 3. Conditionally update PCR.
    const [updated] = await tx
      .update(directLabourPriceRequestsTable)
      .set({ status: "rejected", adminNotes: adminNotes?.trim() ?? null, resolvedByAdminEmail: p.actor, resolvedAt: now, updatedAt: now })
      .where(and(
        eq(directLabourPriceRequestsTable.id, p.requestId),
        eq(directLabourPriceRequestsTable.assignmentId, p.assignmentId),
        eq(directLabourPriceRequestsTable.status, "pending"),
      ))
      .returning();

    if (!updated) {
      const [exists] = await tx
        .select({ id: directLabourPriceRequestsTable.id })
        .from(directLabourPriceRequestsTable)
        .where(and(
          eq(directLabourPriceRequestsTable.id, p.requestId),
          eq(directLabourPriceRequestsTable.assignmentId, p.assignmentId),
        ))
        .limit(1);
      throw exists ? new PcrConflictError() : new PcrNotFoundError();
    }

    resolvedProposedTotal = updated.proposedTotal;

    // 4. Audit.
    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: p.assignmentId, actor: p.actor, actorRole: p.actorRole,
      action: "price_change_rejected",
      description: `Labour price change rejected. Proposed total was: ${updated.proposedTotal}${adminNotes?.trim() ? `. Notes: ${adminNotes.trim().slice(0, 200)}` : ""}`,
    });
  });

  // Notify — best-effort, outside tx.
  if (preCheck.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: preCheck.assignedProviderId,
      eventKey: `direct:${p.assignmentId}:price-change-rejected:${now.getTime()}`,
      title: "Labour Price Request Declined",
      body: `${preCheck.assignmentNumber} — your labour price change request was not approved`,
      linkPath: `/provider/direct/${p.assignmentId}`,
    }).catch(() => {});
  }
  return { proposedTotal: resolvedProposedTotal };
}
