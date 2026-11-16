/**
 * Price after the work (Michael, 16 Nov 2026): when a Hasi Direct job for an organization was
 * reported without a price, the provider gives the price when finishing. A manager of the
 * organization confirms that price before Hasi approves the job (and so before it is invoiced).
 *
 * The organization sees only what it pays: labour plus materials, worked out exactly as on the
 * invoice (calculateDirectInvoiceJobFinancials). Never Hasi's fee or the provider's earnings.
 *
 * The confirmation is an audit row (no schema change). It counts only for the completion it was
 * given for: a new completion (after "changes requested") needs a new confirmation.
 */
import { db, directAssignmentAuditTable, directJobReceiptsTable, directAssignmentsTable } from "@workspace/db";
import { and, desc, eq, gte } from "drizzle-orm";
import { calculateDirectInvoiceJobFinancials } from "./directInvoiceReconciliation";

export const ORG_PRICE_CONFIRMED = "org_price_confirmed";

type Assignment = Pick<typeof directAssignmentsTable.$inferSelect,
  "id" | "clientOrgId" | "labourPrice" | "approvedLabourPrice" | "completionFinalAmount" | "completionBreakdownJson" | "completionSubmittedAt">;

/** No agreed price on an organization's job: its manager confirms the provider's price. */
export function needsOrgPriceConfirmation(a: Pick<Assignment, "clientOrgId" | "labourPrice" | "approvedLabourPrice">): boolean {
  return !!a.clientOrgId && !(Number(a.approvedLabourPrice ?? 0) > 0) && !(Number(a.labourPrice ?? 0) > 0);
}

/** The confirmation of the current completion, if given. */
export async function orgPriceConfirmation(a: Pick<Assignment, "id" | "completionSubmittedAt">, executor: Pick<typeof db, "select"> = db): Promise<{ at: Date; by: string } | null> {
  if (!a.completionSubmittedAt) return null;
  const [row] = await executor.select({ at: directAssignmentAuditTable.createdAt, by: directAssignmentAuditTable.actor })
    .from(directAssignmentAuditTable)
    .where(and(
      eq(directAssignmentAuditTable.assignmentId, a.id),
      eq(directAssignmentAuditTable.action, ORG_PRICE_CONFIRMED),
      gte(directAssignmentAuditTable.createdAt, a.completionSubmittedAt),
    ))
    .orderBy(desc(directAssignmentAuditTable.createdAt))
    .limit(1);
  return row ? { at: row.at, by: row.by } : null;
}

/** What the organization pays for this job, as the invoice will show it. */
export async function orgPriceToConfirm(a: Assignment): Promise<{ labour: number; materials: number; total: number } | null> {
  if (!(Number(a.completionFinalAmount ?? 0) > 0)) return null;
  const receipts = await db.select({ amountLocal: directJobReceiptsTable.amountLocal, supplier: directJobReceiptsTable.supplier, description: directJobReceiptsTable.description })
    .from(directJobReceiptsTable).where(eq(directJobReceiptsTable.assignmentId, a.id));
  let breakdown = 0;
  try {
    for (const item of JSON.parse(a.completionBreakdownJson ?? "[]") as Array<{ amount?: unknown }>) breakdown += Number(item?.amount) || 0;
  } catch { /* no breakdown */ }
  // Approval sets approvedAmount = labour + breakdown materials (routes/admin-direct.ts approve).
  const f = calculateDirectInvoiceJobFinancials({
    approvedAmount: Number(a.completionFinalAmount) + breakdown,
    completionBreakdownJson: a.completionBreakdownJson,
    receipts: receipts.map((r) => ({ amountLocal: r.amountLocal, supplier: r.supplier, description: r.description })),
  });
  return { labour: f.labourAmount, materials: f.materialsAmount, total: f.totalAmount };
}
