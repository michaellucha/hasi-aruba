/**
 * Lucha ↔ Hasi server API, money and verification (contract hasi-lucha-v1, tag Money + verification):
 *   POST   /visits/:visitId/price-confirmation   a manager with canConfirmPrice confirms the provider's price
 *   POST   /visits/:visitId/verification         property manager: confirm / request_evidence / not_fixed
 *   POST   /visits/:visitId/charge-flag          flag a questioned charge (financialStatus held)
 *   DELETE /visits/:visitId/charge-flag          clear it (?actorLuchaUserId=, a manager with the home)
 *   GET    /invoices?period=YYYY-MM · /invoices/:invoiceId
 *   POST   /invoice-lines/:lineId/dispute        (financialStatus disputed)
 *   POST   /invoice-lines/:lineId/dispute/resolve hands-off organizations: Lucha's manager settles its own dispute
 *   GET    /providers                            the organization's enabled providers, no phone or email
 *
 * Hands-off organizations (direct_client_organizations.hands_off, lib/orgHandsOffApproval): verification is
 * asked at the provider's report and "fixed" + a settled price + no charge flag approves the work through
 * the admin approve path; the admin bells below are notices only.
 *
 * Mounted inside routes/org-api.ts (auth, signature, replay and Idempotency-Key already applied).
 * Nothing here changes an amount, a fee, an invoice or a settlement: a flag or a dispute is recorded,
 * shown to Lucha and sent to Hasi admins, who act in the existing admin flows.
 */
import { Router, type Request, type Response } from "express";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentsTable, directCasesTable,
  directClientOrgPropertiesTable, directClientOrgProvidersTable, directInvoiceJobsTable, directInvoicesTable,
  directJobReceiptsTable, orgInvoiceLineDisputesTable, providerAreasTable, providerProfilesTable, type DirectCase,
} from "@workspace/db";
import { isUniqueViolation, orgApiError, type OrgApiRequest } from "../lib/orgApi";
import {
  AREAS, TRADES, apiActorOf, apiActorTag, appendCaseEvent, caseView, checkStaffActor, orgCaseVisit,
  priceToConfirmView,
} from "../lib/orgCases";
import { orgPriceConfirmation, orgPriceConfirmationRequired, orgPriceToConfirm, recordOrgPriceConfirmation } from "../lib/directPriceConfirm";
import { calculateDirectInvoiceJobFinancials, DIRECT_INVOICE_ORG_VISIBLE_STATUSES } from "../lib/directInvoiceReconciliation";
import { masked } from "../lib/customerPrivacy";
import { ObjectStorageService } from "../lib/objectStorage";
import { notifyAdmin } from "../lib/notify";
import { generateId } from "../lib/tokens";
import { logger } from "../lib/logger";
import { resolveOpenStaffActions } from "../lib/orgStaffActions";
import { verifyVisit } from "../lib/orgStaffDecisions";
import { clearChargeFlag, resolveLineDispute, syncCaseOf } from "../lib/orgChargeFlag";
import { handsOffOn } from "../lib/orgHandsOff";

const router = Router();

const orgOf = (req: Request) => (req as OrgApiRequest).orgApi.orgId;
const bad = (res: Response, message: string, details?: unknown) => orgApiError(res, 400, "invalid", message, details);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const money = (n: number) => Math.round(n * 100) / 100;
const actorTag = apiActorTag;
const actorOf = apiActorOf;

/** The visit (a case's assignment) of this organization, with its case; null → 404. */
const orgVisit = (req: Request) => orgCaseVisit(orgOf(req), String(req.params.visitId));

const fresh = async (caseId: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1))[0];
const MANAGERS = ["property_manager", "operations_manager"] as const;

// ─── POST /visits/:visitId/price-confirmation ────────────────────────────────
// Same rule and record as the org portal's confirm-price (lib/directPriceConfirm): the confirmation is
// for this exact total; Hasi's admin approval stays blocked until it exists.

