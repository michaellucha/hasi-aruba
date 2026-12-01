/**
 * Hasi Direct — Provider routes
 * Mounted at /api/provider/direct (inside the provider router which already guards session auth)
 * Additional guard: requires hasDirectApproved = true on the provider profile.
 */
import { Router } from "express";
import { db, directAssignmentsTable, directAssignmentInvitesTable, directAssignmentAuditTable, directAssignmentMediaTable, directClientOrganizationsTable, directClientOrgProvidersTable, directClientOrgPropertiesTable, providerProfilesTable, directEligibleJobsTable, directInvoicesTable, directInvoiceJobsTable, invoiceSequenceTable, directAssignmentSequenceTable, providerInvoiceTemplatesTable, mediaUploadTokensTable, directLabourPriceRequestsTable, serviceCategoriesTable, directCategoriesTable, arubaAreasTable, directJobReceiptsTable, orgAccountsTable, directProofTokensTable, directInvoiceProofTokensTable, luchaPropertiesTable, jobConversationsTable, jobConversationParticipantsTable, directConductAcknowledgmentsTable, directOperationalSnapshotsTable, providerFeeEntriesTable } from "@workspace/db";
import { randomBytes } from "crypto";
import { eq, desc, and, isNull, inArray, sql, or, ne, gte, lt, lte, notInArray, ilike } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId } from "../lib/tokens";
import { currentDirectCategoryId } from "../lib/serviceCategories";
import { tokenFresh, tokenUsableBy } from "../lib/uploadTokens";
import { revokeJobAccessGrants } from "../lib/propertyAccess";
import { NOT_ENABLED_ERROR, providerEnabledForOrg } from "../lib/directAccess";
import { allocateDirectInvoiceNumber, issuedDetailsSnapshot, templateForIssuedInvoice } from "../lib/directInvoiceIssue";
import { notify, notifyAdmin, notifyOrgAssignmentParticipants } from "../lib/notify";
import { needsOrgPriceConfirmation, orgPriceChanged } from "../lib/directPriceConfirm";
import { handsOffOn } from "../lib/orgHandsOff";
import { postProviderReportToCase } from "../lib/orgProviderReports";
import { openJobConversation, postSystemMessage, publishJobEvent } from "../lib/chatService";
import { logger } from "../lib/logger";
import { logAudit } from "../lib/audit";
import { sendEmail, sendEmailWithAttachments, directChangesRequestedEmail, directCompletionApprovedEmail, directCompletionRejectedEmail } from "../lib/email";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { generateInvoicePdf, generateWorkReportPdf } from "../lib/directInvoicePdf";
import {
  PROVIDER_DIRECT_INVOICE_REGEN_STATUSES,
  REGENERATION_IMAGE_MAX_PIXELS,
  REGENERATION_MEDIA_TIMEOUT_MS,
  REGENERATION_SOURCE_IMAGE_MAX_BYTES,
  REGENERATION_UPLOAD_TIMEOUT_MS,
  finishInvoiceRegeneration,
  getActiveProofPageUrl,
  getStoredInvoiceFinancials,
  mapWithRegenerationConcurrency,
  startInvoiceRegeneration,
  withRegenerationTimeout,
} from "../lib/directInvoiceRegeneration";
import sharp from "sharp";
import {
  DIRECT_INVOICE_DATE_PATTERN,
  DIRECT_INVOICE_OPEN_STATUSES,
  DIRECT_INVOICE_TERMINAL_STATUSES,
  calculateDirectInvoiceJobFinancials,
  isValidDirectInvoiceDateRange,
  sumDirectInvoiceFinancials,
  invoiceWorkLines,
  validateDirectWorkLines,
} from "../lib/directInvoiceReconciliation";
import { arubaNow } from "../lib/directReminders";
import { getOperationalContexts, guestInHouseAuthorizationAction } from "../lib/hostfully";
import { organizationHasPropertyAccess, organizationSelectableProperties } from "../lib/direct-property-access";

const GUEST_CONDUCT_PROTOCOL_VERSION = "guest-in-house-v1";

const router = Router();

// All routes require provider session auth, then additionally Hasi Direct approval
router.use(requireAuth("provider"));

// ─── Hasi Direct guard ────────────────────────────────────────────────────────
router.use(async (req, res, next) => {
  const pid = (req as unknown as AuthenticatedRequest).auth?.providerId;
  if (!pid) { res.status(401).json({ error: "Unauthorized" }); return; }
  const [profile] = await db.select({ hasDirectApproved: providerProfilesTable.hasDirectApproved })
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, pid))
    .limit(1);
  if (!profile?.hasDirectApproved) {
    res.status(403).json({ error: "Hasi Direct access not granted" }); return;
  }
  next();
});

// ─── Quick-log scope: pin every call to the link's organization ──────────────
router.use((req, res, next) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  if (auth?.scope !== "direct_quick") { next(); return; }
  const requested = (req.query?.organizationId ?? (req.body as Record<string, unknown> | undefined)?.organizationId) as unknown;
  if (typeof requested === "string" && requested && requested !== auth.orgId) {
    res.status(403).json({ error: "This quick link only works for its own organization" }); return;
  }
  next();
});

// GET /api/provider/direct/quick/context — what the quick-log page needs to render
router.get("/quick/context", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  if (auth.scope !== "direct_quick" || !auth.orgId) { res.status(403).json({ error: "Quick-log session required" }); return; }
  const [[profile], [org]] = await Promise.all([
    db.select({ displayName: providerProfilesTable.displayName })
      .from(providerProfilesTable).where(eq(providerProfilesTable.id, auth.providerId ?? "")).limit(1),
    db.select({ id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name })
      .from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, auth.orgId)).limit(1),
  ]);
  if (!org) { res.status(404).json({ error: "Organization not found" }); return; }
  const [properties, categories, openJobs] = await Promise.all([
    organizationSelectableProperties(org.id),
    db.select({ id: directCategoriesTable.id, name: directCategoriesTable.name })
      .from(directCategoriesTable)
      .where(eq(directCategoriesTable.isActive, true))
      .orderBy(directCategoriesTable.name),
    // Jobs already assigned to this provider that still need a completion submitted.
    // "accepted" needs a start first; the other states can be completed directly.
    db.select({
      id: directAssignmentsTable.id,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      title: directAssignmentsTable.title,
      propertyName: directAssignmentsTable.propertyName,
      status: directAssignmentsTable.status,
      labourPrice: directAssignmentsTable.labourPrice,
      approvedLabourPrice: directAssignmentsTable.approvedLabourPrice,
      changesRequestedNotes: directAssignmentsTable.changesRequestedNotes,
    })
      .from(directAssignmentsTable)
      .where(and(
        eq(directAssignmentsTable.assignedProviderId, auth.providerId ?? ""),
        eq(directAssignmentsTable.clientOrgId, org.id),
        inArray(directAssignmentsTable.status, ["accepted", "in_progress", "changes_requested", "completion_rejected"]),
      ))
      .orderBy(desc(directAssignmentsTable.createdAt))
      .limit(20),
  ]);
  // Approved work that is waiting to be invoiced, with the Hasi fee actually
  // recorded for each job at approval — never recalculated here, so the provider
  // sees the same figures the monthly fee statement will use.
  //
  // Jobs are grouped by COMPLETION date, because that is what an invoice's date
  // range selects on. The eligible-job row's own billingPeriod is the month it was
  // approved in, which can be a later month than the work, so grouping on it would
  // put a job in a month its invoice would never pick up.
  const approvedRows = await db
    .select({
      assignmentId: directEligibleJobsTable.assignmentId,
      approvedAmount: directEligibleJobsTable.approvedAmount,
      billingPeriod: directEligibleJobsTable.billingPeriod,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      completionDate: directAssignmentsTable.completionDate,
    })
    .from(directEligibleJobsTable)
    .leftJoin(directAssignmentsTable, eq(directAssignmentsTable.id, directEligibleJobsTable.assignmentId))
    .where(and(
      eq(directEligibleJobsTable.providerId, auth.providerId ?? ""),
      eq(directEligibleJobsTable.clientOrgId, org.id),
      isNull(directEligibleJobsTable.invoicedAt),
    ));

  // Fees are read separately and summed per assignment: joining them in could
  // multiply an eligible row if a job ever carries more than one fee entry.
  const feeByAssignment = new Map<string, number>();
  if (approvedRows.length > 0) {
    const feeRows = await db
      .select({
        directAssignmentId: providerFeeEntriesTable.directAssignmentId,
        amountAwg: providerFeeEntriesTable.amountAwg,
      })
      .from(providerFeeEntriesTable)
      .where(and(
        inArray(providerFeeEntriesTable.directAssignmentId, approvedRows.map(r => r.assignmentId)),
        eq(providerFeeEntriesTable.entryType, "hasi_fee"),
      ));
    for (const fee of feeRows) {
      if (!fee.directAssignmentId) continue;
      feeByAssignment.set(fee.directAssignmentId, (feeByAssignment.get(fee.directAssignmentId) ?? 0) + (fee.amountAwg ?? 0));
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const currentPeriod = arubaNow().toISOString().slice(0, 7); // Aruba month, not the server's UTC month
  const approvedJobs = approvedRows.map(row => {
    const net = round2((row.approvedAmount ?? 0) - (feeByAssignment.get(row.assignmentId) ?? 0));
    return {
      assignmentNumber: row.assignmentNumber,
      propertyName: row.propertyName,
      completionDate: row.completionDate,
      netAmount: net,
      // The month an invoice would file this job under.
      period: row.completionDate?.slice(0, 7) ?? row.billingPeriod,
    };
  });
  approvedJobs.sort((a, b) => (b.completionDate ?? "").localeCompare(a.completionDate ?? ""));

  // Everything unbilled goes on the next invoice, so the headline is the whole
  // waiting total. The per-month split is only there to explain where it comes from.
  const totalsFor = (jobs: typeof approvedJobs) => ({
    jobCount: jobs.length,
    netTotal: round2(jobs.reduce((sum, job) => sum + job.netAmount, 0)),
  });
  const monthPeriods = [...new Set(approvedJobs.map(job => job.period))].sort().reverse();
  const months = monthPeriods.map(period => ({
    period,
    ...totalsFor(approvedJobs.filter(job => job.period === period)),
  }));

  res.json({
    provider: { displayName: profile?.displayName ?? "" },
    organization: org,
    properties,
    categories,
    openJobs,
    approved: {
      currentPeriod,
      total: totalsFor(approvedJobs),
      months,
      jobs: approvedJobs,
    },
  });
});

function providerId(req: AuthenticatedRequest): string {
  return req.auth.providerId ?? "";
}

async function providerHasOrganizationAccess(providerId: string, organizationId: string): Promise<boolean> {
  return providerEnabledForOrg(providerId, organizationId);
}

async function nextDirectAssignmentNumber(): Promise<string> {
  const [row] = await db
    .insert(directAssignmentSequenceTable)
    .values({ id: "singleton", lastNumber: 1 })
    .onConflictDoUpdate({
      target: directAssignmentSequenceTable.id,
      set: { lastNumber: sql`direct_assignment_sequence.last_number + 1` },
    })
    .returning();
  return `HD-${String(row.lastNumber).padStart(4, "0")}`;
}

// ─── Direct workspace summary ──────────────────────────────────────────────────
// Keep this count scoped to the authenticated provider's own unanswered invites.
// The assignment-status check excludes stale invites for jobs that are no longer
// available, while the provider guard above prevents cross-provider disclosure.
router.get("/summary", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const [pendingRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(directAssignmentInvitesTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentInvitesTable.assignmentId, directAssignmentsTable.id))
    .where(and(
      eq(directAssignmentInvitesTable.providerId, pid),
      eq(directAssignmentInvitesTable.status, "invited"),
      eq(directAssignmentsTable.status, "invited"),
    ));

  res.json({ pendingCount: Number(pendingRow?.count ?? 0) });
});

// ─── Provider job-creation context ────────────────────────────────────────────
// Organization access is explicitly granted by an admin. Property matching is
// performed separately so a provider never receives a complete property directory.
router.get("/creation-context", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);

  const accessibleRows = await db.select({ orgId: directClientOrgProvidersTable.clientOrgId })
    .from(directClientOrgProvidersTable)
    .where(and(
      eq(directClientOrgProvidersTable.providerId, pid),
      eq(directClientOrgProvidersTable.enabled, true),
    ));
  const accessibleOrgIds = [...new Set(accessibleRows.map((row) => row.orgId))];

  if (accessibleOrgIds.length === 0) {
    res.json({ organizations: [] });
    return;
  }

  const organizations = await db.select({
    id: directClientOrganizationsTable.id,
    name: directClientOrganizationsTable.name,
  })
    .from(directClientOrganizationsTable)
    .where(and(
      inArray(directClientOrganizationsTable.id, accessibleOrgIds),
      eq(directClientOrganizationsTable.isActive, true),
    ))
    .orderBy(directClientOrganizationsTable.name);

  res.json({ organizations });
});

// ─── Property list for provider job creation ──────────────────────────────────
// Returns every property the organization has enabled for provider selection.
// Admins control the list per organization (assign / un-assign), and Hostfully
// listings are added automatically for organizations with auto-enable switched on.
router.get("/properties", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const organizationId = typeof req.query.organizationId === "string" ? req.query.organizationId : "";
  if (!organizationId) {
    res.status(400).json({ error: "organizationId is required" });
    return;
  }
  if (!await providerHasOrganizationAccess(pid, organizationId)) {
    res.status(403).json({ error: "You do not have access to this organization" });
    return;
  }
  res.json({ properties: await organizationSelectableProperties(organizationId) });
});

// ─── Property matching for provider job creation ──────────────────────────────
// Server-side text search over the same selectable list; kept for clients that
// still use the type-ahead flow.
router.get("/properties/search", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const organizationId = typeof req.query.organizationId === "string" ? req.query.organizationId : "";
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";

  if (!organizationId) {
    res.status(400).json({ error: "organizationId is required" });
    return;
  }
  if (query.length < 2) {
    res.json({ matches: [] });
    return;
  }
  if (query.length > 120) {
    res.status(400).json({ error: "Property search is too long" });
    return;
  }

  if (!await providerHasOrganizationAccess(pid, organizationId)) {
    res.status(403).json({ error: "You do not have access to this organization" });
    return;
  }

  const pattern = `%${query}%`;
  const matches = await db.select({
    id: luchaPropertiesTable.id,
    name: luchaPropertiesTable.name,
    address: luchaPropertiesTable.address,
  })
    .from(luchaPropertiesTable)
    .innerJoin(directClientOrgPropertiesTable, eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertiesTable.id))
    .where(and(
      eq(directClientOrgPropertiesTable.clientOrgId, organizationId),
      eq(directClientOrgPropertiesTable.enabled, true),
      eq(luchaPropertiesTable.isActive, true),
      or(
        ilike(luchaPropertiesTable.name, pattern),
        ilike(luchaPropertiesTable.address, pattern),
      ),
    ))
    .orderBy(luchaPropertiesTable.name)
    .limit(6);

  res.json({ matches });
});

// Provider-created job media is issued as an authenticated, purpose-bound
// upload capability. It cannot be claimed by a different portal workflow.
router.post("/uploads/request-url", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const { name, size, contentType } = req.body as { name?: string; size?: number; contentType?: string };
  const mime = contentType?.split(";")[0].trim().toLowerCase() ?? "";
  if (!name || !Number.isFinite(size) || (size ?? 0) <= 0 || (size ?? 0) > 100 * 1024 * 1024 ||
    (!mime.startsWith("image/") && !mime.startsWith("video/"))) {
    res.status(400).json({ error: "Provide a photo or video no larger than 100 MB" });
    return;
  }
  try {
    const storage = new ObjectStorageService();
    const uploadURL = await storage.getObjectEntityUploadURL();
    const objectPath = storage.normalizeObjectEntityPath(uploadURL);
    const tokenId = generateId();
    await db.insert(mediaUploadTokensTable).values({
      id: tokenId,
      objectPath,
      contentType: mime,
      sizeBytes: size!,
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      issuerType: "provider",
      issuerId: pid,
      purpose: "provider_direct_create",
    });
    res.json({ uploadURL, objectPath, uploadTokenId: tokenId, metadata: { name, size, contentType: mime } });
  } catch (error) {
    logger.error({ error, providerId: pid }, "Unable to issue provider Direct upload URL");
    res.status(500).json({ error: "Could not prepare the upload" });
  }
});

// ─── Create a Direct assignment from the provider workspace ───────────────────
// This route is deliberately separate from Public Job creation. It never writes
// to customer_requests, eligible jobs, or marketplace interest records.
router.post("/assignments/create", async (req, res) => {
  const auth = req as unknown as AuthenticatedRequest;
  const pid = providerId(auth);
  const {
    organizationId,
    propertyId,
    propertyName,
    directCategoryId,
    title,
    description,
    categoryId,
    areaId,
    priority,
    appointmentDatetime,
    locationNote,
    propertyAddress,
    providerNotes,
    priceMode,
    customPrice,
    uploadTokenIds,
  } = req.body as Record<string, unknown>;

  // A job normally names a saved property the organization has authorized. A provider
  // may instead type an address for a property that is not in the list yet; the job is
  // then flagged so an admin matches it to a saved property (or approves it as typed)
  // before it is approved and invoiced.
  const typedPropertyAddress = typeof propertyAddress === "string" ? propertyAddress.trim() : "";
  const isUnlistedProperty = !propertyId;
  if (!organizationId || typeof organizationId !== "string"
    || !propertyName || typeof propertyName !== "string"
    || propertyName.trim().length < 2 || propertyName.trim().length > 160) {
    res.status(400).json({ error: "An organization and a property are required" });
    return;
  }
  if (isUnlistedProperty && (typedPropertyAddress.length < 5 || typedPropertyAddress.length > 200)) {
    res.status(400).json({ error: "Enter the address of the property (between 5 and 200 characters)" });
    return;
  }
  if (!isUnlistedProperty && typeof propertyId !== "string") {
    res.status(400).json({ error: "An organization and an authorized saved property are required" });
    return;
  }
  if (typeof title !== "string" || title.trim().length < 3 || title.trim().length > 160) {
    res.status(400).json({ error: "A title between 3 and 160 characters is required" });
    return;
  }
  if (typeof description !== "string" || description.trim().length < 10 || description.trim().length > 5000) {
    res.status(400).json({ error: "A description between 10 and 5000 characters is required" });
    return;
  }
  const allowedPriorities = new Set(["low", "normal", "high", "urgent"]);
  if (priority !== undefined && priority !== null && priority !== "" && (!allowedPriorities.has(String(priority)))) {
    res.status(400).json({ error: "Invalid priority" });
    return;
  }
  if (locationNote !== undefined && locationNote !== null && String(locationNote).length > 150) {
    res.status(400).json({ error: "locationNote must be 150 characters or less" });
    return;
  }
  if (appointmentDatetime !== undefined && appointmentDatetime !== null && String(appointmentDatetime).length > 120) {
    res.status(400).json({ error: "appointmentDatetime is too long" });
    return;
  }

  if (!await providerHasOrganizationAccess(pid, organizationId)) {
    res.status(403).json({ error: "You are not authorized to create jobs for this organization" });
    return;
  }

  let resolvedDirectCategoryId: string | null = null;
  if (directCategoryId !== undefined && directCategoryId !== null && String(directCategoryId).trim()) {
    // A job type merged into another (17 Nov 2026), from a page opened before: the one that took it over.
    const wantedDirectCategoryId = await currentDirectCategoryId(String(directCategoryId).trim());
    const [directCategory] = await db.select({ id: directCategoriesTable.id })
      .from(directCategoriesTable)
      .where(and(
        eq(directCategoriesTable.id, wantedDirectCategoryId),
        eq(directCategoriesTable.isActive, true),
      ))
      .limit(1);
    if (!directCategory) {
      res.status(400).json({ error: "Invalid or inactive Hasi Direct category" });
      return;
    }
    resolvedDirectCategoryId = directCategory.id;
  }

  let property: {
    id: string;
    name: string;
    address: string;
    mapLink: string | null;
    accessInstructions: string | null;
  } | undefined;
  if (propertyId && typeof propertyId === "string") {
    if (!await organizationHasPropertyAccess(organizationId, propertyId)) {
      res.status(403).json({ error: "The selected property is not authorized for this organization" });
      return;
    }
    [property] = await db.select({
    id: luchaPropertiesTable.id,
    name: luchaPropertiesTable.name,
    address: luchaPropertiesTable.address,
    mapLink: luchaPropertiesTable.mapLink,
    accessInstructions: luchaPropertiesTable.accessInstructions,
  })
      .from(luchaPropertiesTable)
      .where(and(
        eq(luchaPropertiesTable.id, propertyId),
        eq(luchaPropertiesTable.isActive, true),
      ))
      .limit(1);
    if (!property) {
      res.status(400).json({ error: "The selected saved property is no longer available" });
      return;
    }
  }

  if (categoryId) {
    res.status(400).json({ error: "Provider-created Hasi Direct jobs must use a Hasi Direct category" });
    return;
  }

  let resolvedAreaId: string | null = null;
  if (areaId) {
    const [area] = await db.select({ id: arubaAreasTable.id })
      .from(arubaAreasTable)
      .where(and(eq(arubaAreasTable.id, String(areaId)), eq(arubaAreasTable.isActive, true)))
      .limit(1);
    if (!area) {
      res.status(400).json({ error: "Invalid service area" });
      return;
    }
    resolvedAreaId = area.id;
  }

  const normalizedPriceMode = String(priceMode ?? "tbd");
  const allowedPriceModes = new Set(["45", "55", "65", "custom", "tbd"]);
  if (!allowedPriceModes.has(normalizedPriceMode)) {
    res.status(400).json({ error: "Invalid price option" });
    return;
  }
  let labourPrice: number | null = null;
  if (["45", "55", "65"].includes(normalizedPriceMode)) {
    labourPrice = Number(normalizedPriceMode);
  } else if (normalizedPriceMode === "custom") {
    labourPrice = Number(customPrice);
    if (!Number.isFinite(labourPrice) || labourPrice <= 0 || labourPrice > 100000) {
      res.status(400).json({ error: "Custom price must be a positive amount" });
      return;
    }
  }

  const tokenIds = Array.isArray(uploadTokenIds)
    ? [...new Set(uploadTokenIds.filter((value): value is string => typeof value === "string"))].slice(0, 20)
    : [];
  const claimedMedia: Array<{ url: string; mediaType: "photo" | "video" }> = [];
  const objectStorageService = new ObjectStorageService();
  for (const tokenId of tokenIds) {
    const [token] = await db.select()
      .from(mediaUploadTokensTable)
      .where(and(
        eq(mediaUploadTokensTable.id, tokenId),
        eq(mediaUploadTokensTable.issuerType, "provider"),
        eq(mediaUploadTokensTable.issuerId, pid),
        eq(mediaUploadTokensTable.purpose, "provider_direct_create"),
        sql`${mediaUploadTokensTable.usedAt} IS NULL`,
        sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
      ))
      .limit(1);
    if (!token) {
      res.status(400).json({ error: "One or more media uploads are invalid or expired" });
      return;
    }
    try {
      const metadata = await objectStorageService.getObjectEntityMetadata(token.objectPath);
      const contentType = metadata.contentType.split(";")[0].trim().toLowerCase();
      if (!contentType.startsWith("image/") && !contentType.startsWith("video/")) {
        res.status(400).json({ error: "Only photo and video attachments are allowed" });
        return;
      }
      if (metadata.size > 100 * 1024 * 1024) {
        res.status(400).json({ error: "Each attachment must be 100 MB or smaller" });
        return;
      }
      claimedMedia.push({
        url: token.objectPath,
        mediaType: contentType.startsWith("video/") ? "video" : "photo",
      });
    } catch (error) {
      if (error instanceof ObjectNotFoundError) {
        res.status(400).json({ error: "An attachment was not found. Please upload it again." });
        return;
      }
      throw error;
    }
  }

  const assignmentNumber = await nextDirectAssignmentNumber();
  const assignmentId = generateId();
  const conversationId = generateId();
  const now = new Date();
  try {
    await db.transaction(async (tx) => {
      const claimedTokenIds: string[] = [];
      for (const tokenId of tokenIds) {
        const claimed = await tx.update(mediaUploadTokensTable)
          .set({ usedAt: now })
          .where(and(
            eq(mediaUploadTokensTable.id, tokenId),
            eq(mediaUploadTokensTable.issuerType, "provider"),
            eq(mediaUploadTokensTable.issuerId, pid),
            eq(mediaUploadTokensTable.purpose, "provider_direct_create"),
            sql`${mediaUploadTokensTable.usedAt} IS NULL`,
            sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
          ))
          .returning({ id: mediaUploadTokensTable.id });
        if (claimed.length === 0) throw Object.assign(new Error("MEDIA_TOKEN_CONFLICT"), { httpStatus: 409 });
        claimedTokenIds.push(claimed[0].id);
      }

      await tx.insert(directAssignmentsTable).values({
        id: assignmentId,
        assignmentNumber,
        clientOrgId: organizationId,
        assignmentType: "direct",
        status: "accepted",
        propertyName: property?.name ?? propertyName.trim(),
        title: title.trim(),
        description: description.trim(),
        categoryId: null,
        directCategoryId: resolvedDirectCategoryId,
        areaId: resolvedAreaId,
        priority: priority ? String(priority) : "normal",
        labourPrice,
        requestedCompletionDate: null,
        appointmentDatetime: appointmentDatetime ? String(appointmentDatetime).trim() : null,
        mapLink: property?.mapLink ?? null,
        locationNote: locationNote
          ? String(locationNote).trim()
          : isUnlistedProperty
            ? typedPropertyAddress.slice(0, 150)
            : property?.accessInstructions?.slice(0, 150) ?? null,
        luchaPropertyId: property?.id ?? null,
        adminNotes: providerNotes ? String(providerNotes).trim().slice(0, 2000) : null,
        mediaJson: JSON.stringify(claimedMedia),
        assignedProviderId: pid,
        createdBy: `Provider ${pid} via Hasi Direct`,
      });

      await tx.insert(directAssignmentInvitesTable).values({
        id: generateId(),
        assignmentId,
        providerId: pid,
        status: "accepted",
        respondedAt: now,
      });

      const orgAccounts = await tx.select({ id: orgAccountsTable.id })
        .from(orgAccountsTable)
        .where(and(eq(orgAccountsTable.orgId, organizationId), eq(orgAccountsTable.isActive, true)));
      await tx.insert(jobConversationsTable).values({
        id: conversationId,
        jobType: "direct",
        directAssignmentId: assignmentId,
        providerId: pid,
        conversationType: "direct",
        conversationStatus: "active",
        conversationSide: "direct",
      });
      await tx.insert(jobConversationParticipantsTable).values([
        {
          id: generateId(),
          conversationId,
          participantType: "provider",
          userId: pid,
          guestAccessId: null,
          organizationId: null,
        },
        ...orgAccounts.map((account) => ({
          id: generateId(),
          conversationId,
          participantType: "org_user" as const,
          userId: account.id,
          guestAccessId: null,
          organizationId,
        })),
      ]);

      if (claimedMedia.length > 0) {
        await tx.insert(directAssignmentMediaTable).values(
          claimedMedia.map((media) => ({
            id: generateId(),
            assignmentId,
            url: media.url,
            mediaType: media.mediaType,
          })),
        );
      }

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(),
        assignmentId,
        actor: pid,
        actorRole: "provider",
        action: "provider_create_direct_assignment",
        description: `Provider created ${assignmentNumber} from an outside-reported issue${property ? " using a saved property match" : ` with an unlisted property typed by the provider (${typedPropertyAddress || "no address given"}) — match it to a saved property before approving`}${claimedMedia.length ? ` with ${claimedMedia.length} attachment(s)` : ""}`,
      });
    });
  } catch (error) {
    if ((error as { httpStatus?: number }).httpStatus === 409) {
      res.status(409).json({ error: "One or more attachments were already used. Please upload them again." });
      return;
    }
    throw error;
  }

  // Hands-off organization (Lucha): the job gets a case (lib/orgHandsOffCases). It already has its provider
  // (accepted), so it is never offered to anyone; the property manager verifies it at the report.
  const { ensureHandsOffCase } = await import("../lib/orgHandsOffCases");
  await ensureHandsOffCase(assignmentId, "provider");

  await postSystemMessage(
    conversationId,
    `direct:${assignmentId}:created`,
    "This Direct job was added by the provider and is now available in Hasi Direct.",
    "normal",
  ).catch((error) => logger.warn({ error, assignmentId }, "Direct job system message setup failed"));
  notifyAdmin({
    eventKey: `direct:${assignmentId}:provider_created`,
    title: isUnlistedProperty ? "New Hasi Direct job — property needs matching" : "New Hasi Direct job",
    body: isUnlistedProperty
      ? `${assignmentNumber} was added by a provider for an unlisted property: ${propertyName.trim()}, ${typedPropertyAddress}`
      : `${assignmentNumber} was added by a provider`,
    linkPath: `/admin/direct/assignments/${assignmentId}`,
    type: "quote",
  }).catch(() => {});
  notifyOrgAssignmentParticipants(assignmentId, {
    eventKey: `direct:${assignmentId}:provider_created`,
    title: "New Hasi Direct assignment",
    body: `${assignmentNumber} was added by your provider`,
    type: "quote",
  }).catch(() => {});

  res.status(201).json({
    id: assignmentId,
    assignmentNumber,
    status: "accepted",
    propertyName: property?.name ?? propertyName.trim(),
    title: title.trim(),
    organizationId,
    propertyId: property?.id ?? null,
  });
});

