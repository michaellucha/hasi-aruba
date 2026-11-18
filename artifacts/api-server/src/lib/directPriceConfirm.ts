/**
 * Price after the work (Michael, 16 Nov 2026): when a Hasi Direct job for an organization was
 * reported without a price, the provider gives the price when finishing. A manager of the
 * organization confirms that price before Hasi approves the job (and so before it is invoiced).
 *
 * The organization sees only what it pays: labour plus materials, worked out exactly as on the
 * invoice (calculateDirectInvoiceJobFinancials). Never Hasi's fee or the provider's earnings.
 *
 * The confirmation is an audit row (no schema change) whose action carries the confirmed total
 * ("org_price_confirmed:155.00"). It counts only for the completion it was given for (a new
 * completion after "changes requested" needs a new one) AND only while the total is unchanged:
 * a receipt added, changed or removed afterwards needs a new confirmation (orgPriceChanged).
 *
 * Hands-off organizations also confirm an agreed-price job's total when the provider added materials or
 * the total is not the agreed price (handsOffPriceToConfirm), because no Hasi admin looks before approval;
 * and always for a provider-created job's case (the price is the provider's own figure).
 */
import { db, directAssignmentAuditTable, directJobReceiptsTable, directAssignmentsTable } from "@workspace/db";
import { and, desc, eq, gte, like, sql } from "drizzle-orm";
import { calculateDirectInvoiceJobFinancials } from "./directInvoiceReconciliation";
import { notifyAdmin, notifyOrgAssignmentParticipants } from "./notify";
import { generateId } from "./tokens";
import { logger } from "./logger";

export const ORG_PRICE_CONFIRMED = "org_price_confirmed";
/** The audit action for a confirmation of this total. */
export const orgPriceConfirmedAction = (total: number) => `${ORG_PRICE_CONFIRMED}:${total.toFixed(2)}`;

type Assignment = Pick<typeof directAssignmentsTable.$inferSelect,
  "id" | "clientOrgId" | "labourPrice" | "approvedLabourPrice" | "completionFinalAmount" | "completionBreakdownJson" | "completionSubmittedAt">;

/** No agreed price on an organization's job: its manager confirms the provider's price. */
export function needsOrgPriceConfirmation(a: Pick<Assignment, "clientOrgId" | "labourPrice" | "approvedLabourPrice">): boolean {
  return !!a.clientOrgId && !(Number(a.approvedLabourPrice ?? 0) > 0) && !(Number(a.labourPrice ?? 0) > 0);
}

const hasAgreedPrice = (a: Pick<Assignment, "labourPrice" | "approvedLabourPrice">) =>
  Number(a.approvedLabourPrice ?? 0) > 0 || Number(a.labourPrice ?? 0) > 0;

/**
 * Hands-off organizations (Hasi Check M1, 17 Nov 2026): no Hasi admin looks at the job before Hasi approves
 * it, so an automatic approval must never invoice an amount no person at the organization confirmed. A job
 * WITH an agreed price therefore also needs the organization's price confirmation when the total Hasi
 * would approve and invoice (agreed labour + the provider's materials, orgPriceToConfirm) is not just the
 * agreed price: materials were added, or the total differs. Same record, same "this exact total" rule.
 * Other organizations: always false (an agreed-price job is approved by a Hasi admin, as before).
 */
export async function handsOffPriceToConfirm(a: Assignment): Promise<boolean> {
  if (!a.clientOrgId || !hasAgreedPrice(a)) return false;
  const { handsOffOn } = await import("./orgHandsOff");
  if (!(await handsOffOn(a.clientOrgId))) return false;
  const amounts = await orgPriceToConfirm(a);
  if (!amounts) return false;
  // A provider-created job (Hasi Check M1, autonomy round): its price is the provider's own figure, which no
  // one at the organization agreed to. On a hands-off case Lucha confirms the exact total before Hasi's
  // automatic approval, as for a job without a price. (Org-portal, admin and Lucha API prices were set by
  // the organization or Hasi: unchanged. The admin's manual approval is unchanged too.)
  if (await providerCreatedCase(a.id)) return true;
  const agreed = Number(a.approvedLabourPrice ?? a.labourPrice ?? 0);
  return amounts.materials > 0.005 || Math.abs(amounts.total - agreed) >= 0.005;
}

