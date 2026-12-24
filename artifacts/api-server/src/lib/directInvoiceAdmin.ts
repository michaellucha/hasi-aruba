/**
 * Hasi Direct invoices built and issued on a provider's behalf: the admin "Create invoice" (draft) and
 * "Finalize" actions (routes/admin-direct.ts), moved here unchanged so the hands-off monthly run
 * (lib/orgHandsOffInvoicing.ts) issues invoices exactly the way a Hasi admin does: same job selection,
 * amounts, numbering, provider-detail snapshot, PDFs and records. The routes call these functions and
 * answer with what they return.
 *
 * Nothing here changes an amount, a fee, an invoice rule or a settlement.
 */
import { randomBytes } from "crypto";
import sharp from "sharp";
import { and, eq, gte, inArray, isNull, lte, ne, notInArray, sql } from "drizzle-orm";
import {
  db, directAssignmentsTable, directCategoriesTable, directClientOrganizationsTable, directEligibleJobsTable,
  directInvoiceJobsTable, directInvoiceProofTokensTable, directInvoicesTable, directJobReceiptsTable, directProofTokensTable,
  providerInvoiceTemplatesTable, providerProfilesTable, serviceCategoriesTable,
} from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";
import { generateInvoicePdf, generateWorkReportPdf } from "./directInvoicePdf";
import {
  ADMIN_INVOICE_FINALIZATION_MAX_DURATION_MS,
  isAdminInvoiceFinalizationStale,
  REGENERATION_IMAGE_MAX_PIXELS,
  REGENERATION_MEDIA_TIMEOUT_MS,
  REGENERATION_SOURCE_IMAGE_MAX_BYTES,
  REGENERATION_UPLOAD_TIMEOUT_MS,
  getActiveProofPageUrl,
  mapWithRegenerationConcurrency,
  withRegenerationTimeout,
} from "./directInvoiceRegeneration";
import { allocateDirectInvoiceNumber, issuedDetailsSnapshot } from "./directInvoiceIssue";
import {
  DIRECT_INVOICE_OPEN_STATUSES,
  DIRECT_INVOICE_TERMINAL_STATUSES,
  calculateDirectInvoiceJobFinancials,
  isValidDirectInvoiceDateRange,
  sumDirectInvoiceFinancials,
  invoiceWorkLines,
} from "./directInvoiceReconciliation";
import { generateId } from "./tokens";
import { logAudit } from "./audit";
import { logger } from "./logger";

const adminObjectStorage = new ObjectStorageService();

/** What a route answers: the HTTP status and JSON body the admin route sent before the move. */
export type AdminInvoiceResponse = { status: number; body: Record<string, unknown> };

/** Jobs whose work-report media are prepared in parallel during an admin (or hands-off run) finalization. */
export const ADMIN_FINALIZE_MEDIA_CONCURRENCY = 3;
const respond = (status: number, body: Record<string, unknown>): AdminInvoiceResponse => ({ status, body });

// ── Proof token helpers (mirrored from provider-direct) ───────────────────────
export async function adminEnsureProofToken(assignmentId: string): Promise<string> {
  const [existing] = await db
    .select({ token: directProofTokensTable.token })
    .from(directProofTokensTable)
    .where(and(
      eq(directProofTokensTable.assignmentId, assignmentId),
      isNull(directProofTokensTable.revokedAt),
    ))
    .limit(1);
  if (existing) return existing.token;
  const newToken = randomBytes(32).toString("hex");
  const newId = randomBytes(8).toString("hex");
  await db.execute(sql`
    INSERT INTO direct_proof_tokens (id, assignment_id, token, created_at)
    VALUES (${newId}, ${assignmentId}, ${newToken}, NOW())
    ON CONFLICT (assignment_id) DO UPDATE
    SET id = ${newId}, token = ${newToken}, revoked_at = NULL, revoked_by = NULL, created_at = NOW()
  `);
  return newToken;
}

/**
 * Regeneration may re-render a document, but must never create or reactivate
 * public proof access. Finalization uses the ensure helper above; regeneration
 * only uses this read-only lookup.
 */
export async function adminGetActiveProofToken(assignmentId: string): Promise<string | null> {
  const [existing] = await db
    .select({ token: directProofTokensTable.token })
    .from(directProofTokensTable)
    .where(and(
      eq(directProofTokensTable.assignmentId, assignmentId),
      isNull(directProofTokensTable.revokedAt),
    ))
    .limit(1);
  return existing?.token ?? null;
}

export async function adminEnsureInvoiceProofToken(invoiceId: string): Promise<string | null> {
  const invoiceAssignments = await db
    .select({ luchaPropertyId: directAssignmentsTable.luchaPropertyId })
    .from(directInvoiceJobsTable)
    .innerJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId));
  const luchaCount = invoiceAssignments.filter(row => row.luchaPropertyId).length;
  if (luchaCount > 0 && luchaCount < invoiceAssignments.length) {
    await db.update(directInvoiceProofTokensTable)
      .set({ revokedAt: new Date(), revokedBy: "system:mixed_lucha_invoice" })
      .where(and(
        eq(directInvoiceProofTokensTable.invoiceId, invoiceId),
        isNull(directInvoiceProofTokensTable.revokedAt),
      ));
    return null;
  }
  const [existing] = await db
    .select({ token: directInvoiceProofTokensTable.token })
    .from(directInvoiceProofTokensTable)
    .where(eq(directInvoiceProofTokensTable.invoiceId, invoiceId))
    .limit(1);
  if (existing) return existing.token;

  const token = randomBytes(32).toString("hex");
  const id = randomBytes(8).toString("hex");
  await db.execute(sql`
    INSERT INTO direct_invoice_proof_tokens (id, invoice_id, token, created_at)
    VALUES (${id}, ${invoiceId}, ${token}, NOW())
    ON CONFLICT (invoice_id) DO NOTHING
  `);
  const [stored] = await db
    .select({ token: directInvoiceProofTokensTable.token })
    .from(directInvoiceProofTokensTable)
    .where(eq(directInvoiceProofTokensTable.invoiceId, invoiceId))
    .limit(1);
  if (!stored) throw new Error("Unable to create invoice proof token");
  return stored.token;
}

export async function adminGetActiveInvoiceProofToken(invoiceId: string): Promise<string | null> {
  const [existing] = await db
    .select({ token: directInvoiceProofTokensTable.token })
    .from(directInvoiceProofTokensTable)
    .where(and(
      eq(directInvoiceProofTokensTable.invoiceId, invoiceId),
      isNull(directInvoiceProofTokensTable.revokedAt),
    ))
    .limit(1);
  return existing?.token ?? null;
}

export function adminCountVideosInJson(jsonStr: string | null | undefined): number {
  const parsed: unknown[] = (() => { try { return JSON.parse(jsonStr ?? "[]"); } catch { return []; } })();
  return parsed.filter(entry =>
    entry && typeof entry === "object" && (entry as Record<string, unknown>).mediaType === "video"
  ).length;
}