// ─── Vagueness check for completion descriptions ──────────────────────────────
const VAGUE_PHRASES = [
  "work completed", "job done", "all done", "work done", "task completed",
  "task done", "finished", "complete", "done", "job complete",
];
function isVagueDescription(text: string): boolean {
  const normalized = (text ?? "").trim().toLowerCase();
  const wordCount = normalized.split(/\s+/).filter(Boolean).length;
  if (wordCount <= 5) return true;
  return VAGUE_PHRASES.some(p => normalized === p || normalized.startsWith(p + ".") || normalized.startsWith(p + ",") || normalized.includes(`. ${p}`) || normalized.includes(`, ${p}`));
}

const DIRECT_ASSIGNMENT_LOCATION_ACCESS_STATUSES = [
  "accepted",
  "in_progress",
  "provider_marked_complete",
  "changes_requested",
  "completion_rejected",
  "admin_approved",
  "ready_for_invoice",
  "invoiced",
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Fetch invite + assignment for the calling provider; 404 if not found. */
async function getInviteAndAssignment(assignmentId: string, pid: string) {
  const [row] = await db
    .select({
      invite: directAssignmentInvitesTable,
      assignment: directAssignmentsTable,
      org: directClientOrganizationsTable,
    })
    .from(directAssignmentInvitesTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentInvitesTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .where(and(
      eq(directAssignmentInvitesTable.providerId, pid),
      eq(directAssignmentsTable.id, assignmentId),
    ))
    .limit(1);
  return row ?? null;
}

// ─── List assignments ─────────────────────────────────────────────────────────

router.get("/assignments", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const { status } = req.query as { status?: string };

  const rows = await db
    .select({
      invite: directAssignmentInvitesTable,
      assignment: directAssignmentsTable,
      org: { id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name },
      directCategoryName: directCategoriesTable.name,
      legacyCategoryName: serviceCategoriesTable.name,
    })
    .from(directAssignmentInvitesTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentInvitesTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
    .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
    .where(and(
      eq(directAssignmentInvitesTable.providerId, pid),
      ...(status ? [eq(directAssignmentInvitesTable.status, status)] : []),
    ))
    .orderBy(desc(directAssignmentsTable.createdAt));

  // Providers who have been locked out or declined must not see any private job details
  const TERMINAL_NON_WINNING = ["locked_out", "declined"];

  const result = rows.map(r => {
    const minimal = TERMINAL_NON_WINNING.includes(r.invite.status);
    if (minimal) {
      // Return only outcome metadata — no property, title, budget, org, schedule, or media
      return {
        inviteId: r.invite.id,
        inviteStatus: r.invite.status,
        invitedAt: r.invite.invitedAt,
        respondedAt: r.invite.respondedAt,
        id: r.assignment.id,
        assignmentNumber: r.assignment.assignmentNumber,
        assignmentType: r.assignment.assignmentType,
      };
    }
    return {
      inviteId: r.invite.id,
      inviteStatus: r.invite.status,
      invitedAt: r.invite.invitedAt,
      respondedAt: r.invite.respondedAt,
      id: r.assignment.id,
      assignmentNumber: r.assignment.assignmentNumber,
      assignmentType: r.assignment.assignmentType,
      status: r.assignment.status,
      propertyName: r.assignment.propertyName,
      title: r.assignment.title,
      description: r.assignment.description,
      categoryId: r.assignment.categoryId,
      priority: r.assignment.priority,
      directCategoryId: r.assignment.directCategoryId,
      categoryName: r.directCategoryName ?? r.legacyCategoryName ?? null,
      labourPrice: r.assignment.labourPrice,
      requestedCompletionDate: r.assignment.requestedCompletionDate,
      appointmentDatetime: r.assignment.appointmentDatetime,
      mapLink: DIRECT_ASSIGNMENT_LOCATION_ACCESS_STATUSES.includes(r.assignment.status)
        ? r.assignment.mapLink
        : null,
      locationNote: DIRECT_ASSIGNMENT_LOCATION_ACCESS_STATUSES.includes(r.assignment.status)
        ? r.assignment.locationNote
        : null,
      mediaJson: r.assignment.mediaJson,
      clientOrg: { id: r.org?.id, name: r.org?.name },
      createdAt: r.assignment.createdAt,
    };
  });

  res.json(result);
});

// ─── Get assignment detail ────────────────────────────────────────────────────

router.get("/assignments/:id", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Assignment not found or not accessible" }); return; }

  const a = row.assignment;
  const TERMINAL_NON_WINNING_DETAIL = ["locked_out", "declined"];

  // Locked-out or declined providers must not see any private job data
  if (TERMINAL_NON_WINNING_DETAIL.includes(row.invite.status)) {
    res.json({
      inviteId: row.invite.id,
      inviteStatus: row.invite.status,
      invitedAt: row.invite.invitedAt,
      respondedAt: row.invite.respondedAt,
      id: a.id,
      assignmentNumber: a.assignmentNumber,
      assignmentType: a.assignmentType,
    });
    return;
  }

  const [categoryRows, directCategoryRows, areaRows] = await Promise.all([
    a.categoryId
      ? db.select({ name: serviceCategoriesTable.name })
        .from(serviceCategoriesTable)
        .where(eq(serviceCategoriesTable.id, a.categoryId))
        .limit(1)
      : Promise.resolve([]),
    a.directCategoryId
      ? db.select({ name: directCategoriesTable.name })
        .from(directCategoriesTable)
        .where(eq(directCategoriesTable.id, a.directCategoryId))
        .limit(1)
      : Promise.resolve([]),
    a.areaId
      ? db.select({ name: arubaAreasTable.name })
        .from(arubaAreasTable)
        .where(eq(arubaAreasTable.id, a.areaId))
        .limit(1)
      : Promise.resolve([]),
  ]);

  // Providers who were locked out or declined can see basic info but NOT any workflow data
  // produced by the winning (assigned) provider or admin review decisions.
  const isAssigned = a.assignedProviderId === pid;
  const showAccess = isAssigned && DIRECT_ASSIGNMENT_LOCATION_ACCESS_STATUSES.includes(a.status);
  // Only the assigned provider sees completion/progress/review data
  const showWorkflowData = isAssigned;

  let progressNotes: Array<{ id: string; text: string; imagesJson: string[]; createdAt: string }> = [];
  if (showWorkflowData) {
    try { progressNotes = JSON.parse(a.progressNotesJson ?? "[]"); } catch { progressNotes = []; }
  }

  // Fetch most-recent price change request for the assigned provider
  let activePriceChangeRequest = null;
  if (showWorkflowData) {
    const [pcr] = await db
      .select()
      .from(directLabourPriceRequestsTable)
      .where(eq(directLabourPriceRequestsTable.assignmentId, req.params.id))
      .orderBy(desc(directLabourPriceRequestsTable.createdAt))
      .limit(1);
    activePriceChangeRequest = pcr ?? null;
  }

  // Proof page URL — only for the assigned provider, only when token exists and not revoked
  let proofPageUrl: string | null = null;
  if (isAssigned && showWorkflowData) {
    try {
      const [pt] = await db
        .select({ token: directProofTokensTable.token })
        .from(directProofTokensTable)
        .where(and(
          eq(directProofTokensTable.assignmentId, req.params.id),
          isNull(directProofTokensTable.revokedAt),
        ))
        .limit(1);
      if (pt?.token) {
        const appUrl = process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com";
        proofPageUrl = `${appUrl}/proof/${pt.token}`;
      }
    } catch {
      proofPageUrl = null;
    }
  }

  const operationalContext = isAssigned && a.luchaPropertyId
    ? (await getOperationalContexts([a.luchaPropertyId])).get(a.luchaPropertyId) ?? null
    : null;
  // The street address, like the map link and location note, only once the job is theirs.
  const [propertyRow] = showAccess && a.luchaPropertyId
    ? await db.select({ address: luchaPropertiesTable.address }).from(luchaPropertiesTable)
      .where(eq(luchaPropertiesTable.id, a.luchaPropertyId)).limit(1)
    : [];
  const authorizationAction = operationalContext?.contextVersion
    ? guestInHouseAuthorizationAction(operationalContext.contextVersion)
    : "__no_current_guest_context__";
  const [[conductAcknowledgment], [guestAuthorization]] = isAssigned
    ? await Promise.all([
        db.select({ acknowledgedAt: directConductAcknowledgmentsTable.acknowledgedAt })
          .from(directConductAcknowledgmentsTable)
          .where(and(
            eq(directConductAcknowledgmentsTable.assignmentId, a.id),
            eq(directConductAcknowledgmentsTable.providerId, pid),
            eq(directConductAcknowledgmentsTable.contextVersion, operationalContext?.contextVersion ?? ""),
          ))
          .limit(1),
        db.select({ id: directAssignmentAuditTable.id })
          .from(directAssignmentAuditTable)
          .where(and(
            eq(directAssignmentAuditTable.assignmentId, a.id),
            eq(directAssignmentAuditTable.action, authorizationAction),
          ))
          .limit(1),
      ])
    : [[], []];

  res.json({
    inviteId: row.invite.id,
    inviteStatus: row.invite.status,
    invitedAt: row.invite.invitedAt,
    respondedAt: row.invite.respondedAt,
    id: a.id,
    assignmentNumber: a.assignmentNumber,
    assignmentType: a.assignmentType,
    status: a.status,
    propertyName: a.propertyName,
    title: a.title,
    description: a.description,
    categoryId: a.categoryId,
    directCategoryId: a.directCategoryId,
    areaId: a.areaId,
    categoryName: directCategoryRows[0]?.name ?? categoryRows[0]?.name ?? null,
    areaName: areaRows[0]?.name ?? null,
    priority: a.priority,
    labourPrice: a.labourPrice,
    requestedCompletionDate: a.requestedCompletionDate,
    appointmentDatetime: a.appointmentDatetime,
    mapLink: showAccess ? a.mapLink : null,
    locationNote: showAccess ? a.locationNote : null,
    address: showAccess ? propertyRow?.address ?? null : null,
    mediaJson: a.mediaJson,
    clientOrg: { id: row.org?.id, name: row.org?.name },
    // Completion/progress/review data — only visible to the assigned provider
    progressNotes: showWorkflowData ? progressNotes : [],
    completionFinalAmount: showWorkflowData ? a.completionFinalAmount : null,
    completionDate: showWorkflowData ? a.completionDate : null,
    completionDescription: showWorkflowData ? a.completionDescription : null,
    completionImagesJson: showWorkflowData ? a.completionImagesJson : null,
    completionBreakdownJson: showWorkflowData ? a.completionBreakdownJson : null,
    completionWorkLinesJson: showWorkflowData ? a.completionWorkLinesJson : null,
    completionReceiptUrl: showWorkflowData ? a.completionReceiptUrl : null,
    completionSubmittedAt: showWorkflowData ? a.completionSubmittedAt : null,
    changesRequestedNotes: showWorkflowData ? a.changesRequestedNotes : null,
    changesRequestedAt: showWorkflowData ? a.changesRequestedAt : null,
    rejectionNotes: showWorkflowData ? a.rejectionNotes : null,
    rejectionAt: showWorkflowData ? a.rejectionAt : null,
    adminApprovedAmount: showWorkflowData ? a.adminApprovedAmount : null,
    adminApprovedAt: showWorkflowData ? a.adminApprovedAt : null,
    // Labour price change workflow
    originalLabourPrice: showWorkflowData ? a.originalLabourPrice : null,
    approvedLabourPrice: showWorkflowData ? a.approvedLabourPrice : null,
    activePriceChangeRequest: showWorkflowData ? activePriceChangeRequest : null,
    // Proof page — null until invoice is finalized
    proofPageUrl: showWorkflowData ? proofPageUrl : null,
    operations: showWorkflowData ? operationalContext : null,
    guestConductProtocolVersion: operationalContext?.occupancy === "occupied"
      ? GUEST_CONDUCT_PROTOCOL_VERSION
      : null,
    guestConductAcknowledgedAt: conductAcknowledgment?.acknowledgedAt ?? null,
    guestInHouseAuthorized: Boolean(guestAuthorization),
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  });
});

// ─── Guest-in-house professional conduct acknowledgment ──────────────────────

router.post("/assignments/:id/conduct-acknowledgment", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.assignedProviderId !== pid || row.invite.status !== "accepted") {
    res.status(403).json({ error: "Only the assigned provider may acknowledge these rules" });
    return;
  }
  if (!row.assignment.luchaPropertyId) {
    res.status(409).json({ error: "This assignment has no linked operational property" });
    return;
  }
  const context = (await getOperationalContexts([row.assignment.luchaPropertyId]))
    .get(row.assignment.luchaPropertyId);
  if (!context || context.occupancy !== "occupied") {
    res.status(409).json({ error: "Guest-in-house conduct acknowledgment is not currently required" });
    return;
  }
  if (!context.contextVersion) {
    res.status(409).json({ error: "The current guest stay could not be identified" });
    return;
  }
  const now = new Date();
  await db.insert(directConductAcknowledgmentsTable).values({
    id: generateId(),
    assignmentId: row.assignment.id,
    providerId: pid,
    protocolVersion: GUEST_CONDUCT_PROTOCOL_VERSION,
    contextVersion: context.contextVersion,
    acknowledgedAt: now,
  }).onConflictDoUpdate({
    target: [directConductAcknowledgmentsTable.assignmentId, directConductAcknowledgmentsTable.providerId],
    set: {
      protocolVersion: GUEST_CONDUCT_PROTOCOL_VERSION,
      contextVersion: context.contextVersion,
      acknowledgedAt: now,
    },
  });
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(),
    assignmentId: row.assignment.id,
    actor: pid,
    actorRole: "provider",
    action: "guest_conduct_acknowledged",
    description: `Provider acknowledged ${GUEST_CONDUCT_PROTOCOL_VERSION}`,
  });
  res.json({ ok: true, protocolVersion: GUEST_CONDUCT_PROTOCOL_VERSION, acknowledgedAt: now });
});

// ─── Accept assignment ────────────────────────────────────────────────────────

router.post("/assignments/:id/accept", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.invite.status !== "invited") {
    res.status(409).json({ error: "Invite is no longer in invited state" }); return;
  }
  if (!(await providerEnabledForOrg(pid, row.assignment.clientOrgId))) {
    res.status(403).json({ error: NOT_ENABLED_ERROR, code: "provider_not_enabled" }); return;
  }

  const now = new Date();
  const assignmentId = req.params.id;

  try {
    await db.transaction(async (tx) => {
      if (row.assignment.assignmentType === "private_opportunity") {
        // Step 1: Atomic claim — conditionally set assignedProviderId only if still unclaimed.
        // If another concurrent accept already set it, 0 rows update → conflict.
        const claimed = await tx.update(directAssignmentsTable)
          .set({ status: "accepted", assignedProviderId: pid })
          .where(and(
            eq(directAssignmentsTable.id, assignmentId),
            eq(directAssignmentsTable.status, "invited"),
            isNull(directAssignmentsTable.assignedProviderId),
          ))
          .returning({ id: directAssignmentsTable.id });
        if (claimed.length === 0) {
          throw Object.assign(new Error("ALREADY_CLAIMED"), { httpStatus: 409 });
        }

        // Step 2: Accept the winner's invite FIRST (conditional on still being 'invited').
        // Must happen before the lockout so the lockout WHERE status='invited' doesn't
        // overwrite the winner's row with 'locked_out' before we can set it to 'accepted'.
        const inviteAccepted = await tx.update(directAssignmentInvitesTable)
          .set({ status: "accepted", respondedAt: now })
          .where(and(
            eq(directAssignmentInvitesTable.id, row.invite.id),
            eq(directAssignmentInvitesTable.status, "invited"),
          ))
          .returning({ id: directAssignmentInvitesTable.id });
        if (inviteAccepted.length === 0) {
          // Concurrent decline won — roll back the assignment claim
          throw Object.assign(new Error("ALREADY_CLAIMED"), { httpStatus: 409 });
        }

        // Step 3: Lock out all remaining invited providers (winner's is now 'accepted', safe to skip)
        await tx.update(directAssignmentInvitesTable)
          .set({ status: "locked_out", respondedAt: now })
          .where(and(
            eq(directAssignmentInvitesTable.assignmentId, assignmentId),
            eq(directAssignmentInvitesTable.status, "invited"),
          ));
      } else {
        // Direct assignment — require status = 'invited' so cancelled/completed cannot be revived.
        // Accept when either this provider was pre-assigned OR no provider is assigned yet (single-invite flow).
        const updated = await tx.update(directAssignmentsTable)
          .set({ status: "accepted", assignedProviderId: pid })
          .where(and(
            eq(directAssignmentsTable.id, assignmentId),
            eq(directAssignmentsTable.status, "invited"),
            or(
              eq(directAssignmentsTable.assignedProviderId, pid),
              isNull(directAssignmentsTable.assignedProviderId),
            ),
          ))
          .returning({ id: directAssignmentsTable.id });
        if (updated.length === 0) {
          throw Object.assign(new Error("ALREADY_CLAIMED"), { httpStatus: 409 });
        }

        // Accept the invite — conditional on still being 'invited' to detect concurrent decline
        const inviteAccepted = await tx.update(directAssignmentInvitesTable)
          .set({ status: "accepted", respondedAt: now })
          .where(and(
            eq(directAssignmentInvitesTable.id, row.invite.id),
            eq(directAssignmentInvitesTable.status, "invited"),
          ))
          .returning({ id: directAssignmentInvitesTable.id });
        if (inviteAccepted.length === 0) {
          throw Object.assign(new Error("ALREADY_CLAIMED"), { httpStatus: 409 });
        }
      }

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor: pid, actorRole: "provider",
        action: "accept", description: "Provider accepted the assignment",
      });
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number; message?: string };
    if (err.httpStatus === 409) {
      res.status(409).json({ error: "Another provider has already accepted this assignment" }); return;
    }
    throw e;
  }

  // Notify admin
  notifyAdmin({
    eventKey: `direct:${assignmentId}:accepted:${pid}`,
    title: "Hasi Direct — Assignment Accepted",
    body: `${row.assignment.assignmentNumber} — accepted`,
    linkPath: `/admin/direct/assignments/${assignmentId}`,
  }).catch(() => {});
  // The organization that reported the job hears it too (bell and push), not only a chat line.
  notifyOrgAssignmentParticipants(assignmentId, {
    eventKey: `direct:${assignmentId}:accepted:${pid}`,
    title: "Provider accepted",
    body: `${row.assignment.assignmentNumber}: the provider accepted the job`,
    type: "quote",
  }).catch(() => {});

  // Open (or reactivate) the chat conversation for this direct assignment — awaited so
  // conversationId is returned in the response. Non-fatal: failure is logged but does not block accept.
  let chatConversationId: string | null = null;
  try {
    // Look up active org users for this org to add as participants
    const activeOrgUsers = await db
      .select({ id: orgAccountsTable.id })
      .from(orgAccountsTable)
      .where(
        and(
          eq(orgAccountsTable.orgId, row.assignment.clientOrgId ?? ""),
          eq(orgAccountsTable.isActive, true),
        ),
      );
    chatConversationId = await openJobConversation({
      jobType: "direct",
      directAssignmentId: assignmentId,
      providerId: pid,
      conversationType: "direct",
      providerUserId: pid,
      orgAccountIds: activeOrgUsers.map((u) => u.id),
      organizationId: row.assignment.clientOrgId ?? undefined,
    });
    publishJobEvent({
      directAssignmentId: assignmentId,
      side: "provider",
      eventKey: `direct_accepted:${assignmentId}:${pid}`,
      body: `${row.assignment.assignmentNumber} — provider has accepted the assignment. Work will begin as scheduled.`,
      notificationLevel: "normal",
    }).catch(() => {});
  } catch (err) {
    logger.warn({ err }, "openJobConversation failed after direct assignment acceptance");
  }

  res.json({ ok: true, conversationId: chatConversationId });
});

