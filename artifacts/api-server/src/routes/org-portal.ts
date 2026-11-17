/**
 * Org user portal — all Property Operations portal routes.
 * Mounted at /api/org
 *
 * FINANCIAL PRIVACY: Every org-facing response goes through toOrgSafeAssignment()
 * which explicitly picks only safe columns and omits all HASI-internal financial
 * fields: labourPrice, adminApprovedAmount, adminApprovedAmountReason,
 * approvedLabourPrice, originalLabourPrice, completionFinalAmount,
 * completionBreakdownJson, adminNotes, changesRequestedNotes, rejectionNotes, etc.
 *
 * ORG ISOLATION: Every DB query includes `AND client_org_id = :orgId` (from JWT).
 * Attempting to access another org's data by manipulating URL IDs returns 403/404.
 *
 * Routes:
 *   GET    /api/org/me
 *   PATCH  /api/org/me
 *   GET    /api/org/members
 *   GET    /api/org/assignments
 *   POST   /api/org/assignments
 *   GET    /api/org/assignments/:id
 *   GET    /api/org/conversations
 *   GET    /api/org/conversations/:conversationId/messages
 *   POST   /api/org/conversations/:conversationId/messages
 *   GET    /api/org/properties
 *   GET    /api/org/notifications
 */
import { Router, type Request } from "express";
import bcrypt from "bcryptjs";
import {
  db,
  orgAccountsTable,
  directAssignmentsTable,
  directCategoriesTable,
  serviceCategoriesTable,
  directClientOrganizationsTable,
  jobConversationsTable,
  jobConversationParticipantsTable,
  jobMessagesTable,
  jobMessageAttachmentsTable,
  notificationsTable,
  luchaPropertiesTable,
  directAssignmentSequenceTable,
  directAssignmentAuditTable,
  directEligibleJobsTable,
  directInvoicesTable,
  directInvoiceJobsTable,
  directAssignmentMediaTable,
  mediaUploadTokensTable,
  directProofTokensTable,
  providerFeeRulesTable,
  providerProfilesTable,
  directClientOrgPropertiesTable,
  directJobReceiptsTable,
} from "@workspace/db";
import { eq, desc, and, sql, ilike, or, inArray, sum, count, isNotNull, isNull, lte, gte } from "drizzle-orm";
import { requireOrgAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId } from "../lib/tokens";
import { tokenUsableBy } from "../lib/uploadTokens";
import { providerEnabledForOrg } from "../lib/directAccess";
import { addOrgUserToExistingConversations, fanOutSse, serializeMessage } from "../lib/chatService";
import { logAudit } from "../lib/audit";
import { logger } from "../lib/logger";
import { currentCategoryId } from "../lib/serviceCategories";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { notifyAdmin } from "../lib/notify";
import { getOperationalContexts, guestInHouseAuthorizationAction } from "../lib/hostfully";
import {
  listSafeHostfullyReviews,
  markHostfullyReviewHandled,
  parseReviewDateBoundary,
  summarizeSafeHostfullyReviews,
  type HostfullyReviewFilter,
  type HostfullyReviewHandledFilter,
} from "../lib/hostfully-reviews";
import { organizationHasPropertyAccess, organizationPropertyIds } from "../lib/direct-property-access";
import { directChatBody, keepHiddenOriginal } from "../lib/chatRelay";
import { masked } from "../lib/customerPrivacy";
import { ensureHandsOffCase } from "../lib/orgHandsOffCases";
import { HANDS_OFF_NOTICE } from "../lib/orgHandsOff";
import { DIRECT_INVOICE_ORG_VISIBLE_STATUSES } from "../lib/directInvoiceReconciliation";
import { orgPriceConfirmation, orgPriceConfirmationRequired, orgPriceShown, orgPriceToConfirm, recordOrgPriceConfirmation } from "../lib/directPriceConfirm";

const router = Router();

// ─── Financial privacy allowlist ─────────────────────────────────────────────
//
// FIELDS THE ORG RESPONSE MUST NEVER CONTAIN:
//   labour_price, admin_approved_amount, admin_approved_amount_reason,
//   approved_labour_price, original_labour_price, completion_final_amount,
//   completion_breakdown_json, admin_notes, changes_requested_notes,
//   changes_requested_at, rejection_notes, rejection_at,
//   admin_approved_at, admin_approved_by, created_by (internal actor email)
//   Any provider invoice / fee data
//
// This function is the single source of truth for org-visible assignment fields.
// It is called for EVERY assignment response returned to org users.

/** Progress notes as the organization sees them: the provider's text with contact details hidden. */
function maskProgressNotes(json: string | null): string | null {
  if (!json) return json;
  try {
    const notes = JSON.parse(json) as Array<Record<string, unknown>>;
    if (!Array.isArray(notes)) return null;
    return JSON.stringify(notes.map((n) => (typeof n?.["text"] === "string" ? { ...n, text: masked(n["text"] as string) } : n)));
  } catch {
    return null;
  }
}

function toOrgSafeAssignment(row: typeof directAssignmentsTable.$inferSelect, categoryName: string | null = null) {
  // Location fields (mapLink, locationNote) are only revealed after acceptance
  // so providers cannot extract location from a draft/invited brief.
  const LOCATION_VISIBLE_STATUSES = new Set([
    "accepted", "in_progress", "provider_marked_complete",
    "changes_requested", "admin_approved", "ready_for_invoice", "invoiced",
  ]);
  const showLocation = LOCATION_VISIBLE_STATUSES.has(row.status);

  return {
    id: row.id,
    assignmentNumber: row.assignmentNumber,
    assignmentType: row.assignmentType,
    status: row.status,
    propertyName: row.propertyName,
    title: row.title,
    description: row.description,
    categoryId: row.categoryId,
    directCategoryId: row.directCategoryId,
    categoryName,
    areaId: row.areaId,
    priority: row.priority,
    requestedCompletionDate: row.requestedCompletionDate,
    appointmentDatetime: row.appointmentDatetime,
    // Location — visible only after the job is accepted
    mapLink: showLocation ? row.mapLink : null,
    locationNote: showLocation ? row.locationNote : null,
    // AC-specific fields
    numAcUnits: row.numAcUnits,
    acDetails: row.acDetails,
    // Agreed amount — visible to org because they submitted it (not an internal HASI price)
    agreedAmount: row.labourPrice,
    // Brief media (assignment photos/documents uploaded by admin or org)
    mediaJson: row.mediaJson,
    // Progress (provider-submitted updates — org-visible)
    // Text the provider typed: phone numbers and emails hidden (contact goes through Hasi).
    progressNotesJson: maskProgressNotes(row.progressNotesJson),
    // Completion fields — visible once the job reaches a post-completion status
    completionDate: row.completionDate,
    completionDescription: masked(row.completionDescription),
    completionImagesJson: row.completionImagesJson,
    completionReceiptUrl: row.completionReceiptUrl,
    completionSubmittedAt: row.completionSubmittedAt,
    // Lucha property link (org can see which property this relates to, but not credentials)
    luchaPropertyId: row.luchaPropertyId,
    // Timestamps
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    // ── EXPLICITLY OMITTED (never serialized) ──────────────────────────────
    // labourPrice, adminApprovedAmount, adminApprovedAmountReason,
    // approvedLabourPrice, originalLabourPrice, completionFinalAmount,
    // completionBreakdownJson, adminNotes, changesRequestedNotes,
    // changesRequestedAt, rejectionNotes, rejectionAt,
    // adminApprovedAt, adminApprovedBy, createdBy, assignedProviderId
  };
}

// ─── Sequence helper ──────────────────────────────────────────────────────────