// ─── Create a draft invoice (admin "Create invoice") ─────────────────────────

export interface CreateDirectInvoiceDraftInput {
  providerId?: any; clientOrgId?: any; fromDate?: any; toDate?: any; invoiceDate?: any; billingPeriod?: any;
  language?: any; replaceInvoiceId?: any;
  /** Who is recorded in the audit log (the admin's email, or the hands-off run's system actor). */
  actor: string;
  actorRole?: string;
  /**
   * Hands-off run only: limit the draft to these eligible jobs (the run leaves out jobs whose charge is
   * questioned or whose case is cancelled). Every other rule below still applies. The admin route never
   * passes it.
   */
  onlyEligibleJobIds?: string[];
  /**
   * Hands-off run only (never passed by the admin route): checked inside the transaction that writes the
   * draft, with the jobs' assignment ids. A reason (string) refuses the draft: 409 { code: "recheck" }.
   */
  recheck?: (tx: DraftTx, assignmentIds: string[]) => Promise<string | null>;
}

export type DraftTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * POST /api/admin/direct/invoices, moved unchanged: an admin creates a draft invoice on behalf of a
 * provider. Accepts: providerId, clientOrgId, and optional fromDate, toDate (YYYY-MM-DD, used only as
 * billing period label), invoiceDate, billingPeriod, language.
 * All uninvoiced eligible jobs for the provider + org are included regardless of date.
 */