// ─── Decline assignment ───────────────────────────────────────────────────────

router.post("/assignments/:id/decline", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.invite.status !== "invited") {
    res.status(409).json({ error: "Invite is no longer in invited state" }); return;
  }

  const { reason } = req.body as { reason?: string };
  const now = new Date();
  const assignmentId = req.params.id;

  try {
    await db.transaction(async (tx) => {
      // ──────────────────────────────────────────────────────────────────────────
      // LOCK ORDER: assignment row first, invite row second.
      // This matches the order used in accept (assignment → invite) and in
      // admin cancellation (assignment → invites), preventing circular lock waits.
      // ──────────────────────────────────────────────────────────────────────────

      // Step 1 (direct only): conditionally update the assignment FIRST.
      // Private-opportunity decline never changes the assignment status (the job
      // stays open for the remaining invited providers), so we skip this step for
      // private_opportunity — no assignment lock is acquired, no deadlock risk.
      if (
        row.assignment.assignmentType === "direct" &&
        row.assignment.assignedProviderId === pid
      ) {
        const assignmentDeclined = await tx.update(directAssignmentsTable)
          .set({ status: "declined" })
          .where(and(
            eq(directAssignmentsTable.id, assignmentId),
            eq(directAssignmentsTable.status, "invited"),
            eq(directAssignmentsTable.assignedProviderId, pid),
          ))
          .returning({ id: directAssignmentsTable.id });
        // 0 rows → assignment was already accepted/cancelled; roll back entirely
        // so the invite is not left as declined on an accepted/cancelled job.
        if (assignmentDeclined.length === 0) {
          throw Object.assign(new Error("STATUS_CHANGED"), { httpStatus: 409 });
        }
      }

      // Step 2: conditionally update the invite (after the assignment lock is held).
      const inviteDeclined = await tx.update(directAssignmentInvitesTable)
        .set({ status: "declined", respondedAt: now, notes: reason ?? null })
        .where(and(
          eq(directAssignmentInvitesTable.id, row.invite.id),
          eq(directAssignmentInvitesTable.status, "invited"),
        ))
        .returning({ id: directAssignmentInvitesTable.id });
      if (inviteDeclined.length === 0) {
        throw Object.assign(new Error("INVITE_GONE"), { httpStatus: 409 });
      }

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor: pid, actorRole: "provider",
        action: "decline", description: reason ? `Provider declined: ${reason}` : "Provider declined the assignment",
      });
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number };
    if (err.httpStatus === 409) {
      res.status(409).json({ error: "Invite is no longer in invited state" }); return;
    }
    throw e;
  }

  // A provider who declines no longer gets the property's codes (a card may have been shared while invited).
  await revokeJobAccessGrants(assignmentId, "provider declined", pid);

  notifyAdmin({
    eventKey: `direct:${assignmentId}:declined:${pid}`,
    title: "Hasi Direct — Assignment Declined",
    body: `${row.assignment.assignmentNumber} — declined`,
    linkPath: `/admin/direct/assignments/${assignmentId}`,
  }).catch(() => {});

  res.json({ ok: true });
});

// ─── Start assignment (accepted → in_progress) ───────────────────────────────

router.post("/assignments/:id/start", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.status !== "accepted") {
    res.status(409).json({ error: "Assignment must be in accepted state to start" }); return;
  }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }
  // A provider taken off the organization's list may not start (attend) its work any more.
  if (!(await providerEnabledForOrg(pid, row.assignment.clientOrgId))) {
    res.status(403).json({ error: NOT_ENABLED_ERROR, code: "provider_not_enabled" }); return;
  }

  const operationalContext = row.assignment.luchaPropertyId
    ? (await getOperationalContexts([row.assignment.luchaPropertyId])).get(row.assignment.luchaPropertyId) ?? null
    : null;

  // Guest-in-house is informational only: the provider is told a guest is present (and shown the
  // conduct rules) but is not blocked from starting. We still record whether the organizer/admin
  // authorized guest-present work and whether the provider acknowledged the rules, for the audit trail.
  let guestInHouseNote = "";
  if (operationalContext?.occupancy === "occupied") {
    const contextVersion = operationalContext.contextVersion;
    const [[acknowledgment], [authorization]] = contextVersion
      ? await Promise.all([
          db.select({ id: directConductAcknowledgmentsTable.id })
            .from(directConductAcknowledgmentsTable)
            .where(and(
              eq(directConductAcknowledgmentsTable.assignmentId, row.assignment.id),
              eq(directConductAcknowledgmentsTable.providerId, pid),
              eq(directConductAcknowledgmentsTable.protocolVersion, GUEST_CONDUCT_PROTOCOL_VERSION),
              eq(directConductAcknowledgmentsTable.contextVersion, contextVersion),
            ))
            .limit(1),
          db.select({ id: directAssignmentAuditTable.id })
            .from(directAssignmentAuditTable)
            .where(and(
              eq(directAssignmentAuditTable.assignmentId, row.assignment.id),
              eq(directAssignmentAuditTable.action, guestInHouseAuthorizationAction(contextVersion)),
            ))
            .limit(1),
        ])
      : [[], []];
    guestInHouseNote = ` (guest in house — organizer/admin authorization: ${authorization ? "yes" : "no"}, conduct rules acknowledged: ${acknowledgment ? "yes" : "no"}${operationalContext.isStale ? ", occupancy from last successful sync" : ""})`;
  }

  const startUpdated = await db.update(directAssignmentsTable)
    .set({ status: "in_progress" })
    .where(and(
      eq(directAssignmentsTable.id, req.params.id),
      eq(directAssignmentsTable.status, "accepted"),
      eq(directAssignmentsTable.assignedProviderId, pid),
    ))
    .returning({ id: directAssignmentsTable.id });

  if (startUpdated.length === 0) {
    res.status(409).json({ error: "Assignment status has changed" }); return;
  }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: pid, actorRole: "provider",
    action: "start", description: `Provider started work on the assignment${guestInHouseNote}`,
  });

  if (operationalContext) {
    await db.insert(directOperationalSnapshotsTable).values({
      id: generateId(),
      assignmentId: row.assignment.id,
      providerId: pid,
      status: operationalContext.status,
      statusLabel: operationalContext.statusLabel,
      occupancy: operationalContext.occupancy,
      serviceWindow: operationalContext.serviceWindow,
      sourceUpdatedAt: operationalContext.lastUpdatedAt ? new Date(operationalContext.lastUpdatedAt) : null,
      contextJson: {
        guestInHouse: operationalContext.guestInHouse,
        checkInToday: operationalContext.checkInToday,
        checkOutToday: operationalContext.checkOutToday,
        sameDayTurnover: operationalContext.sameDayTurnover,
        nextArrivalDate: operationalContext.nextArrivalDate,
        nextDepartureDate: operationalContext.nextDepartureDate,
        source: operationalContext.source,
        isStale: operationalContext.isStale,
        contextVersion: operationalContext.contextVersion,
      },
    }).onConflictDoNothing();
  }

  notifyAdmin({
    eventKey: `direct:${req.params.id}:started`,
    title: "Hasi Direct — Work Started",
    body: `${row.assignment.assignmentNumber} — work started`,
    linkPath: `/admin/direct/assignments/${req.params.id}`,
  }).catch(() => {});
  notifyOrgAssignmentParticipants(req.params.id, {
    eventKey: `direct:${req.params.id}:started`,
    title: "Work started",
    body: `${row.assignment.assignmentNumber}: the provider started the work`,
    type: "quote",
  }).catch(() => {});

  publishJobEvent({
    directAssignmentId: req.params.id,
    side: "provider",
    eventKey: `direct_started:${req.params.id}`,
    body: `Work has started on ${row.assignment.assignmentNumber}.`,
    notificationLevel: "silent",
  }).catch(() => {});

  res.json({ ok: true });
});

// ─── Add progress note ────────────────────────────────────────────────────────

router.post("/assignments/:id/progress", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (!["in_progress", "changes_requested"].includes(row.assignment.status)) {
    res.status(409).json({ error: "Assignment must be in_progress or changes_requested to add progress notes" }); return;
  }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }

  const { text, imageUrls } = req.body as { text?: string; imageUrls?: string[] };
  if (!text?.trim()) { res.status(400).json({ error: "Progress note text is required" }); return; }

  const assignmentId = req.params.id;
  let savedNote: { id: string; text: string; imagesJson: string[]; createdAt: string } | null = null;

  // Each photo must be the provider's own fresh upload (an unused, unexpired upload token for that
  // path, not issued to someone else) or already belong to this job. Without this, a known file path
  // from another organization's job could be registered here and then served to this provider.
  if (imageUrls !== undefined && (!Array.isArray(imageUrls) || imageUrls.some((u) => typeof u !== "string" || !u))) {
    res.status(400).json({ error: "imageUrls must be a list of uploaded file paths" }); return;
  }
  const progressMimeByPath = new Map<string, string>();
  const progressTokenIds: string[] = [];
  if (imageUrls && imageUrls.length > 0) {
    const tokenRecords = await db.select({
      id: mediaUploadTokensTable.id,
      objectPath: mediaUploadTokensTable.objectPath,
      contentType: mediaUploadTokensTable.contentType,
      issuerType: mediaUploadTokensTable.issuerType,
      issuerId: mediaUploadTokensTable.issuerId,
    }).from(mediaUploadTokensTable)
      .where(and(
        inArray(mediaUploadTokensTable.objectPath, imageUrls),
        sql`${mediaUploadTokensTable.usedAt} IS NULL`,
        sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
      ));
    for (const t of tokenRecords) {
      if (!tokenUsableBy(t, { type: "provider", id: pid })) continue;
      progressMimeByPath.set(t.objectPath, t.contentType);
      progressTokenIds.push(t.id);
    }
    const untokened = imageUrls.filter((url) => !progressMimeByPath.has(url));
    if (untokened.length > 0) {
      const existing = await db.select({ url: directAssignmentMediaTable.url, mediaType: directAssignmentMediaTable.mediaType })
        .from(directAssignmentMediaTable)
        .where(and(inArray(directAssignmentMediaTable.url, untokened), eq(directAssignmentMediaTable.assignmentId, req.params.id)));
      const known = new Map(existing.map((m) => [m.url, m.mediaType]));
      if (untokened.some((url) => !known.has(url))) {
        res.status(400).json({ error: "Images must be uploaded through the secure upload flow" }); return;
      }
      for (const [url, type] of known) progressMimeByPath.set(url, type === "video" ? "video/mp4" : "image/jpeg");
    }
  }
  const progressInferMediaType = (url: string): 'photo' | 'video' | 'document' =>
    (progressMimeByPath.get(url) ?? '').startsWith('video/') ? 'video' : 'photo';

  try {
    await db.transaction(async (tx) => {
      // Re-read inside transaction with FOR UPDATE row lock to serialize concurrent note appends
      // and prevent writing after a terminal transition.
      const [current] = await tx.select({ progressNotesJson: directAssignmentsTable.progressNotesJson })
        .from(directAssignmentsTable)
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          inArray(directAssignmentsTable.status, ["in_progress", "changes_requested"]),
          eq(directAssignmentsTable.assignedProviderId, pid),
        ))
        .for("update")
        .limit(1);

      if (!current) throw Object.assign(new Error("STATUS_CHANGED"), { httpStatus: 409 });

      // Claim the upload tokens; one already claimed by another request means a race: refuse.
      if (progressTokenIds.length > 0) {
        const claimed = await tx.update(mediaUploadTokensTable)
          .set({ usedAt: new Date() })
          .where(and(inArray(mediaUploadTokensTable.id, progressTokenIds), sql`${mediaUploadTokensTable.usedAt} IS NULL`))
          .returning({ id: mediaUploadTokensTable.id });
        if (claimed.length !== progressTokenIds.length) throw Object.assign(new Error("TOKEN_USED"), { httpStatus: 400 });
      }

      let notes: Array<{ id: string; text: string; imagesJson: string[]; createdAt: string }> = [];
      try { notes = JSON.parse(current.progressNotesJson ?? "[]"); } catch { notes = []; }

      savedNote = {
        id: generateId(), text: text!.trim(),
        imagesJson: (imageUrls ?? []).map(url => ({ url, mediaType: progressInferMediaType(url) })) as unknown as string[],
        createdAt: new Date().toISOString(),
      };
      notes.push(savedNote);

      await tx.update(directAssignmentsTable)
        .set({ progressNotesJson: JSON.stringify(notes) })
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          inArray(directAssignmentsTable.status, ["in_progress", "changes_requested"]),
          eq(directAssignmentsTable.assignedProviderId, pid),
        ));

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor: pid, actorRole: "provider",
        action: "progress_note", description: `Progress note added: "${text!.trim().slice(0, 80)}${text!.trim().length > 80 ? "…" : ""}"`,
      });

      // Register any attached media so the storage auth route can serve them (use actual MIME type)
      if (imageUrls && imageUrls.length > 0) {
        await tx.insert(directAssignmentMediaTable).values(
          imageUrls.map(url => ({ id: generateId(), assignmentId, url, mediaType: progressInferMediaType(url) }))
        ).onConflictDoNothing();
      }
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number };
    if (err.httpStatus === 409) { res.status(409).json({ error: "Assignment status has changed" }); return; }
    if (err.httpStatus === 400) { res.status(400).json({ error: "Images must be uploaded through the secure upload flow" }); return; }
    throw e;
  }

  res.json({ ok: true, note: savedNote });
});

// ─── Submit completion ────────────────────────────────────────────────────────