async function nextAssignmentNumber(): Promise<string> {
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

// ─── Conversation access helper ───────────────────────────────────────────────

/**
 * Verify that the given conversation exists and that the org user (identified
 * by orgId from JWT) is an active participant in it.
 * Returns the conversation row on success, null with a response sent on failure.
 */
async function requireOrgConversationAccess(
  req: Request,
  res: { status: (n: number) => { json: (o: unknown) => void } },
  conversationId: string,
  orgId: string,
  userId: string,
): Promise<typeof jobConversationsTable.$inferSelect | null> {
  const [conversation] = await db
    .select()
    .from(jobConversationsTable)
    .where(eq(jobConversationsTable.id, conversationId))
    .limit(1);

  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return null;
  }

  // Verify the conversation is linked to an assignment that belongs to this org
  if (conversation.directAssignmentId) {
    const [assignment] = await db
      .select({ id: directAssignmentsTable.id })
      .from(directAssignmentsTable)
      .where(
        and(
          eq(directAssignmentsTable.id, conversation.directAssignmentId),
          eq(directAssignmentsTable.clientOrgId, orgId),
        ),
      )
      .limit(1);
    if (!assignment) {
      res.status(403).json({ error: "Forbidden" });
      return null;
    }
  } else {
    // Non-direct conversations are not accessible via the org portal
    res.status(403).json({ error: "Forbidden" });
    return null;
  }

  // Verify participant row
  let [participant] = await db
    .select()
    .from(jobConversationParticipantsTable)
    .where(
      and(
        eq(jobConversationParticipantsTable.conversationId, conversationId),
        eq(jobConversationParticipantsTable.participantType, "org_user"),
        eq(jobConversationParticipantsTable.userId, userId),
        sql`${jobConversationParticipantsTable.organizationId} = ${orgId}`,
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    )
    .limit(1);

  if (!participant) {
    await db
      .insert(jobConversationParticipantsTable)
      .values({
        id: generateId(),
        conversationId,
        participantType: "org_user",
        userId,
        guestAccessId: null,
        organizationId: orgId,
      })
      .onConflictDoNothing();
    [participant] = await db
      .select()
      .from(jobConversationParticipantsTable)
      .where(
        and(
          eq(jobConversationParticipantsTable.conversationId, conversationId),
          eq(jobConversationParticipantsTable.participantType, "org_user"),
          eq(jobConversationParticipantsTable.userId, userId),
          eq(jobConversationParticipantsTable.organizationId, orgId),
          isNull(jobConversationParticipantsTable.removedAt),
        ),
      )
      .limit(1);
    if (!participant) {
      res.status(403).json({ error: "Unable to join this organization conversation" });
      return null;
    }
  }

  return conversation;
}

// ─── GET /api/org/me ──────────────────────────────────────────────────────────

router.get("/me", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;

  const [account] = await db
    .select({
      id: orgAccountsTable.id,
      orgId: orgAccountsTable.orgId,
      email: orgAccountsTable.email,
      name: orgAccountsTable.name,
      phone: orgAccountsTable.phone,
      role: orgAccountsTable.role,
      isActive: orgAccountsTable.isActive,
      createdAt: orgAccountsTable.createdAt,
    })
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.id, auth.sub))
    .limit(1);

  if (!account) {
    res.status(404).json({ error: "Account not found" });
    return;
  }

  const [org] = await db
    .select({ id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name })
    .from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, auth.orgId!))
    .limit(1);

  res.json({ ...account, orgName: org?.name ?? null });
});

// ─── PATCH /api/org/me ────────────────────────────────────────────────────────
// Update own name, phone, or password.

router.patch("/me", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const { name, phone, currentPassword, newPassword } = req.body as {
    name?: string;
    phone?: string;
    currentPassword?: string;
    newPassword?: string;
  };

  const [account] = await db
    .select()
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.id, auth.sub))
    .limit(1);

  if (!account) {
    res.status(404).json({ error: "Account not found" });
    return;
  }

  const updates: Partial<typeof account> = {};
  if (name !== undefined) updates.name = name.trim() || account.name;
  if (phone !== undefined) updates.phone = phone || null;

  // Password change requires current password verification
  if (newPassword !== undefined) {
    if (!currentPassword) {
      res.status(400).json({ error: "currentPassword is required to set a new password" });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ error: "New password must be at least 8 characters" });
      return;
    }
    if (account.hasPassword && account.passwordHash) {
      const valid = await bcrypt.compare(currentPassword, account.passwordHash);
      if (!valid) {
        res.status(403).json({ error: "Current password is incorrect" });
        return;
      }
    }
    const hash = await bcrypt.hash(newPassword, 12);
    updates.passwordHash = hash;
    updates.hasPassword = true;
  }

  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "No fields to update" });
    return;
  }

  await db.update(orgAccountsTable).set(updates).where(eq(orgAccountsTable.id, auth.sub));

  const [updated] = await db
    .select({
      id: orgAccountsTable.id,
      orgId: orgAccountsTable.orgId,
      email: orgAccountsTable.email,
      name: orgAccountsTable.name,
      phone: orgAccountsTable.phone,
      role: orgAccountsTable.role,
      isActive: orgAccountsTable.isActive,
      hasPassword: orgAccountsTable.hasPassword,
      createdAt: orgAccountsTable.createdAt,
    })
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.id, auth.sub))
    .limit(1);

  res.json(updated);
});

// ─── GET /api/org/members ─────────────────────────────────────────────────────
// Managers may view only accounts belonging to their own organization.
router.get("/members", requireOrgAuth("manager"), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const members = await db
    .select({
      id: orgAccountsTable.id,
      email: orgAccountsTable.email,
      name: orgAccountsTable.name,
      phone: orgAccountsTable.phone,
      role: orgAccountsTable.role,
      isActive: orgAccountsTable.isActive,
      createdAt: orgAccountsTable.createdAt,
    })
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.orgId, auth.orgId!))
    .orderBy(orgAccountsTable.name, orgAccountsTable.email);
  res.json({ members });
});

// ─── GET /api/org/assignments ─────────────────────────────────────────────────
// Lists direct assignments for the authenticated user's org, newest first.
// Supports filter by: status, propertyName, categoryId, priority, search (title/description),
//                     dateFrom, dateTo (on requestedCompletionDate)
// Financial fields are omitted via toOrgSafeAssignment().

router.get("/assignments", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const {
    status,
    propertyName,
    categoryId,
    priority,
    search,
    dateFrom,
    dateTo,
    page = "1",
    limit = "50",
  } = req.query as Record<string, string>;

  const pageNum = Math.max(1, parseInt(page) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 50));
  const offset = (pageNum - 1) * limitNum;

  const conditions = [eq(directAssignmentsTable.clientOrgId, auth.orgId!)];

  if (status) {
    const statuses = status.split(",").map((value) => value.trim()).filter(Boolean);
    if (statuses.length === 1) conditions.push(eq(directAssignmentsTable.status, statuses[0]));
    if (statuses.length > 1) conditions.push(inArray(directAssignmentsTable.status, statuses));
  }
  if (propertyName) conditions.push(ilike(directAssignmentsTable.propertyName, `%${propertyName}%`));
  if (categoryId) conditions.push(eq(directAssignmentsTable.categoryId, categoryId));
  if (priority) conditions.push(eq(directAssignmentsTable.priority, priority));
  if (search) {
    conditions.push(
      or(
        ilike(directAssignmentsTable.title, `%${search}%`),
        ilike(directAssignmentsTable.description, `%${search}%`),
        ilike(directAssignmentsTable.assignmentNumber, `%${search}%`),
      )!,
    );
  }
  if (dateFrom) {
    conditions.push(sql`${directAssignmentsTable.requestedCompletionDate} >= ${dateFrom}`);
  }
  if (dateTo) {
    conditions.push(sql`${directAssignmentsTable.requestedCompletionDate} <= ${dateTo}`);
  }

  const rows = await db
    .select({
      assignment: directAssignmentsTable,
      conversationId: jobConversationsTable.id,
      directCategoryName: directCategoriesTable.name,
      legacyCategoryName: serviceCategoriesTable.name,
    })
    .from(directAssignmentsTable)
    .leftJoin(
      jobConversationsTable,
      and(
        eq(jobConversationsTable.directAssignmentId, directAssignmentsTable.id),
        sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
      ),
    )
    .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
    .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
    .where(and(...conditions))
    .orderBy(desc(directAssignmentsTable.createdAt))
    .limit(limitNum)
    .offset(offset);

  res.json(
    rows.map((r) => ({
       ...toOrgSafeAssignment(r.assignment, r.directCategoryName ?? r.legacyCategoryName ?? null),
      conversationId: r.conversationId ?? null,
    })),
  );
});