export async function createDirectInvoiceDraft(input: CreateDirectInvoiceDraftInput): Promise<AdminInvoiceResponse> {
  const { providerId, clientOrgId, fromDate, toDate, invoiceDate, billingPeriod, language, replaceInvoiceId } = input;

  if (!providerId) return respond(400, { error: "providerId is required" });
  if (!clientOrgId) return respond(400, { error: "clientOrgId is required" });

  const resolvedInvoiceType: string = "general_maintenance";
  if ((fromDate != null || toDate != null)
    && !isValidDirectInvoiceDateRange(fromDate, toDate)) {
    return respond(400, { error: "fromDate and toDate must be valid YYYY-MM-DD values with fromDate on or before toDate" });
  }

  // Verify provider exists and has Direct approval
  const [provider] = await db.select({ id: providerProfilesTable.id, hasDirectApproved: providerProfilesTable.hasDirectApproved })
    .from(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).limit(1);
  if (!provider) return respond(404, { error: "Provider not found" });
  if (!provider.hasDirectApproved) return respond(400, { error: "Provider does not have Hasi Direct access" });

  // Replace the invoices this new draft supersedes. Only invoices that never became a
  // document are absorbed automatically — a finalized, downloaded or sent invoice is one
  // the client already has, and cancelling it as a side effect would delete its job links
  // and return already-billed work to the unbilled pool. To rebuild one of those, pass its
  // id as replaceInvoiceId. Drafts are deleted entirely; an explicitly replaced invoice is
  // cancelled, preserving its PDF and audit history.
  const UNISSUED_STATUSES = ["draft", "finalizing"];
  const openInvoiceRows = await db
    .select({ id: directInvoicesTable.id, status: directInvoicesTable.status })
    .from(directInvoicesTable)
    .where(and(
      eq(directInvoicesTable.providerId, providerId),
      eq(directInvoicesTable.clientOrgId, clientOrgId),
      inArray(directInvoicesTable.status, [...DIRECT_INVOICE_OPEN_STATUSES]),
    ));
  const openInvoices = openInvoiceRows.filter(invoice =>
    UNISSUED_STATUSES.includes(invoice.status)
    || (replaceInvoiceId && invoice.id === String(replaceInvoiceId)));

  // Hands-off run: never absorb (delete) a draft it did not make — an admin's draft is left alone and the
  // run skips the provider (lib/orgHandsOffInvoicing removes its own stopped drafts before calling).
  if (input.onlyEligibleJobIds && openInvoices.length > 0) {
    return respond(409, { code: "open_draft", error: "An unissued invoice of this provider for this organization is open." });
  }

  if (openInvoices.length > 0) {
    const draftIds = openInvoices.filter(i => i.status === "draft").map(i => i.id);
    const nonDraftOpenIds = openInvoices.filter(i => i.status !== "draft").map(i => i.id);

    await db.transaction(async tx => {
      const allCancelledIds = [...draftIds, ...nonDraftOpenIds];

      // Collect eligible-job IDs being freed BEFORE deleting junction rows
      const freedEjRows = await tx
        .select({ ejId: directInvoiceJobsTable.eligibleJobId })
        .from(directInvoiceJobsTable)
        .where(inArray(directInvoiceJobsTable.invoiceId, allCancelledIds));
      const freedEjIds = freedEjRows.map(r => r.ejId);

      // Delete draft invoices entirely (no PDF to preserve)
      if (draftIds.length > 0) {
        await tx.delete(directInvoiceJobsTable).where(inArray(directInvoiceJobsTable.invoiceId, draftIds));
        await tx.delete(directInvoicesTable).where(inArray(directInvoicesTable.id, draftIds));
      }
      // Cancel non-draft open invoices: free their jobs but preserve the invoice row + PDF
      if (nonDraftOpenIds.length > 0) {
        await tx.delete(directInvoiceJobsTable).where(inArray(directInvoiceJobsTable.invoiceId, nonDraftOpenIds));
        await tx.update(directInvoicesTable)
          .set({ status: "cancelled" })
          .where(inArray(directInvoicesTable.id, nonDraftOpenIds));
      }

      // Clear invoiced_at on freed eligible-jobs so they re-enter the eligible pool,
      // and reset assignment status from "invoiced" back to "admin_approved".
      if (freedEjIds.length > 0) {
        await tx.update(directEligibleJobsTable)
          .set({ invoicedAt: null })
          .where(inArray(directEligibleJobsTable.id, freedEjIds));

        const freedAssignmentRows = await tx
          .select({ assignmentId: directEligibleJobsTable.assignmentId })
          .from(directEligibleJobsTable)
          .where(inArray(directEligibleJobsTable.id, freedEjIds));
        const freedAssignmentIds = freedAssignmentRows.map(r => r.assignmentId);

        if (freedAssignmentIds.length > 0) {
          await tx.update(directAssignmentsTable)
            .set({ status: "admin_approved" })
            .where(and(
              inArray(directAssignmentsTable.id, freedAssignmentIds),
              eq(directAssignmentsTable.status, "invoiced"),
            ));
        }
      }
    });

    // Audit each cancelled non-draft invoice
    for (const inv of openInvoices.filter(i => i.status !== "draft")) {
      await logAudit({ actor: input.actor, actorRole: input.actorRole ?? "admin", action: "cancel_direct_invoice", entityType: "direct_invoice", entityId: inv.id, description: `Invoice consolidated into new draft for provider ${providerId}, org ${clientOrgId}` });
    }
  }

  // Find job IDs already claimed by any OPEN (unpaid) invoice so we can exclude them.
  const OPEN_INVOICE_STATUSES_ADMIN = [...DIRECT_INVOICE_OPEN_STATUSES];
  const ownedRows = await db
    .select({ eligibleJobId: directInvoiceJobsTable.eligibleJobId })
    .from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
    .where(inArray(directInvoicesTable.status, OPEN_INVOICE_STATUSES_ADMIN));
  const ownedIds = ownedRows.map(r => r.eligibleJobId);

  // Paid/corrected invoices are terminal. Their job links must remain attached to
  // the paid invoice so the payment history stays auditable, and those jobs must
  // never be included in a later draft.
  const PAID_INVOICE_STATUSES_ADMIN = [...DIRECT_INVOICE_TERMINAL_STATUSES];
  const paidInvoiceJobRows = await db
    .select({
      eligibleJobId: directInvoiceJobsTable.eligibleJobId,
      completionDate: directAssignmentsTable.completionDate,
    })
    .from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
    .innerJoin(directEligibleJobsTable, eq(directInvoiceJobsTable.eligibleJobId, directEligibleJobsTable.id))
    .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
    .where(and(
      eq(directInvoicesTable.providerId, providerId),
      eq(directInvoicesTable.clientOrgId, clientOrgId),
      inArray(directInvoicesTable.status, PAID_INVOICE_STATUSES_ADMIN),
    ));

  // Older invoices created before the paid-job safeguard may no longer have
  // their junction rows. The eligible job still points to its last finalized
  // invoice, so use that pointer as a legacy payment-history source as well.
  const legacyPaidPointerRows = await db
    .select({
      eligibleJobId: directEligibleJobsTable.id,
      completionDate: directAssignmentsTable.completionDate,
    })
    .from(directEligibleJobsTable)
    .innerJoin(directInvoicesTable, eq(directEligibleJobsTable.invoiceId, directInvoicesTable.id))
    .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
    .where(and(
      eq(directEligibleJobsTable.providerId, providerId),
      eq(directEligibleJobsTable.clientOrgId, clientOrgId),
      inArray(directInvoicesTable.status, PAID_INVOICE_STATUSES_ADMIN),
    ));

  const paidRows = Array.from(
    new Map(
      [...paidInvoiceJobRows, ...legacyPaidPointerRows].map(row => [row.eligibleJobId, row]),
    ).values(),
  );
  const paidJobIds = paidRows.map(r => r.eligibleJobId);
  const skippedPaidJobCount = paidRows.filter(r =>
    !fromDate || !toDate ||
    (!!r.completionDate && r.completionDate >= fromDate && r.completionDate <= toDate)
  ).length;

  // Build eligible-job conditions. When a range is supplied, completion dates are
  // inclusive. With no range, the legacy all-period admin action remains available.
  // We do not filter isNull(invoicedAt): open-invoice ownership and paid-history
  // ownership are the authoritative safeguards against double billing.
  const conditions: ReturnType<typeof eq>[] = [
    eq(directEligibleJobsTable.providerId, providerId) as any,
    eq(directEligibleJobsTable.clientOrgId, clientOrgId) as any,
    ...(ownedIds.length > 0 ? [notInArray(directEligibleJobsTable.id, ownedIds) as any] : []),
    ...(paidJobIds.length > 0 ? [notInArray(directEligibleJobsTable.id, paidJobIds) as any] : []),
  ];
  if (input.onlyEligibleJobIds) {
    // Hands-off run: only the jobs it chose (never passed by the admin route).
    if (input.onlyEligibleJobIds.length === 0) return respond(400, { error: "No uninvoiced jobs found for this provider and organisation." });
    conditions.push(inArray(directEligibleJobsTable.id, input.onlyEligibleJobIds) as any);
  }
  if (fromDate && toDate) {
    // Filter by the assignment's completion date (the service date shown on the invoice),
    // not the eligibleAt approval timestamp. eligibleAt is a UTC timestamp set when admin
    // approves completion — in Aruba (UTC-4) this can roll into the next UTC day for
    // evening approvals, causing jobs to appear in the wrong date bucket.
    // completionDate is stored as "YYYY-MM-DD" so string comparison is correct and timezone-safe.
    conditions.push(gte(directAssignmentsTable.completionDate, fromDate as string) as any);
    conditions.push(lte(directAssignmentsTable.completionDate, toDate as string) as any);
  }

  const jobs = await db
    .select({
      eligibleJob: directEligibleJobsTable,
      categoryId: directAssignmentsTable.categoryId,
      completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
      completionWorkLinesJson: directAssignmentsTable.completionWorkLinesJson,
    })
    .from(directEligibleJobsTable)
    .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
    .where(and(...conditions));

  if (jobs.length === 0) {
    return respond(400, {
      error: skippedPaidJobCount > 0
        ? `No unpaid jobs found. ${skippedPaidJobCount} job${skippedPaidJobCount === 1 ? "" : "s"} already paid and excluded.`
        : "No uninvoiced jobs found for this provider and organisation.",
    });
  }

  const [template] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, providerId)).limit(1);
  const currency = template?.defaultCurrency ?? "AWG";

  const assignmentIdsForTotals = jobs.map(r => r.eligibleJob.assignmentId);
  const receiptRowsForTotals = assignmentIdsForTotals.length > 0
    ? await db.select({
        assignmentId: directJobReceiptsTable.assignmentId,
        amountLocal: directJobReceiptsTable.amountLocal,
        supplier: directJobReceiptsTable.supplier,
        description: directJobReceiptsTable.description,
      })
      .from(directJobReceiptsTable)
      .where(inArray(directJobReceiptsTable.assignmentId, assignmentIdsForTotals))
    : [];
  const receiptsByAssignmentForTotals = new Map<string, typeof receiptRowsForTotals>();
  for (const receipt of receiptRowsForTotals) {
    const rows = receiptsByAssignmentForTotals.get(receipt.assignmentId) ?? [];
    rows.push(receipt);
    receiptsByAssignmentForTotals.set(receipt.assignmentId, rows);
  }
  const jobFinancials = jobs.map(job => calculateDirectInvoiceJobFinancials({
    approvedAmount: job.eligibleJob.approvedAmount,
    completionBreakdownJson: job.completionBreakdownJson,
    receipts: receiptsByAssignmentForTotals.get(job.eligibleJob.assignmentId),
  }));
  const financialTotals = sumDirectInvoiceFinancials(jobFinancials);
  const subtotal = financialTotals.totalAmount;
  const taxAmount = 0;
  const totalAmount = subtotal + taxAmount;
  const eligibleIds = jobs.map(r => r.eligibleJob.id);
  const resolvedBillingPeriod = billingPeriod ?? (fromDate ? (fromDate as string).slice(0, 7) : null);

  class RecheckRefused extends Error {}
  let invoice: typeof directInvoicesTable.$inferSelect;
  try {
    const invoiceId = generateId();
    const result = await db.transaction(async (tx) => {
      if (input.recheck) {
        const why = await input.recheck(tx, jobs.map(r => r.eligibleJob.assignmentId));
        if (why) throw new RecheckRefused(why);
      }
      const [inv] = await tx.insert(directInvoicesTable).values({
        id: invoiceId,
        providerId,
        clientOrgId,
        billingPeriod: resolvedBillingPeriod ?? null,
         periodStartDate: fromDate ?? null,
         periodEndDate: toDate ?? null,
        invoiceDate: invoiceDate ?? null,
        status: "draft",
        language: language ?? "en",
        subtotal,
        taxAmount,
        totalAmount,
        currency,
        invoiceType: resolvedInvoiceType,
      }).returning();
      await tx.insert(directInvoiceJobsTable).values(
        jobs.map(r => ({
          id: generateId(),
          invoiceId,
          eligibleJobId: r.eligibleJob.id,
          assignmentId: r.eligibleJob.assignmentId,
          approvedAmount: r.eligibleJob.approvedAmount,
        }))
      );
      return inv;
    });
    invoice = result;
  } catch (err: any) {
    if (err instanceof RecheckRefused) return respond(409, { code: "recheck", error: err.message });
    const pgCode = err?.code ?? err?.cause?.code ?? err?.cause?.cause?.code;
    const pgConstraint = err?.constraint ?? err?.cause?.constraint ?? (err?.message ?? "");
    if (pgCode === "23505" && String(pgConstraint).includes("eligible_job_id")) {
      return respond(409, { error: "One or more jobs are already included in another invoice" });
    }
    throw err;
  }

  await logAudit({ actor: input.actor, actorRole: input.actorRole ?? "admin", action: "create_direct_invoice", entityType: "direct_invoice", entityId: invoice.id, description: `${input.actorRole === "system" ? "Hasi (hands-off run)" : "Admin"} created draft invoice for provider ${providerId}, org ${clientOrgId}, period ${resolvedBillingPeriod ?? fromDate}–${toDate}` });
  return respond(201, {
    ...invoice,
    skippedPaidJobCount,
    reconciliation: {
      approvedAmount: financialTotals.approvedAmount,
      labourAmount: financialTotals.labourAmount,
      materialsAmount: financialTotals.materialsAmount,
      receiptsAmount: financialTotals.receiptsAmount,
      totalAmount: financialTotals.totalAmount,
    },
  });
}