router.post("/assignments/:id/complete", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (!["in_progress", "changes_requested", "completion_rejected"].includes(row.assignment.status)) {
    res.status(409).json({ error: "Assignment must be in progress, have changes requested, or have a rejected completion to submit" }); return;
  }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }

  const { finalAmount, completionDate, description, imageUrls, imageUploadTokenIds, breakdown, workLines, receiptUploadTokenId, receiptUrl } =
    req.body as {
      finalAmount?: number;
      workLines?: unknown; // optional split of the labour amount into separate pieces of work
      completionDate?: string;
      description?: string;
      imageUrls?: string[];
      imageUploadTokenIds?: string[]; // server-issued token IDs for newly uploaded completion media
      breakdown?: Array<{ label: string; amount: number }>;
      receiptUploadTokenId?: string; // server-issued token for a newly uploaded receipt
      receiptUrl?: string;           // only accepted when retaining an already-registered receipt on resubmission
    };

  const parsedFinalAmount = Number(finalAmount);
  if (!Number.isFinite(parsedFinalAmount) || parsedFinalAmount <= 0) {
    res.status(400).json({ error: "A valid positive final amount is required" }); return;
  }
  if (!completionDate) {
    res.status(400).json({ error: "Completion date is required" }); return;
  }
  if (!description?.trim()) {
    res.status(400).json({ error: "A description of the work done is required" }); return;
  }
  if (isVagueDescription(description)) {
    res.status(400).json({ error: "Please provide a more detailed description of the work completed (be specific about what was done)" }); return;
  }
  if (!imageUrls || imageUrls.length === 0) {
    res.status(400).json({ error: "At least one completion photo is required" }); return;
  }
  const workLinesCheck = validateDirectWorkLines(workLines, parsedFinalAmount);
  if (!workLinesCheck.ok) {
    res.status(400).json({ error: workLinesCheck.error }); return;
  }

  // Receipt ownership validation — two accepted paths:
  //  Receipt handling — two accepted paths:
  //  1. New upload: provider supplies the server-issued uploadTokenId.
  //     We validate the stored object (MIME type, size) outside the transaction, then inside
  //     the transaction we atomically claim the token AND update the assignment together.
  //     If the assignment update fails (concurrent 409), the whole transaction rolls back and
  //     the token is NOT consumed — the provider can retry.
  //  2. Resubmission retaining an existing receipt: provider re-sends the previously stored
  //     URL; we verify it is already registered in direct_assignment_media for this assignment
  //     so no foreign object path can slip through.
  const RECEIPT_ALLOWED_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]);
  const RECEIPT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

  let normalizedReceiptUrl: string | null = null;
  let receiptTokenId: string | null = null; // non-null only for new uploads; drives in-transaction claim

  if (receiptUploadTokenId?.trim()) {
    const tid = receiptUploadTokenId.trim();

    // Read the token to obtain the object path (the actual claim happens inside the transaction).
    const [tokenRow] = await db
      .select({ objectPath: mediaUploadTokensTable.objectPath })
      .from(mediaUploadTokensTable)
      .where(and(
        eq(mediaUploadTokensTable.id, tid),
        sql`${mediaUploadTokensTable.usedAt} IS NULL`,
        sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
      ))
      .limit(1);
    if (!tokenRow) {
      res.status(400).json({ error: "Invalid or expired receipt upload token" }); return;
    }

    // Validate the stored object before entering the transaction (network I/O, no DB writes).
    // This confirms the file was actually uploaded and is a safe image — not client-declared metadata.
    const { ObjectNotFoundError } = await import("../lib/objectStorage");
    try {
      const meta = await objectStorageService.getObjectEntityMetadata(tokenRow.objectPath);
      const ct = meta.contentType.split(";")[0].trim().toLowerCase();
      if (!RECEIPT_ALLOWED_TYPES.has(ct)) {
        res.status(400).json({ error: "Receipt must be an image file" }); return;
      }
      if (meta.size > RECEIPT_MAX_BYTES) {
        res.status(400).json({ error: "Receipt image must be 10 MB or smaller" }); return;
      }
    } catch (e) {
      if (e instanceof ObjectNotFoundError) {
        res.status(400).json({ error: "Receipt file not found in storage — please re-upload" }); return;
      }
      throw e;
    }

    normalizedReceiptUrl = tokenRow.objectPath;
    receiptTokenId = tid;
  } else if (receiptUrl?.trim()) {
    // Resubmission retaining a previously uploaded receipt — verify it belongs to this assignment.
    const normalized = objectStorageService.normalizeObjectEntityPath(receiptUrl.trim());
    const [existing] = await db
      .select({ url: directAssignmentMediaTable.url })
      .from(directAssignmentMediaTable)
      .where(and(
        eq(directAssignmentMediaTable.url, normalized),
        eq(directAssignmentMediaTable.assignmentId, req.params.id),
      ))
      .limit(1);
    if (!existing) {
      res.status(400).json({ error: "receiptUrl must be uploaded through the secure upload flow" }); return;
    }
    normalizedReceiptUrl = normalized;
  }

  // ── Completion image token validation ────────────────────────────────────────
  // Two accepted paths for each image URL (mirrors the receipt pattern):
  //  1. New upload: provider supplies a server-issued uploadTokenId.
  //     We validate the token (exists, unclaimed, unexpired) and verify its objectPath
  //     matches the submitted URL — preventing any arbitrary path from being claimed.
  //     Tokens are atomically claimed inside the transaction.
  //  2. Resubmission retaining an already-registered image: provider re-sends the stored
  //     URL; we verify it is already in directAssignmentMediaTable for this assignment.
  const validatedImageTokens: Array<{ id: string; objectPath: string; contentType: string }> = [];
  if (imageUploadTokenIds && imageUploadTokenIds.length > 0) {
    const tokenRows = await db.select({
      id: mediaUploadTokensTable.id,
      objectPath: mediaUploadTokensTable.objectPath,
      contentType: mediaUploadTokensTable.contentType,
    }).from(mediaUploadTokensTable)
      .where(and(
        inArray(mediaUploadTokensTable.id, imageUploadTokenIds),
        sql`${mediaUploadTokensTable.usedAt} IS NULL`,
        sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
      ));
    if (tokenRows.length !== imageUploadTokenIds.length) {
      res.status(400).json({ error: "One or more image upload tokens are invalid or expired" }); return;
    }
    for (const t of tokenRows) {
      if (!imageUrls.includes(t.objectPath)) {
        res.status(400).json({ error: "Image upload token does not match a submitted image URL" }); return;
      }
      validatedImageTokens.push(t);
    }
  }

  // For imageUrls without a token (resubmission retained images): verify they belong to this assignment.
  const tokenPaths = new Set(validatedImageTokens.map(t => t.objectPath));
  const untokenedUrls = imageUrls.filter(url => !tokenPaths.has(url));
  if (untokenedUrls.length > 0) {
    const existingMedia = await db.select({ url: directAssignmentMediaTable.url })
      .from(directAssignmentMediaTable)
      .where(and(
        inArray(directAssignmentMediaTable.url, untokenedUrls),
        eq(directAssignmentMediaTable.assignmentId, req.params.id),
      ));
    const existingPaths = new Set(existingMedia.map(m => m.url));
    for (const url of untokenedUrls) {
      if (!existingPaths.has(url)) {
        res.status(400).json({ error: "Image URLs must be uploaded through the secure upload flow" }); return;
      }
    }
  }

  // Build MIME map from token records (already loaded above) + any additional token lookups.
  const completionMimeByPath = new Map<string, string>();
  for (const t of validatedImageTokens) completionMimeByPath.set(t.objectPath, t.contentType);
  // Also pull MIME for imageUrls that came in without tokens (pre-registered) + receipt path.
  {
    const unresolved = [
      ...untokenedUrls,
      ...(normalizedReceiptUrl && !completionMimeByPath.has(normalizedReceiptUrl) ? [normalizedReceiptUrl] : []),
    ];
    if (unresolved.length > 0) {
      const extra = await db.select({
        objectPath: mediaUploadTokensTable.objectPath,
        contentType: mediaUploadTokensTable.contentType,
      }).from(mediaUploadTokensTable)
        .where(inArray(mediaUploadTokensTable.objectPath, unresolved));
      for (const t of extra) completionMimeByPath.set(t.objectPath, t.contentType);
    }
  }
  const completionInferMediaType = (url: string): 'photo' | 'video' | 'document' =>
    (completionMimeByPath.get(url) ?? '').startsWith('video/') ? 'video' : 'photo';

  // Wrap token-claim + assignment update + media registration in a single transaction.
  // If the assignment update returns 0 rows (concurrent status change → 409), we throw
  // inside the transaction so the token claim rolls back and the provider can retry.
  const now = new Date();
  let assignmentUpdated = false;
  try {
    await db.transaction(async (tx) => {
      // Lock the assignment row FIRST — joins the per-assignment serialization protocol.
      // PCR-submission and admin-completion-approval both acquire this lock at the start
      // of their transactions. By locking here before any writes (including the token
      // claim), we ensure that a concurrent PCR insert cannot sneak in between this
      // transaction's status read and its status update, leaving a stranded pending request
      // against an already-approved assignment.
      const [locked] = await tx
        .select({ status: directAssignmentsTable.status, assignedProviderId: directAssignmentsTable.assignedProviderId })
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, req.params.id))
        .for("update")
        .limit(1);

      // Re-verify lifecycle on the locked row.
      if (!locked || locked.assignedProviderId !== pid || !["in_progress", "changes_requested", "completion_rejected"].includes(locked.status)) {
        throw Object.assign(new Error("ASSIGNMENT_STATUS_CONFLICT"), { statusConflict: true });
      }

      // For new receipt uploads: atomically claim the token inside the transaction.
      // The WHERE usedAt IS NULL guard prevents double-use by concurrent submissions.
      if (receiptTokenId) {
        const claimed = await tx.update(mediaUploadTokensTable)
          .set({ usedAt: now })
          .where(and(
            eq(mediaUploadTokensTable.id, receiptTokenId),
            sql`${mediaUploadTokensTable.usedAt} IS NULL`,
          ))
          .returning({ id: mediaUploadTokensTable.id });
        if (claimed.length === 0) {
          throw Object.assign(new Error("RECEIPT_TOKEN_ALREADY_USED"), { receiptTokenAlreadyUsed: true });
        }
      }

      // Atomically claim all image upload tokens. The IS NULL guard prevents double-use.
      if (validatedImageTokens.length > 0) {
        const imageTokenIds = validatedImageTokens.map(t => t.id);
        const imageClaimed = await tx.update(mediaUploadTokensTable)
          .set({ usedAt: now })
          .where(and(
            inArray(mediaUploadTokensTable.id, imageTokenIds),
            sql`${mediaUploadTokensTable.usedAt} IS NULL`,
          ))
          .returning({ id: mediaUploadTokensTable.id });
        if (imageClaimed.length !== imageTokenIds.length) {
          throw Object.assign(new Error("IMAGE_TOKEN_CONFLICT"), { imageTokenConflict: true });
        }
      }

      const updated = await tx.update(directAssignmentsTable)
        .set({
          status: "provider_marked_complete",
          completionFinalAmount: parsedFinalAmount,
          completionDate,
          completionDescription: description.trim(),
          completionImagesJson: JSON.stringify(imageUrls.map(url => ({ url, mediaType: completionInferMediaType(url) }))),
          completionBreakdownJson: JSON.stringify(breakdown ?? []),
          completionWorkLinesJson: JSON.stringify(workLinesCheck.lines),
          completionReceiptUrl: normalizedReceiptUrl,
          completionSubmittedAt: now,
          changesRequestedNotes: null,
          changesRequestedAt: null,
          rejectionNotes: null,
          rejectionAt: null,
        })
        .where(and(
          eq(directAssignmentsTable.id, req.params.id),
          inArray(directAssignmentsTable.status, ["in_progress", "changes_requested", "completion_rejected"]),
          eq(directAssignmentsTable.assignedProviderId, pid),
        ))
        .returning({ id: directAssignmentsTable.id });

      if (updated.length === 0) {
        // Throw to roll back the transaction (and the token claim with it).
        throw Object.assign(new Error("ASSIGNMENT_STATUS_CONFLICT"), { statusConflict: true });
      }

      // Register completion media + receipt with correct mediaType (derived from upload token MIME)
      const mediaRows: { id: string; assignmentId: string; url: string; mediaType: 'photo' | 'video' | 'document' }[] = [
        ...imageUrls.map(url => ({ id: generateId(), assignmentId: req.params.id, url, mediaType: completionInferMediaType(url) })),
        ...(normalizedReceiptUrl ? [{ id: generateId(), assignmentId: req.params.id, url: normalizedReceiptUrl, mediaType: completionInferMediaType(normalizedReceiptUrl) }] : []),
      ];
      if (mediaRows.length > 0) {
        await tx.insert(directAssignmentMediaTable).values(mediaRows).onConflictDoNothing();
      }

      assignmentUpdated = true;
    });
  } catch (err: unknown) {
    if (err instanceof Error && (err as { statusConflict?: boolean }).statusConflict) {
      res.status(409).json({ error: "Assignment status has changed" }); return;
    }
    if (err instanceof Error && (err as { receiptTokenAlreadyUsed?: boolean }).receiptTokenAlreadyUsed) {
      res.status(400).json({ error: "Receipt upload token was already used" }); return;
    }
    if (err instanceof Error && (err as { imageTokenConflict?: boolean }).imageTokenConflict) {
      res.status(400).json({ error: "One or more image upload tokens were already used — please re-upload" }); return;
    }
    throw err;
  }

  if (!assignmentUpdated) { res.status(409).json({ error: "Assignment status has changed" }); return; }

  // Work already done by a provider who was since taken off the organization's list is still
  // accepted, so their report and charge are not lost, but the admin is told to review it.
  const stillEnabled = await providerEnabledForOrg(pid, row.assignment.clientOrgId);
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: pid, actorRole: "provider",
    action: "submit_completion",
    description: `Completion submitted. Amount: ${finalAmount}. Photos: ${imageUrls.length}${normalizedReceiptUrl ? ". Receipt: yes" : ""}`
      + (stillEnabled ? "" : ". Submitted by a provider no longer enabled for this organization: review before approving"),
  });

  // Notify admin. Hands-off organizations (a Lucha case): Lucha's property manager verifies and Hasi
  // approves by itself (lib/orgHandsOffApproval), so the bell is a notice only.
  const handsOff = row.assignment.caseId ? await handsOffOn(row.assignment.clientOrgId) : false;
  notifyAdmin({
    eventKey: `direct:${req.params.id}:completion_submitted:${now.getTime()}`,
    title: stillEnabled ? "Hasi Direct — Completion Submitted" : "Hasi Direct — Completion from a removed provider",
    body: `${row.assignment.assignmentNumber} — completion submitted${stillEnabled ? "" : " by a provider no longer enabled for this organization"}`
      + (handsOff ? ". Hasi approves it by itself once Lucha confirms the work and the price, with no charge questioned (hands-off); nothing to do." : ""),
    linkPath: `/admin/direct/assignments/${req.params.id}`,
  }).catch(() => {});
  // Price after the work: the organization's manager confirms the provider's price first.
  const priceToConfirm = needsOrgPriceConfirmation(row.assignment);
  notifyOrgAssignmentParticipants(req.params.id, {
    eventKey: `direct:${req.params.id}:completion_submitted:${now.getTime()}`,
    title: priceToConfirm ? "Price to confirm" : "Completion submitted",
    body: priceToConfirm
      ? `${row.assignment.assignmentNumber}: the work is done. A manager needs to confirm the price.`
      : `${row.assignment.assignmentNumber} has been submitted for review`,
    type: "quote",
  }).catch(() => {});

  publishJobEvent({
    directAssignmentId: req.params.id,
    side: "provider",
    eventKey: `direct_completion_submitted:${req.params.id}:${now.getTime()}`,
    // Every update in the chat: what came with the report, and who looks at it next.
    body: `Completion submitted for ${row.assignment.assignmentNumber}`
      + (imageUrls.length ? ` with ${imageUrls.length} photo${imageUrls.length === 1 ? "" : "s"}` : "")
      + (handsOff ? ". Lucha checks the work next." : ". Awaiting HASI review."),
    notificationLevel: "silent",
  }).catch(() => {});

  res.json({ ok: true });
});

// ─── Request clarification from admin ────────────────────────────────────────

router.post("/assignments/:id/clarification", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }

  const { message } = req.body as { message?: string };
  if (!message?.trim()) { res.status(400).json({ error: "Message is required" }); return; }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: pid, actorRole: "provider",
    action: "clarification_request",
    description: `Provider requested clarification: "${message.trim().slice(0, 160)}${message.trim().length > 160 ? "…" : ""}"`,
  });

  // A Lucha case's visit: into the case's Provider conversation, so Lucha hears it and answers there
  // (lib/orgProviderReports). The admin bell is then a notice only.
  const toCase = await postProviderReportToCase(row.assignment, pid, "question", message).catch((err) => {
    logger.warn({ err, assignmentId: req.params.id }, "provider report not posted to the case conversation");
    return null;
  });
  notifyAdmin({
    eventKey: `direct:${req.params.id}:clarification:${Date.now()}`,
    title: "Hasi Direct — Clarification Requested",
    body: `${row.assignment.assignmentNumber}: provider has a question${toCase ? `. Posted in the case conversation for ${toCase.orgName}, who answers there; nothing to do.` : ""}`,
    linkPath: `/admin/direct/assignments/${req.params.id}`,
  }).catch(() => {});

  res.json({ ok: true, ...(toCase ? { sentTo: "organization", orgName: toCase.orgName } : {}) });
});

// ─── Report a problem ─────────────────────────────────────────────────────────

router.post("/assignments/:id/problem", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }

  const { message } = req.body as { message?: string };
  if (!message?.trim()) { res.status(400).json({ error: "Message is required" }); return; }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: pid, actorRole: "provider",
    action: "problem_report",
    description: `Provider reported a problem: "${message.trim().slice(0, 160)}${message.trim().length > 160 ? "…" : ""}"`,
  });

  // A Lucha case's visit: into the case's Provider conversation, so Lucha hears it and answers there
  // (lib/orgProviderReports). The admin bell is then a notice only.
  const toCase = await postProviderReportToCase(row.assignment, pid, "problem", message).catch((err) => {
    logger.warn({ err, assignmentId: req.params.id }, "provider report not posted to the case conversation");
    return null;
  });
  notifyAdmin({
    eventKey: `direct:${req.params.id}:problem:${Date.now()}`,
    title: "Hasi Direct — Problem Reported",
    body: `${row.assignment.assignmentNumber}: provider reported a problem${toCase ? `. Posted in the case conversation for ${toCase.orgName}, who answers there; nothing to do.` : ""}`,
    linkPath: `/admin/direct/assignments/${req.params.id}`,
  }).catch(() => {});

  res.json({ ok: true, ...(toCase ? { sentTo: "organization", orgName: toCase.orgName } : {}) });
});

// ─── Labour price change requests ─────────────────────────────────────────────

// GET /api/provider/direct/assignments/:id/price-change-request
// Returns the most recent price change request for this assignment (or null).
router.get("/assignments/:id/price-change-request", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider" }); return;
  }

  const [pcr] = await db
    .select()
    .from(directLabourPriceRequestsTable)
    .where(eq(directLabourPriceRequestsTable.assignmentId, req.params.id))
    .orderBy(desc(directLabourPriceRequestsTable.createdAt))
    .limit(1);

  res.json(pcr ?? null);
});

// POST /api/provider/direct/assignments/:id/price-change-request
// Submit a new labour price change request.
//
// CONCURRENCY PROTOCOL: acquires SELECT ... FOR UPDATE on the assignment row inside the
// transaction, matching the lock used by admin completion approval. This prevents a PCR
// from being inserted after the assignment has been approved/closed and guarantees that
// currentLabourPrice is derived from the authoritative committed state.
router.post("/assignments/:id/price-change-request", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);

  // Pre-tx fast checks: existence + authorisation (stable data, no lock needed here).
  const preRow = await getInviteAndAssignment(req.params.id, pid);
  if (!preRow) { res.status(404).json({ error: "Not found" }); return; }
  if (preRow.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider" }); return;
  }

  // Validate body fields before entering the transaction.
  const { additionalAmount, reason, extraWorkDescription } = req.body as {
    additionalAmount?: number;
    reason?: string;
    extraWorkDescription?: string;
  };
  const parsed = Number(additionalAmount);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    res.status(400).json({ error: "additionalAmount must be a positive number" }); return;
  }
  if (!reason?.trim()) {
    res.status(400).json({ error: "reason is required" }); return;
  }
  if (!extraWorkDescription?.trim()) {
    res.status(400).json({ error: "extraWorkDescription is required" }); return;
  }

  const ALLOWED_STATUSES = ["in_progress", "changes_requested"];

  // Sentinel error classes for clean 409/404 signalling out of the transaction.
  class LifecycleConflictError extends Error {}
  class PendingConflictError extends Error {}

  const requestId = generateId();
  let assignmentNumber: string | null = null;
  let pcrJob: { caseId: string | null; clientOrgId: string | null } | null = null;

  try {
    await db.transaction(async (tx) => {
      // 1. Lock the assignment row — serializes with concurrent admin completion approval.
      //    Any completion-approval tx that started before this will hold the lock; we wait
      //    for it to commit and then see the resulting status (admin_approved → 409).
      const [current] = await tx
        .select()
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, req.params.id))
        .for("update")
        .limit(1);

      // Re-verify lifecycle and assignment inside the locked context.
      if (!current || current.assignedProviderId !== pid) {
        throw new LifecycleConflictError();
      }
      if (!ALLOWED_STATUSES.includes(current.status)) {
        throw new LifecycleConflictError();
      }

      // 2. Derive currentLabourPrice from the locked row (never from the pre-tx snapshot).
      const currentLabourPrice = current.approvedLabourPrice ?? current.labourPrice ?? 0;
      const proposedTotal = currentLabourPrice + parsed;
      assignmentNumber = current.assignmentNumber;
      pcrJob = { caseId: current.caseId, clientOrgId: current.clientOrgId };

      // 3. Insert the PCR. The partial unique index (dlpr_one_pending_per_assignment_idx)
      //    prevents a second concurrent pending request; map 23505 → PendingConflictError.
      try {
        await tx.insert(directLabourPriceRequestsTable).values({
          id: requestId,
          assignmentId: req.params.id,
          requestedByProviderId: pid,
          status: "pending",
          currentLabourPrice,
          additionalAmount: parsed,
          proposedTotal,
          reason: reason.trim(),
          extraWorkDescription: extraWorkDescription.trim(),
          mediaJson: "[]",
        });
      } catch (err: unknown) {
        const pgErr = err as { code?: string };
        if (pgErr.code === "23505") throw new PendingConflictError();
        throw err;
      }

      // 4. Audit — inside the same transaction so it cannot be persisted without the PCR.
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(),
        assignmentId: req.params.id,
        actor: pid,
        actorRole: "provider",
        action: "price_change_request",
        description: `Provider requested a labour price increase of ${parsed} (current: ${currentLabourPrice}, proposed total: ${proposedTotal})`,
      });
    });
  } catch (e) {
    if (e instanceof LifecycleConflictError) {
      res.status(409).json({ error: "Price change requests can only be submitted while the job is in progress or changes have been requested" }); return;
    }
    if (e instanceof PendingConflictError) {
      res.status(409).json({ error: "A price change request is already pending for this assignment" }); return;
    }
    throw e;
  }

  // Notify admin — best-effort, outside the transaction. Hands-off organizations (a Lucha case): Lucha's
  // manager decides the extra work through the API (scope-decisions), so the bell is a notice only.
  const job = pcrJob as { caseId: string | null; clientOrgId: string | null } | null;
  const pcrHandsOff = job?.caseId ? await handsOffOn(job.clientOrgId) : false;
  notifyAdmin({
    eventKey: `direct:${req.params.id}:price-change-request:${Date.now()}`,
    title: "Hasi Direct — Labour Price Change Request",
    body: `${assignmentNumber ?? req.params.id}: provider requested a labour price change${pcrHandsOff ? ". Lucha's manager approves or declines it (hands-off); nothing to do." : ""}`,
    linkPath: `/admin/direct/assignments/${req.params.id}`,
  }).catch(() => {});

  res.json({ ok: true, requestId });
});

// GET /api/provider/direct/eligible-jobs
// Returns admin-approved assignments that are ready to be included in a direct invoice
const AC_CATEGORY_ID = "cat-003";
const DIRECT_AC_CATEGORY_ID = "dcat-002";
router.get("/eligible-jobs", async (req, res) => {
  const pid = (req as unknown as AuthenticatedRequest).auth?.providerId ?? "";
  const rows = await db
    .select({
      eligibleJob: directEligibleJobsTable,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      assignmentType: directAssignmentsTable.assignmentType,
      categoryId: directAssignmentsTable.categoryId,
      directCategoryId: directAssignmentsTable.directCategoryId,
      orgName: directClientOrganizationsTable.name,
    })
    .from(directEligibleJobsTable)
    .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directEligibleJobsTable.clientOrgId, directClientOrganizationsTable.id))
    .where(and(
      eq(directEligibleJobsTable.providerId, pid),
      isNull(directEligibleJobsTable.invoicedAt),
    ))
    .orderBy(desc(directEligibleJobsTable.eligibleAt));

  res.json(rows.map(r => ({
    ...r.eligibleJob,
    assignmentNumber: r.assignmentNumber,
    propertyName: r.propertyName,
    assignmentType: r.assignmentType,
    clientOrgName: r.orgName,
    invoiceType: r.categoryId === AC_CATEGORY_ID || r.directCategoryId === DIRECT_AC_CATEGORY_ID ? "ac" : "general",
  })));
});

// ─── Invoice period boundary ──────────────────────────────────────────────────
// A new invoice must start after the period already billed.
//
//  - hardMinFromDate  — the day after the last PAID or CORRECTED period. That money
//    is settled, so it can never be billed again; the create route rejects an
//    earlier start date.
//  - suggestedFromDate — the day after the last period that reached a finalized
//    document (finalized, downloaded, provider_marked_sent, paid, corrected). This
//    is what the provider's date form starts from, while still allowing an
//    unpaid invoice to be regenerated or consolidated over its own period.

const DIRECT_INVOICE_ISSUED_STATUSES = ["finalized", "downloaded", "provider_marked_sent", "paid", "corrected"] as const;

/**
 * Open invoices that never produced a document for the client. Only these may be
 * consolidated into a new invoice automatically; anything further along is replaced
 * only when the provider explicitly asks for it (replaceInvoiceId).
 */
const UNISSUED_INVOICE_STATUSES: readonly string[] = ["draft", "finalizing"];

function addOneDay(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
}

/** End of the billing period an invoice covers, falling back to its billing month. */
function invoicePeriodEnd(invoice: { periodEndDate: string | null; billingPeriod: string | null; invoiceDate: string | null }): string | null {
  if (invoice.periodEndDate && DIRECT_INVOICE_DATE_PATTERN.test(invoice.periodEndDate)) return invoice.periodEndDate;
  if (invoice.billingPeriod && /^\d{4}-\d{2}$/.test(invoice.billingPeriod)) {
    const [y, m] = invoice.billingPeriod.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }
  if (invoice.invoiceDate && DIRECT_INVOICE_DATE_PATTERN.test(invoice.invoiceDate)) return invoice.invoiceDate;
  return null;
}

async function getInvoicePeriodBoundary(providerId: string, clientOrgId: string): Promise<{
  hardMinFromDate: string | null;
  suggestedFromDate: string | null;
  lastBilledJobDate: string | null;
  lastInvoice: { invoiceNumber: string | null; status: string; periodStartDate: string | null; periodEndDate: string | null } | null;
}> {
  const invoices = await db
    .select({
      invoiceNumber: directInvoicesTable.invoiceNumber,
      status: directInvoicesTable.status,
      periodStartDate: directInvoicesTable.periodStartDate,
      periodEndDate: directInvoicesTable.periodEndDate,
      billingPeriod: directInvoicesTable.billingPeriod,
      invoiceDate: directInvoicesTable.invoiceDate,
    })
    .from(directInvoicesTable)
    .where(and(
      eq(directInvoicesTable.providerId, providerId),
      eq(directInvoicesTable.clientOrgId, clientOrgId),
      inArray(directInvoicesTable.status, [...DIRECT_INVOICE_ISSUED_STATUSES]),
    ));

  let hardEnd: string | null = null;
  let issuedEnd: string | null = null;
  let lastInvoice: { invoiceNumber: string | null; status: string; periodStartDate: string | null; periodEndDate: string | null } | null = null;

  for (const invoice of invoices) {
    const end = invoicePeriodEnd(invoice);
    if (!end) continue;
    if (!issuedEnd || end > issuedEnd) {
      issuedEnd = end;
      lastInvoice = {
        invoiceNumber: invoice.invoiceNumber,
        status: invoice.status,
        periodStartDate: invoice.periodStartDate,
        periodEndDate: end,
      };
    }
    const isTerminal = (DIRECT_INVOICE_TERMINAL_STATUSES as readonly string[]).includes(invoice.status);
    if (isTerminal && (!hardEnd || end > hardEnd)) hardEnd = end;
  }

  // The real boundary is the last job actually billed, not the period an invoice
  // declared. An invoice dated 25 August may state a period running to the 31st
  // while its last job was completed on the 24th; starting the next invoice on
  // 1 September would then orphan everything finished in between.
  const [lastBilled] = await db
    .select({ completionDate: directAssignmentsTable.completionDate })
    .from(directEligibleJobsTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentsTable.id, directEligibleJobsTable.assignmentId))
    .where(and(
      eq(directEligibleJobsTable.providerId, providerId),
      eq(directEligibleJobsTable.clientOrgId, clientOrgId),
      sql`${directEligibleJobsTable.invoicedAt} IS NOT NULL`,
      sql`${directAssignmentsTable.completionDate} IS NOT NULL`,
    ))
    .orderBy(desc(directAssignmentsTable.completionDate))
    .limit(1);

  const lastBilledJobDate = lastBilled?.completionDate ?? null;
  // Take the LATER of the last billed job and the last invoice's declared period end.
  // The job date alone is not enough: an invoice covering 15-25 August whose last job
  // was completed on the 24th would still overlap a new invoice starting on the 25th,
  // and the new one would consolidate — cancelling an invoice already sent out. Work
  // finished inside the old period but never billed is not lost by starting later,
  // because date-range selection has no lower bound and sweeps it up anyway.
  const boundaryDate = lastBilledJobDate && issuedEnd
    ? (lastBilledJobDate > issuedEnd ? lastBilledJobDate : issuedEnd)
    : (lastBilledJobDate ?? issuedEnd);

  // Once an invoice document exists, the work it billed is closed: the next invoice
  // starts the day after. The one exception is the most recent invoice while it is
  // still unpaid — it may be regenerated over its own period, so the floor is that
  // invoice's own start, never anything earlier.
  let hardMin: string | null = hardEnd ? addOneDay(hardEnd) : null;
  if (boundaryDate && lastInvoice) {
    const lastIsTerminal = (DIRECT_INVOICE_TERMINAL_STATUSES as readonly string[]).includes(lastInvoice.status);
    const floor = lastIsTerminal
      ? addOneDay(boundaryDate)
      : lastInvoice.periodStartDate ?? addOneDay(boundaryDate);
    if (!hardMin || floor > hardMin) hardMin = floor;
  }

  return {
    hardMinFromDate: hardMin,
    suggestedFromDate: boundaryDate ? addOneDay(boundaryDate) : null,
    lastBilledJobDate,
    lastInvoice,
  };
}