// ─── GET /api/org/assignments/summary ─────────────────────────────────────────
// Complete status counts and the five most recent completed assignments.
// Counts are calculated in PostgreSQL so they never truncate at a list page boundary.
router.get("/assignments/summary", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const result = await db.execute<{
    open_count: string;
    waiting_count: string;
    scheduled_count: string;
    in_progress_count: string;
    completed_count: string;
  }>(sql`
    SELECT
      COUNT(*) FILTER (WHERE status IN ('draft', 'quoted', 'quote_declined', 'changes_requested')) AS open_count,
      COUNT(*) FILTER (WHERE status = 'invited') AS waiting_count,
      COUNT(*) FILTER (WHERE status IN ('accepted', 'inspection_scheduled', 'inspection_done', 'quote_accepted')) AS scheduled_count,
      COUNT(*) FILTER (WHERE status IN ('in_progress', 'provider_marked_complete')) AS in_progress_count,
      COUNT(*) FILTER (WHERE status IN ('admin_approved', 'ready_for_invoice', 'invoiced', 'completed')) AS completed_count
    FROM direct_assignments
    WHERE client_org_id = ${auth.orgId!}
  `);
  const counts = result.rows[0];

  const recentlyCompleted = await db
    .select()
    .from(directAssignmentsTable)
    .where(and(
      eq(directAssignmentsTable.clientOrgId, auth.orgId!),
      inArray(directAssignmentsTable.status, ["admin_approved", "ready_for_invoice", "invoiced", "completed"]),
    ))
    .orderBy(desc(directAssignmentsTable.updatedAt))
    .limit(5);

  res.json({
    counts: {
      open: Number(counts?.open_count ?? 0),
      waiting: Number(counts?.waiting_count ?? 0),
      scheduled: Number(counts?.scheduled_count ?? 0),
      inProgress: Number(counts?.in_progress_count ?? 0),
      completed: Number(counts?.completed_count ?? 0),
    },
    recentlyCompleted: recentlyCompleted.map((assignment) => toOrgSafeAssignment(assignment)),
  });
});

// ─── POST /api/org/assignments ────────────────────────────────────────────────
// Create a new direct assignment submitted by the org user.
// - client_org_id is always taken from the JWT (never from the request body)
// - status starts as 'draft'
// - created_by stores "[Name] via Property Operations" for admin traceability
// - No internal pricing is set; all financial fields remain null
// - source is encoded in created_by to avoid a schema change

// Allowed MIME types for org media uploads (must match /storage/uploads/request-url)
const ORG_ALLOWED_MEDIA_TYPES = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v',
]);
const ORG_MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB

router.post("/assignments", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const {
    propertyName,
    title,
    description,
    categoryId: rawCategoryId,
    areaId,
    priority,
    labourPrice,
    requestedCompletionDate,
    appointmentDatetime,
    mapLink,
    locationNote,
    numAcUnits,
    acDetails,
    luchaPropertyId,
    hostfullyReviewId,
    uploadTokenIds, // array of server-issued upload token IDs for media files
  } = req.body as Record<string, any>;
  // A category merged into another (17 Nov 2026), e.g. from a page opened before: the one that took it over.
  const categoryId = typeof rawCategoryId === "string" && rawCategoryId ? await currentCategoryId(rawCategoryId) : rawCategoryId;

  if (!propertyName || !title || !description) {
    res.status(400).json({ error: "propertyName, title, and description are required" });
    return;
  }

  // Validate optional URL field
  if (mapLink && typeof mapLink === "string" && mapLink.trim()) {
    try { new URL(mapLink.trim()); } catch {
      res.status(400).json({ error: "mapLink must be a valid URL" }); return;
    }
  }
  if (locationNote && typeof locationNote === "string" && locationNote.length > 150) {
    res.status(400).json({ error: "locationNote must be 150 characters or less" }); return;
  }

  // Validate labour price (agreed amount from org)
  let parsedLabourPrice: number | null = null;
  if (labourPrice !== undefined && labourPrice !== null && labourPrice !== "") {
    parsedLabourPrice = parseFloat(String(labourPrice));
    if (!Number.isFinite(parsedLabourPrice) || parsedLabourPrice < 0) {
      res.status(400).json({ error: "labourPrice must be a non-negative number" }); return;
    }
  }

  // AC-specific validation
  if (categoryId === "cat-003") {
    if (typeof numAcUnits !== "number" || !Number.isInteger(numAcUnits) || numAcUnits < 1) {
      res.status(400).json({ error: "numAcUnits is required for Air Conditioning & Refrigeration assignments and must be a positive integer" });
      return;
    }
  }

  // Validate luchaPropertyId against the explicit organization allowlist.
  let resolvedLuchaPropertyId: string | null = null;
  if (luchaPropertyId && typeof luchaPropertyId === "string" && luchaPropertyId.trim()) {
    const propertyId = luchaPropertyId.trim();
    if (!await organizationHasPropertyAccess(auth.orgId!, propertyId)) {
      res.status(400).json({ error: "Property is not available to this organization" });
      return;
    }
    resolvedLuchaPropertyId = propertyId;
  }

  let resolvedHostfullyReviewId: string | null = null;
  if (hostfullyReviewId && typeof hostfullyReviewId === "string") {
    if (!resolvedLuchaPropertyId) {
      res.status(400).json({ error: "A review-based request must use its linked property" });
      return;
    }
    const allowedPropertyIds = await organizationPropertyIds(auth.orgId!);
    const matchingReview = (await listSafeHostfullyReviews({
      allowedPropertyIds,
      propertyId: resolvedLuchaPropertyId,
      limit: 5000,
    })).find((item) => item.id === hostfullyReviewId);
    if (!matchingReview) {
      res.status(400).json({ error: "Review is not available for this property" });
      return;
    }
    resolvedHostfullyReviewId = matchingReview.id;
  }

  // Resolve submitting org user's name for the created_by field
  const [account] = await db
    .select({ name: orgAccountsTable.name, email: orgAccountsTable.email })
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.id, auth.sub))
    .limit(1);

  const submitterLabel = account
    ? `${account.name} <${account.email}> via Property Operations`
    : `${auth.email} via Property Operations`;

  const assignmentNumber = await nextAssignmentNumber();
  const assignmentId = generateId();
  const today = new Date().toISOString().slice(0, 10);
  const [routingRuleRaw] = categoryId ? await db.select({ providerId: providerFeeRulesTable.providerId })
    .from(providerFeeRulesTable)
    .innerJoin(providerProfilesTable, eq(providerFeeRulesTable.providerId, providerProfilesTable.id))
    .where(and(
      eq(providerFeeRulesTable.clientOrgId, auth.orgId!),
      eq(providerFeeRulesTable.categoryId, categoryId),
      eq(providerFeeRulesTable.isActive, true),
      eq(providerProfilesTable.hasDirectApproved, true),
      or(isNull(providerFeeRulesTable.effectiveFrom), lte(providerFeeRulesTable.effectiveFrom, today)),
      or(isNull(providerFeeRulesTable.effectiveTo), gte(providerFeeRulesTable.effectiveTo, today)),
    )).orderBy(desc(providerFeeRulesTable.createdAt)).limit(1) : [];
  // The fee rule's provider is pre-set only while they are on the organization's enabled list.
  const routingRule = routingRuleRaw && (await providerEnabledForOrg(routingRuleRaw.providerId, auth.orgId!)) ? routingRuleRaw : undefined;

  const [assignment] = await db
    .insert(directAssignmentsTable)
    .values({
      id: assignmentId,
      assignmentNumber,
      clientOrgId: auth.orgId!,
      assignmentType: "direct",
      status: "draft",
      propertyName,
      title,
      description,
      categoryId: categoryId ?? null,
      areaId: areaId ?? null,
      priority: priority ?? null,
      // Agreed amount set by org user
      labourPrice: parsedLabourPrice,
      requestedCompletionDate: requestedCompletionDate ?? null,
      appointmentDatetime: appointmentDatetime ?? null,
      mapLink: (mapLink && typeof mapLink === "string" && mapLink.trim()) ? mapLink.trim() : null,
      locationNote: (locationNote && typeof locationNote === "string" && locationNote.trim()) ? locationNote.trim() : null,
      luchaPropertyId: resolvedLuchaPropertyId,
      hostfullyReviewId: resolvedHostfullyReviewId,
      adminNotes: null,
      mediaJson: "[]",
      assignedProviderId: routingRule?.providerId ?? null,
      numAcUnits: categoryId === "cat-003" && typeof numAcUnits === "number" ? numAcUnits : null,
      acDetails: categoryId === "cat-003" && typeof acDetails === "string" && acDetails.trim() ? acDetails.trim() : null,
      // Source traceability: admin detail pages can see this was org-submitted
      createdBy: submitterLabel,
      // Record which org user submitted this assignment
      submittedByOrgUserId: auth.sub,
    } as any)
    .returning();

  // ── Process media upload tokens ────────────────────────────────────────────
  // Validate, claim, and register media files attached to this submission.
  const claimedMedia: { url: string; mediaType: string }[] = [];
  if (Array.isArray(uploadTokenIds) && uploadTokenIds.length > 0) {
    const tokenIds = (uploadTokenIds as string[]).slice(0, 20); // cap at 20 files
    const now = new Date();
    const objectStorageService = new ObjectStorageService();

    for (const tokenId of tokenIds) {
      const [token] = await db
        .select()
        .from(mediaUploadTokensTable)
        .where(eq(mediaUploadTokensTable.id, tokenId))
        .limit(1);
      if (!token || token.expiresAt < now) continue;
      // A token issued to someone else (a provider's or another user's upload) is not this user's file.
      if (!tokenUsableBy(token, { type: "org_user", id: auth.sub })) continue;

      // Verify the GCS object actually exists and check its MIME type
      let actualContentType: string;
      let actualSize: number;
      try {
        const meta = await objectStorageService.getObjectEntityMetadata(token.objectPath);
        actualContentType = meta.contentType.split(';')[0].trim().toLowerCase();
        actualSize = meta.size;
      } catch (err) {
        if (err instanceof ObjectNotFoundError) continue;
        throw err;
      }
      if (!ORG_ALLOWED_MEDIA_TYPES.has(actualContentType)) continue;
      if (actualSize > ORG_MAX_FILE_SIZE_BYTES) continue;

      // Atomic claim: only succeeds if not already used
      const claimed = await db
        .update(mediaUploadTokensTable)
        .set({ usedAt: now })
        .where(
          and(
            eq(mediaUploadTokensTable.id, tokenId),
            sql`${mediaUploadTokensTable.usedAt} IS NULL`,
            sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
          )
        )
        .returning({ objectPath: mediaUploadTokensTable.objectPath });

      if (claimed.length > 0) {
        claimedMedia.push({
          url: claimed[0].objectPath,
          mediaType: actualContentType.startsWith('video/') ? 'video' : 'photo',
        });
      }
    }

    if (claimedMedia.length > 0) {
      // Insert into direct_assignment_media for storage-auth authorization
      await db.insert(directAssignmentMediaTable).values(
        claimedMedia.map(m => ({
          id: generateId(),
          assignmentId,
          url: m.url,
          mediaType: m.mediaType,
        }))
      ).onConflictDoNothing();

      // Update mediaJson on the assignment row
      await db
        .update(directAssignmentsTable)
        .set({ mediaJson: JSON.stringify(claimedMedia) })
        .where(eq(directAssignmentsTable.id, assignmentId));

      // Reflect in the returned object
      (assignment as any).mediaJson = JSON.stringify(claimedMedia);
    }
  }

  // Audit trail
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(),
    assignmentId,
    actor: account?.email ?? auth.email,
    actorRole: "org_user",
    action: "create_assignment",
    description: `Assignment ${assignmentNumber} submitted via Property Operations by ${account?.name ?? auth.email}${claimedMedia.length > 0 ? ` with ${claimedMedia.length} media file(s)` : ""}`,
  }).catch(() => {});

  await logAudit({
    actor: account?.email ?? auth.email,
    actorRole: "org_user",
    action: "org_create_direct_assignment",
    entityType: "direct_assignment",
    entityId: assignmentId,
    description: `${assignmentNumber}: ${title} (org portal submission)`,
  }).catch(() => {});

  // Hands-off organization (Lucha): the job gets a case, so Hasi offers, verification, approval and
  // invoicing run by themselves (lib/orgHandsOffCases). Other organizations: unchanged.
  const handsOffCase = await ensureHandsOffCase(assignmentId, "org_portal");

  // Notify all admins that a new org portal submission is waiting for review (hands-off: a notice only)
  notifyAdmin({
    eventKey: `org_assignment_submitted:${assignmentId}`,
    title: "New org portal submission",
    body: `${assignmentNumber} — ${title} (Property Operations)${handsOffCase ? `. ${HANDS_OFF_NOTICE}` : ""}`,
    linkPath: `/admin/direct/assignments/${assignmentId}`,
    type: "quote",
  }).catch(() => {});

  res.status(201).json(toOrgSafeAssignment(assignment));
});

