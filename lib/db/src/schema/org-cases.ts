import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, integer, boolean, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { directClientOrganizationsTable } from "./direct";

/**
 * Lucha ↔ Hasi cases (plan §14, package 3; contract hasi-lucha-v1).
 *
 * A case is one Lucha issue. Its visits are the existing `direct_assignments` rows
 * (`direct_assignments.case_id`), so providers, WhatsApp, completion, approval, invoicing and fee
 * settlement keep working unchanged. Created at runtime in seed-startup.ts, declared here so
 * drizzle-kit never proposes dropping them.
 */

export const directCasesTable = pgTable("direct_cases", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => directClientOrganizationsTable.id),
  /** Lucha's issue id (maintenance_work_orders); one case per issue. */
  luchaCaseId: text("lucha_case_id").notNull(),
  /** Hasi home (lucha_properties.id) and the id Lucha sent for it. */
  propertyId: text("property_id"),
  externalPropertyId: text("external_property_id").notNull(),
  trade: text("trade").notNull(),
  area: text("area").notNull(),
  urgency: text("urgency").notNull(),
  reportedAt: timestamp("reported_at", { withTimezone: true }).notNull(),
  workWindows: jsonb("work_windows").notNull().default([]),
  instructions: text("instructions"),
  /** Latest occupancy snapshot from Lucha (no guest names), with its as_of. */
  occupancy: jsonb("occupancy"),
  preferredProviderId: text("preferred_provider_id"),
  createdByLuchaUserId: text("created_by_lucha_user_id"),
  createdByName: text("created_by_name"),
  nextAction: jsonb("next_action"),
  /** Set when Hasi cannot move the case without a person (e.g. nobody accepted). */
  blockedReason: text("blocked_reason"),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  /** What Lucha was last told (stage, money, provider, visit states); see lib/orgCaseSync. */
  syncState: jsonb("sync_state"),
  syncedAt: timestamp("synced_at", { withTimezone: true }),
  /** Last event sequence used for this case. */
  lastSequence: integer("last_sequence").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [
  uniqueIndex("direct_cases_org_lucha_case_idx").on(t.orgId, t.luchaCaseId),
  index("direct_cases_org_updated_idx").on(t.orgId, t.updatedAt),
]);

/**
 * Case history and the Hasi → Lucha outbox in one table (events.md): every event gets the next
 * per-case sequence; delivery columns drive sending; rows stay readable 90 days.
 */
export const directCaseEventsTable = pgTable("direct_case_events", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull().references(() => directCasesTable.id, { onDelete: "cascade" }),
  sequence: integer("sequence").notNull(),
  type: text("type").notNull(),
  /** 'stage' | 'next_action' | 'financial' | null */
  stateKind: text("state_kind"),
  data: jsonb("data").notNull().default({}),
  /** 'staff' | 'provider' | 'ai' | 'system' | 'hasi_admin' */
  actorKind: text("actor_kind").notNull().default("system"),
  actorId: text("actor_id"),
  /** Run-once key: the same happening never makes two events. */
  uniqueKey: text("unique_key"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  lastError: text("last_error"),
}, (t) => [
  uniqueIndex("direct_case_events_case_seq_idx").on(t.caseId, t.sequence),
  uniqueIndex("direct_case_events_unique_key_idx").on(t.uniqueKey),
  index("direct_case_events_pending_idx").on(t.deliveredAt, t.nextAttemptAt),
]);

/** Lucha's staff list (PUT /staff). A person missing from the latest list is deleted. */
export const orgStaffMembersTable = pgTable("org_staff_members", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => directClientOrganizationsTable.id),
  luchaUserId: text("lucha_user_id").notNull(),
  name: text("name").notNull(),
  /** E.164, used only to recognise the sender and send case follow-ups. */
  phone: text("phone").notNull(),
  /** 'property_manager' | 'operations_manager' | 'agent' */
  role: text("role").notNull(),
  /** Lucha property ids (external ids) in this person's scope. */
  homes: jsonb("homes").notNull().default([]),
  canApproveEntry: boolean("can_approve_entry").notNull().default(false),
  canVerify: boolean("can_verify").notNull().default(false),
  canConfirmPrice: boolean("can_confirm_price").notNull().default(false),
  /** 'en' | 'es' (Hasi uses en for nl and anything else) */
  language: text("language").notNull().default("en"),
  /** Set when the person proved the number from that phone; cleared when the phone changes. */
  phoneVerifiedAt: timestamp("phone_verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [
  uniqueIndex("org_staff_members_org_user_idx").on(t.orgId, t.luchaUserId),
  index("org_staff_members_phone_idx").on(t.phone),
]);

/**
 * An invoice line the organization disputes (POST /invoice-lines/{id}/dispute). Kept apart from
 * direct_invoice_jobs because a replaced invoice's job rows are deleted; the dispute must outlive
 * that. Nothing is recalculated: a Hasi admin resolves it (correction or credit note).
 */
export const orgInvoiceLineDisputesTable = pgTable("org_invoice_line_disputes", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => directClientOrganizationsTable.id),
  /** direct_invoice_jobs.id */
  lineId: text("line_id").notNull(),
  invoiceId: text("invoice_id").notNull(),
  assignmentId: text("assignment_id").notNull(),
  caseId: text("case_id"),
  reason: text("reason").notNull(),
  luchaUserId: text("lucha_user_id").notNull(),
  displayName: text("display_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: text("resolved_by"),
}, (t) => [
  uniqueIndex("org_invoice_line_disputes_open_idx").on(t.lineId).where(sql`resolved_at IS NULL`),
  index("org_invoice_line_disputes_assignment_idx").on(t.assignmentId),
]);