// GET /api/provider/direct/invoices/next-period?clientOrgId=...
// Where the next invoice should start, and the earliest date it may start.
router.get("/invoices/next-period", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const clientOrgId = typeof req.query.clientOrgId === "string" ? req.query.clientOrgId : "";
  if (!clientOrgId) { res.status(400).json({ error: "clientOrgId is required" }); return; }
  res.json(await getInvoicePeriodBoundary(pid, clientOrgId));
});

// ─── Direct Invoice routes ─────────────────────────────────────────────────────
// All routes mounted under /api/provider/direct/invoices

const objectStorageService = new ObjectStorageService();

// ── Proof token helper ────────────────────────────────────────────────────────
// Ensures a stable proof token exists for an assignment.
// Re-uses the existing non-revoked token; creates (or refreshes a revoked one) otherwise.
async function ensureProofToken(assignmentId: string): Promise<string> {
  const [existing] = await db
    .select({ token: directProofTokensTable.token })
    .from(directProofTokensTable)
    .where(and(
      eq(directProofTokensTable.assignmentId, assignmentId),
      isNull(directProofTokensTable.revokedAt),
    ))
    .limit(1);
  if (existing) return existing.token;

  // No valid token — create one (or refresh a revoked row via upsert)
  const newToken = randomBytes(32).toString("hex");
  const newId = randomBytes(8).toString("hex"); // short random id
  await db.execute(sql`
    INSERT INTO direct_proof_tokens (id, assignment_id, token, created_at)
    VALUES (${newId}, ${assignmentId}, ${newToken}, NOW())
    ON CONFLICT (assignment_id) DO UPDATE
    SET id = ${newId}, token = ${newToken}, revoked_at = NULL, revoked_by = NULL, created_at = NOW()
  `);
  return newToken;
}

/**
 * Regeneration can refresh document layout, not proof permissions. This
 * read-only lookup intentionally leaves missing and revoked proof links alone.
 */
async function getActiveProofToken(assignmentId: string): Promise<string | null> {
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

async function ensureInvoiceProofToken(invoiceId: string): Promise<string | null> {
  const invoiceAssignments = await db
    .select({ luchaPropertyId: directAssignmentsTable.luchaPropertyId })
    .from(directInvoiceJobsTable)
    .innerJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId));
  const luchaCount = invoiceAssignments.filter(row => row.luchaPropertyId).length;
  if (luchaCount > 0 && luchaCount < invoiceAssignments.length) {
    // A combined QR would leak a mixed client invoice context. Individual proof
    // links remain available and are authorized independently.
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

async function getActiveInvoiceProofToken(invoiceId: string): Promise<string | null> {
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

/** Count video entries in a completionImagesJson string. */
function countVideosInJson(jsonStr: string | null | undefined): number {
  const parsed: unknown[] = (() => { try { return JSON.parse(jsonStr ?? "[]"); } catch { return []; } })();
  return parsed.filter(entry => {
    if (entry && typeof entry === "object" && (entry as Record<string, unknown>).mediaType === "video") return true;
    return false;
  }).length;
}

// Helper: load an invoice that belongs to the calling provider
async function getProviderInvoice(id: string, pid: string) {
  const [inv] = await db.select().from(directInvoicesTable)
    .where(and(eq(directInvoicesTable.id, id), eq(directInvoicesTable.providerId, pid)))
    .limit(1);
  return inv ?? null;
}

// Helper: load jobs for an invoice (includes category name + all photo arrays)
async function getInvoiceJobs(invoiceId: string) {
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
    // Before photos (assignment brief media)
    mediaJson: directAssignmentsTable.mediaJson,
    // Progress notes (each note has an imagesJson array)
    progressNotesJson: directAssignmentsTable.progressNotesJson,
    // Direct category first, with legacy service category fallback for older jobs.
    categoryName: sql<string | null>`coalesce(${directCategoriesTable.name}, ${serviceCategoriesTable.name})`,
  })
    .from(directInvoiceJobsTable)
    .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
    .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId))
    .orderBy(directInvoiceJobsTable.createdAt);
}

// GET /api/provider/direct/invoices  — list all direct invoices for the provider
router.get("/invoices", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const invoices = await db.select().from(directInvoicesTable)
    .where(eq(directInvoicesTable.providerId, pid))
    .orderBy(desc(directInvoicesTable.createdAt));

  // Attach job counts
  const result = await Promise.all(invoices.map(async inv => {
    const jobs = await getInvoiceJobs(inv.id);
    return { ...inv, jobCount: jobs.length };
  }));
  res.json(result);
});

// POST /api/provider/direct/invoices  — create a draft invoice
// Supports two modes:
//   1. Date-range mode: pass fromDate + toDate (YYYY-MM-DD). The server auto-selects all
//      eligible uninvoiced jobs in that window for the given clientOrgId + invoiceType.
//   2. Explicit-IDs mode: pass eligibleJobIds (existing behaviour, kept for compatibility).
router.post("/invoices", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const { clientOrgId, billingPeriod, eligibleJobIds, fromDate, toDate, language, invoiceDate, invoiceType, replaceInvoiceId } = req.body ?? {};

  if (!clientOrgId) {
    res.status(400).json({ error: "clientOrgId is required" });
    return;
  }

  // invoiceType is accepted for backward-compatibility but no longer enforced —
  // AC and general maintenance jobs can appear on the same invoice.
  const resolvedInvoiceType: string = "general_maintenance";
  if ((fromDate != null || toDate != null)
    && !isValidDirectInvoiceDateRange(fromDate, toDate)) {
    res.status(400).json({ error: "fromDate and toDate must be valid YYYY-MM-DD values with fromDate on or before toDate" });
    return;
  }

  // A settled period can never be billed again.
  if (fromDate) {
    const boundary = await getInvoicePeriodBoundary(pid, String(clientOrgId));
    if (boundary.hardMinFromDate && String(fromDate) < boundary.hardMinFromDate) {
      res.status(400).json({
        error: `${boundary.lastInvoice?.invoiceNumber ?? "A previous invoice"} was already generated for the period up to ${boundary.lastInvoice?.periodEndDate}. This invoice must start on ${boundary.hardMinFromDate} or later.`,
        minFromDate: boundary.hardMinFromDate,
      });
      return;
    }
  }

  // Paid/corrected invoice history is permanent. Keep the links and legacy
  // eligible-job pointers out of every new provider-created draft as well as
  // admin-created drafts.
  const terminalInvoiceJobRows = await db
    .select({ eligibleJobId: directInvoiceJobsTable.eligibleJobId })
    .from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
    .where(and(
      eq(directInvoicesTable.providerId, pid),
      eq(directInvoicesTable.clientOrgId, clientOrgId),
      inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
    ));
  const legacyTerminalJobRows = await db
    .select({ eligibleJobId: directEligibleJobsTable.id })
    .from(directEligibleJobsTable)
    .innerJoin(directInvoicesTable, eq(directEligibleJobsTable.invoiceId, directInvoicesTable.id))
    .where(and(
      eq(directEligibleJobsTable.providerId, pid),
      eq(directEligibleJobsTable.clientOrgId, clientOrgId),
      inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
    ));
  const terminalJobIds = new Set([
    ...terminalInvoiceJobRows.map(row => row.eligibleJobId),
    ...legacyTerminalJobRows.map(row => row.eligibleJobId),
  ]);

  let jobs: Array<{
    eligibleJob: typeof directEligibleJobsTable.$inferSelect;
    categoryId: string | null;
    directCategoryId: string | null;
    completionBreakdownJson: string | null;
    completionDate: string | null;
  }>;
  // Jobs completed before fromDate that no invoice had picked up — reported back so
  // the provider can see the new invoice is catching up on older work.
  let earlierJobsIncluded = 0;

  if (fromDate && toDate) {
    // ── Date-range mode ──────────────────────────────────────────────────────
    // Auto-select all eligible uninvoiced jobs in the given date range that are not
    // already claimed by an active (non-cancelled) invoice.

    // Consolidate: cancel the open invoices this new one actually replaces, so their
    // jobs become available for inclusion in the new draft — mirrors the admin
    // behaviour. Only invoices whose period overlaps the requested range are taken:
    // an invoice already generated for an earlier period keeps standing instead of
    // being cancelled and re-billed. An invoice with no recorded period (older rows)
    // is still consolidated, as it was before.
    const OPEN_STATUSES = [...DIRECT_INVOICE_OPEN_STATUSES];
    const openInvoiceRows = await db
      .select({
        id: directInvoicesTable.id,
        status: directInvoicesTable.status,
        periodStartDate: directInvoicesTable.periodStartDate,
        periodEndDate: directInvoicesTable.periodEndDate,
        billingPeriod: directInvoicesTable.billingPeriod,
        invoiceDate: directInvoicesTable.invoiceDate,
      })
      .from(directInvoicesTable)
      .where(and(
        eq(directInvoicesTable.providerId, pid),
        eq(directInvoicesTable.clientOrgId, clientOrgId),
        inArray(directInvoicesTable.status, OPEN_STATUSES),
      ));
    const openInvoices = openInvoiceRows.filter(invoice => {
      // An invoice the provider explicitly chose to regenerate is always replaced.
      if (replaceInvoiceId && invoice.id === String(replaceInvoiceId)) return true;
      // Otherwise only invoices that never became a document may be absorbed. Once an
      // invoice is finalized, downloaded or marked sent, the client has it: cancelling
      // it as a side effect of generating the next one destroys its job links and puts
      // work that was already billed — and possibly paid — back into the unbilled pool.
      if (!UNISSUED_INVOICE_STATUSES.includes(invoice.status)) return false;
      const start = invoice.periodStartDate;
      const end = invoicePeriodEnd(invoice);
      if (!start || !end) return true; // no recorded period — behave as before
      return start <= String(toDate) && end >= String(fromDate);
    });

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

        if (draftIds.length > 0) {
          await tx.delete(directInvoiceJobsTable).where(inArray(directInvoiceJobsTable.invoiceId, draftIds));
          await tx.delete(directInvoicesTable).where(inArray(directInvoicesTable.id, draftIds));
        }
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

      for (const inv of openInvoices.filter(i => i.status !== "draft")) {
        await logAudit({ actor: pid, actorRole: "provider", action: "cancel_direct_invoice", entityType: "direct_invoice", entityId: inv.id, description: `Invoice consolidated into new draft by provider ${pid}, org ${clientOrgId}` });
      }
    }

    // Find job IDs already claimed by any OPEN invoice so we can exclude them.
    const OPEN_INVOICE_STATUSES = [...DIRECT_INVOICE_OPEN_STATUSES];
    const ownedRows = await db
      .select({ eligibleJobId: directInvoiceJobsTable.eligibleJobId })
      .from(directInvoiceJobsTable)
      .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
      .where(inArray(directInvoicesTable.status, OPEN_INVOICE_STATUSES));
    const ownedIds = ownedRows.map(r => r.eligibleJobId);

    const conditions: ReturnType<typeof eq>[] = [
      eq(directEligibleJobsTable.providerId, pid) as any,
      eq(directEligibleJobsTable.clientOrgId, clientOrgId) as any,
      ...(terminalJobIds.size > 0 ? [notInArray(directEligibleJobsTable.id, [...terminalJobIds]) as any] : []),
      // Note: we intentionally do NOT filter isNull(invoicedAt) here.
      // Double-booking is prevented by the ownedIds exclusion above.
      // Filtering on invoicedAt would silently drop jobs whose invoice was
      // cancelled without clearing invoiced_at (e.g. consolidation of a
      // finalized invoice where invoiced_at was not reset).
      // Filter by the assignment's completion date (service date on invoice), not eligibleAt.
      // eligibleAt is a UTC timestamp that can roll into the next calendar day for evening approvals.
      // completionDate is stored as "YYYY-MM-DD" so string comparison is correct and timezone-safe.
      // No lower bound on the completion date. Everything approved and not yet
      // billed belongs on this invoice, including work finished before fromDate
      // that no finalized invoice ever picked up — otherwise such a job is
      // stranded forever, since each new invoice starts after the last one.
      // Double billing stays impossible: jobs on a terminal invoice are excluded
      // by terminalJobIds and jobs on an open invoice by ownedIds.
      lte(directAssignmentsTable.completionDate, toDate as string) as any,
      ...(ownedIds.length > 0 ? [notInArray(directEligibleJobsTable.id, ownedIds) as any] : []),
    ];

    jobs = await db
      .select({
        eligibleJob: directEligibleJobsTable,
        categoryId: directAssignmentsTable.categoryId,
        directCategoryId: directAssignmentsTable.directCategoryId,
        completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
        completionWorkLinesJson: directAssignmentsTable.completionWorkLinesJson,
        completionDate: directAssignmentsTable.completionDate,
      })
      .from(directEligibleJobsTable)
      .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
      .where(and(...conditions));

    if (jobs.length === 0) {
      res.status(400).json({ error: "No eligible jobs found in this date range. Jobs may already be invoiced or none exist for this period." });
      return;
    }
    earlierJobsIncluded = jobs.filter(row => {
      const completed = row.completionDate;
      return !!completed && completed < String(fromDate);
    }).length;

  } else if (Array.isArray(eligibleJobIds) && eligibleJobIds.length > 0) {
    // ── Explicit job-IDs mode (existing behaviour) ───────────────────────────
    jobs = await db
      .select({
        eligibleJob: directEligibleJobsTable,
        categoryId: directAssignmentsTable.categoryId,
        directCategoryId: directAssignmentsTable.directCategoryId,
        completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
        completionWorkLinesJson: directAssignmentsTable.completionWorkLinesJson,
        completionDate: directAssignmentsTable.completionDate,
      })
      .from(directEligibleJobsTable)
      .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
      .where(and(
        inArray(directEligibleJobsTable.id, eligibleJobIds),
        eq(directEligibleJobsTable.providerId, pid),
        eq(directEligibleJobsTable.clientOrgId, clientOrgId),
        ...(terminalJobIds.size > 0 ? [notInArray(directEligibleJobsTable.id, [...terminalJobIds]) as any] : []),
        // No isNull(invoicedAt) — double-booking is checked via the ownedIds guard below
      ));

    if (jobs.length !== eligibleJobIds.length) {
      res.status(400).json({ error: "One or more jobs are invalid, already invoiced, paid, or belong to a different client" });
      return;
    }

    // Guard against duplicate open invoices.
    const OPEN_INVOICE_STATUSES_EXPLICIT = [...DIRECT_INVOICE_OPEN_STATUSES];
    const alreadyOwned = await db
      .select({ eligibleJobId: directInvoiceJobsTable.eligibleJobId })
      .from(directInvoiceJobsTable)
      .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
      .where(and(
        inArray(directInvoiceJobsTable.eligibleJobId, jobs.map(r => r.eligibleJob.id)),
        inArray(directInvoicesTable.status, OPEN_INVOICE_STATUSES_EXPLICIT),
      ))
      .limit(1);
    if (alreadyOwned.length > 0) {
      res.status(409).json({ error: "One or more jobs are already included in an active invoice. Cancel that invoice before creating a new one." });
      return;
    }

  } else {
    res.status(400).json({ error: "Either fromDate + toDate, or at least one eligibleJobId, is required" });
    return;
  }

  // Get provider template for currency
  const [template] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, pid)).limit(1);
  const currency = jobs[0]?.eligibleJob?.approvedAmount !== undefined
    ? (template?.defaultCurrency ?? "AWG")
    : "AWG";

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
  // Tax is no longer calculated from the template — providers manage it off-platform.
  const taxAmount = 0;
  const totalAmount = subtotal + taxAmount;

  const eligibleIds = jobs.map(r => r.eligibleJob.id);

  // Derive billing period: explicit value wins, then fromDate month, then null
  const resolvedBillingPeriod = billingPeriod ?? (fromDate ? (fromDate as string).slice(0, 7) : null);

  // Create invoice + junction rows atomically.
  // Before inserting the new junction rows, the transaction deletes any stale rows from
  // CANCELLED invoices for these eligible jobs. Cancellation preserves the invoice record
  // itself for audit/history but releases ownership of its jobs so they can be re-invoiced.
  // The DB-level unique index on eligible_job_id is then the race-safe last-line guard:
  // a concurrent draft that races past the application-level pre-check above will fail
  // on the unique index, which we translate to 409.
  let invoice: typeof directInvoicesTable.$inferSelect;
  try {
    const invoiceId = generateId();
    const result = await db.transaction(async (tx) => {
      // Only cancelled invoices release their job links. Paid and corrected invoice
      // links remain permanent billing history.
      const releasedJunctionIds = await tx
        .select({ id: directInvoiceJobsTable.id })
        .from(directInvoiceJobsTable)
        .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
        .where(and(
          inArray(directInvoiceJobsTable.eligibleJobId, eligibleIds),
          eq(directInvoicesTable.status, "cancelled"),
        ));
      if (releasedJunctionIds.length > 0) {
        await tx.delete(directInvoiceJobsTable)
          .where(inArray(directInvoiceJobsTable.id, releasedJunctionIds.map(r => r.id)));
      }

      const [inv] = await tx.insert(directInvoicesTable).values({
        id: invoiceId,
        providerId: pid,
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
    // PostgreSQL unique_violation = 23505; Drizzle wraps it, so check both err and err.cause
    const pgCode = err?.code ?? err?.cause?.code ?? err?.cause?.cause?.code;
    const pgConstraint = err?.constraint ?? err?.cause?.constraint ?? (err?.message ?? "");
    if (pgCode === "23505" && String(pgConstraint).includes("eligible_job_id")) {
      res.status(409).json({ error: "One or more jobs are already included in another invoice" });
      return;
    }
    throw err;
  }

  res.status(201).json({
    ...invoice,
    earlierJobsIncluded,
    reconciliation: {
      approvedAmount: financialTotals.approvedAmount,
      labourAmount: financialTotals.labourAmount,
      materialsAmount: financialTotals.materialsAmount,
      receiptsAmount: financialTotals.receiptsAmount,
      totalAmount: financialTotals.totalAmount,
    },
  });
});

// GET /api/provider/direct/invoices/:id  — get invoice with job details
router.get("/invoices/:id", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const inv = await getProviderInvoice(req.params.id, pid);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }

  const jobs = await getInvoiceJobs(inv.id);
  const [org] = await db.select({
    name: directClientOrganizationsTable.name,
    financeEmail: directClientOrganizationsTable.financeEmail,
    billingAddress: directClientOrganizationsTable.billingAddress,
    defaultCurrency: directClientOrganizationsTable.defaultCurrency,
    invoiceSchedule: directClientOrganizationsTable.invoiceSchedule,
    invoiceCutoffDay: directClientOrganizationsTable.invoiceCutoffDay,
  }).from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, inv.clientOrgId)).limit(1);

  res.json({ ...inv, jobs: jobs.map(r => ({ ...r.job, assignmentNumber: r.assignmentNumber, propertyName: r.propertyName, completionDate: r.completionDate, completionDescription: r.completionDescription })), clientOrg: org ?? null });
});

// PATCH /api/provider/direct/invoices/:id  — update a draft invoice
router.patch("/invoices/:id", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const inv = await getProviderInvoice(req.params.id, pid);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  if (inv.status !== "draft") {
    res.status(400).json({ error: inv.status === "finalized" ? "Cannot edit a finalized invoice" : "Invoice is currently being finalized" });
    return;
  }

  const updates: Record<string, unknown> = {};
  const allowed = ["billingPeriod", "language", "invoiceDate"];
  for (const f of allowed) {
    if (req.body[f] !== undefined) updates[f] = req.body[f];
  }

  // Optionally update job selection
  if (Array.isArray(req.body.eligibleJobIds)) {
    const newJobIds: string[] = req.body.eligibleJobIds;
    if (newJobIds.length === 0) { res.status(400).json({ error: "Must include at least one job" }); return; }

    // Validate all replacement jobs: belong to this provider, the SAME client org as the
    // invoice, and are not yet invoiced. Join assignments to get categoryId for type check.
    const jobs = await db
      .select({
        id: directEligibleJobsTable.id,
        assignmentId: directEligibleJobsTable.assignmentId,
        approvedAmount: directEligibleJobsTable.approvedAmount,
        categoryId: directAssignmentsTable.categoryId,
        directCategoryId: directAssignmentsTable.directCategoryId,
        completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
        completionWorkLinesJson: directAssignmentsTable.completionWorkLinesJson,
      })
      .from(directEligibleJobsTable)
      .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
      .where(and(
        inArray(directEligibleJobsTable.id, newJobIds),
        eq(directEligibleJobsTable.providerId, pid),
        eq(directEligibleJobsTable.clientOrgId, inv.clientOrgId), // enforce same client
        // No isNull(invoicedAt) — the ownedIds guard below handles double-booking
      ));
    if (jobs.length !== newJobIds.length) {
      res.status(400).json({ error: "One or more jobs are invalid, already invoiced, or belong to a different client" }); return;
    }

    // Guard: reject any replacement job already owned by another open invoice.
    // This is the same invariant enforced at creation time; we exclude the current invoice
    // because its own junction rows will be deleted before the new ones are inserted.
    const OPEN_INVOICE_STATUSES_UPDATE = [...DIRECT_INVOICE_OPEN_STATUSES];
    const alreadyOwnedByOther = await db
      .select({ eligibleJobId: directInvoiceJobsTable.eligibleJobId })
      .from(directInvoiceJobsTable)
      .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
      .where(and(
        inArray(directInvoiceJobsTable.eligibleJobId, jobs.map(j => j.id)),
        ne(directInvoicesTable.id, inv.id),             // exclude this invoice's own rows
        inArray(directInvoicesTable.status, OPEN_INVOICE_STATUSES_UPDATE),
      ))
      .limit(1);
    if (alreadyOwnedByOther.length > 0) {
      res.status(409).json({ error: "One or more replacement jobs are already included in another active invoice." });
      return;
    }

    const replacementJobIds = jobs.map(job => job.id);
    const terminalJunctionRows = await db
      .select({ eligibleJobId: directInvoiceJobsTable.eligibleJobId })
      .from(directInvoiceJobsTable)
      .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
      .where(and(
        inArray(directInvoiceJobsTable.eligibleJobId, replacementJobIds),
        ne(directInvoicesTable.id, inv.id),
        inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
      ));
    const terminalLegacyRows = await db
      .select({ eligibleJobId: directEligibleJobsTable.id })
      .from(directEligibleJobsTable)
      .innerJoin(directInvoicesTable, eq(directEligibleJobsTable.invoiceId, directInvoicesTable.id))
      .where(and(
        inArray(directEligibleJobsTable.id, replacementJobIds),
        inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
      ));
    if (terminalJunctionRows.length > 0 || terminalLegacyRows.length > 0) {
      res.status(409).json({ error: "One or more replacement jobs are already part of paid or corrected invoice history." });
      return;
    }

    const replacementAssignmentIds = jobs.map(job => job.assignmentId);
    const replacementReceipts = replacementAssignmentIds.length > 0
      ? await db.select({
          assignmentId: directJobReceiptsTable.assignmentId,
          amountLocal: directJobReceiptsTable.amountLocal,
          supplier: directJobReceiptsTable.supplier,
          description: directJobReceiptsTable.description,
        })
        .from(directJobReceiptsTable)
        .where(inArray(directJobReceiptsTable.assignmentId, replacementAssignmentIds))
      : [];
    const receiptsByAssignment = new Map<string, typeof replacementReceipts>();
    for (const receipt of replacementReceipts) {
      const receipts = receiptsByAssignment.get(receipt.assignmentId) ?? [];
      receipts.push(receipt);
      receiptsByAssignment.set(receipt.assignmentId, receipts);
    }
    const totals = sumDirectInvoiceFinancials(jobs.map(job => calculateDirectInvoiceJobFinancials({
      approvedAmount: job.approvedAmount,
      completionBreakdownJson: job.completionBreakdownJson,
      receipts: receiptsByAssignment.get(job.assignmentId),
    })));
    updates["subtotal"] = totals.totalAmount;
    updates["taxAmount"] = 0;
    updates["totalAmount"] = totals.totalAmount;

    // Replace junction rows + update invoice totals/status guard in a single transaction.
    // Matching on status='draft' here makes the whole PATCH atomic: if finalization has
    // taken the invoice to 'finalizing' between the top check and now, the UPDATE returns
    // nothing and we 409 without any junction rows having been modified.
    // The DB-level UNIQUE constraint on eligible_job_id handles concurrent racing drafts.
    let updated: typeof directInvoicesTable.$inferSelect | null;
    try {
      updated = await db.transaction(async tx => {
        await tx.delete(directInvoiceJobsTable).where(eq(directInvoiceJobsTable.invoiceId, inv.id));
        await tx.insert(directInvoiceJobsTable).values(
          jobs.map(j => ({ id: generateId(), invoiceId: inv.id, eligibleJobId: j.id, assignmentId: j.assignmentId, approvedAmount: j.approvedAmount }))
        );
        const [result] = await tx.update(directInvoicesTable)
          .set(updates)
          .where(and(eq(directInvoicesTable.id, inv.id), eq(directInvoicesTable.status, "draft")))
          .returning();
        return result ?? null;
      });
    } catch (err: any) {
      const pgCode = err?.code ?? err?.cause?.code ?? err?.cause?.cause?.code;
      const pgConstraint = err?.constraint ?? err?.cause?.constraint ?? (err?.message ?? "");
      if (pgCode === "23505" && String(pgConstraint).includes("eligible_job_id")) {
        res.status(409).json({ error: "One or more jobs are already included in another invoice" }); return;
      }
      throw err;
    }
    if (!updated) { res.status(409).json({ error: "Invoice is no longer editable" }); return; }
    res.json(updated);
    return;
  }

  // Scalar-field-only update (no job replacement) — still guard on 'draft' status
  if (Object.keys(updates).length === 0) { res.json(inv); return; }
  const [updated] = await db.update(directInvoicesTable)
    .set(updates)
    .where(and(eq(directInvoicesTable.id, inv.id), eq(directInvoicesTable.status, "draft")))
    .returning();
  if (!updated) { res.status(409).json({ error: "Invoice is no longer editable" }); return; }
  res.json(updated);
});