router.post("/visits/:visitId/price-confirmation", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  const actor = actorOf(b.actor);
  if (!actor) return bad(res, "actor needs luchaUserId and displayName.");
  let total: unknown = b.total;
  if (total && typeof total === "object") {
    if ((total as { currency?: unknown }).currency !== "AWG") return orgApiError(res, 422, "rule", "Job money is AWG only.");
    total = (total as { amount?: unknown }).amount;
  }
  if (b.currency !== undefined && b.currency !== "AWG") return orgApiError(res, 422, "rule", "Job money is AWG only.");
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0 || Math.abs(total * 100 - Math.round(total * 100)) > 1e-6) {
    return bad(res, "total is required: the amount the manager saw, with at most two decimals.");
  }

  const v = await orgVisit(req);
  if (!v) return orgApiError(res, 404, "not_found", "No such visit.");
  if (!(await checkStaffActor(orgId, actor.luchaUserId, v.c.externalPropertyId, { permission: "canConfirmPrice" }))) {
    return orgApiError(res, 403, "forbidden", "This person may not confirm prices for this home.");
  }
  const { a } = v;
  // Hands-off organizations also confirm an agreed-price job's total when materials were added (or the
  // total is not the agreed price): lib/directPriceConfirm handsOffPriceToConfirm.
  if (!(await orgPriceConfirmationRequired(a))) return orgApiError(res, 409, "conflict", "This job has an agreed price; there is nothing to confirm.");
  if (a.status !== "provider_marked_complete") return orgApiError(res, 409, "stale_state", "There is no price waiting for confirmation.");
  const amounts = await orgPriceToConfirm(a);
  if (!amounts) return orgApiError(res, 409, "stale_state", "The provider has not given a price yet.");
  if (Math.abs(amounts.total - total) >= 0.005) {
    return orgApiError(res, 409, "stale_state", "The price changed since the manager saw it. Show the new total and confirm again.", { total: money(amounts.total) });
  }
  if (!(await orgPriceConfirmation(a))) await recordOrgPriceConfirmation(a, amounts, actorTag(actor), "org_api");
  await resolveOpenStaffActions(v.c.id, { kind: "price_confirmation", visitId: a.id }, { outcome: "confirmed", by: actor.displayName, luchaUserId: actor.luchaUserId });
  res.json(await priceToConfirmView(a));
});

// ─── POST /visits/:visitId/verification ──────────────────────────────────────
// After Hasi approved the work (case stage verifying). confirm → the case closes; request_evidence →
// Hasi admins collect it from the provider; not_fixed → a corrective visit for the same provider
// (draft, like a new case, for an admin to send). The approved visit's money is never touched.
// Hands-off organizations: also at the provider's report (stage work_reported), before approval; see
// lib/orgStaffDecisions `verifyAtReport` (confirm may approve the work; the others request changes).

router.post("/visits/:visitId/verification", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  const actor = actorOf(b.actor);
  if (!actor) return bad(res, "actor needs luchaUserId and displayName.");
  if (!["confirm", "request_evidence", "not_fixed"].includes(b.result)) return bad(res, "result must be confirm, request_evidence or not_fixed.");
  if (b.result === "request_evidence" && !(Array.isArray(b.evidenceItems) && b.evidenceItems.length >= 1 && b.evidenceItems.length <= 20
      && b.evidenceItems.every((i: unknown) => str(i, 200)))) {
    return bad(res, "evidenceItems: 1 to 20 items of at most 200 characters.");
  }
  if (b.result === "not_fixed" && !str(b.reason, 1000)) return bad(res, "reason is required for not_fixed (at most 1000 characters).");
  if (b.reason !== undefined && b.reason !== null && (typeof b.reason !== "string" || b.reason.length > 1000)) return bad(res, "reason: at most 1000 characters.");

  // "Fixed, and this price is right" in one call (hands-off, at the report): the total the manager saw.
  let confirmTotal: unknown = b.confirmTotal;
  if (confirmTotal && typeof confirmTotal === "object") {
    if ((confirmTotal as { currency?: unknown }).currency !== "AWG") return orgApiError(res, 422, "rule", "Job money is AWG only.");
    confirmTotal = (confirmTotal as { amount?: unknown }).amount;
  }
  if (confirmTotal !== undefined && confirmTotal !== null) {
    if (b.result !== "confirm") return bad(res, "confirmTotal goes with result confirm only.");
    if (typeof confirmTotal !== "number" || !Number.isFinite(confirmTotal) || confirmTotal <= 0 || Math.abs(confirmTotal * 100 - Math.round(confirmTotal * 100)) > 1e-6) {
      return bad(res, "confirmTotal: the total the manager saw, a positive amount with at most two decimals.");
    }
  }
  const r = await verifyVisit(orgId, String(req.params.visitId), actor, {
    result: b.result, evidenceItems: b.evidenceItems, reason: b.reason, ...(typeof confirmTotal === "number" ? { confirmTotal } : {}),
  });
  if (!r.ok) return orgApiError(res, r.status, r.error, r.message, r.details);
  res.status(r.status).json(r.body);
});