/**
 * Entry approvals from the organization (POST /visits/{id}/entry-approvals, plan §7.4 and §14): one
 * visit, one permitted window, who approved it, whether guests are staying, and the access for that
 * visit (encrypted with lib/credential-crypto; never returned to the organization). The provider sees
 * the access only through the existing property-access card (job_property_access_grants, fetched per
 * view, view log) while the window lasts. The grants table cannot hold this: it requires a chat card,
 * stores no credentials by design and has no window start, approver or guests-staying flag.
 * Ended (access dropped) at revocation, the window's end, and the visit's approval, decline, release
 * or cancellation.
 */
export const directEntryApprovalsTable = pgTable("direct_entry_approvals", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => directClientOrganizationsTable.id),
  caseId: text("case_id").notNull().references(() => directCasesTable.id, { onDelete: "cascade" }),
  /** The visit (direct_assignments.id). */
  assignmentId: text("assignment_id").notNull(),
  windowFrom: timestamp("window_from", { withTimezone: true }).notNull(),
  windowTo: timestamp("window_to", { withTimezone: true }).notNull(),
  guestsStaying: boolean("guests_staying").notNull().default(false),
  /** 'smart_lock' | 'keybox' | 'key_pickup' | 'person' (null = approval without access). */
  accessMethod: text("access_method"),
  /** Encrypted JSON { code, instructions }; null once dropped. */
  accessEnc: text("access_enc"),
  /** The visit's provider when approved; a different provider later ends the approval (release). */
  providerId: text("provider_id"),
  /** The property-access card shown to the provider (job_property_access_grants.id), once the window opens. */
  grantId: text("grant_id"),
  approvedByLuchaUserId: text("approved_by_lucha_user_id").notNull(),
  approvedByName: text("approved_by_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  /** 'revoked' | 'expired' | 'cancelled' | 'declined' | 'released' | 'visit_approved' | 'revoked_by_hasi' */
  endReason: text("end_reason"),
  endedBy: text("ended_by"),
  accessDroppedAt: timestamp("access_dropped_at", { withTimezone: true }),
}, (t) => [
  index("direct_entry_approvals_assignment_idx").on(t.assignmentId),
  index("direct_entry_approvals_active_idx").on(t.endedAt),
  index("direct_entry_approvals_grant_idx").on(t.grantId),
]);

/**
 * Staff actions (plan §8.2 and §14 "direct_case_staff_actions"): a decision a named Lucha person must
 * take (entry, verification, price, scope, handover, code change), with an owner (the home's property
 * manager), backups (operations managers, D5b), a deadline per urgency (D1), reminder and escalation
 * steps and the outcome. Silence never decides anything: an open action only reminds and escalates.
 * One open action per subject (partial unique index); `generation` grows when the clock restarts
 * (reassign, new evidence), so reminder and escalation events stay run-once per step.
 */
export const directCaseStaffActionsTable = pgTable("direct_case_staff_actions", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => directClientOrganizationsTable.id),
  caseId: text("case_id").notNull().references(() => directCasesTable.id, { onDelete: "cascade" }),
  /** The visit (direct_assignments.id) the decision is about, if any. */
  assignmentId: text("assignment_id"),
  /** 'entry_approval' | 'verification' | 'price_confirmation' | 'scope_change' | 'handover' | 'code_change' */
  kind: text("kind").notNull(),
  /** What the action is about, e.g. "verification:<visitId>"; at most one open action per subject. */
  subjectKey: text("subject_key").notNull(),
  /** The thing decided, e.g. the labour price change request (scope) or entry approval (code change). */
  refId: text("ref_id"),
  /** Details shown to Lucha (window, total, text); never a code, a phone number or Hasi's fee. */
  data: jsonb("data").notNull().default({}),
  ownerLuchaUserId: text("owner_lucha_user_id"),
  backupLuchaUserIds: jsonb("backup_lucha_user_ids").notNull().default([]),
  /** Who it is with now (owner, a backup after escalation, or whoever it was reassigned to). */
  assignedLuchaUserId: text("assigned_lucha_user_id"),
  /** 'open' | 'resolved' */
  status: text("status").notNull().default("open"),
  generation: integer("generation").notNull().default(1),
  remindAt: timestamp("remind_at", { withTimezone: true }),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  reminderCount: integer("reminder_count").notNull().default(0),
  remindedAt: timestamp("reminded_at", { withTimezone: true }),
  escalationCount: integer("escalation_count").notNull().default(0),
  escalatedAt: timestamp("escalated_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  /** Display name of who resolved it ("Hasi" when Hasi saw it was no longer needed). */
  resolvedBy: text("resolved_by"),
  resolvedByLuchaUserId: text("resolved_by_lucha_user_id"),
  /** e.g. 'completed', 'confirmed', 'approved', 'declined', 'released', 'keep_provider', 'not_needed', 'superseded' */
  outcome: text("outcome"),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [
  uniqueIndex("direct_case_staff_actions_open_subject_idx").on(t.subjectKey).where(sql`status = 'open'`),
  index("direct_case_staff_actions_case_idx").on(t.caseId),
  index("direct_case_staff_actions_open_idx").on(t.status, t.dueAt),
]);

export type DirectCase = typeof directCasesTable.$inferSelect;
export type DirectCaseStaffAction = typeof directCaseStaffActionsTable.$inferSelect;
export type DirectEntryApproval = typeof directEntryApprovalsTable.$inferSelect;
export type OrgStaffMember = typeof orgStaffMembersTable.$inferSelect;