/** The visit belongs to a case opened for a provider-created job (lib/orgHandsOffCases, `case.created` origin "provider"). */
export async function providerCreatedCase(assignmentId: string): Promise<boolean> {
  const r = await db.execute(sql`
    SELECT 1 FROM direct_assignments a
      JOIN direct_case_events e ON e.case_id = a.case_id AND e.type = 'case.created'
     WHERE a.id = ${assignmentId} AND e.data->>'origin' = 'provider' LIMIT 1`);
  return r.rows.length > 0;
}

/** The organization has to confirm this job's price: no agreed price, or (hands-off) an agreed price plus extras. */
export async function orgPriceConfirmationRequired(a: Assignment): Promise<boolean> {
  return needsOrgPriceConfirmation(a) || (await handsOffPriceToConfirm(a));
}

/**
 * Whether the organization sees the job's price-to-confirm (callers also check the status). A hands-off
 * agreed-price job shows it while the report waits, and afterwards only once confirmed: a Hasi admin may
 * still approve such a job by hand without the organization's confirmation.
 */
export async function orgPriceShown(a: Assignment & { status: string }): Promise<boolean> {
  if (needsOrgPriceConfirmation(a)) return true;
  if (!(await handsOffPriceToConfirm(a))) return false;
  return a.status === "provider_marked_complete" || !!(await latestOrgPriceConfirmation(a));
}

/** The latest confirmation given for the current completion, with the total it confirmed (whatever the total is now). */
export async function latestOrgPriceConfirmation(a: Pick<Assignment, "id" | "completionSubmittedAt">, executor: Pick<typeof db, "select"> = db): Promise<{ at: Date; by: string; total: number } | null> {
  if (!a.completionSubmittedAt) return null;
  const [row] = await executor.select({ at: directAssignmentAuditTable.createdAt, by: directAssignmentAuditTable.actor, action: directAssignmentAuditTable.action })
    .from(directAssignmentAuditTable)
    .where(and(
      eq(directAssignmentAuditTable.assignmentId, a.id),
      like(directAssignmentAuditTable.action, `${ORG_PRICE_CONFIRMED}:%`),
      gte(directAssignmentAuditTable.createdAt, a.completionSubmittedAt),
    ))
    .orderBy(desc(directAssignmentAuditTable.createdAt))
    .limit(1);
  if (!row) return null;
  const total = Number(row.action.slice(ORG_PRICE_CONFIRMED.length + 1));
  return Number.isFinite(total) ? { at: row.at, by: row.by, total } : null;
}

/** The confirmation of the current completion AND its current total; null when none, or when the total changed since. */
export async function orgPriceConfirmation(a: Assignment, executor: Pick<typeof db, "select"> = db): Promise<{ at: Date; by: string; total: number } | null> {
  const confirmation = await latestOrgPriceConfirmation(a, executor);
  if (!confirmation) return null;
  const now = await orgPriceToConfirm(a);
  return now && Math.abs(now.total - confirmation.total) < 0.005 ? confirmation : null;
}

/**
 * After a receipt was added, changed or removed: when the organization had confirmed a different
 * total for this completion, its team is told to confirm the new price (Hasi cannot approve until then).
 */
export async function orgPriceChanged(assignmentId: string): Promise<void> {
  try {
    const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
    if (!a || a.status !== "provider_marked_complete" || !(await orgPriceConfirmationRequired(a))) return;
    const before = await latestOrgPriceConfirmation(a);
    const now = await orgPriceToConfirm(a);
    if (!before || !now || Math.abs(now.total - before.total) < 0.005) return;
    await notifyOrgAssignmentParticipants(assignmentId, {
      eventKey: `direct:${assignmentId}:price-changed:${now.total.toFixed(2)}:${Date.now()}`,
      title: "Price to confirm again",
      body: `${a.assignmentNumber}: the price changed to AWG ${now.total.toFixed(2)}. A manager needs to confirm it again.`,
      type: "quote",
    });
  } catch (err) {
    logger.warn({ err, assignmentId }, "price-changed check failed");
  }
}

