/**
 * Lucha ↔ Hasi server API, money and verification (contract hasi-lucha-v1, tag Money + verification):
 *   POST   /visits/:visitId/price-confirmation   a manager with canConfirmPrice confirms the provider's price
 *   POST   /visits/:visitId/verification         property manager: confirm / request_evidence / not_fixed
 *   POST   /visits/:visitId/charge-flag          flag a questioned charge (financialStatus held)
 *   DELETE /visits/:visitId/charge-flag          clear it (?actorLuchaUserId=, a manager with the home)
 *   GET    /invoices?period=YYYY-MM · /invoices/:invoiceId
 *   POST   /invoice-lines/:lineId/dispute        (financialStatus disputed)
 *   GET    /providers                            the organization's enabled providers, no phone or email
 *
 * Mounted inside routes/org-api.ts (auth, signature, replay and Idempotency-Key already applied).
 * Nothing here changes an amount, a fee, an invoice or a settlement: a flag or a dispute is recorded,
 * shown to Lucha and sent to Hasi admins, who act in the existing admin flows.
 */
import { Router, type Request, type Response } from "express";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentMediaTable, directAssignmentsTable, directCasesTable,
  directClientOrgPropertiesTable, directClientOrgProvidersTable, directInvoiceJobsTable, directInvoicesTable,
  directJobReceiptsTable, orgInvoiceLineDisputesTable, providerAreasTable, providerProfilesTable, type DirectCase,
} from "@workspace/db";
import { isUniqueViolation, orgApiError, type OrgApiRequest } from "../lib/orgApi";
import { AREAS, TRADES, appendCaseEvent, caseView, caseVisits, checkStaffActor, currentVisit, priceToConfirmView } from "../lib/orgCases";
import { needsOrgPriceConfirmation, orgPriceConfirmation, orgPriceToConfirm, recordOrgPriceConfirmation } from "../lib/directPriceConfirm";
import { calculateDirectInvoiceJobFinancials, DIRECT_INVOICE_ORG_VISIBLE_STATUSES } from "../lib/directInvoiceReconciliation";
import { providerEnabledForOrg } from "../lib/directAccess";
import { masked } from "../lib/customerPrivacy";
import { ObjectStorageService } from "../lib/objectStorage";
import { notifyAdmin } from "../lib/notify";
import { generateId } from "../lib/tokens";
import { logger } from "../lib/logger";

type Assignment = typeof directAssignmentsTable.$inferSelect;
type Actor = { luchaUserId: string; displayName: string };

const router = Router();

const orgOf = (req: Request) => (req as OrgApiRequest).orgApi.orgId;
const bad = (res: Response, message: string, details?: unknown) => orgApiError(res, 400, "invalid", message, details);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const money = (n: number) => Math.round(n * 100) / 100;
/** How Hasi records an API actor (lib/orgCases priceToConfirmView strips the "lucha:<id> " prefix). */
const actorTag = (a: Actor) => `lucha:${a.luchaUserId} ${a.displayName}`;

function actorOf(v: unknown): Actor | null {
  const a = (v ?? {}) as { luchaUserId?: unknown; displayName?: unknown };
  if (!str(a.luchaUserId, 100) || !str(a.displayName, 80)) return null;
  return { luchaUserId: a.luchaUserId.trim(), displayName: a.displayName.trim() };
}

/** The visit (a case's assignment) of this organization, with its case; null → 404. */
async function orgVisit(req: Request): Promise<{ a: Assignment; c: DirectCase } | null> {
  const orgId = orgOf(req);
  const [a] = await db.select().from(directAssignmentsTable)
    .where(and(eq(directAssignmentsTable.id, String(req.params.visitId)), eq(directAssignmentsTable.clientOrgId, orgId))).limit(1);
  if (!a?.caseId) return null;
  const [c] = await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.id, a.caseId), eq(directCasesTable.orgId, orgId))).limit(1);
  return c ? { a, c } : null;
}

const fresh = async (caseId: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1))[0];
const APPROVED = new Set(["admin_approved", "ready_for_invoice", "invoiced"]);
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
  if (!needsOrgPriceConfirmation(a)) return orgApiError(res, 409, "conflict", "This job has an agreed price; there is nothing to confirm.");
  if (a.status !== "provider_marked_complete") return orgApiError(res, 409, "stale_state", "There is no price waiting for confirmation.");
  const amounts = await orgPriceToConfirm(a);
  if (!amounts) return orgApiError(res, 409, "stale_state", "The provider has not given a price yet.");
  if (Math.abs(amounts.total - total) >= 0.005) {
    return orgApiError(res, 409, "stale_state", "The price changed since the manager saw it. Show the new total and confirm again.", { total: money(amounts.total) });
  }
  if (!(await orgPriceConfirmation(a))) await recordOrgPriceConfirmation(a, amounts, actorTag(actor), "org_api");
  res.json(await priceToConfirmView(a));
});