// DELETE /api/provider/direct/invoices/:id  — delete a draft invoice
router.delete("/invoices/:id", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const inv = await getProviderInvoice(req.params.id, pid);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  if (inv.status !== "draft") {
    res.status(400).json({ error: inv.status === "finalized" ? "Cannot delete a finalized invoice" : "Cannot delete while finalization is in progress" });
    return;
  }
  await db.delete(directInvoiceJobsTable).where(eq(directInvoiceJobsTable.invoiceId, inv.id));
  // Conditional delete: only succeeds if still in 'draft' state
  const deleted = await db.delete(directInvoicesTable)
    .where(and(eq(directInvoicesTable.id, inv.id), eq(directInvoicesTable.status, "draft")))
    .returning();
  if (deleted.length === 0) { res.status(409).json({ error: "Invoice is no longer deletable" }); return; }
  res.json({ ok: true });
});

// POST /api/provider/direct/invoices/:id/finalize  — generate PDFs and lock
//
// Safety contract (prevents PATCH/finalize races and double-invoicing):
//   Step A  — validate preconditions (read-only)
//   Step B  — atomic status lock: transition invoice 'draft'→'finalizing' via a conditional
//             UPDATE inside a transaction; snapshot junction rows from the same transaction.
//             Concurrent PATCH/DELETE/finalize on the same invoice will find status ≠ 'draft'
//             and be rejected.  On any subsequent failure, invoice is reverted to 'draft'.
//   Step C  — lock invoice-sequence row → obtain invoice number
//   Step D  — generate both PDFs using the locked job snapshot (pure computation)
//   Step E  — upload both PDFs to object storage
//   Step F  — commit transaction: FOR UPDATE NOWAIT on eligible-job rows, verify none
//             invoiced, mark invoiced, update assignments, set invoice 'finalized'
//   Step G  — on any failure in C–F: revert invoice to 'draft'; cleanup uploaded objects
router.post("/invoices/:id/finalize", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const inv = await getProviderInvoice(req.params.id, pid);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  if (inv.status === "finalized") { res.status(400).json({ error: "Invoice is already finalized" }); return; }
  if (inv.status === "finalizing") { res.status(409).json({ error: "Finalization already in progress. Please wait or refresh." }); return; }

  // ── Step A: precondition checks (read-only) ───────────────────────────────────
  const [template] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, pid)).limit(1);
  if (!template || (!template.kvkNumber && !template.persoonsnummer)) {
    res.status(422).json({ error: "Invoice template is incomplete. Please add KVK number or Persoonsnummer before finalizing." });
    return;
  }
  if (!template.bankAccountNumber || !template.accountHolderName) {
    res.status(422).json({ error: "Invoice template is missing bank account details. Please complete your invoice template." });
    return;
  }

  const [org] = await db.select().from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, inv.clientOrgId)).limit(1);
  if (!org) { res.status(422).json({ error: "Client organization not found" }); return; }

  const [profile] = await db.select({
    displayName: providerProfilesTable.displayName,
    companyName: providerProfilesTable.companyName,
    legalFirstName: providerProfilesTable.legalFirstName,
    legalLastName: providerProfilesTable.legalLastName,
  }).from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);

  // ── Step B: atomic status lock + junction snapshot ────────────────────────────
  // Transition 'draft'→'finalizing' inside a transaction, then snapshot the junction
  // rows.  This prevents any concurrent PATCH/DELETE from altering the job list while
  // we generate PDFs or upload files.  If the UPDATE finds status ≠ 'draft', another
  // concurrent finalize already won — return 409.
  let jobSnapshot: Awaited<ReturnType<typeof getInvoiceJobs>>;
  try {
    jobSnapshot = await db.transaction(async tx => {
      const [locked] = await tx.update(directInvoicesTable)
        .set({ status: "finalizing" })
        .where(and(eq(directInvoicesTable.id, inv.id), eq(directInvoicesTable.status, "draft")))
        .returning({ id: directInvoicesTable.id });
      if (!locked) throw Object.assign(new Error("LOCK_FAILED"), { code: "LOCK_FAILED" });

      // Snapshot junction rows through `tx` (not global `db`) so the read is
      // part of this transaction and cannot observe uncommitted PATCH mutations.
      const snapshot = await tx.select({
        job: directInvoiceJobsTable,
        assignmentNumber: directAssignmentsTable.assignmentNumber,
        propertyName: directAssignmentsTable.propertyName,
        completionDate: directAssignmentsTable.completionDate,
        completionDescription: directAssignmentsTable.completionDescription,
        completionImagesJson: directAssignmentsTable.completionImagesJson,
        completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
        completionWorkLinesJson: directAssignmentsTable.completionWorkLinesJson,
        completionReceiptUrl: directAssignmentsTable.completionReceiptUrl,
        // Before photos (assignment brief media) + progress notes for work report
        mediaJson: directAssignmentsTable.mediaJson,
        progressNotesJson: directAssignmentsTable.progressNotesJson,
         // Direct category first, with legacy service category fallback for older jobs.
         categoryName: sql<string | null>`coalesce(${directCategoriesTable.name}, ${serviceCategoriesTable.name})`,
      })
        .from(directInvoiceJobsTable)
        .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
        .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
        .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
        .where(eq(directInvoiceJobsTable.invoiceId, inv.id))
        .orderBy(directInvoiceJobsTable.createdAt);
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
      res.status(409).json({ error: "Invoice is no longer in draft state. Refresh and try again." });
    } else {
      console.error("Direct invoice: status lock failed", err);
      res.status(500).json({ error: "Failed to begin finalization. Please try again." });
    }
    return;
  }

  if (jobSnapshot.length === 0) {
    // Revert immediately — no jobs
    await db.update(directInvoicesTable).set({ status: "draft" }).where(eq(directInvoicesTable.id, inv.id)).catch(() => null);
    res.status(422).json({ error: "Invoice has no jobs" });
    return;
  }

  const finalizedAt = new Date();
  const invoiceDate = inv.invoiceDate ?? finalizedAt.toISOString().slice(0, 10);
  const prefix = template.invoicePrefix ?? "INV";
  const eligibleIds = jobSnapshot.map(r => r.job.eligibleJobId);
  const assignmentIds = jobSnapshot.map(r => r.job.assignmentId);

  // Helper to revert invoice to 'draft' on any subsequent failure
  const revertToDraft = () =>
    db.update(directInvoicesTable).set({ status: "draft" }).where(eq(directInvoicesTable.id, inv.id)).catch(() => null);

  // ── Step C: lock sequence number ──────────────────────────────────────────────
  let invoiceNumber: string;
  try {
    invoiceNumber = await db.transaction(tx => allocateDirectInvoiceNumber(tx, pid, prefix));
  } catch (err) {
    console.error("Direct invoice: sequence lock failed", err);
    await revertToDraft();
    res.status(500).json({ error: "Failed to allocate invoice number. Please try again." });
    return;
  }

  // ── Step D: generate PDFs using the locked job snapshot (pure, no IO side effects) ───
  // Keep every operation after the status lock inside the recovery boundary. A
  // receipt, token, or media failure must put the invoice back in draft state.
  let finalizeTotal = 0;
  let invoicePdfBuffer: Buffer | null = null;
  let proofPdfBuffer: Buffer | null = null;
  try {
  // Batch-fetch receipts so their amounts appear in the materials column and invoice total.
  const finalizeAssignmentIds = jobSnapshot.map(r => r.job.assignmentId).filter(Boolean) as string[];
  const finalizeReceiptRows = finalizeAssignmentIds.length > 0
    ? await db.select({ assignmentId: directJobReceiptsTable.assignmentId, amountLocal: directJobReceiptsTable.amountLocal, supplier: directJobReceiptsTable.supplier, description: directJobReceiptsTable.description })
        .from(directJobReceiptsTable)
        .where(inArray(directJobReceiptsTable.assignmentId, finalizeAssignmentIds))
    : [];
  const finalizeReceiptsByAssignment = new Map<string, Array<{ label: string; amount: number }>>();
  for (const row of finalizeReceiptRows) {
    if (row.assignmentId) {
      const existing = finalizeReceiptsByAssignment.get(row.assignmentId) ?? [];
      const label = row.supplier?.trim() || row.description?.trim() || "Receipt";
      existing.push({ label, amount: row.amountLocal ?? 0 });
      finalizeReceiptsByAssignment.set(row.assignmentId, existing);
    }
  }

  const invoiceProofToken = await ensureInvoiceProofToken(inv.id);
  const invoiceProofPageUrl = invoiceProofToken
    ? `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/proof/invoice/${invoiceProofToken}`
    : undefined;
   const lineItems = await Promise.all(jobSnapshot.map(async r => {
     const financials = calculateDirectInvoiceJobFinancials({
       approvedAmount: r.job.approvedAmount,
       completionBreakdownJson: r.completionBreakdownJson,
       receipts: finalizeReceiptsByAssignment.get(r.job.assignmentId ?? ""),
     });
    const proofToken = await ensureProofToken(r.job.assignmentId);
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
  const labourSubtotal = lineItems.reduce((s, l) => s + l.labourAmount, 0);
  const materialsSubtotal = lineItems.reduce((s, l) => s + l.materialsAmount, 0);
  finalizeTotal = labourSubtotal + materialsSubtotal;

  const kvkDisplay = template.kvkNumber
    ? `KVK: ${template.kvkNumber}`
    : template.persoonsnummer
      ? `Persoonsnummer: ${template.persoonsnummer}`
      : undefined;
    async function prepareFinalizeImage(
      rawPath: string,
      operationName: string,
      flatten = false,
    ): Promise<Buffer> {
      const normalizedPath = objectStorageService.normalizeObjectEntityPath(rawPath);
      if (!normalizedPath.startsWith("/objects/")) throw new Error("Image is not stored in private object storage");
      const file = await objectStorageService.getObjectEntityFile(normalizedPath, false);
      const downloaded = await objectStorageService.downloadFileToBuffer(file, {
        maxBytes: REGENERATION_SOURCE_IMAGE_MAX_BYTES,
        timeoutMs: REGENERATION_MEDIA_TIMEOUT_MS,
      });
      const image = sharp(downloaded, { limitInputPixels: REGENERATION_IMAGE_MAX_PIXELS })
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
      if (flatten) image.flatten({ background: { r: 255, g: 255, b: 255 } });
      return withRegenerationTimeout(
        image.jpeg({ quality: flatten ? 80 : 75, progressive: true }).toBuffer(),
        REGENERATION_MEDIA_TIMEOUT_MS,
        `${operationName} processing`,
        () => image.destroy(),
      );
    }

    const proofJobs = await mapWithRegenerationConcurrency(jobSnapshot, 1, async r => {
      // Helper: convert a list of object-storage URLs to JPEG buffers
      async function fetchPhotoBuffers(urls: string[], maxPhotos = 6): Promise<{ buffer: Buffer; mimeType: string }[]> {
        const buffers: { buffer: Buffer; mimeType: string }[] = [];
        for (const rawUrl of urls.slice(0, maxPhotos)) {
          const normalizedUrl = objectStorageService.normalizeObjectEntityPath(rawUrl);
          if (!normalizedUrl.startsWith("/objects/")) continue;
          try {
            buffers.push({ buffer: await prepareFinalizeImage(normalizedUrl, "Proof photo"), mimeType: "image/jpeg" });
          } catch { /* skip */ }
        }
        return buffers;
      }

      // Helper: extract URLs from a JSON string that is either string[] or {url,mediaType}[]
      function extractUrls(jsonStr: string | null | undefined): string[] {
        const parsed: unknown[] = (() => { try { return JSON.parse(jsonStr ?? "[]"); } catch { return []; } })();
        return parsed.flatMap(entry => {
          if (typeof entry === "string") return [entry];
          if (entry && typeof (entry as Record<string, unknown>).url === "string")
            return [(entry as Record<string, unknown>).url as string];
          return [];
        });
      }

      const breakdownRaw = calculateDirectInvoiceJobFinancials({
        approvedAmount: r.job.approvedAmount,
        completionBreakdownJson: r.completionBreakdownJson,
      }).breakdownMaterials;

      // Before photos: from the assignment brief mediaJson (photos only; exclude documents and videos)
      const beforeUrls = extractUrls(r.mediaJson).filter(u => !u.includes("document"));
      // Progress photos: exclude videos using persisted mediaType; fall back to include legacy string entries
      const progressNotes: Array<{ imagesJson?: Array<{ url: string; mediaType?: string } | string> }> = (() => {
        try { return JSON.parse(r.progressNotesJson ?? "[]"); } catch { return []; }
      })();
      const progressUrls: string[] = progressNotes.flatMap(n => (n.imagesJson ?? []).flatMap(entry => {
        if (typeof entry === 'string') return [entry]; // legacy — treat as photo
        if (entry.mediaType === 'video') return []; // exclude videos by persisted type
        return [entry.url];
      }));
      // Completion photos: exclude videos using persisted mediaType
      const completionRaw: unknown[] = (() => { try { return JSON.parse(r.completionImagesJson ?? "[]"); } catch { return []; } })();
      const completionUrls: string[] = completionRaw.flatMap(entry => {
        if (typeof entry === 'string') return [entry]; // legacy — treat as photo
        if (entry && typeof (entry as Record<string, unknown>).url === 'string') {
          const e = entry as Record<string, unknown>;
          if (e.mediaType === 'video') return [];
          return [e.url as string];
        }
        return [];
      });

      const beforePhotoBuffers = await fetchPhotoBuffers(beforeUrls, 3);
      const progressPhotoBuffers = await fetchPhotoBuffers(progressUrls, 3);
      const completionPhotoBuffers = await fetchPhotoBuffers(completionUrls, 3);

      // Fetch receipt image if present
      let receiptPhotoBuffer: { buffer: Buffer; mimeType: string } | undefined;
      const receiptUrl = r.completionReceiptUrl;
      if (receiptUrl) {
        const normalizedReceiptUrl = objectStorageService.normalizeObjectEntityPath(receiptUrl);
        if (normalizedReceiptUrl.startsWith("/objects/")) {
          try {
            receiptPhotoBuffer = { buffer: await prepareFinalizeImage(normalizedReceiptUrl, "Completion receipt"), mimeType: "image/jpeg" };
          } catch (err) {
            console.warn(`Direct invoice proof: failed to fetch/convert receipt ${normalizedReceiptUrl} —`, err);
          }
        }
      }

      // Fetch job receipts from directJobReceiptsTable and download image buffers
      const dbReceipts = await db.select()
        .from(directJobReceiptsTable)
        .where(eq(directJobReceiptsTable.assignmentId, r.job.assignmentId))
        .orderBy(directJobReceiptsTable.createdAt);

      const jobReceiptBuffers: { buffer: Buffer; mimeType: string; filename: string }[] = [];
      for (const receipt of dbReceipts.slice(0, 3)) {
        if (receipt.mimeType.startsWith("image/")) {
          const norm = objectStorageService.normalizeObjectEntityPath(receipt.storageKey);
          if (norm.startsWith("/objects/")) {
            try {
               jobReceiptBuffers.push({ buffer: await prepareFinalizeImage(norm, "Material receipt"), mimeType: "image/jpeg", filename: receipt.supplier ? `${receipt.supplier} receipt` : `Receipt ${jobReceiptBuffers.length + 1}` });
            } catch { /* skip receipt if download fails */ }
          }
        } else {
          // PDF receipt — include a filename-only reference (no buffer to embed)
          const fname = receipt.supplier ? `${receipt.supplier} (PDF)` : `Receipt ${jobReceiptBuffers.length + 1} (PDF)`;
          jobReceiptBuffers.push({ buffer: Buffer.alloc(0), mimeType: "application/pdf", filename: fname });
        }
      }

      const videoCount = countVideosInJson(r.completionImagesJson);
       const proofToken = await ensureProofToken(r.job.assignmentId);
       const proofPageUrl = `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/proof/${proofToken}`;

      return {
        assignmentNumber: r.assignmentNumber ?? "",
        propertyName: r.propertyName ?? "",
        serviceDate: r.completionDate ?? invoiceDate,
        serviceCategory: r.categoryName ?? undefined,
        description: r.completionDescription ?? "",
        providerCompanyName: undefined as string | undefined,
        providerLegalName: undefined as string | undefined,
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

    // Fetch logo buffer if available (non-fatal — invoice still generates without it)
    let logoBuffer: Buffer | undefined;
    const rawLogoUrl = (template as unknown as { logoUrl?: string | null }).logoUrl;
    if (rawLogoUrl) {
      try {
        logoBuffer = await prepareFinalizeImage(rawLogoUrl, "Invoice logo", true);
      } catch {
        // Non-fatal: invoice generates without logo
      }
    }

    const providerCompanyName = profile?.companyName || profile?.displayName || "Provider";
    const providerContactPerson = profile?.legalFirstName
      ? [profile.legalFirstName, profile.legalLastName].filter(Boolean).join(" ")
      : undefined;

    // Stamp provider identity into each proof job (snapshot at generation time)
    for (const pj of proofJobs) {
      pj.providerCompanyName = providerCompanyName;
      pj.providerLegalName = providerContactPerson;
    }

    const totalAmount = finalizeTotal; // includes approved amounts + receipt amounts
    proofPdfBuffer = await generateWorkReportPdf({
      invoiceType: inv.invoiceType,
      providerCompanyName,
      providerLegalName: providerContactPerson,
      clientOrgName: org.name,
      invoiceNumber,
      invoiceDate,
      currency: inv.currency,
      jobs: proofJobs,
    });
    invoicePdfBuffer = await generateInvoicePdf({
        invoiceType: inv.invoiceType,
        companyName: providerCompanyName,
        contactPerson: providerContactPerson,
        kvkOrPersoonsnummer: kvkDisplay,
        businessAddress: template.businessAddress ?? undefined,
        invoiceEmail: template.invoiceEmail ?? undefined,
        invoicePhone: template.invoicePhone ?? undefined,
        accountHolderName: template.accountHolderName ?? undefined,
        bankName: template.bankName ?? undefined,
        bankAccountNumber: template.bankAccountNumber ?? undefined,
        paymentInstructions: template.paymentInstructions ?? undefined,
        invoiceNotes: template.invoiceNotes ?? undefined,
        invoiceColor: (template as unknown as { invoiceColor?: string }).invoiceColor ?? "#1a56db",
        logoBuffer,
        invoiceNumber,
        invoiceDate,
        billingPeriod: inv.billingPeriod ?? undefined,
        currency: inv.currency,
        language: inv.language,
        clientOrgName: org.name,
        clientOrgAddress: org.billingAddress ?? undefined,
        clientFinanceEmail: org.financeEmail,
        lineItems,
        invoiceProofPageUrl,
        labourSubtotal,
        materialsSubtotal,
        subtotal: totalAmount,
        taxAmount: 0,
        taxDescription: undefined,
        totalAmount,
      });
  } catch (err) {
    console.error("Direct invoice: PDF generation failed", err);
    await revertToDraft();
    res.status(500).json({ error: "Failed to generate invoice PDFs. Please try again." });
    return;
  }

  // ── Step E: upload PDFs to object storage ─────────────────────────────────────
  if (!invoicePdfBuffer || !proofPdfBuffer) {
    await revertToDraft();
    res.status(500).json({ error: "Invoice PDF generation did not complete. Please try again." });
    return;
  }
  let invoicePdfKey: string;
  let proofPdfKey: string;
  try {
    const uuid1 = generateId();
    const uuid2 = generateId();
    [invoicePdfKey, proofPdfKey] = await Promise.all([
      objectStorageService.saveBufferAsPrivateObject(
        invoicePdfBuffer, `direct-invoices/${inv.id}/${uuid1}-invoice.pdf`, "application/pdf"
      ),
      objectStorageService.saveBufferAsPrivateObject(
        proofPdfBuffer, `direct-invoices/${inv.id}/${uuid2}-proof.pdf`, "application/pdf"
      ),
    ]);
  } catch (err) {
    console.error("Direct invoice: PDF upload failed", err);
    await revertToDraft();
    res.status(500).json({ error: "Failed to store invoice PDFs. Please try again." });
    return;
  }

  // ── Step F: atomic DB commit with row-level locks ─────────────────────────────
  let finalized: typeof directInvoicesTable.$inferSelect;
  try {
    finalized = await db.transaction(async tx => {
      // Row-lock the eligible-job rows to prevent concurrent finalization of the same jobs.
      // NOWAIT: if another transaction already holds the lock, fail fast instead of deadlocking.
      if (eligibleIds.length > 0) {
        await tx.execute(
          sql`SELECT id FROM direct_eligible_jobs WHERE id = ANY(ARRAY[${sql.raw(eligibleIds.map(id => `'${id.replace(/'/g, "''")}'`).join(','))}]::text[]) FOR UPDATE NOWAIT`
        );
      }

      // Idempotency: reject if any job is currently locked in a DIFFERENT open invoice.
      // We check the junction table rather than invoiced_at IS NOT NULL because invoiced_at
      // can be non-null for jobs whose previous invoice was cancelled — those are re-eligible.
      // Paid invoices do not block re-finalization of the same jobs in a new draft.
       const OPEN_INVOICE_STATUSES_FINALIZE = [...DIRECT_INVOICE_OPEN_STATUSES];
      const alreadyInvoiced = await tx
        .select({ ejId: directInvoiceJobsTable.eligibleJobId })
        .from(directInvoiceJobsTable)
        .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
        .where(and(
          inArray(directInvoiceJobsTable.eligibleJobId, eligibleIds),
          ne(directInvoicesTable.id, inv.id),
          inArray(directInvoicesTable.status, OPEN_INVOICE_STATUSES_FINALIZE),
        ));
      if (alreadyInvoiced.length > 0) {
        throw Object.assign(new Error("ALREADY_INVOICED"), { code: "ALREADY_INVOICED" });
      }
       const terminalHistory = await tx
         .select({ ejId: directInvoiceJobsTable.eligibleJobId })
         .from(directInvoiceJobsTable)
         .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
         .where(and(
           inArray(directInvoiceJobsTable.eligibleJobId, eligibleIds),
           ne(directInvoicesTable.id, inv.id),
           inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
         ));
       if (terminalHistory.length > 0) {
         throw Object.assign(new Error("PAID_HISTORY"), { code: "PAID_HISTORY" });
       }
       const terminalLegacyHistory = await tx
         .select({ ejId: directEligibleJobsTable.id })
         .from(directEligibleJobsTable)
         .innerJoin(directInvoicesTable, eq(directEligibleJobsTable.invoiceId, directInvoicesTable.id))
         .where(and(
           inArray(directEligibleJobsTable.id, eligibleIds),
           ne(directInvoicesTable.id, inv.id),
           inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
         ));
       if (terminalLegacyHistory.length > 0) {
         throw Object.assign(new Error("PAID_HISTORY"), { code: "PAID_HISTORY" });
       }

      // Mark eligible jobs invoiced
      await tx.update(directEligibleJobsTable)
        .set({ invoicedAt: finalizedAt, invoiceId: inv.id })
        .where(inArray(directEligibleJobsTable.id, eligibleIds));

      // Mark assignments invoiced
      await tx.update(directAssignmentsTable)
        .set({ status: "invoiced" })
        .where(inArray(directAssignmentsTable.id, assignmentIds));

      // Lock all receipts for these assignments by setting their invoiceId
      if (assignmentIds.length > 0) {
        await tx.update(directJobReceiptsTable)
          .set({ invoiceId: inv.id })
          .where(inArray(directJobReceiptsTable.assignmentId, assignmentIds));
      }

      // Finalize the invoice record — transition from 'finalizing' to 'finalized'.
      // Matching on 'finalizing' ensures only our request completes this (Step B set it).
      const [result] = await tx.update(directInvoicesTable).set({
        invoiceNumber,
        invoiceDate,
        status: "finalized",
        finalizedAt,
        pdfStorageKey: invoicePdfKey,
        proofOfWorkPdfStorageKey: proofPdfKey,
        // Snapshot provider identity at finalization time
        snapshotCompanyName: profile?.companyName || profile?.displayName || null,
        snapshotLegalFirstName: profile?.legalFirstName || null,
        snapshotLegalLastName: profile?.legalLastName || null,
        snapshotInvoiceDetailsJson: issuedDetailsSnapshot(template as unknown as Record<string, unknown>),
        // Normalize legacy tax-inclusive drafts: persist zero tax so admin/API views are consistent.
        taxAmount: 0,
        subtotal: finalizeTotal,
        totalAmount: finalizeTotal,
      }).where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "finalizing"),
      )).returning();

      if (!result) throw Object.assign(new Error("LOCK_LOST"), { code: "LOCK_LOST" });
      return result;
    });
  } catch (err: any) {
    // ── Step G: compensating cleanup of uploaded objects ──────────────────────
    // Best-effort object deletion; revert invoice to draft so it is retryable.
    try {
      const f1 = await objectStorageService.getObjectEntityFile(invoicePdfKey).catch(() => null);
      const f2 = await objectStorageService.getObjectEntityFile(proofPdfKey).catch(() => null);
      await Promise.all([f1?.delete().catch(() => null), f2?.delete().catch(() => null)]);
    } catch { /* best-effort */ }
    await revertToDraft();

    if (err?.code === "ALREADY_INVOICED") {
      res.status(409).json({ error: "One or more jobs have already been invoiced. Refresh and try again." });
      return;
    }
    if (err?.code === "PAID_HISTORY") {
      res.status(409).json({ error: "One or more jobs are already part of paid or corrected invoice history." });
      return;
    }
    if (err?.code === "LOCK_LOST") {
      res.status(409).json({ error: "Finalization state was unexpectedly modified. Please try again." });
      return;
    }
    console.error("Direct invoice: commit transaction failed", err);
    res.status(500).json({ error: "Failed to finalize invoice. Please try again." });
    return;
  }

  res.json({ ...finalized, clientFinanceEmail: org.financeEmail });
});

