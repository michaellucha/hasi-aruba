/**
 * Lucha's charge flag and invoice-line disputes, as Hasi admins see and settle them (review M1).
 *
 * The charge flag (POST /visits/{id}/charge-flag) blocks Hasi's approval of the visit's work while it is
 * set (routes/admin-direct.ts approve: 409 `charge_flagged`). It is cleared by a Lucha manager (API
 * DELETE) or by a Hasi admin on the job page; both go through `clearChargeFlag`, so the record and the
 * events Lucha receives are the same. A dispute on an invoice line is settled by a Hasi admin with a
 * correction or credit note in the existing invoice flows; "Resolve" records that it is settled, so the
 * case's financialStatus leaves `disputed`.
 *
 * Nothing here changes an amount, a fee, an invoice, a settlement, or which jobs an invoice picks.
 * Lucha learns of both through `visit.financial_status_changed` (lib/orgCaseSync.ts).
 */
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentsTable, directCasesTable, directInvoicesTable,
  orgInvoiceLineDisputesTable, type DirectAssignment,
} from "@workspace/db";
import { generateId } from "./tokens";
import { logger } from "./logger";

export type ChargeFlagView = { reason: string | null; flaggedAt: string; flaggedBy: string | null };

/** Who set the flag, from its audit row ("lucha:<id> <name>" → the name). */
export async function chargeFlagView(a: Pick<DirectAssignment, "id" | "chargeFlaggedAt" | "chargeFlagReason">): Promise<ChargeFlagView | null> {
  if (!a.chargeFlaggedAt) return null;
  const [row] = await db.select({ actor: directAssignmentAuditTable.actor }).from(directAssignmentAuditTable)
    .where(and(eq(directAssignmentAuditTable.assignmentId, a.id), eq(directAssignmentAuditTable.action, "org_charge_flagged")))
    .orderBy(desc(directAssignmentAuditTable.createdAt)).limit(1);
  const flaggedBy = row ? row.actor.replace(/^lucha:\S+\s*/, "") || null : null;
  return { reason: a.chargeFlagReason ?? null, flaggedAt: a.chargeFlaggedAt.toISOString(), flaggedBy };
}

/**
 * Clears the flag with an audit row (actor and role as given). Returns false when there was no flag
 * (already cleared: nothing written). The API DELETE and the admin route both use this.
 */
export async function clearChargeFlag(assignmentId: string, by: { actor: string; actorRole: string; description: string }): Promise<boolean> {
  const cleared = await db.transaction(async (tx) => {
    const done = await tx.update(directAssignmentsTable).set({ chargeFlaggedAt: null, chargeFlagReason: null })
      .where(and(eq(directAssignmentsTable.id, assignmentId), isNotNull(directAssignmentsTable.chargeFlaggedAt)))
      .returning({ id: directAssignmentsTable.id });
    if (done.length === 0) return false;
    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId, actor: by.actor, actorRole: by.actorRole, action: "org_charge_flag_cleared", description: by.description,
    });
    return true;
  });
  // Hands-off organizations: the flag was the last thing holding Hasi's approval (lib/orgHandsOffApproval
  // checks the organization and everything else; for other organizations it does nothing).
  if (cleared) {
    const { approveAndSync } = await import("./orgHandsOffApproval");
    await approveAndSync(assignmentId);
  }
  return cleared;
}

export type LineDisputeView = {
  id: string; lineId: string; invoiceId: string; invoiceNumber: string | null; reason: string; by: string; createdAt: string;
  resolvedAt: string | null; resolvedBy: string | null;
};

/** The job's invoice-line disputes, open ones first, newest first. */
export async function lineDisputesFor(assignmentId: string): Promise<LineDisputeView[]> {
  const rows = await db.select({ d: orgInvoiceLineDisputesTable, invoiceNumber: directInvoicesTable.invoiceNumber })
    .from(orgInvoiceLineDisputesTable)
    .leftJoin(directInvoicesTable, eq(directInvoicesTable.id, orgInvoiceLineDisputesTable.invoiceId))
    .where(eq(orgInvoiceLineDisputesTable.assignmentId, assignmentId))
    .orderBy(desc(orgInvoiceLineDisputesTable.createdAt));
  return rows
    .map(({ d, invoiceNumber }) => ({
      id: d.id, lineId: d.lineId, invoiceId: d.invoiceId, invoiceNumber: invoiceNumber ?? null, reason: d.reason, by: d.displayName,
      createdAt: d.createdAt.toISOString(), resolvedAt: d.resolvedAt?.toISOString() ?? null, resolvedBy: d.resolvedBy ?? null,
    }))
    .sort((x, y) => Number(Boolean(x.resolvedAt)) - Number(Boolean(y.resolvedAt)));
}

export type ResolveDisputeResult = { ok: true; dispute: LineDisputeView } | { ok: false; status: 404 | 409; error: string };

/**
 * A Hasi admin records that an open dispute on this job's invoice line is settled (with how). `by`
 * (hands-off organizations): the organization's own manager settles it through the API instead
 * (POST /api/v1/org/invoice-lines/:lineId/dispute/resolve); same record, their role and wording.
 */
export async function resolveLineDispute(
  assignmentId: string, disputeId: string, adminEmail: string, resolution: string,
  by: { actorRole: string; who: string } = { actorRole: "admin", who: "Hasi admin" },
): Promise<ResolveDisputeResult> {
  const [d] = await db.select().from(orgInvoiceLineDisputesTable)
    .where(and(eq(orgInvoiceLineDisputesTable.id, disputeId), eq(orgInvoiceLineDisputesTable.assignmentId, assignmentId))).limit(1);
  if (!d) return { ok: false, status: 404, error: "Dispute not found on this job" };
  const now = new Date();
  const settled = await db.transaction(async (tx) => {
    const rows = await tx.update(orgInvoiceLineDisputesTable).set({ resolvedAt: now, resolvedBy: adminEmail })
      .where(and(eq(orgInvoiceLineDisputesTable.id, d.id), isNull(orgInvoiceLineDisputesTable.resolvedAt)))
      .returning({ id: orgInvoiceLineDisputesTable.id });
    if (rows.length === 0) return false;
    const [inv] = await tx.select({ number: directInvoicesTable.invoiceNumber }).from(directInvoicesTable).where(eq(directInvoicesTable.id, d.invoiceId)).limit(1);
    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId, actor: adminEmail, actorRole: by.actorRole, action: "org_invoice_line_dispute_resolved",
      description: `${by.who} resolved the organization's dispute on invoice ${inv?.number ?? d.invoiceId}: ${resolution}`,
    });
    return true;
  });
  if (!settled) return { ok: false, status: 409, error: "This dispute is already resolved" };
  const view = (await lineDisputesFor(assignmentId)).find((x) => x.id === d.id)!;
  return { ok: true, dispute: view };
}

/**
 * Tell Lucha now rather than on the next 15-second pass: the case sync records
 * `visit.financial_status_changed` (held → …, disputed → …). Best effort; the loop catches up.
 */
export async function syncCaseOf(assignmentId: string): Promise<void> {
  try {
    const [a] = await db.select({ caseId: directAssignmentsTable.caseId }).from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
    if (!a?.caseId) return;
    const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1);
    if (!c) return;
    const { syncCase } = await import("./orgCaseSync");
    await syncCase(c);
  } catch (err) {
    logger.warn({ err, assignmentId }, "case sync after an admin money decision failed; the sync loop retries");
  }
}