/**
 * Records the organization's confirmation of `amounts.total` (audit row) and tells Hasi admins the job
 * is ready for review. Used by the org portal (actor = the manager's email) and the Lucha server API
 * (actor = "lucha:<luchaUserId> <displayName>"). Callers check the job first (needs confirmation,
 * provider_marked_complete, a price given, not already confirmed).
 */
export async function recordOrgPriceConfirmation(
  a: Pick<typeof directAssignmentsTable.$inferSelect, "id" | "assignmentNumber" | "completionSubmittedAt"> & { clientOrgId?: string | null },
  amounts: { labour: number; materials: number; total: number },
  actor: string,
  actorRole: string,
): Promise<void> {
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: a.id, actor, actorRole, action: orgPriceConfirmedAction(amounts.total),
    description: `Organization confirmed the price: AWG ${amounts.total.toFixed(2)} (labour ${amounts.labour.toFixed(2)}, materials ${amounts.materials.toFixed(2)})`,
  });
  // Hands-off organizations (lib/orgHandsOffApproval): Hasi approves by itself once the property manager
  // has confirmed the work too, so the bell is a notice only, and the approval is tried now.
  const { handsOffOn } = await import("./orgHandsOff");
  const auto = await handsOffOn(a.clientOrgId);
  notifyAdmin({
    eventKey: `direct:${a.id}:org-price-confirmed:${a.completionSubmittedAt?.getTime() ?? 0}:${amounts.total.toFixed(2)}`,
    title: "Price confirmed by the organization",
    body: `${a.assignmentNumber}: AWG ${amounts.total.toFixed(2)} confirmed. ${auto ? "Hasi approves it by itself once the property manager confirms the work is fixed (hands-off); nothing to do." : "Ready for your review."}`,
    linkPath: `/admin/direct/assignments/${a.id}`,
  }).catch(() => {});
  if (auto) {
    const { approveAndSync } = await import("./orgHandsOffApproval");
    await approveAndSync(a.id);
  }
}

/**
 * What the organization pays for this job, as the invoice will show it. Labour is what the approval takes
 * (lib/directCompletionReview, no admin override): the agreed price when the job has one (an approved price
 * change, else the job's price), else the provider's final amount.
 */
export async function orgPriceToConfirm(a: Assignment): Promise<{ labour: number; materials: number; total: number } | null> {
  const agreed = hasAgreedPrice(a) ? Number(a.approvedLabourPrice ?? a.labourPrice ?? 0) : null;
  if (agreed === null && !(Number(a.completionFinalAmount ?? 0) > 0)) return null;
  const receipts = await db.select({ amountLocal: directJobReceiptsTable.amountLocal, supplier: directJobReceiptsTable.supplier, description: directJobReceiptsTable.description })
    .from(directJobReceiptsTable).where(eq(directJobReceiptsTable.assignmentId, a.id));
  let breakdown = 0;
  try {
    for (const item of JSON.parse(a.completionBreakdownJson ?? "[]") as Array<{ amount?: unknown }>) breakdown += Number(item?.amount) || 0;
  } catch { /* no breakdown */ }
  // Approval sets approvedAmount = labour + breakdown materials (lib/directCompletionReview approve).
  const f = calculateDirectInvoiceJobFinancials({
    approvedAmount: (agreed ?? Number(a.completionFinalAmount)) + breakdown,
    completionBreakdownJson: a.completionBreakdownJson,
    receipts: receipts.map((r) => ({ amountLocal: r.amountLocal, supplier: r.supplier, description: r.description })),
  });
  return { labour: f.labourAmount, materials: f.materialsAmount, total: f.totalAmount };
}