// GET /api/provider/direct/invoices/:id/pdf/invoice  — streams invoice PDF bytes
// Also tracks first download: transitions status finalized→downloaded
router.get("/invoices/:id/pdf/invoice", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const inv = await getProviderInvoice(req.params.id, pid);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  if (!inv.pdfStorageKey) { res.status(404).json({ error: "Invoice PDF not yet generated" }); return; }
  try {
    // Track first download before streaming (best-effort; never block the download)
    if (inv.status === "finalized") {
      await db.update(directInvoicesTable)
        .set({ status: "downloaded", downloadedAt: new Date() })
        .where(and(eq(directInvoicesTable.id, inv.id), eq(directInvoicesTable.status, "finalized")))
        .catch(() => null);
    }
    const file = await objectStorageService.getObjectEntityFile(inv.pdfStorageKey);
    const [buffer] = await file.download();
    const invoiceNum = inv.invoiceNumber ?? req.params.id;
    const today = new Date().toISOString().slice(0, 10);
    const filename = `invoice-${invoiceNum}-${today}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Failed to download invoice PDF" });
  }
});

// GET /api/provider/direct/invoices/:id/pdf/proof  — streams proof-of-work PDF bytes
router.get("/invoices/:id/pdf/proof", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const inv = await getProviderInvoice(req.params.id, pid);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  if (!inv.proofOfWorkPdfStorageKey) { res.status(404).json({ error: "Proof of work PDF not yet generated" }); return; }
  try {
    const file = await objectStorageService.getObjectEntityFile(inv.proofOfWorkPdfStorageKey);
    const [buffer] = await file.download();
    const invoiceNum = inv.invoiceNumber ?? req.params.id;
    const today = new Date().toISOString().slice(0, 10);
    const filename = `proof-${invoiceNum}-${today}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Failed to download proof of work PDF" });
  }
});

// POST /api/provider/direct/invoices/:id/regenerate-pdf
// Rebuilds both the invoice PDF and proof-of-work PDF using the provider's current template.
// Only available for issued invoices (finalized, downloaded, provider_marked_sent).
// Does NOT change amounts, line items, invoice number, or status.
router.post("/invoices/:id/regenerate-pdf", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const inv = await getProviderInvoice(req.params.id, pid);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }

  if (!startInvoiceRegeneration(inv.id)) {
    res.status(409).json({ error: "PDF regeneration is already in progress for this invoice. Please wait for it to finish." });
    return;
  }
  const regenerationStartedAt = Date.now();
  const releaseRegeneration = () => finishInvoiceRegeneration(inv.id);
  res.once("finish", () => {
    logger.info({
      invoiceId: inv.id,
      providerId: pid,
      statusCode: res.statusCode,
      durationMs: Date.now() - regenerationStartedAt,
    }, "Provider Direct invoice PDF regeneration finished");
  });
  logger.info({ invoiceId: inv.id, providerId: pid }, "Provider Direct invoice PDF regeneration started");

  try {
  if (!PROVIDER_DIRECT_INVOICE_REGEN_STATUSES.includes(inv.status as typeof PROVIDER_DIRECT_INVOICE_REGEN_STATUSES[number])) {
    res.status(400).json({ error: `Cannot regenerate PDF for an invoice with status '${inv.status}'` });
    return;
  }

  // Issued invoices print the details saved when they were issued; older ones use the current template.
  const [currentTemplate] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, pid)).limit(1);
  const template = templateForIssuedInvoice(inv.snapshotInvoiceDetailsJson, currentTemplate);
  if (!template || (!template.kvkNumber && !template.persoonsnummer)) {
    res.status(422).json({ error: "Invoice template is incomplete. Please add KVK number or Persoonsnummer before regenerating." });
    return;
  }
  if (!template.bankAccountNumber || !template.accountHolderName) {
    res.status(422).json({ error: "Invoice template is missing bank account details. Please complete your invoice template." });
    return;
  }

  const [org] = await db.select().from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, inv.clientOrgId)).limit(1);
  if (!org) { res.status(422).json({ error: "Client organization not found" }); return; }

  const [profile] = await db.select({
    displayName: providerProfilesTable.displayName,
    companyName: providerProfilesTable.companyName,
    legalFirstName: providerProfilesTable.legalFirstName,
    legalLastName: providerProfilesTable.legalLastName,
  }).from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);

  // Load job snapshot
  const jobSnapshot = await getInvoiceJobs(inv.id);
  if (jobSnapshot.length === 0) {
    res.status(422).json({ error: "Invoice has no jobs" });
    return;
  }

  const invoiceNumber = inv.invoiceNumber ?? "";
  const invoiceDate = inv.invoiceDate ?? new Date().toISOString().slice(0, 10);
  const storedFinancials = getStoredInvoiceFinancials(inv);

  const kvkDisplay = template.kvkNumber
    ? `KVK: ${template.kvkNumber}`
    : template.persoonsnummer
      ? `Persoonsnummer: ${template.persoonsnummer}`
      : undefined;

  // Build line items — batch-fetch receipts so their amounts are included in totals
  const regenAssignmentIds = jobSnapshot.map(r => r.job.assignmentId).filter(Boolean) as string[];
  const regenReceiptRows = regenAssignmentIds.length > 0
    ? await db.select({ assignmentId: directJobReceiptsTable.assignmentId, amountLocal: directJobReceiptsTable.amountLocal, supplier: directJobReceiptsTable.supplier, description: directJobReceiptsTable.description })
        .from(directJobReceiptsTable)
        .where(inArray(directJobReceiptsTable.assignmentId, regenAssignmentIds))
    : [];
  const regenReceiptsByAssignment = new Map<string, Array<{ label: string; amount: number }>>();
  for (const row of regenReceiptRows) {
    if (row.assignmentId) {
      const existing = regenReceiptsByAssignment.get(row.assignmentId) ?? [];
      const label = row.supplier?.trim() || row.description?.trim() || "Receipt";
      existing.push({ label, amount: row.amountLocal ?? 0 });
      regenReceiptsByAssignment.set(row.assignmentId, existing);
    }
  }

  const lineItems = await Promise.all(jobSnapshot.map(async r => {
    const financials = calculateDirectInvoiceJobFinancials({
      approvedAmount: r.job.approvedAmount,
      completionBreakdownJson: r.completionBreakdownJson,
      receipts: regenReceiptsByAssignment.get(r.job.assignmentId ?? ""),
    });
    const proofToken = await getActiveProofToken(r.job.assignmentId);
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
  const regenInvoiceProofToken = await getActiveInvoiceProofToken(inv.id);
  const regenInvoiceProofPageUrl = getActiveProofPageUrl(
    process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com",
    "invoice",
    regenInvoiceProofToken,
  );
  const regenLabourSubtotal = lineItems.reduce((s, l) => s + l.labourAmount, 0);
  const regenMaterialsSubtotal = lineItems.reduce((s, l) => s + l.materialsAmount, 0);

  // Generate PDFs
  let invoicePdfBuffer: Buffer;
  let proofPdfBuffer: Buffer;
  try {
    async function regenPrepareImage(
      rawPath: string,
      operationName: string,
      flatten = false,
    ): Promise<Buffer> {
      const normalizedPath = objectStorageService.normalizeObjectEntityPath(rawPath);
      if (!normalizedPath.startsWith("/objects/")) throw new Error("Image is not stored in private object storage");
      const file = await objectStorageService.getObjectEntityFile(normalizedPath, false);
      const downloaded = await objectStorageService.downloadFileToBuffer(file, {
        maxBytes: REGENERATION_SOURCE_IMAGE_MAX_BYTES,
        timeoutMs: REGENERATION_MEDIA_TIMEOUT_MS,
      });
      const image = sharp(downloaded, { limitInputPixels: REGENERATION_IMAGE_MAX_PIXELS })
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
      if (flatten) image.flatten({ background: { r: 255, g: 255, b: 255 } });
      return withRegenerationTimeout(
        image.jpeg({ quality: flatten ? 80 : 75, progressive: true }).toBuffer(),
        REGENERATION_MEDIA_TIMEOUT_MS,
        `${operationName} processing`,
        () => image.destroy(),
      );
    }

    // Helper: convert a list of object-storage URLs to JPEG buffers
    async function regenFetchPhotoBuffers(urls: string[], maxPhotos = 6): Promise<{ buffer: Buffer; mimeType: string }[]> {
      const buffers: { buffer: Buffer; mimeType: string }[] = [];
      for (const rawUrl of urls.slice(0, maxPhotos)) {
        const normalizedUrl = objectStorageService.normalizeObjectEntityPath(rawUrl);
        if (!normalizedUrl.startsWith("/objects/")) continue;
        try {
          const jpegBuffer = await regenPrepareImage(normalizedUrl, "Proof photo");
          buffers.push({ buffer: jpegBuffer, mimeType: "image/jpeg" });
        } catch { /* skip */ }
      }
      return buffers;
    }
    function regenExtractUrls(jsonStr: string | null | undefined): string[] {
      const parsed: unknown[] = (() => { try { return JSON.parse(jsonStr ?? "[]"); } catch { return []; } })();
      return parsed.flatMap(entry => {
        if (typeof entry === "string") return [entry];
        if (entry && typeof (entry as Record<string, unknown>).url === "string")
          return [(entry as Record<string, unknown>).url as string];
        return [];
      });
    }

    const proofJobs = await mapWithRegenerationConcurrency(jobSnapshot, 1, async r => {
      const breakdownRaw = calculateDirectInvoiceJobFinancials({
        approvedAmount: r.job.approvedAmount,
        completionBreakdownJson: r.completionBreakdownJson,
      }).breakdownMaterials;
      const beforeUrls = regenExtractUrls(r.mediaJson).filter(u => !u.includes("document"));
      const progressNotesRegen: Array<{ imagesJson?: Array<{ url: string; mediaType?: string } | string> }> = (() => {
        try { return JSON.parse(r.progressNotesJson ?? "[]"); } catch { return []; }
      })();
      const progressUrls: string[] = progressNotesRegen.flatMap(n => (n.imagesJson ?? []).flatMap(entry => {
        if (typeof entry === 'string') return [entry];
        if (entry.mediaType === 'video') return [];
        return [entry.url];
      }));
      const completionRawRegen: unknown[] = (() => { try { return JSON.parse(r.completionImagesJson ?? "[]"); } catch { return []; } })();
      const completionUrls: string[] = completionRawRegen.flatMap(entry => {
        if (typeof entry === 'string') return [entry];
        if (entry && typeof (entry as Record<string, unknown>).url === 'string') {
          const e = entry as Record<string, unknown>;
          if (e.mediaType === 'video') return [];
          return [e.url as string];
        }
        return [];
      });

      const beforePhotoBuffers = await regenFetchPhotoBuffers(beforeUrls, 3);
      const progressPhotoBuffers = await regenFetchPhotoBuffers(progressUrls, 3);
      const completionPhotoBuffers = await regenFetchPhotoBuffers(completionUrls, 3);

      let receiptPhotoBuffer: { buffer: Buffer; mimeType: string } | undefined;
      const receiptUrl = r.completionReceiptUrl;
      if (receiptUrl) {
        const normalizedReceiptUrl = objectStorageService.normalizeObjectEntityPath(receiptUrl);
        if (normalizedReceiptUrl.startsWith("/objects/")) {
          try {
            const jpegBuffer = await regenPrepareImage(normalizedReceiptUrl, "Completion receipt");
            receiptPhotoBuffer = { buffer: jpegBuffer, mimeType: "image/jpeg" };
          } catch { /* skip */ }
        }
      }

      // Fetch material receipts from directJobReceiptsTable and download image buffers
      const dbReceipts = await db.select()
        .from(directJobReceiptsTable)
        .where(eq(directJobReceiptsTable.assignmentId, r.job.assignmentId))
        .orderBy(directJobReceiptsTable.createdAt);

      const jobReceiptBuffers: { buffer: Buffer; mimeType: string; filename: string }[] = [];
      for (const receipt of dbReceipts.slice(0, 3)) {
        if (receipt.mimeType.startsWith("image/")) {
          const norm = objectStorageService.normalizeObjectEntityPath(receipt.storageKey);
          if (norm.startsWith("/objects/")) {
            try {
              const jpegBuffer = await regenPrepareImage(norm, "Material receipt");
              jobReceiptBuffers.push({ buffer: jpegBuffer, mimeType: "image/jpeg", filename: receipt.supplier ? `${receipt.supplier} receipt` : `Receipt ${jobReceiptBuffers.length + 1}` });
            } catch { /* skip if download fails */ }
          }
        } else {
          // PDF receipt — filename reference only
          const fname = receipt.supplier ? `${receipt.supplier} (PDF)` : `Receipt ${jobReceiptBuffers.length + 1} (PDF)`;
          jobReceiptBuffers.push({ buffer: Buffer.alloc(0), mimeType: "application/pdf", filename: fname });
        }
      }

      const regenVideoCount = countVideosInJson(r.completionImagesJson);
      const regenProofToken = await getActiveProofToken(r.job.assignmentId);
      const regenProofPageUrl = getActiveProofPageUrl(
        process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com",
        "assignment",
        regenProofToken,
      );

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
        videoCount: regenVideoCount > 0 ? regenVideoCount : undefined,
        proofPageUrl: regenProofPageUrl,
      };
    });

    let logoBuffer: Buffer | undefined;
    const rawLogoUrl = (template as unknown as { logoUrl?: string | null }).logoUrl;
    if (rawLogoUrl) {
      try {
        logoBuffer = await regenPrepareImage(rawLogoUrl, "Invoice logo", true);
      } catch { /* Non-fatal */ }
    }

    // Prefer identity snapshot stored at original finalization time; fall back to current profile.
    // This ensures a provider name change cannot silently alter a finalized invoice.
    const regenCompanyName = inv.snapshotCompanyName || profile?.companyName || profile?.displayName || "Provider";
    const regenLegalFirst = inv.snapshotLegalFirstName || profile?.legalFirstName || "";
    const regenLegalLast = inv.snapshotLegalLastName || profile?.legalLastName || "";
    const regenContactPerson = regenLegalFirst
      ? [regenLegalFirst, regenLegalLast].filter(Boolean).join(" ")
      : undefined;

    // Stamp provider identity into each proof job
    const proofJobsWithProvider = proofJobs.map(pj => ({
      ...pj,
      providerCompanyName: regenCompanyName,
      providerLegalName: regenContactPerson,
    }));

    proofPdfBuffer = await generateWorkReportPdf({
        invoiceType: inv.invoiceType,
        providerCompanyName: regenCompanyName,
        providerLegalName: regenContactPerson,
        clientOrgName: org.name,
        invoiceNumber,
        invoiceDate,
        currency: inv.currency,
        jobs: proofJobsWithProvider,
      });
    invoicePdfBuffer = await generateInvoicePdf({
        invoiceType: inv.invoiceType,
        companyName: regenCompanyName,
        contactPerson: regenContactPerson,
        kvkOrPersoonsnummer: kvkDisplay,
        businessAddress: template.businessAddress ?? undefined,
        invoiceEmail: template.invoiceEmail ?? undefined,
        invoicePhone: template.invoicePhone ?? undefined,
        accountHolderName: template.accountHolderName ?? undefined,
        bankName: template.bankName ?? undefined,
        bankAccountNumber: template.bankAccountNumber ?? undefined,
        paymentInstructions: template.paymentInstructions ?? undefined,
        invoiceNotes: template.invoiceNotes ?? undefined,
        invoiceColor: (template as unknown as { invoiceColor?: string }).invoiceColor ?? "#1a56db",
        logoBuffer,
        invoiceNumber,
        invoiceDate,
        billingPeriod: inv.billingPeriod ?? undefined,
        currency: inv.currency,
        language: inv.language,
        clientOrgName: org.name,
        clientOrgAddress: org.billingAddress ?? undefined,
        clientFinanceEmail: org.financeEmail,
        lineItems,
        invoiceProofPageUrl: regenInvoiceProofPageUrl,
        labourSubtotal: regenLabourSubtotal,
        materialsSubtotal: regenMaterialsSubtotal,
        subtotal: storedFinancials.subtotal,
        taxAmount: storedFinancials.taxAmount,
        taxDescription: undefined,
        totalAmount: storedFinancials.totalAmount,
      });
  } catch (err) {
    console.error("Direct invoice: PDF regeneration failed", err);
    res.status(500).json({ error: "Failed to regenerate invoice PDFs. Please try again." });
    return;
  }

  // Upload both replacements before changing the invoice record. If either
  // upload fails, remove the successful partial upload and retain both existing
  // document pointers.
  let invoicePdfKey: string | undefined;
  let proofPdfKey: string | undefined;
  const invoicePdfPath = `direct-invoices/${inv.id}/${generateId()}-invoice.pdf`;
  const proofPdfPath = `direct-invoices/${inv.id}/${generateId()}-proof.pdf`;
  try {
    invoicePdfKey = await objectStorageService.saveBufferAsPrivateObject(
      invoicePdfBuffer, invoicePdfPath, "application/pdf", REGENERATION_UPLOAD_TIMEOUT_MS,
    );
    proofPdfKey = await objectStorageService.saveBufferAsPrivateObject(
      proofPdfBuffer, proofPdfPath, "application/pdf", REGENERATION_UPLOAD_TIMEOUT_MS,
    );
  } catch (err) {
    const uploadedFiles = await Promise.all([
      objectStorageService.getObjectEntityFile(`/objects/${invoicePdfPath}`).catch(() => null),
      objectStorageService.getObjectEntityFile(`/objects/${proofPdfPath}`).catch(() => null),
    ]);
    await Promise.all(uploadedFiles.map(file => file?.delete().catch(() => null)));
    console.error("Direct invoice: PDF upload failed during regeneration", err);
    res.status(500).json({ error: "Failed to store regenerated PDFs. Please try again." });
    return;
  }
  if (!invoicePdfKey || !proofPdfKey) {
    res.status(500).json({ error: "Failed to store regenerated PDFs. Please try again." });
    return;
  }

  // Update the invoice record with the new PDF keys — conditional on status still being
  // in the allowed set so a concurrent admin mark-paid cannot be silently overwritten.
  const [updated] = await db.update(directInvoicesTable)
    .set({
      pdfStorageKey: invoicePdfKey,
      proofOfWorkPdfStorageKey: proofPdfKey,
    })
    .where(and(
      eq(directInvoicesTable.id, inv.id),
      inArray(directInvoicesTable.status, PROVIDER_DIRECT_INVOICE_REGEN_STATUSES),
    ))
    .returning();

  if (!updated) {
    // Status changed between the pre-check and now (e.g. admin marked paid).
    // Best-effort cleanup of the freshly uploaded objects.
    try {
      const [f1, f2] = await Promise.all([
        objectStorageService.getObjectEntityFile(invoicePdfKey).catch(() => null),
        objectStorageService.getObjectEntityFile(proofPdfKey).catch(() => null),
      ]);
      await Promise.all([f1?.delete().catch(() => null), f2?.delete().catch(() => null)]);
    } catch { /* best-effort */ }
    res.status(409).json({ error: "Invoice status changed while PDFs were being regenerated. Please refresh and try again." });
    return;
  }

  res.json({ ok: true, pdfStorageKey: updated.pdfStorageKey, proofOfWorkPdfStorageKey: updated.proofOfWorkPdfStorageKey });
  } finally {
    releaseRegeneration();
  }
});