// ─── POST /visits/:visitId/verification ──────────────────────────────────────
// After Hasi approved the work (case stage verifying). confirm → the case closes; request_evidence →
// Hasi admins collect it from the provider; not_fixed → a corrective visit for the same provider
// (draft, like a new case, for an admin to send). The approved visit's money is never touched.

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

  const v = await orgVisit(req);
  if (!v) return orgApiError(res, 404, "not_found", "No such visit.");
  const { a, c } = v;
  if (!(await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId, { permission: "canVerify" }))) {
    return orgApiError(res, 403, "forbidden", "This person may not verify work for this home.");
  }
  if (c.cancelledAt) return orgApiError(res, 409, "case_closed", "The case is cancelled.");
  const visits = await caseVisits(c.id);
  if (currentVisit(visits)?.id !== a.id) return orgApiError(res, 409, "stale_state", "A newer visit exists for this case; verify that one.");
  if (!APPROVED.has(a.status)) return orgApiError(res, 409, "stale_state", "Hasi has not approved this visit's work yet.");
  if (a.orgVerification === "confirmed") return orgApiError(res, 409, "stale_state", "This visit's work was already confirmed.");

  const by = actorTag(actor);
  const reason = typeof b.reason === "string" && b.reason.trim() ? masked(b.reason.trim())! : null;

  if (b.result === "confirm") {
    const done = await db.transaction(async (tx) => {
      const rows = await tx.update(directAssignmentsTable).set({ orgVerification: "confirmed", orgVerifiedAt: new Date() })
        .where(and(eq(directAssignmentsTable.id, a.id), sql`${directAssignmentsTable.orgVerification} IS DISTINCT FROM 'confirmed'`))
        .returning({ id: directAssignmentsTable.id });
      if (rows.length === 0) return false;
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId: a.id, actor: by, actorRole: "org_api", action: "org_verification:confirmed",
        description: `Property manager confirmed the work${reason ? `: ${reason}` : ""}`,
      });
      return true;
    });
    if (!done) return orgApiError(res, 409, "stale_state", "This visit's work was already confirmed.");
    await appendCaseEvent(c.id, {
      type: "verification.confirmed", data: { visitId: a.id, by: actor.displayName }, actorKind: "staff", actorId: actor.luchaUserId,
    });
    return res.json({ visitId: a.id, result: "confirm", case: await caseView(await fresh(c.id)) });
  }

  if (b.result === "request_evidence") {
    const items = (b.evidenceItems as string[]).map((i) => masked(i.trim())!);
    await db.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: a.id, actor: by, actorRole: "org_api", action: "org_verification:evidence_requested",
      description: `Property manager asked for more evidence: ${items.join("; ")}${reason ? ` (${reason})` : ""}`,
    });
    await appendCaseEvent(c.id, {
      type: "verification.evidence_requested", data: { visitId: a.id, items, ...(reason ? { reason } : {}), by: actor.displayName },
      actorKind: "staff", actorId: actor.luchaUserId,
    });
    notifyAdmin({
      eventKey: `org-api:evidence:${a.id}:${Date.now()}`,
      title: "Lucha asks for more evidence",
      body: `${a.assignmentNumber}: ${items.join("; ")}. Ask the provider and add it to the job.`,
      linkPath: `/admin/direct/assignments/${a.id}`,
    }).catch(() => {});
    return res.json({ visitId: a.id, result: "request_evidence", case: await caseView(await fresh(c.id)) });
  }

  // not_fixed: the approved visit keeps its approval, invoice line and fee; a corrective visit follows.
  const sameProvider = a.assignedProviderId && (await providerEnabledForOrg(a.assignedProviderId, orgId)) ? a.assignedProviderId : null;
  const correctiveId = generateId();
  const created = await db.transaction(async (tx) => {
    const rows = await tx.update(directAssignmentsTable).set({ orgVerification: "not_fixed", orgVerifiedAt: new Date() })
      .where(and(eq(directAssignmentsTable.id, a.id), sql`${directAssignmentsTable.orgVerification} IS DISTINCT FROM 'confirmed'`))
      .returning({ id: directAssignmentsTable.id });
    if (rows.length === 0) return null;
    const [seq] = await tx.execute(sql`
      INSERT INTO direct_assignment_sequence (id, last_number) VALUES ('singleton', 1)
      ON CONFLICT (id) DO UPDATE SET last_number = direct_assignment_sequence.last_number + 1
      RETURNING last_number`).then((r) => r.rows as { last_number: number }[]);
    const number = `HD-${String(seq.last_number).padStart(4, "0")}`;
    await tx.insert(directAssignmentsTable).values({
      id: correctiveId, assignmentNumber: number, clientOrgId: orgId, assignmentType: "direct", status: "draft",
      propertyName: a.propertyName, title: `Return visit: ${a.title}`.slice(0, 200),
      description: `${a.description}\n\nNot fixed after ${a.assignmentNumber} (Lucha): ${reason}`,
      categoryId: a.categoryId, directCategoryId: a.directCategoryId, areaId: a.areaId, priority: a.priority,
      // No agreed price: any charge for the return visit needs Lucha's price confirmation (corrective-work policy D3).
      labourPrice: null,
      mapLink: a.mapLink, locationNote: a.locationNote, luchaPropertyId: a.luchaPropertyId, mediaJson: a.mediaJson,
      assignedProviderId: sameProvider, createdBy: `Lucha Portal (${actor.displayName})`,
      caseId: c.id, visitKind: "corrective", followsAssignmentId: a.id,
    });
    const media = await tx.select().from(directAssignmentMediaTable).where(eq(directAssignmentMediaTable.assignmentId, a.id));
    if (media.length > 0) {
      await tx.insert(directAssignmentMediaTable).values(media.map((m) => ({ id: generateId(), assignmentId: correctiveId, url: m.url, mediaType: m.mediaType }))).onConflictDoNothing();
    }
    await tx.insert(directAssignmentAuditTable).values([
      { id: generateId(), assignmentId: a.id, actor: by, actorRole: "org_api", action: "org_verification:not_fixed", description: `Property manager reported not fixed: ${reason}. Corrective visit ${number}.` },
      { id: generateId(), assignmentId: correctiveId, actor: by, actorRole: "org_api", action: "create_assignment", description: `${number} created as a corrective visit after ${a.assignmentNumber} was reported not fixed (case ${c.id})` },
    ]);
    return number;
  });
  if (!created) return orgApiError(res, 409, "stale_state", "This visit's work was already confirmed.");
  await appendCaseEvent(c.id, {
    type: "verification.not_fixed", data: { visitId: a.id, reason, correctiveVisitId: correctiveId, by: actor.displayName },
    actorKind: "staff", actorId: actor.luchaUserId,
  });
  notifyAdmin({
    eventKey: `org-api:not-fixed:${a.id}:${correctiveId}`,
    title: "Lucha: not fixed",
    body: `${a.assignmentNumber} was reported not fixed: ${reason}. Corrective visit ${created} is a draft${sameProvider ? " for the same provider" : " (the provider is no longer on the list)"}; send it.`,
    linkPath: `/admin/direct/assignments/${correctiveId}`,
  }).catch(() => {});
  res.json({ visitId: a.id, result: "not_fixed", correctiveVisitId: correctiveId, case: await caseView(await fresh(c.id)) });
});