// ─── POST / DELETE /visits/:visitId/charge-flag ──────────────────────────────
// Recorded on the visit and shown as financialStatus "held". While it is set Hasi's approval of the work
// is refused (admin-direct approve, 409 charge_flagged) and the admin job page shows it. Invoice and fee
// logic are unchanged: a job approved before the flag is held from invoicing by the admin, who is told so.
// Cleared by a Lucha manager (DELETE) or a Hasi admin on the job page (lib/orgChargeFlag).

const HAS_CHARGE = new Set(["provider_marked_complete", "changes_requested", "admin_approved", "ready_for_invoice"]);

router.post("/visits/:visitId/charge-flag", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  const actor = actorOf(b.actor);
  if (!actor) return bad(res, "actor needs luchaUserId and displayName.");
  if (!str(b.reason, 1000)) return bad(res, "reason is required (at most 1000 characters).");
  const v = await orgVisit(req);
  if (!v) return orgApiError(res, 404, "not_found", "No such visit.");
  const { a, c } = v;
  if (!(await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId))) {
    return orgApiError(res, 403, "forbidden", "This person is not on the staff list for this home.");
  }
  if (a.status === "invoiced") return orgApiError(res, 409, "conflict", "This visit is already invoiced; dispute the invoice line instead.");
  if (!HAS_CHARGE.has(a.status)) return orgApiError(res, 409, "conflict", "This visit has no charge yet.");
  const reason = masked(b.reason.trim())!;
  if (!a.chargeFlaggedAt) {
    const at = new Date();
    await db.transaction(async (tx) => {
      await tx.update(directAssignmentsTable).set({ chargeFlaggedAt: at, chargeFlagReason: reason }).where(eq(directAssignmentsTable.id, a.id));
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId: a.id, actor: actorTag(actor), actorRole: "org_api", action: "org_charge_flagged",
        description: `Organization questioned the charge: ${reason}`,
      });
    });
    // Hands-off organizations: Lucha settles its question with the provider and clears the flag itself
    // (Hasi's approval waits for that), so the bell is a notice only.
    const auto = await handsOffOn(orgId);
    const approved = a.status === "admin_approved" || a.status === "ready_for_invoice";
    notifyAdmin({
      eventKey: `org-api:charge-flag:${a.id}:${at.getTime()}`,
      title: "Lucha questioned a charge",
      body: auto
        ? `${a.assignmentNumber}: ${reason}. ${approved ? "This job was already approved." : "Hasi's approval waits until the flag is cleared."} Lucha settles it with the provider and clears the flag (hands-off); nothing to do.`
        : approved
          ? `${a.assignmentNumber}: ${reason}. This job is already approved: leave it out of invoicing until the flag is cleared (by Lucha, or with Clear flag on the job page).`
          : `${a.assignmentNumber}: ${reason}. Approval of this job is blocked until the flag is cleared (by Lucha, or with Clear flag on the job page).`,
      linkPath: `/admin/direct/assignments/${a.id}`,
    }).catch(() => {});
  }
  const [now] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, a.id)).limit(1);
  res.json({
    visitId: a.id, flagged: true, reason: now.chargeFlagReason, flaggedAt: now.chargeFlaggedAt?.toISOString() ?? null,
    case: await caseView(await fresh(c.id)),
  });
});

router.delete("/visits/:visitId/charge-flag", async (req, res) => {
  const orgId = orgOf(req);
  const who = req.query.actorLuchaUserId;
  if (!str(who, 100)) return bad(res, "actorLuchaUserId is required in the query.");
  const v = await orgVisit(req);
  if (!v) return orgApiError(res, 404, "not_found", "No such visit.");
  const { a, c } = v;
  const staff = await checkStaffActor(orgId, who.trim(), c.externalPropertyId, { roles: [...MANAGERS] });
  if (!staff) return orgApiError(res, 403, "forbidden", "Only a property or operations manager with this home can clear the flag.");
  const cleared = a.chargeFlaggedAt ? await clearChargeFlag(a.id, {
    actor: `lucha:${staff.luchaUserId} ${staff.name}`, actorRole: "org_api", description: "Organization cleared its question about the charge",
  }) : false;
  if (cleared) {
    notifyAdmin({
      eventKey: `org-api:charge-flag-cleared:${a.id}:${Date.now()}`,
      title: "Lucha cleared a charge flag",
      body: `${a.assignmentNumber}: the charge is no longer questioned.`,
      linkPath: `/admin/direct/assignments/${a.id}`,
    }).catch(() => {});
  }
  res.status(204).json(null);
});