// POST /api/provider/direct/invoices/send-both
// Sends both a General Maintenance and an Air Conditioning invoice for the same billing period
// as separate PDF attachments in one email to the client finance contact.
// Validates: both invoices belong to this provider, same period, same client org, both finalized+.
// Marks both as provider_marked_sent if not already.
router.post("/invoices/send-both", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const { generalInvoiceId, acInvoiceId } = req.body ?? {};

  if (!generalInvoiceId || !acInvoiceId) {
    res.status(400).json({ error: "generalInvoiceId and acInvoiceId are required" });
    return;
  }

  // Load both invoices, verifying they belong to this provider
  const [generalInv, acInv] = await Promise.all([
    getProviderInvoice(generalInvoiceId, pid),
    getProviderInvoice(acInvoiceId, pid),
  ]);

  if (!generalInv) { res.status(404).json({ error: "General Maintenance invoice not found" }); return; }
  if (!acInv) { res.status(404).json({ error: "Air Conditioning invoice not found" }); return; }

  // Validate types
  if (generalInv.invoiceType !== "general_maintenance") {
    res.status(400).json({ error: "First invoice is not a General Maintenance invoice" }); return;
  }
  if (acInv.invoiceType !== "air_conditioning") {
    res.status(400).json({ error: "Second invoice is not an Air Conditioning invoice" }); return;
  }

  // Validate same client org and billing period
  if (generalInv.clientOrgId !== acInv.clientOrgId) {
    res.status(400).json({ error: "Both invoices must belong to the same client organization" }); return;
  }
  if (generalInv.billingPeriod !== acInv.billingPeriod) {
    res.status(400).json({ error: "Both invoices must have the same billing period" }); return;
  }

  // Validate both are in a sendable status (finalized or later, not draft/cancelled)
  const SENDABLE = ["finalized", "downloaded", "provider_marked_sent"];
  if (!SENDABLE.includes(generalInv.status)) {
    res.status(400).json({ error: `General Maintenance invoice cannot be sent from status '${generalInv.status}'. Finalize it first.` }); return;
  }
  if (!SENDABLE.includes(acInv.status)) {
    res.status(400).json({ error: `Air Conditioning invoice cannot be sent from status '${acInv.status}'. Finalize it first.` }); return;
  }

  // Both must have PDFs
  if (!generalInv.pdfStorageKey) {
    res.status(422).json({ error: "General Maintenance invoice PDF has not been generated yet" }); return;
  }
  if (!acInv.pdfStorageKey) {
    res.status(422).json({ error: "Air Conditioning invoice PDF has not been generated yet" }); return;
  }

  // Load client org for finance email
  const [org] = await db.select({
    name: directClientOrganizationsTable.name,
    financeEmail: directClientOrganizationsTable.financeEmail,
  }).from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, generalInv.clientOrgId))
    .limit(1);

  if (!org?.financeEmail) {
    res.status(422).json({ error: "Client organization does not have a finance email configured" }); return;
  }

  // Fetch PDF bytes from object storage
  let generalPdfBase64: string;
  let acPdfBase64: string;
  try {
    const [generalFile, acFile] = await Promise.all([
      objectStorageService.getObjectEntityFile(generalInv.pdfStorageKey),
      objectStorageService.getObjectEntityFile(acInv.pdfStorageKey),
    ]);
    const [generalResponse, acResponse] = await Promise.all([
      objectStorageService.downloadObject(generalFile),
      objectStorageService.downloadObject(acFile),
    ]);
    const [generalBuffer, acBuffer] = await Promise.all([
      generalResponse.arrayBuffer(),
      acResponse.arrayBuffer(),
    ]);
    generalPdfBase64 = Buffer.from(generalBuffer).toString("base64");
    acPdfBase64 = Buffer.from(acBuffer).toString("base64");
  } catch (err) {
    logger.error({ err }, "send-both: failed to fetch PDF bytes from object storage");
    res.status(500).json({ error: "Failed to retrieve invoice PDFs. Please try again." });
    return;
  }

  // Build descriptive filenames
  const period = generalInv.billingPeriod ?? "invoice";
  const generalFilename = `General-Maintenance-${generalInv.invoiceNumber ?? period}.pdf`;
  const acFilename = `Air-Conditioning-${acInv.invoiceNumber ?? period}.pdf`;

  // Send email with both PDFs attached
  const subject = `Invoices for ${org.name} — ${period}`;
  const html = `
    <p>Dear ${org.name} Finance Team,</p>
    <p>Please find attached your invoices for the billing period <strong>${period}</strong>:</p>
    <ul>
      <li><strong>${generalFilename}</strong> — General Maintenance</li>
      <li><strong>${acFilename}</strong> — Air Conditioning &amp; Refrigeration</li>
    </ul>
    <p>Please do not hesitate to reach out if you have any questions.</p>
    <p>Kind regards,<br/>Hasi Aruba</p>
  `;

  let emailResult: Awaited<ReturnType<typeof sendEmailWithAttachments>>;
  try {
    emailResult = await sendEmailWithAttachments({
      to: org.financeEmail,
      subject,
      html,
      attachments: [
        { filename: generalFilename, content: generalPdfBase64 },
        { filename: acFilename, content: acPdfBase64 },
      ],
    });
  } catch (err) {
    logger.error({ err }, "send-both: email dispatch threw unexpectedly");
    res.status(500).json({ error: "Failed to send email. Please try again." });
    return;
  }

  // sendEmailWithAttachments returns status:"failed" (not throws) on Resend API errors.
  // Only advance the invoices to provider_marked_sent when the email was actually delivered
  // or queued (dev mode — Resend not configured, stored in outbox for manual review).
  if (emailResult.status === "failed") {
    logger.error({ outboxId: emailResult.outboxId, errMsg: emailResult.errorMessage }, "send-both: Resend delivery failed");
    res.status(502).json({
      error: "Email delivery failed. Please try again or send the invoices manually.",
      detail: emailResult.errorMessage ?? undefined,
    });
    return;
  }

  // Email sent or queued — mark both invoices as provider_marked_sent
  // (idempotent — only transition from finalized/downloaded; already-sent invoices are unaffected)
  const MARK_SENT_FROM = ["finalized", "downloaded"];
  const now = new Date();
  await Promise.all([
    MARK_SENT_FROM.includes(generalInv.status)
      ? db.update(directInvoicesTable)
          .set({ status: "provider_marked_sent", markedSentAt: now, markedSentBy: pid })
          .where(and(eq(directInvoicesTable.id, generalInv.id), inArray(directInvoicesTable.status, MARK_SENT_FROM)))
          .catch(() => null)
      : Promise.resolve(),
    MARK_SENT_FROM.includes(acInv.status)
      ? db.update(directInvoicesTable)
          .set({ status: "provider_marked_sent", markedSentAt: now, markedSentBy: pid })
          .where(and(eq(directInvoicesTable.id, acInv.id), inArray(directInvoicesTable.status, MARK_SENT_FROM)))
          .catch(() => null)
      : Promise.resolve(),
  ]);

  res.json({ ok: true, sentTo: org.financeEmail, queued: emailResult.status === "queued" });
});

// ─── Receipt routes ────────────────────────────────────────────────────────────

const RECEIPT_ALLOWED_MIME_TYPES = new Set([
  "image/jpeg", "image/jpg", "image/png", "image/webp",
  "image/gif", "image/heic", "image/heif", "application/pdf",
]);
const RECEIPT_LOCKED_STATUSES = ["admin_approved", "ready_for_invoice", "invoiced"];
const RECEIPT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

// POST /api/provider/direct/receipts/parse
// Analyze an uploaded receipt image with AI to extract supplier, amount, date, description.
// Always responds 200 — returns nulls on failure so the form still opens normally.
router.post("/receipts/parse", async (req, res) => {
  const { uploadTokenId } = req.body as { uploadTokenId?: string };
  const empty = { supplier: null, amountLocal: null, currency: null, receiptDate: null, description: null };
  if (!uploadTokenId?.trim()) { res.json(empty); return; }

  const [token] = await db.select()
    .from(mediaUploadTokensTable)
    .where(eq(mediaUploadTokensTable.id, uploadTokenId.trim()))
    .limit(1);

  // Only the provider's own fresh upload may be read: a used, expired or someone else's token
  // would let a guessed id reveal another person's receipt.
  const pidParse = providerId(req as unknown as AuthenticatedRequest);
  const fresh = token && tokenFresh(token) && tokenUsableBy(token, { type: "provider", id: pidParse });
  // Only image MIME types are supported by vision; PDFs fall through immediately
  if (!token || !fresh || !token.contentType.startsWith("image/")) {
    res.json(empty); return;
  }

  try {
    const normalized = objectStorageService.normalizeObjectEntityPath(token.objectPath);
    const file = await objectStorageService.getObjectEntityFile(normalized);
    const [rawBuffer] = await file.download();
    const b64 = (rawBuffer as Buffer).toString("base64");
    const dataUrl = `data:${token.contentType};base64,${b64}`;

    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

    const response = await client.chat.completions.create({
      model: "gpt-5.6-luna",
      max_completion_tokens: 256,
      messages: [{
        role: "user",
        content: [
          {
            type: "text",
            text: `Extract receipt details and respond ONLY with a JSON object — no markdown, no explanation.\nFields:\n- supplier: store or vendor name (string or null)\n- amountLocal: total amount as a number like 26.30 (number or null)\n- currency: currency code like AWG or USD (string or null)\n- receiptDate: date as YYYY-MM-DD (string or null)\n- description: brief description of what was purchased, max 100 chars (string or null)\nExample: {"supplier":"Home Depot","amountLocal":45.99,"currency":"AWG","receiptDate":"2026-08-12","description":"Plumbing supplies"}`,
          },
          { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
        ],
      }],
    });

    const raw = response.choices[0]?.message?.content ?? "{}";
    const parsed = JSON.parse(raw.replace(/```json\n?|\n?```/g, "").trim());
    res.json({
      supplier:     typeof parsed.supplier     === "string" ? parsed.supplier.slice(0, 255)     : null,
      amountLocal:  typeof parsed.amountLocal  === "number" ? parsed.amountLocal                 : null,
      currency:     typeof parsed.currency     === "string" ? parsed.currency.slice(0, 10)       : null,
      receiptDate:  typeof parsed.receiptDate  === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.receiptDate) ? parsed.receiptDate : null,
      description:  typeof parsed.description  === "string" ? parsed.description.slice(0, 100)   : null,
    });
  } catch (err) {
    console.warn("Receipt parse: AI extraction failed", err);
    res.json(empty);
  }
});

// POST /api/provider/direct/receipts/upload-url
// Returns a presigned PUT URL + token for a receipt file (image or PDF).
router.post("/receipts/upload-url", async (req, res) => {
  const { name, size, contentType } = req.body as { name?: string; size?: number; contentType?: string };
  if (!name || !size || !contentType) {
    res.status(400).json({ error: "name, size, and contentType are required" }); return;
  }
  const mimeBase = (contentType as string).split(";")[0].trim().toLowerCase();
  if (!RECEIPT_ALLOWED_MIME_TYPES.has(mimeBase)) {
    res.status(400).json({ error: "Receipt must be an image (JPEG, PNG, WebP, GIF, HEIC) or PDF" }); return;
  }
  if (size > RECEIPT_MAX_BYTES) {
    res.status(400).json({ error: "Receipt file must be 10 MB or smaller" }); return;
  }
  const uploadURL = await objectStorageService.getObjectEntityUploadURL();
  const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);
  const tokenId = generateId();
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  // Recorded as this provider's upload, so only they can have it read (receipts/parse) or attach it.
  await db.insert(mediaUploadTokensTable).values({
    id: tokenId, objectPath, contentType: mimeBase, sizeBytes: size, expiresAt,
    issuerType: "provider", issuerId: providerId(req as unknown as AuthenticatedRequest) || null, purpose: "provider_direct_receipt",
  });
  res.json({ uploadURL, objectPath, uploadTokenId: tokenId });
});

// POST /api/provider/direct/jobs/:assignmentId/receipts
router.post("/jobs/:assignmentId/receipts", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.assignmentId, pid);
  if (!row) { res.status(404).json({ error: "Assignment not found or not accessible" }); return; }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }
  if (RECEIPT_LOCKED_STATUSES.includes(row.assignment.status)) {
    res.status(409).json({ error: "Receipts cannot be added after the job is approved or invoiced" }); return;
  }
  const { uploadTokenId, supplier, receiptDate, amountLocal, currency, description } =
    req.body as {
      uploadTokenId?: string;
      supplier?: string;
      receiptDate?: string;
      amountLocal?: number;
      currency?: string;
      description?: string;
    };
  if (!uploadTokenId?.trim()) {
    res.status(400).json({ error: "uploadTokenId is required" }); return;
  }
  const [tokenRow] = await db
    .select()
    .from(mediaUploadTokensTable)
    .where(and(
      eq(mediaUploadTokensTable.id, uploadTokenId.trim()),
      sql`${mediaUploadTokensTable.usedAt} IS NULL`,
      sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
    ))
    .limit(1);
  if (!tokenRow) {
    res.status(400).json({ error: "Invalid or expired upload token" }); return;
  }

  // Validate the stored object before entering the transaction.
  // This confirms the file was actually uploaded to storage and matches
  // the allowed type/size — not just what the client declared.
  const { ObjectNotFoundError } = await import("../lib/objectStorage");
  try {
    const meta = await objectStorageService.getObjectEntityMetadata(tokenRow.objectPath);
    const actualMime = meta.contentType.split(";")[0].trim().toLowerCase();
    if (!RECEIPT_ALLOWED_MIME_TYPES.has(actualMime)) {
      res.status(400).json({ error: "Receipt must be an image (JPEG, PNG, WebP, GIF, HEIC) or PDF" }); return;
    }
    if (meta.size > RECEIPT_MAX_BYTES) {
      res.status(400).json({ error: "Receipt file must be 10 MB or smaller" }); return;
    }
  } catch (e) {
    if (e instanceof ObjectNotFoundError) {
      res.status(400).json({ error: "Receipt file not found in storage — please re-upload" }); return;
    }
    throw e;
  }

  // ── Validate optional metadata fields ──────────────────────────────────────
  const supplierClean = supplier?.trim() ?? null;
  const receiptDateClean = receiptDate?.trim() ?? null;
  const currencyClean = currency?.trim() ?? null;
  const descriptionClean = description?.trim() ?? null;

  if (supplierClean && supplierClean.length > 255) {
    res.status(400).json({ error: "Supplier name must be 255 characters or fewer" }); return;
  }
  if (currencyClean && currencyClean.length > 10) {
    res.status(400).json({ error: "Currency code must be 10 characters or fewer" }); return;
  }
  if (descriptionClean && descriptionClean.length > 1000) {
    res.status(400).json({ error: "Description must be 1000 characters or fewer" }); return;
  }
  if (receiptDateClean && !/^\d{4}-\d{2}-\d{2}$/.test(receiptDateClean)) {
    res.status(400).json({ error: "receiptDate must be in YYYY-MM-DD format" }); return;
  }

  let amountLocalClean: number | null = null;
  if (amountLocal != null) {
    const parsed = Number(amountLocal);
    if (!Number.isFinite(parsed) || parsed < 0) {
      res.status(400).json({ error: "amountLocal must be a finite non-negative number" }); return;
    }
    amountLocalClean = parsed;
  }

  const receiptId = generateId();
  const now = new Date();
  let receipt;
  try {
    [receipt] = await db.transaction(async tx => {
      const claimed = await tx.update(mediaUploadTokensTable)
        .set({ usedAt: now })
        .where(and(
          eq(mediaUploadTokensTable.id, uploadTokenId.trim()),
          sql`${mediaUploadTokensTable.usedAt} IS NULL`,
        ))
        .returning({ id: mediaUploadTokensTable.id });
      if (claimed.length === 0) {
        throw Object.assign(new Error("TOKEN_ALREADY_USED"), { httpStatus: 400 });
      }
      return tx.insert(directJobReceiptsTable).values({
        id: receiptId,
        assignmentId: req.params.assignmentId,
        storageKey: tokenRow.objectPath,
        mimeType: tokenRow.contentType,
        supplier: supplierClean,
        receiptDate: receiptDateClean,
        amountLocal: amountLocalClean,
        currency: currencyClean,
        description: descriptionClean,
      }).returning();
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number };
    if (err.httpStatus === 400) { res.status(400).json({ error: "Upload token was already used" }); return; }
    throw e;
  }
  await orgPriceChanged(req.params.assignmentId);
  res.status(201).json(receipt);
});

// GET /api/provider/direct/jobs/:assignmentId/receipts
router.get("/jobs/:assignmentId/receipts", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.assignmentId, pid);
  if (!row) { res.status(404).json({ error: "Assignment not found or not accessible" }); return; }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }
  const receipts = await db.select()
    .from(directJobReceiptsTable)
    .where(eq(directJobReceiptsTable.assignmentId, req.params.assignmentId))
    .orderBy(directJobReceiptsTable.createdAt);
  const locked = RECEIPT_LOCKED_STATUSES.includes(row.assignment.status);
  res.json({ receipts, locked });
});

// DELETE /api/provider/direct/receipts/:id
router.delete("/receipts/:id", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const [receipt] = await db.select()
    .from(directJobReceiptsTable)
    .where(eq(directJobReceiptsTable.id, req.params.id))
    .limit(1);
  if (!receipt) { res.status(404).json({ error: "Receipt not found" }); return; }
  const row = await getInviteAndAssignment(receipt.assignmentId, pid);
  if (!row || row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "Not authorized" }); return;
  }
  if (receipt.invoiceId) {
    res.status(409).json({ error: "Receipt cannot be deleted after the invoice is finalized" }); return;
  }
  if (RECEIPT_LOCKED_STATUSES.includes(row.assignment.status)) {
    res.status(409).json({ error: "Receipt cannot be deleted after the job is approved or invoiced" }); return;
  }
  await db.delete(directJobReceiptsTable).where(eq(directJobReceiptsTable.id, req.params.id));
  await orgPriceChanged(receipt.assignmentId);
  res.json({ ok: true });
});

// GET /api/provider/direct/receipts/:id/download-url
router.get("/receipts/:id/download-url", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const [receipt] = await db.select()
    .from(directJobReceiptsTable)
    .where(eq(directJobReceiptsTable.id, req.params.id))
    .limit(1);
  if (!receipt) { res.status(404).json({ error: "Receipt not found" }); return; }
  const row = await getInviteAndAssignment(receipt.assignmentId, pid);
  if (!row || row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "Not authorized" }); return;
  }
  try {
    const url = await objectStorageService.getSignedDownloadURL(receipt.storageKey, 600);
    res.json({ url });
  } catch {
    res.status(500).json({ error: "Failed to generate download URL" });
  }
});

// POST /api/provider/direct/invoices/:id/mark-sent
// Provider self-reports that they have sent the invoice to the client.
// Valid from: finalized, downloaded (not from draft or already paid/cancelled).
// This is a provider-reported event — Hasi makes no delivery claim.
router.post("/invoices/:id/mark-sent", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const inv = await getProviderInvoice(req.params.id, pid);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  const ALLOWED_FROM = ["finalized", "downloaded"];
  if (!ALLOWED_FROM.includes(inv.status)) {
    res.status(400).json({ error: `Cannot mark as sent from status '${inv.status}'` });
    return;
  }
  const [updated] = await db.update(directInvoicesTable)
    .set({ status: "provider_marked_sent", markedSentAt: new Date(), markedSentBy: pid })
    .where(and(
      eq(directInvoicesTable.id, inv.id),
      inArray(directInvoicesTable.status, ALLOWED_FROM),
    ))
    .returning();
  if (!updated) { res.status(409).json({ error: "Invoice status changed concurrently" }); return; }
  res.json(updated);
});

// ─── Calls with Lucha (Lucha ↔ Hasi slice E) ─────────────────────────────────
// "Call Lucha": Lucha's number rings the provider (verified number) and bridges to Lucha staff. Used by
// the WhatsApp job card and available to the portal. Only the visit's provider, while the case is open.

router.post("/assignments/:id/call-lucha", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  if (auth.scope === "direct_quick") { res.status(403).json({ error: "Not available from a quick-log link" }); return; }
  const { requestLuchaCall } = await import("../lib/orgCalls");
  const r = await requestLuchaCall(providerId(req as unknown as AuthenticatedRequest), String(req.params.id));
  if (r.ok) { res.status(202).json({ callId: r.callId, status: r.status }); return; }
  const map: Record<typeof r.reason, [number, string]> = {
    not_found: [404, "This job is not a Lucha case you are working on"],
    closed: [409, "The case is closed"],
    not_verified: [409, "Confirm your WhatsApp number first; Lucha calls only a confirmed number"],
    limit: [429, "Lucha takes at most 3 calls per case per hour; please write in the job chat"],
    unavailable: [503, "Calling Lucha is not available right now; please write in the job chat"],
    failed: [502, "The call could not be started; try again in a moment or write in the job chat"],
  };
  const [status, error] = map[r.reason];
  res.status(status).json({ error, code: r.reason });
});

// Night dispatch calls (plan §11.0): the provider agrees (or stops) to be called 17:00–08:00 about urgent jobs.
router.get("/night-calls", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const [p] = await db.select({ at: providerProfilesTable.nightCallsAt, whatsapp: providerProfilesTable.whatsapp, verified: providerProfilesTable.whatsappVerifiedNumber })
    .from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  const { whatsappVerified } = await import("../lib/providerWhatsapp");
  res.json({ nightCalls: !!p?.at, since: p?.at ?? null, numberVerified: p ? whatsappVerified({ whatsapp: p.whatsapp, whatsappVerifiedNumber: p.verified }) : false });
});

router.put("/night-calls", async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  if (auth.scope === "direct_quick") { res.status(403).json({ error: "Not available from a quick-log link" }); return; }
  const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
  if (typeof enabled !== "boolean") { res.status(400).json({ error: "enabled must be true or false" }); return; }
  const { setNightCalls } = await import("../lib/nightCallsConsent");
  const r = await setNightCalls(providerId(req as unknown as AuthenticatedRequest), enabled, { actor: auth.email ?? providerId(req as unknown as AuthenticatedRequest), actorRole: "provider", channel: "portal" });
  res.json(r);
});

export default router;