// Helper: load job snapshot for an invoice (mirrors provider-side getInvoiceJobs)
export async function getAdminInvoiceJobs(invoiceId: string) {
  return db.select({
    job: directInvoiceJobsTable,
    assignmentNumber: directAssignmentsTable.assignmentNumber,
    propertyName: directAssignmentsTable.propertyName,
    completionDate: directAssignmentsTable.completionDate,
    completionDescription: directAssignmentsTable.completionDescription,
    completionImagesJson: directAssignmentsTable.completionImagesJson,
    completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
    completionWorkLinesJson: directAssignmentsTable.completionWorkLinesJson,
    completionReceiptUrl: directAssignmentsTable.completionReceiptUrl,
    mediaJson: directAssignmentsTable.mediaJson,
    progressNotesJson: directAssignmentsTable.progressNotesJson,
    categoryName: sql<string | null>`coalesce(${directCategoriesTable.name}, ${serviceCategoriesTable.name})`,
  })
    .from(directInvoiceJobsTable)
    .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
    .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId))
    .orderBy(directInvoiceJobsTable.createdAt);
}

function parseFinalizationPdfStorageKeys(raw: string | null): string[] {
  try {
    const parsed = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string" && value.startsWith("/objects/"))
      : [];
  } catch {
    return [];
  }
}

export async function deleteTrackedAdminFinalizationPdfs(
  invoiceId: string,
  rawKeys: string | null,
): Promise<void> {
  const keys = parseFinalizationPdfStorageKeys(rawKeys);
  await Promise.all(keys.map(async (key) => {
    try {
      const file = await adminObjectStorage.getObjectEntityFile(key);
      await file.delete();
    } catch (err) {
      logger.warn({ err, invoiceId, key }, "Could not clean up pending admin Direct invoice PDF");
    }
  }));
}

export async function recoverStaleAdminInvoiceFinalization(
  invoice: typeof directInvoicesTable.$inferSelect,
): Promise<typeof directInvoicesTable.$inferSelect> {
  if (
    invoice.status !== "finalizing"
    // Provider-originated finalizations use the legacy lifecycle. They are not
    // owned by this admin worker and must never be recovered from this route.
    || !invoice.finalizationAttemptId
    || !isAdminInvoiceFinalizationStale(invoice.finalizationStartedAt)
  ) {
    return invoice;
  }

  const [recovered] = await db.update(directInvoicesTable)
    .set({
      status: "draft",
      finalizationError: "The previous finalization was interrupted before the PDFs were completed. You can retry safely.",
    })
    .where(and(
      eq(directInvoicesTable.id, invoice.id),
      eq(directInvoicesTable.status, "finalizing"),
      invoice.finalizationAttemptId
        ? eq(directInvoicesTable.finalizationAttemptId, invoice.finalizationAttemptId)
        : isNull(directInvoicesTable.finalizationAttemptId),
    ))
    .returning();

  if (recovered) {
    await deleteTrackedAdminFinalizationPdfs(invoice.id, recovered.finalizationPdfStorageKeysJson);
    const [cleared] = await db.update(directInvoicesTable)
      .set({
        finalizationAttemptId: null,
        finalizationPdfStorageKeysJson: null,
      })
      .where(and(
        eq(directInvoicesTable.id, invoice.id),
        eq(directInvoicesTable.status, "draft"),
        invoice.finalizationAttemptId
          ? eq(directInvoicesTable.finalizationAttemptId, invoice.finalizationAttemptId)
          : isNull(directInvoicesTable.finalizationAttemptId),
      ))
      .returning();
    logger.warn({ invoiceId: invoice.id }, "Recovered stale admin Direct invoice finalization");
    return cleared ?? recovered;
  }
  return invoice;
}

// ─── Finalize (admin "Finalize") ─────────────────────────────────────────────

type FinalizeLog = { error: (obj: object, msg?: string) => void; info: (obj: object, msg?: string) => void };
export type FinalizeOutcome =
  | { ok: true; invoice: typeof directInvoicesTable.$inferSelect }
  | { ok: false; message: string };
export type FinalizeStart =
  | { kind: "respond"; status: number; body: Record<string, unknown> }
  | { kind: "started"; status: 202; body: Record<string, unknown>; finish: () => Promise<FinalizeOutcome> };