// ─── POST / DELETE /visits/:visitId/charge-flag ──────────────────────────────
// Recorded on the visit and shown as financialStatus "held". Invoice and fee logic are unchanged, so
// Hasi admins are told to hold approval/invoicing of this job until the flag is cleared.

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
    notifyAdmin({
      eventKey: `org-api:charge-flag:${a.id}:${at.getTime()}`,
      title: "Lucha questioned a charge",
      body: `${a.assignmentNumber}: ${reason}. Hold approval and invoicing of this job until Lucha clears the flag.`,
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
  if (a.chargeFlaggedAt) {
    await db.transaction(async (tx) => {
      await tx.update(directAssignmentsTable).set({ chargeFlaggedAt: null, chargeFlagReason: null }).where(eq(directAssignmentsTable.id, a.id));
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId: a.id, actor: `lucha:${staff.luchaUserId} ${staff.name}`, actorRole: "org_api", action: "org_charge_flag_cleared",
        description: "Organization cleared its question about the charge",
      });
    });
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

router.post("/invoice-lines/:lineId/dispute", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  const actor = actorOf(b.actor);
  if (!actor) return bad(res, "actor needs luchaUserId and displayName.");
  if (!str(b.reason, 1000)) return bad(res, "reason is required (at most 1000 characters).");
  const [row] = await db.select({
    lineId: directInvoiceJobsTable.id, invoiceId: directInvoicesTable.id, invoiceNumber: directInvoicesTable.invoiceNumber,
    assignmentId: directAssignmentsTable.id, number: directAssignmentsTable.assignmentNumber,
    caseId: directAssignmentsTable.caseId, luchaPropertyId: directAssignmentsTable.luchaPropertyId,
  }).from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoicesTable.id, directInvoiceJobsTable.invoiceId))
    .innerJoin(directAssignmentsTable, eq(directAssignmentsTable.id, directInvoiceJobsTable.assignmentId))
    .where(and(eq(directInvoiceJobsTable.id, String(req.params.lineId)), visibleInvoice(orgId))).limit(1);
  if (!row) return orgApiError(res, 404, "not_found", "No such invoice line.");

  // The home in scope: the case's home, else the organization's id for the job's home. A job without
  // a known home can be disputed by a property or operations manager.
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
  notifyAdmin({
    eventKey: `org-api:line-dispute:${row.assignmentId}:${id}`,
    title: "Lucha disputed an invoice line",
    body: `Invoice ${row.invoiceNumber ?? ""} · ${row.number}: ${reason}. Resolve it with a corrected invoice or a credit note.`,
    linkPath: `/admin/direct/assignments/${row.assignmentId}`,
    type: "invoice",
  }).catch(() => {});
  res.json({ lineId: row.lineId, disputed: true, disputeId: id, reason });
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