router.get("/reviews", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const allowedPropertyIds = await organizationPropertyIds(auth.orgId!);
  const propertyId = typeof req.query.propertyId === "string" ? req.query.propertyId : undefined;
  if (propertyId && !allowedPropertyIds.includes(propertyId)) {
    res.status(404).json({ error: "Property not found" });
    return;
  }
  const filter = String(req.query.filter ?? "all") as HostfullyReviewFilter;
  const source = typeof req.query.source === "string" ? req.query.source : undefined;
  const handled = String(req.query.handled ?? "all") as HostfullyReviewHandledFilter;
  const dateFrom = parseReviewDateBoundary(req.query.dateFrom);
  const dateTo = parseReviewDateBoundary(req.query.dateTo, true);
  const baseOptions = {
    allowedPropertyIds,
    propertyId,
    source,
    handled,
    dateFrom,
    dateToExclusive: dateTo,
    limit: 5000,
  };
  const allReviews = await listSafeHostfullyReviews(baseOptions);
  const reviews = filter === "all"
    ? allReviews
    : await listSafeHostfullyReviews({ ...baseOptions, filter });
  const optionReviews = await listSafeHostfullyReviews({
    allowedPropertyIds,
    limit: 5000,
  });
  res.json({
    reviews,
    summary: summarizeSafeHostfullyReviews(allReviews),
    filters: {
      properties: Array.from(new Map(optionReviews.map((review) => [review.propertyId, review.propertyName])).entries())
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      sources: Array.from(new Set(optionReviews.map((review) => review.source ?? "__missing__")))
        .sort((a, b) => a.localeCompare(b)),
    },
  });
});

router.patch("/reviews/:id/handled", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const allowedPropertyIds = await organizationPropertyIds(auth.orgId!);
  const updated = await markHostfullyReviewHandled({
    reviewId: String(req.params.id),
    allowedPropertyIds,
    handledBy: auth.email,
    handledByRole: "org_user",
  });
  if (!updated) {
    res.status(404).json({ error: "Review not found" });
    return;
  }
  res.json(updated);
});

router.post("/assignments/:id/authorize-guest-work", requireOrgAuth("manager"), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const [assignment] = await db.select({
    id: directAssignmentsTable.id,
    luchaPropertyId: directAssignmentsTable.luchaPropertyId,
  }).from(directAssignmentsTable)
    .where(and(
      eq(directAssignmentsTable.id, String(req.params.id)),
      eq(directAssignmentsTable.clientOrgId, auth.orgId!),
    ))
    .limit(1);
  if (!assignment) { res.status(404).json({ error: "Assignment not found" }); return; }
  if (!assignment.luchaPropertyId) {
    res.status(409).json({ error: "This request is not linked to an operational property" });
    return;
  }
  const context = (await getOperationalContexts([assignment.luchaPropertyId])).get(assignment.luchaPropertyId);
  if (context?.occupancy !== "occupied") {
    res.status(409).json({ error: "Guest-in-house authorization is not currently required" });
    return;
  }
  if (!context.contextVersion) {
    res.status(409).json({ error: "The current guest stay could not be identified" });
    return;
  }
  const authorizationAction = guestInHouseAuthorizationAction(context.contextVersion);
  const [existing] = await db.select({ id: directAssignmentAuditTable.id })
    .from(directAssignmentAuditTable)
    .where(and(
      eq(directAssignmentAuditTable.assignmentId, assignment.id),
      eq(directAssignmentAuditTable.action, authorizationAction),
    ))
    .limit(1);
  if (!existing) {
    await db.insert(directAssignmentAuditTable).values({
      id: generateId(),
      assignmentId: assignment.id,
      actor: auth.email,
      actorRole: "org_user",
      action: authorizationAction,
      description: "Organization user authorized work while a guest is in the property",
    });
  }
  res.json({ ok: true, authorized: true });
});

// ─── GET /api/org/assignments/:id ─────────────────────────────────────────────
// Org-scoped detail view. Returns org-safe fields only.
// Accessing another org's assignment by manipulating :id returns 404.