// ─── Invoices ────────────────────────────────────────────────────────────────
// The org portal's invoice rules: only this organization's invoices, finalized and beyond. Lucha sees
// what it pays (work + materials per line, the invoice total), never Hasi's fee or provider earnings.

const PDF_LINK_SECONDS = 20 * 60;

function invoiceStatus(inv: typeof directInvoicesTable.$inferSelect): string {
  if (inv.paidAt || inv.status === "paid") return "paid";
  if (inv.status === "corrected") return "replaced";
  return "issued";
}

async function invoiceLines(invoiceIds: string[]) {
  if (invoiceIds.length === 0) return new Map<string, unknown[]>();
  const rows = await db.select({
    lineId: directInvoiceJobsTable.id, invoiceId: directInvoiceJobsTable.invoiceId, assignmentId: directInvoiceJobsTable.assignmentId,
    approvedAmount: directInvoiceJobsTable.approvedAmount, number: directAssignmentsTable.assignmentNumber,
    caseId: directAssignmentsTable.caseId, breakdown: directAssignmentsTable.completionBreakdownJson,
  }).from(directInvoiceJobsTable)
    .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(inArray(directInvoiceJobsTable.invoiceId, invoiceIds))
    .orderBy(asc(directInvoiceJobsTable.createdAt));
  const assignmentIds = rows.map((r) => r.assignmentId);
  const receipts = assignmentIds.length
    ? await db.select({ assignmentId: directJobReceiptsTable.assignmentId, amountLocal: directJobReceiptsTable.amountLocal })
        .from(directJobReceiptsTable).where(inArray(directJobReceiptsTable.assignmentId, assignmentIds))
    : [];
  const caseIds = [...new Set(rows.map((r) => r.caseId).filter((x): x is string => Boolean(x)))];
  const caseNumbers = new Map<string, string>();
  if (caseIds.length) {
    const firsts = await db.select({ caseId: directAssignmentsTable.caseId, number: directAssignmentsTable.assignmentNumber })
      .from(directAssignmentsTable).where(inArray(directAssignmentsTable.caseId, caseIds)).orderBy(asc(directAssignmentsTable.createdAt));
    for (const f of firsts) if (f.caseId && !caseNumbers.has(f.caseId)) caseNumbers.set(f.caseId, f.number);
  }
  const disputed = new Set((await db.select({ lineId: orgInvoiceLineDisputesTable.lineId }).from(orgInvoiceLineDisputesTable)
    .where(and(inArray(orgInvoiceLineDisputesTable.lineId, rows.map((r) => r.lineId)), isNull(orgInvoiceLineDisputesTable.resolvedAt))))
    .map((d) => d.lineId));
  const out = new Map<string, unknown[]>();
  for (const r of rows) {
    // Same split as the invoice PDF: work, then materials (completion breakdown + receipts).
    const f = calculateDirectInvoiceJobFinancials({
      approvedAmount: r.approvedAmount, completionBreakdownJson: r.breakdown,
      receipts: receipts.filter((x) => x.assignmentId === r.assignmentId).map((x) => ({ amountLocal: x.amountLocal })),
    });
    const list = out.get(r.invoiceId) ?? [];
    list.push({
      lineId: r.lineId, caseId: r.caseId ?? null, caseNumber: (r.caseId && caseNumbers.get(r.caseId)) || r.number || null, visitId: r.assignmentId,
      work: money(f.labourAmount), materials: money(f.materialsAmount), total: money(f.totalAmount), disputed: disputed.has(r.lineId),
    });
    out.set(r.invoiceId, list);
  }
  return out;
}

