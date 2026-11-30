import { sql } from "drizzle-orm";
import { pgTable, text, boolean, timestamp, real, integer, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { providerProfilesTable } from "./providers";
import { serviceCategoriesTable } from "./categories";
import { arubaAreasTable } from "./areas";
import { orgAccountsTable } from "./org-accounts";

// ─── Lucha Property Directory ─────────────────────────────────────────────────
// Admin-managed directory of Lucha-owned properties with sensitive credentials
// stored in a separate table to prevent accidental exposure.

export const luchaPropertiesTable = pgTable("lucha_properties", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  mapLink: text("map_link"),               // Google Maps URL (non-sensitive)
  accessInstructions: text("access_instructions"), // non-sensitive access description
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: text("created_by").notNull(), // admin email
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const luchaPropertyCredentialsTable = pgTable("lucha_property_credentials", {
  id: text("id").primaryKey(),
  propertyId: text("property_id").notNull().unique().references(() => luchaPropertiesTable.id),
  smartLockCode: text("smart_lock_code"),
  keyboxCode: text("keybox_code"),
  alarmCode: text("alarm_code"),
  sensitiveNotes: text("sensitive_notes"),
  updatedBy: text("updated_by").notNull(), // admin email
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// ─── Client Organizations ────────────────────────────────────────────────────

export const directClientOrganizationsTable = pgTable("direct_client_organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  financeEmail: text("finance_email").notNull(),
  generalContactEmail: text("general_contact_email"),
  contactPhone: text("contact_phone"),
  billingAddress: text("billing_address"),
  defaultCurrency: text("default_currency").notNull().default("AWG"),
  preferredInvoiceLanguage: text("preferred_invoice_language").notNull().default("en"),
  invoiceCutoffDay: integer("invoice_cutoff_day").notNull().default(25),
  invoiceSchedule: text("invoice_schedule").notNull().default("monthly"), // 'monthly' | 'weekly' | 'manual'
  paymentProcessingNotes: text("payment_processing_notes"),
  invoiceRequirements: text("invoice_requirements"),
  adminNotes: text("admin_notes"),
  // When enabled, every active Hostfully property is automatically added to this
  // organization's assignable property list after each sync. Admins can still
  // un-assign individual properties; that choice is preserved across syncs.
  autoEnableHostfullyProperties: boolean("auto_enable_hostfully_properties").notNull().default(false),
  /** Version of the last staff list the organization's system sent (PUT /api/v1/org/staff). */
  luchaStaffVersion: integer("lucha_staff_version").notNull().default(0),
  /** Version of the last home list the organization's system sent (PUT /api/v1/org/homes). */
  luchaHomesVersion: integer("lucha_homes_version").notNull().default(0),
  /** The organization's own system (Lucha Portal) base URL; case events go to {url}/api/integrations/hasi/events. */
  integrationBaseUrl: text("integration_base_url"),
  /**
   * Lucha's AI coordinator (plan §5–6, package 5): 'off' (Hasi never calls it), 'supervised' (every
   * proposal waits for a Lucha person) or 'routine' (low-risk proposals that pass Hasi's checks run at
   * once; the rest wait). Set by a Hasi admin.
   */
  aiCoordinationMode: text("ai_coordination_mode").notNull().default("off"),
  /** Outage bookkeeping for the coordinator: { failingSince?, unavailableSince? } (ISO times). */
  aiCoordinationState: jsonb("ai_coordination_state"),
  /**
   * Hands-off (Michael, 17 Nov 2026): Hasi offers this organization's case visits to providers by
   * itself (lib/orgHandsOff.ts), one at a time on WhatsApp, instead of waiting for a Hasi admin. Set by a Hasi admin.
   */
  handsOff: boolean("hands_off").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// ─── Organization/provider access ─────────────────────────────────────────────
// Admin-managed allowlist for providers who may work with an organization.
// Existing accepted assignments are backfilled during startup migration.
export const directClientOrgProvidersTable = pgTable("direct_client_org_providers", {
  id: text("id").primaryKey(),
  clientOrgId: text("client_org_id").notNull().references(() => directClientOrganizationsTable.id, { onDelete: "cascade" }),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => ({
  clientOrgProviderUnique: uniqueIndex("direct_client_org_providers_unique").on(table.clientOrgId, table.providerId),
}));

export const directClientOrgPropertiesTable = pgTable("direct_client_org_properties", {
  id: text("id").primaryKey(),
  clientOrgId: text("client_org_id").notNull().references(() => directClientOrganizationsTable.id, { onDelete: "cascade" }),
  luchaPropertyId: text("lucha_property_id").notNull().references(() => luchaPropertiesTable.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(true),
  /** The organization's own id for this home (Lucha Portal property UUID), used by the server API. */
  externalPropertyId: text("external_property_id"),
  /** The organization's own system marks the home active; false stops new cases (nothing is deleted). */
  externalActive: boolean("external_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => ({
  clientOrgPropertyUnique: uniqueIndex("direct_client_org_properties_unique").on(table.clientOrgId, table.luchaPropertyId),
  /** One home per organization id (seed-startup creates it; listed here so the schema matches). */
  externalPropertyUnique: uniqueIndex("direct_client_org_properties_external_idx").on(table.clientOrgId, table.externalPropertyId).where(sql`external_property_id IS NOT NULL`),
}));

// ─── Assignment Sequence ─────────────────────────────────────────────────────

export const directAssignmentSequenceTable = pgTable("direct_assignment_sequence", {
  id: text("id").primaryKey().default("singleton"),
  lastNumber: integer("last_number").notNull().default(0),
});

// ─── Direct Provider Categories ──────────────────────────────────────────────
// Separate from the public marketplace categories. These are used for
// provider-created Hasi Direct jobs and can be managed by administrators.
export const directCategoriesTable = pgTable("direct_categories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  nameEs: text("name_es").notNull(),
  slug: text("slug").notNull().unique(),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// ─── Assignments ─────────────────────────────────────────────────────────────

export const directAssignmentsTable = pgTable("direct_assignments", {
  id: text("id").primaryKey(),
  assignmentNumber: text("assignment_number").notNull().unique(), // HD-0001
  clientOrgId: text("client_org_id").notNull().references(() => directClientOrganizationsTable.id),
  assignmentType: text("assignment_type").notNull().default("direct"), // 'direct' | 'private_opportunity'
  status: text("status").notNull().default("draft"),
  // draft | invited | accepted | declined | in_progress | provider_marked_complete
  // changes_requested | completion_rejected | admin_approved | ready_for_invoice | invoiced | cancelled

  // Job details (always visible to assigned providers)
  propertyName: text("property_name").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  categoryId: text("category_id").references(() => serviceCategoriesTable.id),
  directCategoryId: text("direct_category_id").references(() => directCategoriesTable.id),
  areaId: text("area_id").references(() => arubaAreasTable.id),
  priority: text("priority"), // 'low' | 'normal' | 'high' | 'urgent'
  labourPrice: real("labour_price"),
  // Due date shown to admins and providers. The existing DB column name is retained
  // for backwards compatibility with established Direct assignment records.
  requestedCompletionDate: text("requested_completion_date"),
  // Set after the provider receives the one-time approaching/overdue due-date reminder.
  // Cleared if the admin changes the due date so the rescheduled job is reminded again.
  dueDateReminderSentAt: timestamp("due_date_reminder_sent_at", { withTimezone: true }),
  // Short-lived delivery lease used by the scheduler to prevent concurrent runs from
  // sending duplicate reminders. Cleared after success or a retryable delivery failure.
  dueDateReminderClaimedAt: timestamp("due_date_reminder_claimed_at", { withTimezone: true }),
  // Increments every time the due date changes, making each deadline version a
  // distinct reminder event even when an admin changes a date back to a prior value.
  dueDateReminderGeneration: integer("due_date_reminder_generation").notNull().default(0),
  appointmentDatetime: text("appointment_datetime"),
  // Location details — revealed only after acceptance
  mapLink: text("map_link"),         // URL to Google Maps or similar; open directly on mobile
  locationNote: text("location_note"), // short plain-text location context, max 150 chars

  // Optional link to a Lucha property record (admin-managed directory)
  // When set, mapLink/locationNote are pre-populated from the property but can be overridden.
  luchaPropertyId: text("lucha_property_id").references(() => luchaPropertiesTable.id),
  // Safe source reference when an org/admin deliberately creates maintenance
  // work from a Hostfully review. The review snapshot remains read-only.
  hostfullyReviewId: text("hostfully_review_id"),

  // Internal — NEVER exposed to providers or clients
  adminNotes: text("admin_notes"),

  // Media: JSON array of {url, mediaType: 'photo'|'document'}
  mediaJson: text("media_json").notNull().default("[]"),

  // For direct assignments — the single assigned provider
  assignedProviderId: text("assigned_provider_id").references(() => providerProfilesTable.id),

  // ── Progress notes ────────────────────────────────────────────────────────
  // JSON array of { id, text, imagesJson: string[], createdAt }
  progressNotesJson: text("progress_notes_json").notNull().default("[]"),

  // ── Completion submission (filled by provider) ────────────────────────────
  completionFinalAmount: real("completion_final_amount"),
  completionDate: text("completion_date"),
  completionDescription: text("completion_description"),
  // JSON array of { url, mediaType: 'photo'|'document' }
  completionImagesJson: text("completion_images_json").notNull().default("[]"),
  // JSON array of { label, amount }
  completionBreakdownJson: text("completion_breakdown_json").notNull().default("[]"),
  // JSON array of { label, amount }: the provider's split of the labour amount
  // into separate pieces of work (e.g. per AC unit). The lines add up to
  // completionFinalAmount; they explain labour and never add to it.
  completionWorkLinesJson: text("completion_work_lines_json").notNull().default("[]"),
  // Optional single receipt image URL uploaded with the completion
  completionReceiptUrl: text("completion_receipt_url"),
  completionSubmittedAt: timestamp("completion_submitted_at", { withTimezone: true }),

  // ── Admin review fields ───────────────────────────────────────────────────
  changesRequestedNotes: text("changes_requested_notes"),
  changesRequestedAt: timestamp("changes_requested_at", { withTimezone: true }),
  rejectionNotes: text("rejection_notes"),
  rejectionAt: timestamp("rejection_at", { withTimezone: true }),
  adminApprovedAmount: real("admin_approved_amount"),
  adminApprovedAmountReason: text("admin_approved_amount_reason"),
  adminApprovedAt: timestamp("admin_approved_at", { withTimezone: true }),
  adminApprovedBy: text("admin_approved_by"),

  // Labour price change workflow
  originalLabourPrice: real("original_labour_price"),  // frozen at first price-change approval
  approvedLabourPrice: real("approved_labour_price"),  // updated on each approved price change

  /** AC-specific: number of air conditioning units involved (set when categoryId === 'cat-003') */
  numAcUnits: integer("num_ac_units"),
  /** AC-specific: brand/model info (optional, set when categoryId === 'cat-003') */
  acDetails: text("ac_details"),

  // Org portal submission fields
  /** Org user who submitted this assignment via the Property Operations portal */
  submittedByOrgUserId: text("submitted_by_org_user_id").references(() => orgAccountsTable.id, { onDelete: "set null" }),

  // Lucha ↔ Hasi cases: this assignment is a visit of a case (direct_cases.id); null for jobs
  // created any other way. 'normal' | 'corrective' (a return visit after "not fixed").
  caseId: text("case_id"),
  visitKind: text("visit_kind").notNull().default("normal"),
  /** A corrective visit: the visit the property manager reported as not fixed. */
  followsAssignmentId: text("follows_assignment_id"),
  /** Property manager verification after Hasi approved the work: 'confirmed' | 'not_fixed' (null = not yet). */
  orgVerification: text("org_verification"),
  orgVerifiedAt: timestamp("org_verified_at", { withTimezone: true }),
  /** The organization questioned this charge (Lucha charge flag); null = not flagged. No amount changes. */
  chargeFlaggedAt: timestamp("charge_flagged_at", { withTimezone: true }),
  chargeFlagReason: text("charge_flag_reason"),

  // Audit
  createdBy: text("created_by").notNull(), // admin email
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => ({
  /** A case's visits (seed-startup creates it; listed here so the schema matches). */
  caseIdx: index("direct_assignments_case_idx").on(table.caseId).where(sql`case_id IS NOT NULL`),
}));

// ─── Per-Provider Invites ────────────────────────────────────────────────────
// Used for both direct (one row) and private_opportunity (multiple rows) types.

export const directAssignmentInvitesTable = pgTable("direct_assignment_invites", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => directAssignmentsTable.id),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  // invited | accepted | declined | locked_out (another provider accepted first)
  status: text("status").notNull().default("invited"),
  invitedAt: timestamp("invited_at", { withTimezone: true }).notNull().defaultNow(),
  respondedAt: timestamp("responded_at", { withTimezone: true }),
  notes: text("notes"),
  whatsappSentAt: timestamp("whatsapp_sent_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Assignment Audit ────────────────────────────────────────────────────────

export const directAssignmentAuditTable = pgTable("direct_assignment_audit", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => directAssignmentsTable.id),
  actor: text("actor").notNull(),
  actorRole: text("actor_role").notNull().default("admin"), // 'admin' | 'provider' | 'system'
  action: text("action").notNull(),
  description: text("description").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Eligible Invoice Items ───────────────────────────────────────────────────
// Populated when admin approves a completion. Tracks which direct jobs are
// available for invoicing per provider. invoicedAt is set when the job is
// locked into a finalized invoice.

export const directEligibleJobsTable = pgTable("direct_eligible_jobs", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().unique().references(() => directAssignmentsTable.id),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  clientOrgId: text("client_org_id").notNull().references(() => directClientOrganizationsTable.id),
  approvedAmount: real("approved_amount").notNull(),
  billingPeriod: text("billing_period").notNull(), // YYYY-MM derived from approval date
  eligibleAt: timestamp("eligible_at", { withTimezone: true }).notNull().defaultNow(),
  invoicedAt: timestamp("invoiced_at", { withTimezone: true }), // null until locked into invoice
  invoiceId: text("invoice_id"),  // set when locked into a direct invoice
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Direct Invoices ─────────────────────────────────────────────────────────
// One invoice groups multiple approved direct jobs for a single client org.
// Only the provider creates and finalizes it. On finalization:
//   - invoice number is locked from invoiceSequenceTable
//   - PDFs are generated and stored in object storage
//   - directEligibleJobs rows are stamped with invoicedAt + invoiceId

export const directInvoicesTable = pgTable("direct_invoices", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  clientOrgId: text("client_org_id").notNull().references(() => directClientOrganizationsTable.id),
  invoiceNumber: text("invoice_number"),             // null until finalized
  billingPeriod: text("billing_period"),             // YYYY-MM, user-supplied
  // Exact inclusive service-date bounds selected when the draft was created.
  // Kept separately from the YYYY-MM display label so review diagnostics can
  // explain why a job is in or out of an invoice.
  periodStartDate: text("period_start_date"),
  periodEndDate: text("period_end_date"),
  // status lifecycle: draft → finalizing (transient) → finalized → downloaded
  //                  → provider_marked_sent → paid | corrected | cancelled
  status: text("status").notNull().default("draft"),
  language: text("language").notNull().default("en"),
  invoiceDate: text("invoice_date"),                 // defaults to finalization date
  subtotal: real("subtotal").notNull().default(0),
  taxAmount: real("tax_amount").notNull().default(0),
  totalAmount: real("total_amount").notNull().default(0),
  currency: text("currency").notNull().default("AWG"),
  // Snapshot of provider identity at finalization time
  snapshotCompanyName: text("snapshot_company_name"),
  snapshotLegalFirstName: text("snapshot_legal_first_name"),
  snapshotLegalLastName: text("snapshot_legal_last_name"),
  /** Provider invoice details (legal ids, address, bank, logo…) as printed at issue; regeneration reuses them. */
  snapshotInvoiceDetailsJson: text("snapshot_invoice_details_json"),
  pdfStorageKey: text("pdf_storage_key"),            // set when finalized, never overwritten
  proofOfWorkPdfStorageKey: text("proof_of_work_pdf_storage_key"), // set when finalized
  // Finalization can outlive a browser request while PDFs and proof media are
  // prepared. Persist its lifecycle so the client can refresh safely.
  finalizationStartedAt: timestamp("finalization_started_at", { withTimezone: true }),
  finalizationAttemptId: text("finalization_attempt_id"),
  finalizationPdfStorageKeysJson: text("finalization_pdf_storage_keys_json"),
  finalizationError: text("finalization_error"),
  finalizedAt: timestamp("finalized_at", { withTimezone: true }),
  // Download tracking: first provider download moves status finalized→downloaded
  downloadedAt: timestamp("downloaded_at", { withTimezone: true }),
  // Provider mark-as-sent (self-reported only — Hasi makes no delivery claim)
  markedSentAt: timestamp("marked_sent_at", { withTimezone: true }),
  markedSentBy: text("marked_sent_by"),              // providerId of actor
  // Invoice type — 'general_maintenance' or 'air_conditioning'
  // Existing invoices default to 'general_maintenance'
  invoiceType: text("invoice_type").notNull().default("general_maintenance"),
  // Admin mark-as-paid
  paidAt: timestamp("paid_at", { withTimezone: true }),
  paidBy: text("paid_by"),                           // admin email
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// ─── Hands-off monthly invoice run ────────────────────────────────────────────
// One row per organization + provider + month (the 24th's run, lib/orgHandsOffInvoicing): the claim that
// keeps several server instances from issuing the same invoice twice, and the state of a bounded retry.
// status: pending (waiting for a try) | working (claimed) | issued (invoice made, email to send) |
//         done | gave_up (retries used up; the jobs wait for next month or an admin).

export const directInvoiceRunsTable = pgTable("direct_invoice_runs", {
  id: text("id").primaryKey(),
  clientOrgId: text("client_org_id").notNull().references(() => directClientOrganizationsTable.id),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  period: text("period").notNull(), // YYYY-MM of the run
  status: text("status").notNull().default("pending"),
  invoiceId: text("invoice_id"),
  attempts: integer("attempts").notNull().default(0),
  emailAttempts: integer("email_attempts").notNull().default(0),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  lastError: text("last_error"),
  emailedAt: timestamp("emailed_at", { withTimezone: true }),
  adminCopiedAt: timestamp("admin_copied_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => ({
  uniqPerPeriod: uniqueIndex("direct_invoice_runs_uniq").on(t.clientOrgId, t.providerId, t.period),
}));

// ─── Invoice Reminders ────────────────────────────────────────────────────────
// Tracks sent cutoff-reminder notifications to prevent duplicates.

export const directInvoiceRemindersTable = pgTable("direct_invoice_reminders", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  clientOrgId: text("client_org_id").notNull().references(() => directClientOrganizationsTable.id),
  // reminderType: '3days_before' | 'cutoff_day' | 'weekly_tuesday'
  reminderType: text("reminder_type").notNull(),
  // cycleKey: identifies the dedup window.
  //   monthly types → YYYY-MM (billing month)
  //   weekly_tuesday → YYYY-Www (ISO year-week, e.g. "2026-W32") so every Tuesday fires once
  cycleKey: text("cycle_key").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  // Enforce exactly one notification per provider + org + type + cycle at the DB level
  uniqPerCycle: uniqueIndex("direct_invoice_reminders_uniq").on(
    t.providerId, t.clientOrgId, t.reminderType, t.cycleKey,
  ),
}));

// ─── Direct Invoice Jobs Junction ────────────────────────────────────────────
// Links eligible jobs to a direct invoice.
// UNIQUE on eligible_job_id: an eligible job may only belong to one invoice row at a time
// (draft or finalized). When a draft is replaced (PATCH) the old junction rows are deleted
// before new ones are inserted — all inside one transaction — so the constraint holds.

export const directInvoiceJobsTable = pgTable("direct_invoice_jobs", {
  id: text("id").primaryKey(),
  invoiceId: text("invoice_id").notNull().references(() => directInvoicesTable.id),
  eligibleJobId: text("eligible_job_id").notNull().unique().references(() => directEligibleJobsTable.id),
  assignmentId: text("assignment_id").notNull(), // denormalized
  approvedAmount: real("approved_amount").notNull(), // snapshot from eligible job
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Direct Assignment Media ──────────────────────────────────────────────────
// Tracks every object-storage path attached to a direct assignment so the
// authenticated storage route can authorize access without touching
// requestMediaTable (which is scoped to customer requests, not direct jobs).

export const directAssignmentMediaTable = pgTable("direct_assignment_media", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => directAssignmentsTable.id),
  url: text("url").notNull(),          // e.g. /objects/{entityId}
  mediaType: text("media_type").notNull().default("photo"), // 'photo' | 'document'
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Labour Price Change Requests ─────────────────────────────────────────────
// Provider-initiated requests to increase the agreed labour price mid-job.
// Admin reviews: approve (sets approvedLabourPrice on assignment), reject, or
// request clarification (asks the provider to add more detail before deciding).

export const directLabourPriceRequestsTable = pgTable("direct_labour_price_requests", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => directAssignmentsTable.id),
  requestedByProviderId: text("requested_by_provider_id").notNull().references(() => providerProfilesTable.id),
  // pending | approved | rejected | clarification_requested
  status: text("status").notNull().default("pending"),
  // Amounts at request time
  currentLabourPrice: real("current_labour_price").notNull(),
  additionalAmount: real("additional_amount").notNull(),
  proposedTotal: real("proposed_total").notNull(),
  // Provider explanation
  reason: text("reason").notNull(),
  extraWorkDescription: text("extra_work_description").notNull(),
  mediaJson: text("media_json").notNull().default("[]"),
  // Admin decision
  adminNotes: text("admin_notes"),
  resolvedByAdminEmail: text("resolved_by_admin_email"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// ─── Direct Job Receipts ──────────────────────────────────────────────────────
// Receipt images/PDFs attached to a direct assignment job by the provider.
// invoiceId is set at invoice finalization; once set (or once the job reaches
// admin_approved+) the receipt is locked from deletion.

export const directJobReceiptsTable = pgTable("direct_job_receipts", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().references(() => directAssignmentsTable.id),
  invoiceId: text("invoice_id").references(() => directInvoicesTable.id), // null until invoice finalized
  supplier: text("supplier"),
  receiptDate: text("receipt_date"),
  amountLocal: real("amount_local"),
  currency: text("currency"),
  description: text("description"),
  storageKey: text("storage_key").notNull(),  // object-storage path, e.g. /objects/{id}
  mimeType: text("mime_type").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// ─── Video Proof Tokens ───────────────────────────────────────────────────────
// One token per direct assignment, created at invoice finalization.
// Used to generate a stable, unguessable public URL for the video proof page.
// Admins can revoke a token; revoked tokens show a controlled "Proof unavailable" page.

export const directProofTokensTable = pgTable("direct_proof_tokens", {
  id: text("id").primaryKey(),
  assignmentId: text("assignment_id").notNull().unique().references(() => directAssignmentsTable.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),   // 32-byte hex random, unguessable
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedBy: text("revoked_by"),             // admin email
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Invoice Proof Tokens ─────────────────────────────────────────────────────
// One token per invoice powers the public, combined proof page linked from the
// invoice footer. Individual assignment proof tokens still power per-work links.

export const directInvoiceProofTokensTable = pgTable("direct_invoice_proof_tokens", {
  id: text("id").primaryKey(),
  invoiceId: text("invoice_id").notNull().unique().references(() => directInvoicesTable.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),   // 32-byte hex random, unguessable
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedBy: text("revoked_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Lucha proof access ───────────────────────────────────────────────────────
// Lucha-linked proof pages require a verified @luchaaruba.com email session.
// Codes and sessions are stored as one-way hashes; the raw browser cookie and
// one-time code are never persisted.

export const luchaProofChallengesTable = pgTable("lucha_proof_challenges", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  codeHash: text("code_hash").notNull(),
  requestIpHash: text("request_ip_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  attemptCount: integer("attempt_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const luchaProofSessionsTable = pgTable("lucha_proof_sessions", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  email: text("email").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedBy: text("revoked_by"),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Types ───────────────────────────────────────────────────────────────────

export type LuchaProperty = typeof luchaPropertiesTable.$inferSelect;
export type LuchaPropertyCredentials = typeof luchaPropertyCredentialsTable.$inferSelect;
export type DirectClientOrg = typeof directClientOrganizationsTable.$inferSelect;
export type DirectAssignment = typeof directAssignmentsTable.$inferSelect;
export type DirectAssignmentInvite = typeof directAssignmentInvitesTable.$inferSelect;
export type DirectAssignmentAudit = typeof directAssignmentAuditTable.$inferSelect;
export type DirectEligibleJob = typeof directEligibleJobsTable.$inferSelect;
export type DirectInvoice = typeof directInvoicesTable.$inferSelect;
export type DirectInvoiceJob = typeof directInvoiceJobsTable.$inferSelect;
export type DirectLabourPriceRequest = typeof directLabourPriceRequestsTable.$inferSelect;
export type DirectJobReceipt = typeof directJobReceiptsTable.$inferSelect;
export type DirectProofToken = typeof directProofTokensTable.$inferSelect;
export type DirectInvoiceProofToken = typeof directInvoiceProofTokensTable.$inferSelect;
export type LuchaProofChallenge = typeof luchaProofChallengesTable.$inferSelect;
export type LuchaProofSession = typeof luchaProofSessionsTable.$inferSelect;