router.get("/assignments/:id", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;

  const [row] = await db
    .select({
      assignment: directAssignmentsTable,
      conversationId: jobConversationsTable.id,
      directCategoryName: directCategoriesTable.name,
      legacyCategoryName: serviceCategoriesTable.name,
      providerDisplayName: providerProfilesTable.displayName,
      providerCompanyName: providerProfilesTable.companyName,
    })
    .from(directAssignmentsTable)
    .leftJoin(
      jobConversationsTable,
      and(
        eq(jobConversationsTable.directAssignmentId, directAssignmentsTable.id),
        sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
      ),
    )
    .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
    .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(
      and(
        eq(directAssignmentsTable.id, String(req.params.id)),
        // ORG ISOLATION: hard-scope to the JWT's orgId — manipulating the URL ID
        // for a different org's assignment returns 404 (not 403, to avoid enumeration)
        eq(directAssignmentsTable.clientOrgId, auth.orgId!),
      ),
    )
    .limit(1);

  if (!row) {
    res.status(404).json({ error: "Assignment not found" });
    return;
  }

  // Optionally fetch the lucha property name for display (no credentials — those are admin-only)
  let luchaProperty: { id: string; name: string; address: string; mapLink: string | null; accessInstructions: string | null } | null = null;
  if (row.assignment.luchaPropertyId) {
    const [lp] = await db
      .select({
        id: luchaPropertiesTable.id,
        name: luchaPropertiesTable.name,
        address: luchaPropertiesTable.address,
        mapLink: luchaPropertiesTable.mapLink,
        accessInstructions: luchaPropertiesTable.accessInstructions,
      })
      .from(luchaPropertiesTable)
      .where(eq(luchaPropertiesTable.id, row.assignment.luchaPropertyId))
      .limit(1);
    luchaProperty = lp ?? null;
  }

  // Fetch proof token — return the public proof page URL if active, null if absent/revoked
  const [proofTokenRow] = await db
    .select({ token: directProofTokensTable.token, revokedAt: directProofTokensTable.revokedAt })
    .from(directProofTokensTable)
    .where(eq(directProofTokensTable.assignmentId, row.assignment.id))
    .limit(1);

  const proofPageUrl = (proofTokenRow && !proofTokenRow.revokedAt)
    ? `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/proof/${proofTokenRow.token}`
    : null;
  const operations = row.assignment.luchaPropertyId
    ? (await getOperationalContexts([row.assignment.luchaPropertyId])).get(row.assignment.luchaPropertyId) ?? null
    : null;
  const authorizationAction = operations?.contextVersion
    ? guestInHouseAuthorizationAction(operations.contextVersion)
    : null;
  const [guestAuthorization] = await db.select({ id: directAssignmentAuditTable.id })
    .from(directAssignmentAuditTable)
    .where(and(
      eq(directAssignmentAuditTable.assignmentId, row.assignment.id),
      eq(directAssignmentAuditTable.action, authorizationAction ?? "__no_current_guest_context__"),
    ))
    .limit(1);

  res.json({
    ...toOrgSafeAssignment(row.assignment, row.directCategoryName ?? row.legacyCategoryName ?? null),
    conversationId: row.conversationId ?? null,
    luchaProperty,
    assignedProvider: row.assignment.assignedProviderId
      ? {
          // No phone number: the organization reaches the provider through the job chat, so
          // everything goes through Hasi and is logged (Michael, 16 Nov 2026).
          name: row.providerCompanyName || row.providerDisplayName || "Assigned provider",
        }
      : null,
    proofPageUrl,
    operations,
    guestInHouseAuthorized: Boolean(guestAuthorization),
    // Price after the work: what the organization pays (labour + materials, as on the invoice),
    // and whether a manager confirmed it. Never Hasi's fee or the provider's earnings.
    priceToConfirm: await orgPriceView(row.assignment),
    // Material receipts (what the organization pays for materials), once the work is sent.
    receipts: PRICE_VISIBLE_STATUSES.has(row.assignment.status) ? await orgReceipts(row.assignment.id) : [],
  });
});

async function orgReceipts(assignmentId: string) {
  const rows = await db.select({
    id: directJobReceiptsTable.id, amount: directJobReceiptsTable.amountLocal, supplier: directJobReceiptsTable.supplier,
    description: directJobReceiptsTable.description, mimeType: directJobReceiptsTable.mimeType, createdAt: directJobReceiptsTable.createdAt,
  }).from(directJobReceiptsTable).where(eq(directJobReceiptsTable.assignmentId, assignmentId)).orderBy(directJobReceiptsTable.createdAt);
  return rows.map((r) => ({
    id: r.id, amount: r.amount ?? 0, label: masked(r.supplier?.trim() || r.description?.trim() || null),
    isImage: (r.mimeType ?? "").startsWith("image/"), createdAt: r.createdAt,
  }));
}

// ─── GET /api/org/receipts/:id/download-url ───────────────────────────────────
// A short-lived link to one material receipt of this organization's job (as the provider has).
router.get("/receipts/:id/download-url", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const [row] = await db.select({ storageKey: directJobReceiptsTable.storageKey, status: directAssignmentsTable.status })
    .from(directJobReceiptsTable)
    .innerJoin(directAssignmentsTable, eq(directJobReceiptsTable.assignmentId, directAssignmentsTable.id))
    .where(and(eq(directJobReceiptsTable.id, String(req.params.id)), eq(directAssignmentsTable.clientOrgId, auth.orgId!)))
    .limit(1);
  if (!row || !PRICE_VISIBLE_STATUSES.has(row.status)) { res.status(404).json({ error: "Receipt not found" }); return; }
  try {
    res.json({ url: await new ObjectStorageService().getSignedDownloadURL(row.storageKey, 600) });
  } catch {
    res.status(500).json({ error: "The receipt could not be opened right now" });
  }
});

const PRICE_VISIBLE_STATUSES = new Set(["provider_marked_complete", "changes_requested", "admin_approved", "ready_for_invoice", "invoiced"]);

async function orgPriceView(a: typeof directAssignmentsTable.$inferSelect) {
  // Hands-off organizations: also an agreed-price job with materials (lib/directPriceConfirm orgPriceShown).
  if (!PRICE_VISIBLE_STATUSES.has(a.status) || !(await orgPriceShown(a))) return null;
  const amounts = await orgPriceToConfirm(a);
  if (!amounts) return null;
  const confirmation = await orgPriceConfirmation(a);
  // Who confirmed: the manager's name from this organization's team (the audit row keeps their email).
  const [by] = confirmation
    ? await db.select({ name: orgAccountsTable.name }).from(orgAccountsTable)
        .where(and(eq(orgAccountsTable.email, confirmation.by), eq(orgAccountsTable.orgId, a.clientOrgId ?? ""))).limit(1)
    : [];
  return {
    ...amounts, currency: "AWG", confirmedAt: confirmation?.at ?? null, confirmedBy: confirmation ? (by?.name ?? null) : null,
    canConfirm: a.status === "provider_marked_complete" && !confirmation,
  };
}

// ─── POST /api/org/assignments/:id/confirm-price ──────────────────────────────
// A manager confirms the provider's price for a job that was reported without one. Hasi approves
// (and the job is invoiced) only after this. To question the price, the manager writes in the job chat.
router.post("/assignments/:id/confirm-price", requireOrgAuth("manager"), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const [a] = await db.select().from(directAssignmentsTable)
    .where(and(eq(directAssignmentsTable.id, String(req.params.id)), eq(directAssignmentsTable.clientOrgId, auth.orgId!)))
    .limit(1);
  if (!a) { res.status(404).json({ error: "Assignment not found" }); return; }
  if (!(await orgPriceConfirmationRequired(a))) { res.status(409).json({ error: "This job has an agreed price; there is nothing to confirm." }); return; }
  if (a.status !== "provider_marked_complete") { res.status(409).json({ error: "There is no price waiting for confirmation." }); return; }
  const amounts = await orgPriceToConfirm(a);
  if (!amounts) { res.status(409).json({ error: "The provider has not given a price yet." }); return; }
  if (!(await orgPriceConfirmation(a))) {
    await recordOrgPriceConfirmation(a, amounts, auth.email, "org_user");
  }
  res.json({ ok: true, ...amounts });
});

// ─── GET /api/org/conversations ───────────────────────────────────────────────
// Lists all conversations for direct assignments belonging to this org.
// Only conversations in which this org is a participant are returned.