async function invoiceViews(invoices: (typeof directInvoicesTable.$inferSelect)[], withPdf: boolean) {
  const providerIds = [...new Set(invoices.map((i) => i.providerId))];
  const names = new Map((providerIds.length
    ? await db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(inArray(providerProfilesTable.id, providerIds))
    : []).map((p) => [p.id, p.displayName]));
  const lines = await invoiceLines(invoices.map((i) => i.id));
  return Promise.all(invoices.map(async (inv) => {
    let pdfUrl: string | null = null;
    if (withPdf && inv.pdfStorageKey) {
      try { pdfUrl = await new ObjectStorageService().getSignedDownloadURL(inv.pdfStorageKey, PDF_LINK_SECONDS); } catch (err) {
        logger.warn({ err, invoiceId: inv.id }, "org API: invoice PDF link failed");
      }
    }
    return {
      invoiceId: inv.id, number: inv.invoiceNumber, period: inv.billingPeriod, invoiceDate: inv.invoiceDate,
      providerDisplayName: masked(names.get(inv.providerId) ?? null),
      total: { amount: money(inv.totalAmount), currency: "AWG" as const },
      status: invoiceStatus(inv),
      ...(withPdf ? { pdfUrl } : {}),
      lines: lines.get(inv.id) ?? [],
    };
  }));
}

const visibleInvoice = (orgId: string) => and(
  eq(directInvoicesTable.clientOrgId, orgId),
  inArray(directInvoicesTable.status, DIRECT_INVOICE_ORG_VISIBLE_STATUSES),
  // Contract money is AWG only (AwgMoney); Hasi Direct invoices are AWG.
  eq(directInvoicesTable.currency, "AWG"),
);

router.get("/invoices", async (req, res) => {
  const period = req.query.period;
  if (typeof period !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return bad(res, "period must be YYYY-MM.");
  const invoices = await db.select().from(directInvoicesTable)
    .where(and(visibleInvoice(orgOf(req)), eq(directInvoicesTable.billingPeriod, period)))
    .orderBy(asc(directInvoicesTable.invoiceDate), asc(directInvoicesTable.createdAt));
  res.json({ invoices: await invoiceViews(invoices, false) });
});

router.get("/invoices/:invoiceId", async (req, res) => {
  const [inv] = await db.select().from(directInvoicesTable)
    .where(and(eq(directInvoicesTable.id, String(req.params.invoiceId)), visibleInvoice(orgOf(req)))).limit(1);
  if (!inv) return orgApiError(res, 404, "not_found", "No such invoice.");
  res.json((await invoiceViews([inv], true))[0]);
});

// ─── POST /invoice-lines/:lineId/dispute ─────────────────────────────────────

/**
 * One of this organization's invoice lines (issued AWG invoices only) with its case and the home in
 * scope: the case's home, else the organization's id for the job's home. Null → 404.
 */
async function orgInvoiceLine(orgId: string, lineId: string) {
  const [row] = await db.select({
    lineId: directInvoiceJobsTable.id, invoiceId: directInvoicesTable.id, invoiceNumber: directInvoicesTable.invoiceNumber,
    assignmentId: directAssignmentsTable.id, number: directAssignmentsTable.assignmentNumber,
    caseId: directAssignmentsTable.caseId, luchaPropertyId: directAssignmentsTable.luchaPropertyId,
  }).from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoicesTable.id, directInvoiceJobsTable.invoiceId))
    .innerJoin(directAssignmentsTable, eq(directAssignmentsTable.id, directInvoiceJobsTable.assignmentId))
    .where(and(eq(directInvoiceJobsTable.id, lineId), visibleInvoice(orgId))).limit(1);
  if (!row) return null;
  let home: string | null = null;
  let c: DirectCase | undefined;
  if (row.caseId) {
    [c] = await db.select().from(directCasesTable).where(and(eq(directCasesTable.id, row.caseId), eq(directCasesTable.orgId, orgId))).limit(1);
    home = c?.externalPropertyId ?? null;
  }
  if (!home && row.luchaPropertyId) {
    const [rel] = await db.select({ ext: directClientOrgPropertiesTable.externalPropertyId }).from(directClientOrgPropertiesTable)
      .where(and(eq(directClientOrgPropertiesTable.clientOrgId, orgId), eq(directClientOrgPropertiesTable.luchaPropertyId, row.luchaPropertyId))).limit(1);
    home = rel?.ext ?? null;
  }
  return { row, home, c };
}