/**
 * POST /api/admin/direct/invoices/:id/finalize, moved unchanged: finalize a draft invoice on behalf of
 * the provider. The checks and the lock run first (`respond`: the route answers and stops); `started`:
 * the route answers 202 and then awaits `finish()` (number, PDFs, upload, commit), as before.
 */
export async function beginDirectInvoiceFinalization(
  invoiceId: string,
  opts: { actor: string; actorRole?: string; log?: FinalizeLog },
): Promise<FinalizeStart> {
  const log: FinalizeLog = opts.log ?? logger;
  const respond = (status: number, body: Record<string, unknown>): FinalizeStart => ({ kind: "respond", status, body });
  let [inv] = await db.select().from(directInvoicesTable)
    .where(eq(directInvoicesTable.id, invoiceId)).limit(1);
  if (!inv) return respond(404, { error: "Invoice not found" });
  inv = await recoverStaleAdminInvoiceFinalization(inv);
  if (inv.status === "finalizing") {
    return respond(202, { id: inv.id, status: inv.status, alreadyInProgress: true });
  }
  if (inv.status !== "draft") {
    return respond(400, { error: `Cannot finalize an invoice with status '${inv.status}'` });
  }

  const [template] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, inv.providerId)).limit(1);
  // Same requirements as the provider's own finalize: an invoice needs the provider's legal id and bank.
  if (!template || (!template.kvkNumber && !template.persoonsnummer)) {
    return respond(422, { error: "The provider's invoice details are incomplete: add a KVK number or Persoonsnummer before finalizing." });
  }
  if (!template.bankAccountNumber || !template.accountHolderName) {
    return respond(422, { error: "The provider's invoice details are missing bank account details." });
  }

  const [org] = await db.select().from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, inv.clientOrgId)).limit(1);
  if (!org) return respond(422, { error: "Client organization not found" });

  const [profile] = await db.select({
    displayName: providerProfilesTable.displayName,
    companyName: providerProfilesTable.companyName,
    legalFirstName: providerProfilesTable.legalFirstName,
    legalLastName: providerProfilesTable.legalLastName,
  }).from(providerProfilesTable).where(eq(providerProfilesTable.id, inv.providerId)).limit(1);

  const finalizationStartedAt = new Date();
  const finalizationAttemptId = generateId();
  const finalizationDeadline = finalizationStartedAt.getTime() + ADMIN_INVOICE_FINALIZATION_MAX_DURATION_MS;
  const remainingFinalizationTime = (operationName: string): number => {
    const remaining = finalizationDeadline - Date.now();
    if (remaining <= 0) throw new Error(`${operationName} timed out`);
    return remaining;
  };

  // ── Lock draft→finalizing and snapshot jobs ────────────────────────────────
  let jobSnapshot: Awaited<ReturnType<typeof getAdminInvoiceJobs>>;
  try {
    jobSnapshot = await db.transaction(async tx => {
      const [locked] = await tx.update(directInvoicesTable)
        .set({
          status: "finalizing",
          finalizationStartedAt,
          finalizationAttemptId,
          finalizationPdfStorageKeysJson: null,
          finalizationError: null,
        })
        .where(and(eq(directInvoicesTable.id, inv.id), eq(directInvoicesTable.status, "draft")))
        .returning({ id: directInvoicesTable.id });
      if (!locked) throw Object.assign(new Error("LOCK_FAILED"), { code: "LOCK_FAILED" });
      const snapshot = await getAdminInvoiceJobs(inv.id);
      const assignmentIds = snapshot.map(row => row.job.assignmentId).filter(Boolean) as string[];
      if (assignmentIds.length > 0) {
        await tx.select({ id: directJobReceiptsTable.id })
          .from(directJobReceiptsTable)
          .where(inArray(directJobReceiptsTable.assignmentId, assignmentIds))
          .for("update");
      }
      return snapshot;
    });
  } catch (err: any) {
    if (err?.code === "LOCK_FAILED") {
      return respond(409, { error: "Invoice is no longer in draft state. Refresh and try again." });
    } else {
      log.error({ err, invoiceId: inv.id }, "Admin Direct invoice finalization lock failed");
      return respond(500, { error: "Failed to begin finalization. Please try again." });
    }
  }

  if (jobSnapshot.length === 0) {
    await db.update(directInvoicesTable)
      .set({
        status: "draft",
        finalizationAttemptId: null,
        finalizationPdfStorageKeysJson: null,
      })
      .where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "finalizing"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      ))
      .catch(() => null);
    return respond(422, { error: "Invoice has no jobs" });
  }

  const finalizedAt = new Date();
  const invoiceDate = inv.invoiceDate ?? finalizedAt.toISOString().slice(0, 10);
  const prefix = template?.invoicePrefix ?? "INV";
  const eligibleIds = jobSnapshot.map(r => r.job.eligibleJobId);
  const assignmentIds = jobSnapshot.map(r => r.job.assignmentId);

  const failFinalization = async (message: string, err?: unknown): Promise<void> => {
    log.error({ err, invoiceId: inv.id }, "Admin Direct invoice finalization failed");
    const [failed] = await db.update(directInvoicesTable)
      .set({
        status: "draft",
        finalizationError: message,
      })
      .where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "finalizing"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      ))
      .returning()
      .catch((updateError) => {
        logger.error({ err: updateError, invoiceId: inv.id }, "Could not record failed admin Direct invoice finalization");
        return [];
      });
    if (!failed) return;

    await deleteTrackedAdminFinalizationPdfs(inv.id, failed.finalizationPdfStorageKeysJson);
    await db.update(directInvoicesTable)
      .set({
        finalizationAttemptId: null,
        finalizationPdfStorageKeysJson: null,
      })
      .where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "draft"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      ));
  };
  const fail = async (message: string, err?: unknown): Promise<FinalizeOutcome> => {
    await failFinalization(message, err);
    return { ok: false, message };
  };

  // PDF generation and private object-storage operations can be slow. The route answers 202
  // after the invoice is safely locked; the detail page polls this persisted
  // state until finalization succeeds or becomes retryable.
  const startedBody = {
    id: inv.id,
    status: "finalizing",
    finalizationStartedAt: finalizationStartedAt.toISOString(),
  };

  const finish = async (): Promise<FinalizeOutcome> => {
  // ── Allocate invoice number ────────────────────────────────────────────────
  let invoiceNumber: string;
  try {
    // The provider's own counter (shared with the provider's finalize), so numbers never collide.
    invoiceNumber = await db.transaction(tx => allocateDirectInvoiceNumber(tx, inv.providerId, prefix));
  } catch (err) {
    return fail("Could not allocate an invoice number. Please retry.", err);
  }

  // ── Generate PDFs ──────────────────────────────────────────────────────────
  const kvkDisplay = template?.kvkNumber
    ? `KVK: ${template.kvkNumber}`
    : template?.persoonsnummer
      ? `Persoonsnummer: ${template.persoonsnummer}`
      : undefined;
  let adminFinalizeTotalAmount = 0;
  let invoicePdfBuffer: Buffer | null = null;
  let proofPdfBuffer: Buffer | null = null;

  try {
  // Batch-fetch receipts for all jobs so their amounts appear in the materials column
  // and the invoice total. Receipts are stored in directJobReceiptsTable and were
  // previously shown only as proof attachments, not included in financial totals.
  const adminFinalizeAssignmentIds = jobSnapshot.map(r => r.job.assignmentId).filter(Boolean) as string[];
  const adminFinalizeReceiptRows = adminFinalizeAssignmentIds.length > 0
    ? await db.select({ assignmentId: directJobReceiptsTable.assignmentId, amountLocal: directJobReceiptsTable.amountLocal, supplier: directJobReceiptsTable.supplier, description: directJobReceiptsTable.description })
        .from(directJobReceiptsTable)
        .where(inArray(directJobReceiptsTable.assignmentId, adminFinalizeAssignmentIds))
    : [];
  const adminFinalizeReceiptsByAssignment = new Map<string, Array<{ label: string; amount: number }>>();
  for (const row of adminFinalizeReceiptRows) {
    if (row.assignmentId) {
      const existing = adminFinalizeReceiptsByAssignment.get(row.assignmentId) ?? [];
      const label = row.supplier?.trim() || row.description?.trim() || "Receipt";
      existing.push({ label, amount: row.amountLocal ?? 0 });
      adminFinalizeReceiptsByAssignment.set(row.assignmentId, existing);
    }
  }

  const adminFinalizeInvoiceProofToken = await adminEnsureInvoiceProofToken(inv.id);
  const adminFinalizeInvoiceProofPageUrl = adminFinalizeInvoiceProofToken
    ? `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/proof/invoice/${adminFinalizeInvoiceProofToken}`
    : undefined;
   const adminFinalizeLineItems = await Promise.all(jobSnapshot.map(async r => {
     const financials = calculateDirectInvoiceJobFinancials({
       approvedAmount: r.job.approvedAmount,
       completionBreakdownJson: r.completionBreakdownJson,
       receipts: adminFinalizeReceiptsByAssignment.get(r.job.assignmentId ?? ""),
     });
    const proofToken = await adminEnsureProofToken(r.job.assignmentId);
     const allMaterials = [...financials.breakdownMaterials, ...financials.receiptItems];
    return {
      assignmentNumber: r.assignmentNumber ?? "",
      propertyName: r.propertyName ?? "",
      serviceDate: r.completionDate ?? invoiceDate,
      serviceCategory: r.categoryName ?? undefined,
      description: r.completionDescription ?? "",
      proofPageUrl: getActiveProofPageUrl(
        process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com",
        "assignment",
        proofToken,
      ),
       labourAmount: financials.labourAmount,
       workLines: invoiceWorkLines(r.completionWorkLinesJson, financials.labourAmount),
       materialsAmount: financials.materialsAmount,
       amount: financials.totalAmount,
      materials: allMaterials.length > 0 ? allMaterials : undefined,
    };
  }));
  const adminFinalizeLabourSubtotal = adminFinalizeLineItems.reduce((s, l) => s + l.labourAmount, 0);
  const adminFinalizeMaterialsSubtotal = adminFinalizeLineItems.reduce((s, l) => s + l.materialsAmount, 0);
   adminFinalizeTotalAmount = adminFinalizeLabourSubtotal + adminFinalizeMaterialsSubtotal;

    async function adminFinalizePrepareImage(
      rawPath: string,
      operationName: string,
      flatten = false,
    ): Promise<Buffer> {
      const downloadTimeoutMs = Math.min(
        REGENERATION_MEDIA_TIMEOUT_MS,
        remainingFinalizationTime(`${operationName} download`),
      );
      const normalizedPath = adminObjectStorage.normalizeObjectEntityPath(rawPath);
      if (!normalizedPath.startsWith("/objects/")) throw new Error("Image is not stored in private object storage");
      const file = await adminObjectStorage.getObjectEntityFile(normalizedPath, false);
      const downloaded = await adminObjectStorage.downloadFileToBuffer(file, {
        maxBytes: REGENERATION_SOURCE_IMAGE_MAX_BYTES,
        timeoutMs: downloadTimeoutMs,
      });
      const image = sharp(downloaded, { limitInputPixels: REGENERATION_IMAGE_MAX_PIXELS })
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
      if (flatten) image.flatten({ background: { r: 255, g: 255, b: 255 } });
      return withRegenerationTimeout(
        image.jpeg({ quality: flatten ? 80 : 75, progressive: true }).toBuffer(),
        Math.min(
          REGENERATION_MEDIA_TIMEOUT_MS,
          remainingFinalizationTime(`${operationName} processing`),
        ),
        `${operationName} processing`,
        () => image.destroy(),
      );
    }

    async function adminFinalizeFetchPhotos(urls: string[], max = 6): Promise<{ buffer: Buffer; mimeType: string }[]> {
      const out: { buffer: Buffer; mimeType: string }[] = [];
      for (const u of urls.slice(0, max)) {
        const norm = adminObjectStorage.normalizeObjectEntityPath(u);
        if (!norm.startsWith("/objects/")) continue;
        try {
          out.push({ buffer: await adminFinalizePrepareImage(norm, "Proof photo"), mimeType: "image/jpeg" });
        } catch { /* skip */ }
      }
      return out;
    }
    function adminFinalizeExtractUrls(json: string | null | undefined): string[] {
      const parsed: unknown[] = (() => { try { return JSON.parse(json ?? "[]"); } catch { return []; } })();
      return parsed.flatMap((e): string[] => typeof e === "string" ? [e] : (e && typeof (e as Record<string, unknown>).url === "string" ? [(e as Record<string, unknown>).url as string] : []));
    }

    // Three jobs' media at a time (24 Dec 2026): one at a time, an 18-job invoice with ~84 photos ran past the
    // 10-minute finalization budget on slow storage. Each job still downloads and resizes one image at a time,
    // so at most three original images are in memory at once.
    const proofJobs = await mapWithRegenerationConcurrency(jobSnapshot, ADMIN_FINALIZE_MEDIA_CONCURRENCY, async r => {
      remainingFinalizationTime("Proof media preparation");
      const breakdownRaw = calculateDirectInvoiceJobFinancials({
        approvedAmount: r.job.approvedAmount,
        completionBreakdownJson: r.completionBreakdownJson,
      }).breakdownMaterials;
      const beforeUrls = adminFinalizeExtractUrls(r.mediaJson).filter(u => !u.includes("document"));
      const progressNotes: Array<{ imagesJson?: Array<{ url: string; mediaType?: string } | string> }> = (() => { try { return JSON.parse(r.progressNotesJson ?? "[]"); } catch { return []; } })();
      const progressUrls = progressNotes.flatMap(n => (n.imagesJson ?? []).flatMap(e => typeof e === "string" ? [e] : e.mediaType === "video" ? [] : [e.url]));
      const completionRaw: unknown[] = (() => { try { return JSON.parse(r.completionImagesJson ?? "[]"); } catch { return []; } })();
      const completionUrls = completionRaw.flatMap((e): string[] => {
        if (typeof e === "string") return [e];
        if (e && typeof (e as Record<string, unknown>).url === "string" && (e as Record<string, unknown>).mediaType !== "video") return [(e as Record<string, unknown>).url as string];
        return [];
      });

      const beforePhotoBuffers = await adminFinalizeFetchPhotos(beforeUrls, 3);
      const progressPhotoBuffers = await adminFinalizeFetchPhotos(progressUrls, 3);
      const completionPhotoBuffers = await adminFinalizeFetchPhotos(completionUrls, 3);

      let receiptPhotoBuffer: { buffer: Buffer; mimeType: string } | undefined;
      if (r.completionReceiptUrl) {
        const norm = adminObjectStorage.normalizeObjectEntityPath(r.completionReceiptUrl);
        if (norm.startsWith("/objects/")) {
          try {
            receiptPhotoBuffer = { buffer: await adminFinalizePrepareImage(norm, "Completion receipt"), mimeType: "image/jpeg" };
          } catch { /* skip */ }
        }
      }

      const dbReceipts = await db.select().from(directJobReceiptsTable)
        .where(eq(directJobReceiptsTable.assignmentId, r.job.assignmentId))
        .orderBy(directJobReceiptsTable.createdAt);
      const jobReceiptBuffers: { buffer: Buffer; mimeType: string; filename: string }[] = [];
      for (const receipt of dbReceipts.slice(0, 3)) {
        if (receipt.mimeType.startsWith("image/")) {
          const norm = adminObjectStorage.normalizeObjectEntityPath(receipt.storageKey);
          if (norm.startsWith("/objects/")) {
            try {
              jobReceiptBuffers.push({ buffer: await adminFinalizePrepareImage(norm, "Material receipt"), mimeType: "image/jpeg", filename: receipt.supplier ? `${receipt.supplier} receipt` : `Receipt ${jobReceiptBuffers.length + 1}` });
            } catch { /* skip */ }
          }
        } else {
          jobReceiptBuffers.push({ buffer: Buffer.alloc(0), mimeType: "application/pdf", filename: receipt.supplier ? `${receipt.supplier} (PDF)` : `Receipt ${jobReceiptBuffers.length + 1} (PDF)` });
        }
      }

       const videoCount = adminCountVideosInJson(r.completionImagesJson);
       const tok = await adminEnsureProofToken(r.job.assignmentId);
       const proofPageUrl = `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/proof/${tok}`;

      return {
        assignmentNumber: r.assignmentNumber ?? "",
        propertyName: r.propertyName ?? "",
        serviceDate: r.completionDate ?? invoiceDate,
        serviceCategory: r.categoryName ?? undefined,
        description: r.completionDescription ?? "",
        breakdownItems: breakdownRaw,
        beforePhotoBuffers,
        progressPhotoBuffers,
        completionPhotoBuffers,
        receiptPhotoBuffer,
        jobReceiptBuffers: jobReceiptBuffers.length > 0 ? jobReceiptBuffers : undefined,
        videoCount: videoCount > 0 ? videoCount : undefined,
        proofPageUrl,
      };
    });

    let logoBuffer: Buffer | undefined;
    const rawLogoUrl = (template as unknown as { logoUrl?: string | null })?.logoUrl;
    if (rawLogoUrl) {
      try {
        logoBuffer = await adminFinalizePrepareImage(rawLogoUrl, "Invoice logo", true);
      } catch { /* non-fatal */ }
    }

    const companyName = profile?.companyName || profile?.displayName || "Provider";
    const legalName = profile?.legalFirstName ? [profile.legalFirstName, profile.legalLastName].filter(Boolean).join(" ") : undefined;
    const proofJobsWithProvider = proofJobs.map(pj => ({ ...pj, providerCompanyName: companyName, providerLegalName: legalName }));

    proofPdfBuffer = await withRegenerationTimeout(generateWorkReportPdf({
      invoiceType: inv.invoiceType,
      providerCompanyName: companyName,
      providerLegalName: legalName,
      clientOrgName: org.name,
      invoiceNumber,
      invoiceDate,
      currency: inv.currency,
      jobs: proofJobsWithProvider,
    }), remainingFinalizationTime("Proof PDF generation"), "Proof PDF generation");
    invoicePdfBuffer = await withRegenerationTimeout(generateInvoicePdf({
        invoiceType: inv.invoiceType,
        companyName,
        contactPerson: legalName,
        kvkOrPersoonsnummer: kvkDisplay,
        businessAddress: template?.businessAddress ?? undefined,
        invoiceEmail: template?.invoiceEmail ?? undefined,
        invoicePhone: template?.invoicePhone ?? undefined,
        accountHolderName: template?.accountHolderName ?? undefined,
        bankName: template?.bankName ?? undefined,
        bankAccountNumber: template?.bankAccountNumber ?? undefined,
        paymentInstructions: template?.paymentInstructions ?? undefined,
        invoiceNotes: template?.invoiceNotes ?? undefined,
        invoiceColor: (template as unknown as { invoiceColor?: string })?.invoiceColor ?? "#1a56db",
        logoBuffer,
        invoiceNumber,
        invoiceDate,
        billingPeriod: inv.billingPeriod ?? undefined,
        currency: inv.currency,
        language: inv.language,
        clientOrgName: org.name,
        clientOrgAddress: org.billingAddress ?? undefined,
        clientFinanceEmail: org.financeEmail,
        lineItems: adminFinalizeLineItems,
         invoiceProofPageUrl: adminFinalizeInvoiceProofPageUrl,
        labourSubtotal: adminFinalizeLabourSubtotal,
        materialsSubtotal: adminFinalizeMaterialsSubtotal,
        subtotal: adminFinalizeTotalAmount,
        taxAmount: 0,
        taxDescription: undefined,
        totalAmount: adminFinalizeTotalAmount,
      }), remainingFinalizationTime("Invoice PDF generation"), "Invoice PDF generation");
  } catch (err) {
    return fail("Could not generate the invoice PDFs. Please retry.", err);
  }

  // ── Upload PDFs ────────────────────────────────────────────────────────────
  if (!invoicePdfBuffer || !proofPdfBuffer) {
    return fail("Invoice PDF generation did not complete. Please retry.");
  }
  let invoicePdfKey: string;
  let proofPdfKey: string;
  const uploadedPdfKeys: string[] = [];
  const trackUploadedPdf = async (key: string): Promise<void> => {
    uploadedPdfKeys.push(key);
    const [tracked] = await db.update(directInvoicesTable)
      .set({ finalizationPdfStorageKeysJson: JSON.stringify(uploadedPdfKeys) })
      .where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "finalizing"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      ))
      .returning({ id: directInvoicesTable.id });
    if (!tracked) {
      await deleteTrackedAdminFinalizationPdfs(inv.id, JSON.stringify([key]));
      throw Object.assign(new Error("LOCK_LOST"), { code: "LOCK_LOST" });
    }
  };
  try {
    const uuid1 = generateId();
    const uuid2 = generateId();
    invoicePdfKey = await adminObjectStorage.saveBufferAsPrivateObject(
      invoicePdfBuffer,
      `direct-invoices/${inv.id}/${uuid1}-invoice.pdf`,
      "application/pdf",
      Math.min(REGENERATION_UPLOAD_TIMEOUT_MS, remainingFinalizationTime("Invoice PDF upload")),
    );
    await trackUploadedPdf(invoicePdfKey);
    proofPdfKey = await adminObjectStorage.saveBufferAsPrivateObject(
      proofPdfBuffer,
      `direct-invoices/${inv.id}/${uuid2}-proof.pdf`,
      "application/pdf",
      Math.min(REGENERATION_UPLOAD_TIMEOUT_MS, remainingFinalizationTime("Proof PDF upload")),
    );
    await trackUploadedPdf(proofPdfKey);
  } catch (err) {
    return fail("Could not store the invoice PDFs. Please retry.", err);
  }

  // ── Commit: stamp eligible jobs, mark assignments invoiced, finalize record ─
  let finalized: typeof directInvoicesTable.$inferSelect;
  try {
    finalized = await db.transaction(async tx => {
      if (eligibleIds.length > 0) {
        await tx.execute(
          sql`SELECT id FROM direct_eligible_jobs WHERE id = ANY(ARRAY[${sql.raw(eligibleIds.map(id => `'${id.replace(/'/g, "''")}'`).join(","))}]::text[]) FOR UPDATE NOWAIT`
        );
      }
      // Reject only if a job is currently locked in a DIFFERENT open (unpaid) invoice.
      // invoiced_at IS NOT NULL is not the right guard — it blocks jobs from cancelled invoices.
      // Paid invoices do not block re-finalization of the same jobs in a new draft.
       const OPEN_INVOICE_STATUSES_ADMIN_FINALIZE = [...DIRECT_INVOICE_OPEN_STATUSES];
      const alreadyInvoiced = await tx
        .select({ ejId: directInvoiceJobsTable.eligibleJobId })
        .from(directInvoiceJobsTable)
        .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
        .where(and(
          inArray(directInvoiceJobsTable.eligibleJobId, eligibleIds),
          ne(directInvoicesTable.id, inv.id),
          inArray(directInvoicesTable.status, OPEN_INVOICE_STATUSES_ADMIN_FINALIZE),
        ));
      if (alreadyInvoiced.length > 0) throw Object.assign(new Error("ALREADY_INVOICED"), { code: "ALREADY_INVOICED" });
       const terminalHistory = await tx
         .select({ ejId: directInvoiceJobsTable.eligibleJobId })
         .from(directInvoiceJobsTable)
         .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
         .where(and(
           inArray(directInvoiceJobsTable.eligibleJobId, eligibleIds),
           ne(directInvoicesTable.id, inv.id),
           inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
         ));
       if (terminalHistory.length > 0) throw Object.assign(new Error("PAID_HISTORY"), { code: "PAID_HISTORY" });
       const terminalLegacyHistory = await tx
         .select({ ejId: directEligibleJobsTable.id })
         .from(directEligibleJobsTable)
         .innerJoin(directInvoicesTable, eq(directEligibleJobsTable.invoiceId, directInvoicesTable.id))
         .where(and(
           inArray(directEligibleJobsTable.id, eligibleIds),
           ne(directInvoicesTable.id, inv.id),
           inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
         ));
       if (terminalLegacyHistory.length > 0) throw Object.assign(new Error("PAID_HISTORY"), { code: "PAID_HISTORY" });

      await tx.update(directEligibleJobsTable)
        .set({ invoicedAt: finalizedAt, invoiceId: inv.id })
        .where(inArray(directEligibleJobsTable.id, eligibleIds));

      await tx.update(directAssignmentsTable)
        .set({ status: "invoiced" })
        .where(inArray(directAssignmentsTable.id, assignmentIds));

      if (assignmentIds.length > 0) {
        await tx.update(directJobReceiptsTable)
          .set({ invoiceId: inv.id })
          .where(inArray(directJobReceiptsTable.assignmentId, assignmentIds));
      }

      const snapshotCompanyName = profile?.companyName || profile?.displayName || null;
      const [result] = await tx.update(directInvoicesTable).set({
        invoiceNumber,
        invoiceDate,
        status: "finalized",
        finalizationError: null,
        finalizationAttemptId: null,
        finalizationPdfStorageKeysJson: null,
        finalizedAt,
        pdfStorageKey: invoicePdfKey,
        proofOfWorkPdfStorageKey: proofPdfKey,
        snapshotCompanyName,
        snapshotLegalFirstName: profile?.legalFirstName || null,
        snapshotLegalLastName: profile?.legalLastName || null,
        snapshotInvoiceDetailsJson: issuedDetailsSnapshot(template as unknown as Record<string, unknown>),
        taxAmount: 0,
        subtotal: adminFinalizeTotalAmount,
        totalAmount: adminFinalizeTotalAmount,
      }).where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "finalizing"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      )).returning();

      if (!result) throw Object.assign(new Error("LOCK_LOST"), { code: "LOCK_LOST" });
      return result;
    });
  } catch (err: any) {
    const message = err?.code === "ALREADY_INVOICED"
      ? "One or more jobs were invoiced elsewhere before this invoice could be finalized. Refresh and review the invoice."
      : err?.code === "PAID_HISTORY"
        ? "One or more jobs are already part of paid or corrected invoice history. Refresh and review the invoice."
        : err?.code === "LOCK_LOST"
          ? "The finalization state changed unexpectedly. Please retry."
          : "Could not finalize the invoice. Please retry.";
    return fail(message, err);
  }

  try {
    await logAudit({ actor: opts.actor, actorRole: opts.actorRole ?? "admin", action: "finalize_direct_invoice", entityType: "direct_invoice", entityId: inv.id, description: `${opts.actorRole === "system" ? "Hasi (hands-off run)" : "Admin"} finalized invoice ${invoiceNumber} for provider ${inv.providerId}` });
  } catch (err) {
    // The invoice and PDFs are already committed. Audit availability must not turn
    // a successful finalization into a failed browser response.
    logger.error({ err, invoiceId: inv.id }, "Admin direct invoice finalized but audit logging failed");
  }
  log.info({
    invoiceId: finalized.id,
    invoiceNumber: finalized.invoiceNumber,
  }, "Admin Direct invoice finalization completed");
  return { ok: true, invoice: finalized };
  };

  return { kind: "started", status: 202, body: startedBody, finish };
}