router.get("/conversations", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  await addOrgUserToExistingConversations(auth.sub, auth.orgId!);

  // Find all active conversations for assignments owned by this org
  const rows = await db
    .select({
      conversation: jobConversationsTable,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      status: directAssignmentsTable.status,
      title: directAssignmentsTable.title,
      participant: {
        id: jobConversationParticipantsTable.id,
        unreadCount: jobConversationParticipantsTable.unreadCount,
        lastReadAt: jobConversationParticipantsTable.lastReadAt,
      },
    })
    .from(jobConversationsTable)
    .innerJoin(
      directAssignmentsTable,
      and(
        eq(directAssignmentsTable.id, jobConversationsTable.directAssignmentId),
        // ORG ISOLATION: only conversations linked to this org's assignments
        eq(directAssignmentsTable.clientOrgId, auth.orgId!),
      ),
    )
    .innerJoin(
      jobConversationParticipantsTable,
      and(
        eq(jobConversationParticipantsTable.conversationId, jobConversationsTable.id),
        eq(jobConversationParticipantsTable.participantType, "org_user"),
        eq(jobConversationParticipantsTable.userId, auth.sub),
        sql`${jobConversationParticipantsTable.organizationId} = ${auth.orgId!}`,
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    )
    .where(sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`)
    .orderBy(desc(jobConversationsTable.createdAt));

  res.json(
    rows.map((r) => ({
      id: r.conversation.id,
      conversationStatus: r.conversation.conversationStatus,
      directAssignmentId: r.conversation.directAssignmentId,
      assignmentNumber: r.assignmentNumber,
      propertyName: r.propertyName,
      assignmentStatus: r.status,
      title: r.title,
      createdAt: r.conversation.createdAt,
      unreadCount: r.participant.unreadCount,
      lastReadAt: r.participant.lastReadAt,
    })),
  );
});

// ─── GET /api/org/conversations/:conversationId/messages ──────────────────────
// Read messages from a conversation the org user is a participant in.
// System events (senderType='system') are included but do not count as unread.

router.get("/conversations/:conversationId/messages", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const conversationId = String(req.params.conversationId);
  const { before, limit = "50" } = req.query as Record<string, string>;
  const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 50));

  const conversation = await requireOrgConversationAccess(
    req, res as any, conversationId, auth.orgId!, auth.sub,
  );
  if (!conversation) return;

  // Hasi's internal notes are for Hasi only (as in routes/chat.ts for every non-admin caller).
  const conditions = [eq(jobMessagesTable.conversationId, conversationId), sql`${jobMessagesTable.messageType} <> 'internal_note'`];
  if (before) {
    conditions.push(sql`${jobMessagesTable.createdAt} < ${new Date(before)}`);
  }

  const messages = await db
    .select()
    .from(jobMessagesTable)
    .where(and(...conditions))
    .orderBy(desc(jobMessagesTable.createdAt))
    .limit(limitNum);

  // Fetch attachments for messages that have them
  const messageIds = messages.map((m) => m.id);
  const attachments =
    messageIds.length > 0
      ? await db
          .select()
          .from(jobMessageAttachmentsTable)
          .where(inArray(jobMessageAttachmentsTable.messageId, messageIds))
      : [];

  const attachmentsByMessage = attachments.reduce<Record<string, typeof attachments>>(
    (acc, a) => {
      if (!acc[a.messageId]) acc[a.messageId] = [];
      acc[a.messageId].push(a);
      return acc;
    },
    {},
  );

  // Mark as read — update participant's unread count and lastReadAt
  if (messages.length > 0) {
    const latestMessage = messages[0]; // DESC order → newest first
    await db
      .update(jobConversationParticipantsTable)
      .set({ unreadCount: 0, lastReadAt: new Date(), lastReadMessageId: latestMessage.id, unreadSince: null })
      .where(
        and(
          eq(jobConversationParticipantsTable.conversationId, conversationId),
          eq(jobConversationParticipantsTable.participantType, "org_user"),
          eq(jobConversationParticipantsTable.userId, auth.sub),
        ),
      )
      .catch(() => {});
  }

  res.json(
    messages
      .slice()
      .reverse() // Return oldest-first for chronological display
      .map((m) => serializeMessage(m, attachmentsByMessage[m.id] ?? [])),
  );
});

// ─── POST /api/org/conversations/:conversationId/messages ─────────────────────
// Send a message in a conversation the org user is a participant in.
// Sender is recorded as { type: 'org_user', userId: account.id, organizationId: orgId }.
// System/status events are not counted as human messages for unread purposes.

router.post("/conversations/:conversationId/messages", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const conversationId = String(req.params.conversationId);
  const { body: messageBody, clientMessageId, messageType = "text" } = req.body as {
    body?: string;
    clientMessageId?: string;
    messageType?: string;
  };

  if (!messageBody || !messageBody.trim()) {
    res.status(400).json({ error: "Message body is required" });
    return;
  }

  const conversation = await requireOrgConversationAccess(
    req, res as any, conversationId, auth.orgId!, auth.sub,
  );
  if (!conversation) return;

  // Verify the conversation is still active
  if (conversation.conversationStatus === "read_only") {
    res.status(409).json({ error: "This conversation is read-only" });
    return;
  }
  if (conversation.conversationStatus === "cancelled") {
    res.status(409).json({ error: "This conversation has been closed" });
    return;
  }

  const messageId = generateId();
  // Hasi Direct: contact details are hidden from the provider (contact goes through Hasi).
  const guarded = directChatBody(conversation, "org_user", messageBody.trim());

  // Insert message — idempotent via clientMessageId unique index
  const [message] = await db
    .insert(jobMessagesTable)
    .values({
      id: messageId,
      conversationId,
      senderType: "org_user",
      senderUserId: auth.sub,
      clientMessageId: clientMessageId ?? null,
      messageType: messageType === "text" ? "text" : "text", // org users can only send text for now
      body: guarded.body ?? messageBody.trim(),
      notificationLevel: "normal",
    })
    .onConflictDoNothing()
    .returning();

  if (!message) {
    // clientMessageId already used — idempotent success
    const [existing] = await db
      .select()
      .from(jobMessagesTable)
      .where(
        and(
          eq(jobMessagesTable.conversationId, conversationId),
          eq(jobMessagesTable.clientMessageId, clientMessageId!),
        ),
      )
      .limit(1);
    if (existing) {
      res.status(200).json(serializeMessage(existing, []));
    } else {
      res.status(409).json({ error: "Duplicate message" });
    }
    return;
  }
  if (guarded.original) await keepHiddenOriginal(conversationId, message, guarded.original);

  // Increment unread count for all other active participants (not system, not this user)
  await db.execute(sql`
    UPDATE job_conversation_participants
    SET
      unread_count = unread_count + 1,
      unread_since = CASE WHEN unread_count = 0 THEN NOW() ELSE unread_since END
    WHERE conversation_id = ${conversationId}
      AND removed_at IS NULL
      AND NOT (participant_type = 'org_user' AND user_id = ${auth.sub})
  `).catch(() => {});

  // Fan out via SSE so other participants see the message in real time
  const serialized = serializeMessage(message, []);
  fanOutSse(conversationId, "message", serialized);

  res.status(201).json(serialized);
});

// ─── GET /api/org/properties ──────────────────────────────────────────────────
// Lists Lucha properties that appear in this org's assignments.
// Credentials (smartLockCode, keyboxCode, alarmCode) are never returned.

router.get("/properties", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const properties = await db
    .select({
      id: luchaPropertiesTable.id,
      name: luchaPropertiesTable.name,
      address: luchaPropertiesTable.address,
      mapLink: luchaPropertiesTable.mapLink,
      accessInstructions: luchaPropertiesTable.accessInstructions,
      isActive: luchaPropertiesTable.isActive,
    })
    .from(luchaPropertiesTable)
    .innerJoin(directClientOrgPropertiesTable, eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertiesTable.id))
    .where(and(
      eq(directClientOrgPropertiesTable.clientOrgId, auth.orgId!),
      eq(directClientOrgPropertiesTable.enabled, true),
      eq(luchaPropertiesTable.isActive, true),
    ))
    .orderBy(luchaPropertiesTable.name);

  const propertyIds = properties.map((property) => property.id);
  const contexts = await getOperationalContexts(propertyIds);
  const assignments: Array<{
    luchaPropertyId: string | null;
    status: string;
    priority: string | null;
  }> = propertyIds.length > 0
    ? await db.select({
        luchaPropertyId: directAssignmentsTable.luchaPropertyId,
        status: directAssignmentsTable.status,
        priority: directAssignmentsTable.priority,
      })
        .from(directAssignmentsTable)
        .where(and(
          eq(directAssignmentsTable.clientOrgId, auth.orgId!),
          inArray(directAssignmentsTable.luchaPropertyId, propertyIds),
        ))
    : [];
  const closedStatuses = new Set(["admin_approved", "ready_for_invoice", "invoiced", "completed", "cancelled"]);

  res.json(properties.map((property) => {
    const propertyAssignments = assignments.filter((assignment) => assignment.luchaPropertyId === property.id);
    return {
      ...property,
      operations: contexts.get(property.id) ?? null,
      openMaintenanceCount: propertyAssignments.filter((assignment) => !closedStatuses.has(assignment.status)).length,
      urgentMaintenanceCount: propertyAssignments.filter((assignment) =>
        !closedStatuses.has(assignment.status) && assignment.priority === "urgent").length,
    };
  }));
});

// ─── GET /api/org/properties/:id ──────────────────────────────────────────────
// Property Passport Phase 1. History is scoped only by the explicit property ID.
router.get("/properties/:id", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const propertyId = String(req.params.id);

  const [property] = await db.select({
    id: luchaPropertiesTable.id,
    name: luchaPropertiesTable.name,
    address: luchaPropertiesTable.address,
    mapLink: luchaPropertiesTable.mapLink,
    accessInstructions: luchaPropertiesTable.accessInstructions,
    isActive: luchaPropertiesTable.isActive,
  })
    .from(directClientOrgPropertiesTable)
    .innerJoin(luchaPropertiesTable, eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertiesTable.id))
    .where(and(
      eq(directClientOrgPropertiesTable.clientOrgId, auth.orgId!),
      eq(directClientOrgPropertiesTable.luchaPropertyId, propertyId),
      eq(directClientOrgPropertiesTable.enabled, true),
    ))
    .limit(1);

  if (!property) {
    res.status(404).json({ error: "Property not found" });
    return;
  }

  const rows = await db.select({
    assignment: directAssignmentsTable,
    directCategoryName: directCategoriesTable.name,
    legacyCategoryName: serviceCategoriesTable.name,
    providerDisplayName: providerProfilesTable.displayName,
    providerCompanyName: providerProfilesTable.companyName,
  })
    .from(directAssignmentsTable)
    .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
    .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(and(
      eq(directAssignmentsTable.clientOrgId, auth.orgId!),
      eq(directAssignmentsTable.luchaPropertyId, propertyId),
    ))
    .orderBy(desc(directAssignmentsTable.createdAt));

  const assignmentIds = rows.map((row) => row.assignment.id);
  const invoiceRows = assignmentIds.length > 0
    ? await db.select({
        assignmentId: directInvoiceJobsTable.assignmentId,
        amount: directInvoiceJobsTable.approvedAmount,
        invoiceId: directInvoicesTable.id,
        invoiceNumber: directInvoicesTable.invoiceNumber,
        invoiceDate: directInvoicesTable.invoiceDate,
        invoiceStatus: directInvoicesTable.status,
        currency: directInvoicesTable.currency,
        totalAmount: directInvoicesTable.totalAmount,
        paidAt: directInvoicesTable.paidAt,
      })
        .from(directInvoiceJobsTable)
        .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
        .where(and(
          inArray(directInvoiceJobsTable.assignmentId, assignmentIds),
          eq(directInvoicesTable.clientOrgId, auth.orgId!),
          inArray(directInvoicesTable.status, ORG_VISIBLE_INVOICE_STATUSES),
        ))
    : [];

  const invoicesByAssignment = new Map<string, typeof invoiceRows>();
  for (const invoice of invoiceRows) {
    const existing = invoicesByAssignment.get(invoice.assignmentId) ?? [];
    existing.push(invoice);
    invoicesByAssignment.set(invoice.assignmentId, existing);
  }

  const completedStatuses = new Set(["admin_approved", "ready_for_invoice", "invoiced", "completed"]);
  const closedStatuses = new Set([...completedStatuses, "cancelled"]);
  const serializeHistory = (row: typeof rows[number]) => ({
    ...toOrgSafeAssignment(row.assignment, row.directCategoryName ?? row.legacyCategoryName ?? null),
    assignedProvider: row.assignment.assignedProviderId
      ? { name: row.providerCompanyName || row.providerDisplayName || "Assigned provider" }
      : null,
    invoices: (invoicesByAssignment.get(row.assignment.id) ?? []).map((invoice) => ({
      id: invoice.invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate,
      status: invoice.paidAt ? "paid" : "unpaid",
      currency: invoice.currency,
      jobAmount: invoice.amount,
      totalAmount: invoice.totalAmount,
    })),
  });

  res.json({
    property,
    openRequests: rows.filter((row) => !closedStatuses.has(row.assignment.status)).map(serializeHistory),
    completedJobs: rows.filter((row) => completedStatuses.has(row.assignment.status)).map(serializeHistory),
  });
});

// ─── GET /api/org/notifications ───────────────────────────────────────────────
// Returns notifications addressed to this org (recipientType='org_user', recipientId=orgId).
// System notifications targeting a specific org user use recipientId=accountId.

router.get("/notifications", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const { unreadOnly } = req.query as Record<string, string>;

  const conditions = [
    sql`${notificationsTable.recipientType} = 'org_user'`,
    // Match notifications for this org OR specifically for this account
    or(
      sql`${notificationsTable.recipientId} = ${auth.orgId!}`,
      sql`${notificationsTable.recipientId} = ${auth.sub}`,
    )!,
  ];

  if (unreadOnly === "true") {
    conditions.push(eq(notificationsTable.isRead, false));
  }

  const notifications = await db
    .select()
    .from(notificationsTable)
    .where(and(...conditions))
    .orderBy(desc(notificationsTable.createdAt))
    .limit(100);

  res.json(notifications);
});

// ─── Org Invoice helpers ──────────────────────────────────────────────────────

/**
 * Serialize an invoice row into the org-safe shape.
 * NEVER returns: providerId, subtotal, taxAmount, snapshotCompanyName,
 * snapshotLegalFirstName, snapshotLegalLastName, pdfStorageKey (raw),
 * paidBy, markedSentAt, markedSentBy, downloadedAt, finalizedAt,
 * proofOfWorkPdfStorageKey.
 */
function toOrgSafeInvoice(inv: typeof directInvoicesTable.$inferSelect) {
  // Map internal status → org-facing status (unpaid / paid)
  const isPaid = !!inv.paidAt;
  const orgStatus: "paid" | "unpaid" = isPaid ? "paid" : "unpaid";

  return {
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    invoiceType: inv.invoiceType,
    billingPeriod: inv.billingPeriod,
    invoiceDate: inv.invoiceDate,
    orgStatus,
    totalAmount: inv.totalAmount,
    currency: inv.currency,
    paidAt: inv.paidAt,
    hasPdf: !!inv.pdfStorageKey,
    createdAt: inv.createdAt,
  };
}

/** Statuses that are visible to the org (finalized and beyond, excludes draft/finalizing). */
const ORG_VISIBLE_INVOICE_STATUSES = DIRECT_INVOICE_ORG_VISIBLE_STATUSES;

// ─── GET /api/org/invoices/summary ───────────────────────────────────────────
// Returns monthly financial summary for the org dashboard.
// Financial figures (To Be Paid, Paid This Month, Jobs Completed) are driven by
// COMPLETED JOBS — invoice generation is NOT required to appear in the totals.
// Active Invoices count is still invoice-based (real generated invoices only).
// Query: ?month=8&year=2026 (defaults to current calendar month/year)

router.get("/invoices/summary", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const now = new Date();
  const month = parseInt(String(req.query.month ?? now.getMonth() + 1));
  const year = parseInt(String(req.query.year ?? now.getFullYear()));
  if (isNaN(month) || isNaN(year) || month < 1 || month > 12) {
    res.status(400).json({ error: "Invalid month or year" });
    return;
  }
  const periodKey = `${year}-${String(month).padStart(2, "0")}`;
  const rangeStart = new Date(year, month - 1, 1).toISOString();
  const rangeEnd   = new Date(year, month, 0, 23, 59, 59, 999).toISOString();

  // ── Job-based financial stats ─────────────────────────────────────────────
  // Source of truth: completed direct assignments for this org in the period.
  // Amount = COALESCE(eligible approved_amount, admin_approved_amount,
  //                   approved_labour_price, labour_price).
  // Paid  = the linked invoice has paid_at set; no invoice → unpaid, but still counted.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const jobRowsRaw = await db.execute(sql`
    SELECT
      COALESCE(
        dej.approved_amount,
        da.admin_approved_amount,
        da.approved_labour_price,
        da.labour_price
      ) AS payable_amount,
      di.paid_at AS invoice_paid_at
    FROM direct_assignments da
    LEFT JOIN direct_eligible_jobs dej ON dej.assignment_id = da.id
    LEFT JOIN direct_invoice_jobs dij ON dij.eligible_job_id = dej.id
    LEFT JOIN direct_invoices di ON di.id = dij.invoice_id
    WHERE da.client_org_id = ${auth.orgId}
      AND da.status IN ('admin_approved', 'ready_for_invoice', 'invoiced', 'provider_marked_complete')
      AND COALESCE(da.admin_approved_at, da.completion_submitted_at) >= ${rangeStart}
      AND COALESCE(da.admin_approved_at, da.completion_submitted_at) <= ${rangeEnd}
  `);

  // ── Active-invoice count ──────────────────────────────────────────────────
  // Only real, generated, unpaid invoices for this billing period.
  const activeInvoiceRows = await db
    .select({ id: directInvoicesTable.id })
    .from(directInvoicesTable)
    .where(
      and(
        eq(directInvoicesTable.clientOrgId, auth.orgId!),
        sql`${directInvoicesTable.billingPeriod} = ${periodKey}`,
        sql`${directInvoicesTable.status} = ANY(ARRAY[${sql.raw(ORG_VISIBLE_INVOICE_STATUSES.map(s => `'${s}'`).join(","))}])`,
        isNull(directInvoicesTable.paidAt),
      ),
    );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const jobRows: any[] = Array.isArray(jobRowsRaw) ? jobRowsRaw : (jobRowsRaw as any).rows ?? [];
  let amountToBePaid = 0;
  let paidThisMonth = 0;
  let jobsCompleted = 0;
  for (const r of jobRows) {
    const amount = Number(r.payable_amount ?? 0);
    jobsCompleted++;
    if (r.invoice_paid_at) {
      paidThisMonth += amount;
    } else {
      amountToBePaid += amount;
    }
  }

  res.json({
    month,
    year,
    billingPeriod: periodKey,
    amountToBePaid: Math.round(amountToBePaid * 100) / 100,
    paidThisMonth: Math.round(paidThisMonth * 100) / 100,
    activeInvoicesCount: activeInvoiceRows.length,
    jobsCompleted,
  });
});

// ─── GET /api/org/invoices ────────────────────────────────────────────────────
// Lists invoices for the authenticated org in the given month, with job details.
// Query: ?month=8&year=2026&status=unpaid|paid

router.get("/invoices", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const now = new Date();
  const month = parseInt(String(req.query.month ?? now.getMonth() + 1));
  const year = parseInt(String(req.query.year ?? now.getFullYear()));
  const statusFilter = String(req.query.status ?? "");
  if (isNaN(month) || isNaN(year) || month < 1 || month > 12) {
    res.status(400).json({ error: "Invalid month or year" });
    return;
  }
  const periodKey = `${year}-${String(month).padStart(2, "0")}`;

  const conditions: ReturnType<typeof eq>[] = [
    eq(directInvoicesTable.clientOrgId, auth.orgId!),
    sql`${directInvoicesTable.billingPeriod} = ${periodKey}`,
    sql`${directInvoicesTable.status} = ANY(ARRAY[${sql.raw(ORG_VISIBLE_INVOICE_STATUSES.map(s => `'${s}'`).join(","))}])`,
  ] as any;

  if (statusFilter === "unpaid") {
    conditions.push(sql`${directInvoicesTable.paidAt} IS NULL` as any);
  } else if (statusFilter === "paid") {
    conditions.push(isNotNull(directInvoicesTable.paidAt) as any);
  }

  const invoices = await db
    .select()
    .from(directInvoicesTable)
    .where(and(...conditions))
    .orderBy(desc(directInvoicesTable.invoiceDate), desc(directInvoicesTable.createdAt));

  if (invoices.length === 0) {
    res.json([]);
    return;
  }

  // Fetch jobs for all invoices in one query
  const invoiceIds = invoices.map(i => i.id);
  const jobRows = await db
    .select({
      invoiceId: directInvoiceJobsTable.invoiceId,
      assignmentId: directInvoiceJobsTable.assignmentId,
      approvedAmount: directInvoiceJobsTable.approvedAmount,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      title: directAssignmentsTable.title,
      categoryId: directAssignmentsTable.categoryId,
    })
    .from(directInvoiceJobsTable)
    .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(inArray(directInvoiceJobsTable.invoiceId, invoiceIds));

  const jobsByInvoice: Record<string, typeof jobRows> = {};
  for (const j of jobRows) {
    if (!jobsByInvoice[j.invoiceId]) jobsByInvoice[j.invoiceId] = [];
    jobsByInvoice[j.invoiceId].push(j);
  }

  const result = invoices.map(inv => ({
    ...toOrgSafeInvoice(inv),
    jobs: (jobsByInvoice[inv.id] ?? []).map(j => ({
      assignmentId: j.assignmentId,
      assignmentNumber: j.assignmentNumber,
      propertyName: j.propertyName,
      title: j.title,
      categoryId: j.categoryId,
      amount: j.approvedAmount,
    })),
  }));

  res.json(result);
});

// ─── GET /api/org/invoices/:id ────────────────────────────────────────────────
// Invoice detail — org-safe fields only. Includes signed PDF URL if PDF exists.

router.get("/invoices/:id", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const invoiceId = String(req.params.id);

  const [inv] = await db
    .select()
    .from(directInvoicesTable)
    .where(
      and(
        eq(directInvoicesTable.id, invoiceId),
        // ORG ISOLATION: hard-scope to JWT orgId
        eq(directInvoicesTable.clientOrgId, auth.orgId!),
        sql`${directInvoicesTable.status} = ANY(ARRAY[${sql.raw(ORG_VISIBLE_INVOICE_STATUSES.map(s => `'${s}'`).join(","))}])`,
      ),
    )
    .limit(1);

  if (!inv) {
    res.status(404).json({ error: "Invoice not found" });
    return;
  }

  // Fetch associated jobs with assignment details
  const jobRows = await db
    .select({
      assignmentId: directInvoiceJobsTable.assignmentId,
      approvedAmount: directInvoiceJobsTable.approvedAmount,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      title: directAssignmentsTable.title,
      categoryId: directAssignmentsTable.categoryId,
      completionDate: directAssignmentsTable.completionDate,
      completionDescription: directAssignmentsTable.completionDescription,
    })
    .from(directInvoiceJobsTable)
    .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId));

  // Generate a short-lived signed URL for the PDF if one exists
  let pdfUrl: string | null = null;
  if (inv.pdfStorageKey) {
    try {
      const storage = new ObjectStorageService();
      pdfUrl = await storage.getSignedDownloadURL(inv.pdfStorageKey, 300);
    } catch (err) {
      logger.warn({ err }, "Failed to generate signed PDF URL for org invoice");
    }
  }

  res.json({
    ...toOrgSafeInvoice(inv),
    pdfUrl,
    jobs: jobRows.map(j => ({
      assignmentId: j.assignmentId,
      assignmentNumber: j.assignmentNumber,
      propertyName: j.propertyName,
      title: j.title,
      categoryId: j.categoryId,
      completionDate: j.completionDate,
      completionDescription: masked(j.completionDescription),
      amount: j.approvedAmount,
    })),
  });
});

// ─── PATCH /api/org/notifications/:id/read ───────────────────────────────────
// Mark a notification as read (org-scoped).

router.patch("/notifications/:id/read", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;

  // Verify the notification belongs to this org/user before marking read
  const notifId = String(req.params.id);
  const [notification] = await db
    .select()
    .from(notificationsTable)
    .where(
      and(
        eq(notificationsTable.id, notifId),
        sql`${notificationsTable.recipientType} = 'org_user'`,
        or(
          sql`${notificationsTable.recipientId} = ${auth.orgId!}`,
          sql`${notificationsTable.recipientId} = ${auth.sub}`,
        )!,
      ),
    )
    .limit(1);

  if (!notification) {
    res.status(404).json({ error: "Notification not found" });
    return;
  }

  await db
    .update(notificationsTable)
    .set({ isRead: true })
    .where(eq(notificationsTable.id, notifId));

  res.json({ ok: true });
});

export default router;