router.post("/invoice-lines/:lineId/dispute", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  const actor = actorOf(b.actor);
  if (!actor) return bad(res, "actor needs luchaUserId and displayName.");
  if (!str(b.reason, 1000)) return bad(res, "reason is required (at most 1000 characters).");
  const found = await orgInvoiceLine(orgId, String(req.params.lineId));
  if (!found) return orgApiError(res, 404, "not_found", "No such invoice line.");
  const { row, home, c } = found;

  // A job without a known home can be disputed by a property or operations manager.
  if (!(await checkStaffActor(orgId, actor.luchaUserId, home, home ? {} : { roles: [...MANAGERS] }))) {
    return orgApiError(res, 403, "forbidden", "This person may not dispute charges for this home.");
  }
  const reason = masked(b.reason.trim())!;
  const id = `dsp_${generateId()}`;
  try {
    await db.insert(orgInvoiceLineDisputesTable).values({
      id, orgId, lineId: row.lineId, invoiceId: row.invoiceId, assignmentId: row.assignmentId, caseId: c?.id ?? null,
      reason, luchaUserId: actor.luchaUserId, displayName: actor.displayName,
    });
  } catch (err) {
    if (isUniqueViolation(err)) return orgApiError(res, 409, "conflict", "This line is already disputed.");
    throw err;
  }
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: row.assignmentId, actor: actorTag(actor), actorRole: "org_api", action: "org_invoice_line_disputed",
    description: `Organization disputed its line on invoice ${row.invoiceNumber ?? row.invoiceId}: ${reason}`,
  });
  if (c) {
    await appendCaseEvent(c.id, {
      type: "invoice_line.disputed", data: { lineId: row.lineId, invoiceId: row.invoiceId, reason },
      actorKind: "staff", actorId: actor.luchaUserId, uniqueKey: `invoice_line.disputed:${id}`,
    });
  }
  const auto = await handsOffOn(orgId);
  notifyAdmin({
    eventKey: `org-api:line-dispute:${row.assignmentId}:${id}`,
    title: "Lucha disputed an invoice line",
    body: `Invoice ${row.invoiceNumber ?? ""} · ${row.number}: ${reason}. ${auto
      ? "Lucha's manager settles it with the provider and marks it resolved (hands-off); nothing to do."
      : "Resolve it with a corrected invoice or a credit note, then mark it resolved on the job page."}`,
    linkPath: `/admin/direct/assignments/${row.assignmentId}`,
    type: "invoice",
  }).catch(() => {});
  res.json({ lineId: row.lineId, disputed: true, disputeId: id, reason });
});

// ─── POST /invoice-lines/:lineId/dispute/resolve ─────────────────────────────
// Hands-off organizations: Lucha's property or operations manager with the home settles its own dispute
// (with the provider) and records it here with a note, so financialStatus leaves `disputed`. Same record
// as an admin's Resolve on the job page (lib/orgChargeFlag `resolveLineDispute`); Hasi admins get a notice.
// No amount, fee, invoice or settlement changes. Other organizations: 422 rule (a Hasi admin resolves).

router.post("/invoice-lines/:lineId/dispute/resolve", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  const actor = actorOf(b.actor);
  if (!actor) return bad(res, "actor needs luchaUserId and displayName.");
  if (!str(b.note, 1000)) return bad(res, "note is required: how the dispute was settled (at most 1000 characters).");
  const found = await orgInvoiceLine(orgId, String(req.params.lineId));
  if (!found) return orgApiError(res, 404, "not_found", "No such invoice line.");
  const { row, home, c } = found;
  if (!(await checkStaffActor(orgId, actor.luchaUserId, home, { roles: [...MANAGERS] }))) {
    return orgApiError(res, 403, "forbidden", "Only a property or operations manager with this home can resolve a dispute.");
  }
  if (!(await handsOffOn(orgId))) {
    return orgApiError(res, 422, "rule", "Hasi resolves disputes for this organization; you are told when it is resolved.");
  }
  const [open] = await db.select().from(orgInvoiceLineDisputesTable)
    .where(and(eq(orgInvoiceLineDisputesTable.orgId, orgId), eq(orgInvoiceLineDisputesTable.lineId, row.lineId), isNull(orgInvoiceLineDisputesTable.resolvedAt))).limit(1);
  if (!open) return orgApiError(res, 409, "conflict", "This line has no open dispute.");
  const note = masked(b.note.trim())!;
  const r = await resolveLineDispute(row.assignmentId, open.id, actorTag(actor), note, { actorRole: "org_api", who: `Organization (${actor.displayName})` });
  if (!r.ok) return orgApiError(res, 409, "conflict", "This dispute is already resolved.");
  if (c) {
    await appendCaseEvent(c.id, {
      type: "invoice_line.dispute_resolved", data: { lineId: row.lineId, invoiceId: row.invoiceId, disputeId: open.id, note, by: actor.displayName },
      actorKind: "staff", actorId: actor.luchaUserId, uniqueKey: `invoice_line.dispute_resolved:${open.id}`,
    });
  }
  // financialStatus leaves `disputed`: visit.financial_status_changed at once.
  await syncCaseOf(row.assignmentId);
  notifyAdmin({
    eventKey: `org-api:line-dispute-resolved:${row.assignmentId}:${open.id}`,
    title: "Lucha resolved an invoice-line dispute",
    body: `Invoice ${row.invoiceNumber ?? ""} · ${row.number}: ${actor.displayName} marked it resolved: ${note}. No amount changed; nothing to do.`,
    linkPath: `/admin/direct/assignments/${row.assignmentId}`,
    type: "invoice",
  }).catch(() => {});
  res.json({
    lineId: row.lineId, disputed: false, disputeId: open.id, note, resolvedAt: r.dispute.resolvedAt,
    ...(c ? { case: await caseView(await fresh(c.id)) } : {}),
  });
});

