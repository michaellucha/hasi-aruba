/**
 * Cancelling a Hasi Direct assignment: one transaction (assignment, then still-invited providers
 * locked out, audit row), property access revoked, then the provider, locked-out invitees and the
 * organization told (bell, email, job chat). Moved out of the admin PATCH route unchanged so the
 * Lucha API's case cancel uses the same path; the caller refuses approved work first
 * (undo_approval_first) and terminal states.
 */
import { and, eq, inArray, not } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentInvitesTable, directAssignmentsTable, providerAccountsTable, providerProfilesTable,
} from "@workspace/db";
import { generateId } from "./tokens";
import { notify, notifyOrgAssignmentParticipants } from "./notify";
import { publishJobEvent } from "./chatService";
import { revokeJobAccessGrants } from "./propertyAccess";
import { sendEmail, directAssignmentCancelledEmail } from "./email";

type Assignment = typeof directAssignmentsTable.$inferSelect;

/** Approved work: cancelling would leave its invoice line and Hasi fee; undo the approval first. */
export const CANCEL_NEEDS_UNDO_STATUSES = ["admin_approved", "ready_for_invoice"];

export interface CancelOptions {
  /** Audit actor (admin email, or "lucha:<id> <name>"). */
  actor: string;
  actorRole: string;
  /** Audit description. */
  description: string;
  /** Metadata changes saved in the same update (admin PATCH). */
  updates?: Record<string, unknown>;
  /** Text posted in the provider's job chat. */
  chatBody?: (assignmentNumber: string) => string;
}

/**
 * Cancels the assignment unless it is already cancelled, invoiced or approved (guarded in the
 * update, so a concurrent accept or approval cannot slip through). Returns the cancelled row, or
 * null when the guard refused it.
 */
export async function cancelDirectAssignment(assignmentId: string, opts: CancelOptions): Promise<Assignment | null> {
  let lockedOutInTx: Array<{ providerId: string }> = [];
  let alreadyLockedOutInTx: Array<{ providerId: string }> = [];

  const txResult = await db.transaction(async (tx) => {
    // Step 1: Conditionally transition assignment to cancelled (assignment lock first)
    const updated = await tx.update(directAssignmentsTable)
      .set({ ...(opts.updates ?? {}), status: "cancelled" })
      .where(and(
        eq(directAssignmentsTable.id, assignmentId),
        // Guard: only cancel from a non-terminal state; approved work needs its approval undone first.
        not(inArray(directAssignmentsTable.status, ["cancelled", "invoiced", "admin_approved", "ready_for_invoice"] as string[])),
      ))
      .returning();
    if (updated.length === 0) {
      throw Object.assign(new Error("ALREADY_CANCELLED"), { httpStatus: 409 });
    }

    // Step 2: Lock out still-invited providers (invite lock second — consistent order)
    lockedOutInTx = await tx.update(directAssignmentInvitesTable)
      .set({ status: "locked_out", respondedAt: new Date() })
      .where(and(
        eq(directAssignmentInvitesTable.assignmentId, assignmentId),
        eq(directAssignmentInvitesTable.status, "invited"),
      ))
      .returning({ providerId: directAssignmentInvitesTable.providerId });

    // Step 3: Fetch already-locked-out invitees inside the same tx for consistency
    alreadyLockedOutInTx = await tx
      .select({ providerId: directAssignmentInvitesTable.providerId })
      .from(directAssignmentInvitesTable)
      .where(and(
        eq(directAssignmentInvitesTable.assignmentId, assignmentId),
        eq(directAssignmentInvitesTable.status, "locked_out"),
      ));

    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId, actor: opts.actor, actorRole: opts.actorRole, action: "cancel",
      description: opts.description,
    });

    return updated;
  }).catch((e: unknown) => {
    const err = e as { httpStatus?: number };
    if (err.httpStatus === 409) return null;
    throw e;
  });

  if (!txResult) return null;
  const assignment = txResult[0];
  await revokeJobAccessGrants(assignmentId, "job cancelled");

  // ── Post-commit notifications (fire-and-forget, outside transaction) ──────
  const ts = Date.now();

  if (assignment.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: assignment.assignedProviderId,
      eventKey: `direct:${assignmentId}:cancelled:${ts}:assigned`,
      title: "Assignment Cancelled",
      body: `${assignment.assignmentNumber} — cancelled`,
      linkPath: `/provider/direct/${assignmentId}`,
    }).catch(() => {});
    const [pRow] = await db
      .select({ email: providerProfilesTable.email, accountEmail: providerAccountsTable.email })
      .from(providerProfilesTable)
      .leftJoin(providerAccountsTable, eq(providerProfilesTable.accountId, providerAccountsTable.id))
      .where(eq(providerProfilesTable.id, assignment.assignedProviderId))
      .limit(1);
    const email = pRow?.accountEmail ?? pRow?.email;
    if (email) {
      const html = directAssignmentCancelledEmail("en", assignment.assignmentNumber, assignment.propertyName);
      sendEmail({ to: email, subject: `Assignment cancelled — ${assignment.assignmentNumber}`, html }).catch(() => {});
    }
  }
  notifyOrgAssignmentParticipants(assignmentId, {
    eventKey: `direct:${assignmentId}:cancelled:${ts}`,
    title: "Assignment cancelled",
    body: `${assignment.assignmentNumber} has been cancelled`,
    type: "quote",
  }).catch(() => {});

  // Post cancellation event to the direct conversation (fire-and-forget)
  publishJobEvent({
    directAssignmentId: assignmentId,
    side: "provider",
    eventKey: `direct_cancelled:${assignmentId}`,
    body: opts.chatBody ? opts.chatBody(assignment.assignmentNumber) : `${assignment.assignmentNumber} has been cancelled by the HASI team.`,
    notificationLevel: "normal",
  }).catch(() => {});

  // Notify ALL locked-out invitees (newly and previously locked out), excluding the assigned provider
  const allLockedPids = new Set([
    ...lockedOutInTx.map(r => r.providerId),
    ...alreadyLockedOutInTx.map(r => r.providerId),
  ]);
  if (assignment.assignedProviderId) allLockedPids.delete(assignment.assignedProviderId);

  for (const pid of allLockedPids) {
    notify({
      recipientType: "provider",
      recipientId: pid,
      eventKey: `direct:${assignmentId}:cancelled:${ts}:${pid}`,
      title: "Assignment Cancelled",
      body: `${assignment.assignmentNumber} — cancelled`,
      linkPath: `/provider/direct/${assignmentId}`,
    }).catch(() => {});
    const [pRow] = await db
      .select({ email: providerProfilesTable.email, accountEmail: providerAccountsTable.email })
      .from(providerProfilesTable)
      .leftJoin(providerAccountsTable, eq(providerProfilesTable.accountId, providerAccountsTable.id))
      .where(eq(providerProfilesTable.id, pid))
      .limit(1);
    const email = pRow?.accountEmail ?? pRow?.email;
    if (email) {
      const html = directAssignmentCancelledEmail("en", assignment.assignmentNumber, assignment.propertyName);
      sendEmail({ to: email, subject: `Assignment cancelled — ${assignment.assignmentNumber}`, html }).catch(() => {});
    }
  }

  return assignment;
}