// ─── GET /providers ──────────────────────────────────────────────────────────
// The organization's enabled provider list. Never a phone, email or address.

const DONE = ["accepted", "in_progress", "provider_marked_complete", "changes_requested", "completion_rejected", "admin_approved", "ready_for_invoice", "invoiced"];

router.get("/providers", async (req, res) => {
  const orgId = orgOf(req);
  const providers = await db.select({
    id: providerProfilesTable.id, displayName: providerProfilesTable.displayName, servesAllAruba: providerProfilesTable.servesAllAruba,
    isPaused: providerProfilesTable.isPaused, status: providerProfilesTable.status,
  }).from(directClientOrgProvidersTable)
    .innerJoin(providerProfilesTable, eq(providerProfilesTable.id, directClientOrgProvidersTable.providerId))
    .where(and(eq(directClientOrgProvidersTable.clientOrgId, orgId), eq(directClientOrgProvidersTable.enabled, true), eq(providerProfilesTable.hasDirectApproved, true)))
    .orderBy(asc(providerProfilesTable.displayName));
  const ids = providers.map((p) => p.id);
  const areas = ids.length ? await db.select().from(providerAreasTable).where(inArray(providerAreasTable.providerId, ids)) : [];
  // Trades: the Hasi Direct job types each provider took for this organization (provider trade
  // settings come with package 5).
  const jobs = ids.length
    ? await db.select({ providerId: directAssignmentsTable.assignedProviderId, cat: directAssignmentsTable.directCategoryId, approvedAt: directAssignmentsTable.adminApprovedAt })
        .from(directAssignmentsTable)
        .where(and(eq(directAssignmentsTable.clientOrgId, orgId), inArray(directAssignmentsTable.assignedProviderId, ids), inArray(directAssignmentsTable.status, DONE)))
    : [];
  const since = Date.now() - 90 * 86_400_000;
  const fromCode = <T extends readonly string[]>(list: T, prefix: string, id: string | null) => {
    const m = id ? new RegExp(`^${prefix}-(\\d{3})$`).exec(id) : null;
    return m ? list[Number(m[1]) - 1] ?? null : null;
  };
  res.json({
    providers: providers.map((p) => {
      const mine = jobs.filter((j) => j.providerId === p.id);
      const areaCodes = new Set(areas.filter((a) => a.providerId === p.id).map((a) => fromCode(AREAS, "area", a.areaId)).filter((x): x is typeof AREAS[number] => Boolean(x)));
      if (p.servesAllAruba) areaCodes.add("anywhere");
      return {
        providerId: p.id,
        displayName: masked(p.displayName),
        trades: [...new Set(mine.map((j) => fromCode(TRADES, "dcat", j.cat)).filter(Boolean))],
        areas: [...areaCodes],
        available: p.status === "active" && !p.isPaused,
        reliability: { jobs90d: mine.filter((j) => j.approvedAt && j.approvedAt.getTime() >= since).length },
      };
    }),
  });
});

export default router;
