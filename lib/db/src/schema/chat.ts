import { pgTable, text, boolean, timestamp, integer, index, uniqueIndex, check, jsonb } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { customerRequestsTable, secureTokensTable } from "./requests";
import { directAssignmentsTable, luchaPropertiesTable } from "./direct";

// job_conversations — one conversation thread per job (marketplace or direct)
// Exactly one of request_id / direct_assignment_id is set; job_type discriminates.
// The CHECK constraint enforces the XOR invariant at the DB level.
//
// conversation_side distinguishes the two parallel conversation threads per job:
//   'customer' — Customer ↔ HASI: created immediately when a HASI Public request is submitted
//   'provider' — Provider ↔ HASI: created/activated when a provider is assigned/accepts
// Providers see only their own 'provider' conversation; customers only see 'customer'.
// Admins can access both sides. All pre-existing conversations default to 'provider'.
export const jobConversationsTable = pgTable("job_conversations", {
  id: text("id").primaryKey(),
  /** 'marketplace' | 'direct' — discriminates which FK is set */
  jobType: text("job_type").notNull(),
  /** Set when job_type = 'marketplace'; FK to customer_requests */
  requestId: text("request_id").references(() => customerRequestsTable.id, { onDelete: "cascade" }),
  /** Set when job_type = 'direct'; FK to direct_assignments */
  directAssignmentId: text("direct_assignment_id").references(() => directAssignmentsTable.id, { onDelete: "cascade" }),
  /** Denormalized provider FK for provider-side marketplace conversations; NULL for customer-side */
  providerId: text("provider_id"),
  conversationType: text("conversation_type").notNull().default("marketplace"), // 'marketplace' | 'direct'
  conversationStatus: text("conversation_status").notNull().default("active"), // 'active' | 'read_only' | 'cancelled'
  /**
   * 'customer' | 'provider' — which party (other than HASI) this conversation is with.
   * All pre-existing conversations default to 'provider'.
   */
  conversationSide: text("conversation_side").notNull().default("provider"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  readOnlyAt: timestamp("read_only_at", { withTimezone: true }),
}, (t) => [
  // XOR: exactly one job reference is set and it matches job_type
  check(
    "job_conversations_job_type_xor_chk",
    sql`(job_type = 'marketplace' AND request_id IS NOT NULL AND direct_assignment_id IS NULL)
        OR (job_type = 'direct' AND direct_assignment_id IS NOT NULL AND request_id IS NULL)`,
  ),
  index("job_conversations_request_id_idx").on(t.requestId),
  index("job_conversations_direct_assignment_id_idx").on(t.directAssignmentId),
  // At most one active (non-cancelled) provider-side conversation per marketplace request+provider pair
  uniqueIndex("job_conversations_active_request_provider_idx")
    .on(t.requestId, t.providerId)
    .where(sql`request_id IS NOT NULL AND provider_id IS NOT NULL AND conversation_status <> 'cancelled'`),
  // At most one active (non-cancelled) customer-side conversation per marketplace request
  uniqueIndex("job_conversations_active_customer_request_idx")
    .on(t.requestId)
    .where(sql`conversation_side = 'customer' AND request_id IS NOT NULL AND conversation_status <> 'cancelled'`),
  // At most one active (non-cancelled) conversation per direct assignment
  uniqueIndex("job_conversations_active_direct_assignment_idx")
    .on(t.directAssignmentId)
    .where(sql`direct_assignment_id IS NOT NULL AND conversation_status <> 'cancelled'`),
]);

// job_conversation_participants — who can read and write in a conversation
export const jobConversationParticipantsTable = pgTable("job_conversation_participants", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => jobConversationsTable.id, { onDelete: "cascade" }),
  participantType: text("participant_type").notNull(), // 'customer' | 'provider' | 'org_user' | 'admin'
  userId: text("user_id"),
  guestAccessId: text("guest_access_id").references(() => secureTokensTable.id, { onDelete: "set null" }),
  organizationId: text("organization_id"),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  lastReadMessageId: text("last_read_message_id"),
  lastReadAt: timestamp("last_read_at", { withTimezone: true }),
  unreadCount: integer("unread_count").notNull().default(0),
  /**
   * Set to NOW() when unread_count transitions from 0 → 1 (first unread message);
   * cleared back to NULL when the participant marks messages read.
   * Used by the fallback email job as the accurate start-of-unread timestamp.
   */
  unreadSince: timestamp("unread_since", { withTimezone: true }),
  /** Set after each fallback email send; enforces per-conversation per-participant cooldown. */
  lastFallbackEmailAt: timestamp("last_fallback_email_at", { withTimezone: true }),
}, (t) => [
  index("jcp_conversation_id_user_id_idx").on(t.conversationId, t.userId),
  index("jcp_conversation_id_guest_access_id_idx").on(t.conversationId, t.guestAccessId),
  index("jcp_organization_id_idx").on(t.organizationId),
  // Unique partial index: one active participant row per (conversation, type, user), the same
  // definition seed-startup.ts creates (production has exactly this). Declared unique here too,
  // so a database built from this schema does not get a plain index under this name (which made
  // seed-startup's CREATE UNIQUE INDEX IF NOT EXISTS a no-op and let duplicates in).
  // This index is targeted by onConflictDoNothing() in chatService.ts to prevent
  // duplicate org_user participant rows from concurrent syncs.
  uniqueIndex("jcp_active_participant_unique_idx").on(t.conversationId, t.participantType, t.userId)
    .where(sql`removed_at IS NULL AND user_id IS NOT NULL`),
]);

// job_messages — individual messages in a conversation
export const jobMessagesTable = pgTable("job_messages", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => jobConversationsTable.id, { onDelete: "cascade" }),
  senderType: text("sender_type").notNull(), // 'customer' | 'provider' | 'org_user' | 'admin' | 'system'
  senderUserId: text("sender_user_id"),
  senderGuestAccessId: text("sender_guest_access_id"),
  /** Client-supplied idempotency key; unique within a conversation when set */
  clientMessageId: text("client_message_id"),
  /** 'text' | 'photo' | 'system' | 'internal_note' — internal_note is admin-only, never fan-out to customers/providers */
  messageType: text("message_type").notNull().default("text"),
  body: text("body"),
  editedAt: timestamp("edited_at", { withTimezone: true }),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /**
   * 'silent' | 'normal' | 'critical' — controls push notification behavior.
   * silent: appears in timeline, no push.
   * normal: push when recipient is not actively viewing (default for human messages).
   * critical: always notify (e.g. approval required, cancellation).
   */
  notificationLevel: text("notification_level").notNull().default("normal"),
  /**
   * Set only on a message an organization sent through its server API (Lucha Portal's Provider
   * conversation, routes/org-api-messages.ts): who wrote it (Lucha staff member or Lucha's AI), the
   * label the provider sees ("Colin · Lucha"), the subject and the delivery state Lucha was last told.
   * Why a column: job_messages has no place for a sender who is not a Hasi account. Null elsewhere.
   */
  orgMeta: jsonb("org_meta"),
}, (t) => [
  index("job_messages_conversation_id_created_at_idx").on(t.conversationId, t.createdAt),
  uniqueIndex("job_messages_conversation_client_message_id_idx")
    .on(t.conversationId, t.clientMessageId)
    .where(sql`client_message_id IS NOT NULL`),
]);

// job_message_attachments — photo/file attachments on messages
export const jobMessageAttachmentsTable = pgTable("job_message_attachments", {
  id: text("id").primaryKey(),
  messageId: text("message_id").notNull().references(() => jobMessagesTable.id, { onDelete: "cascade" }),
  storageKey: text("storage_key").notNull(),
  mediaType: text("media_type").notNull(),
  originalFileName: text("original_file_name"),
  safeFileName: text("safe_file_name"),
  fileSize: integer("file_size"),
  width: integer("width"),
  height: integer("height"),
  /** Duration in seconds — set for audio/voice attachments */
  durationSeconds: integer("duration_seconds"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// job_message_reports — abuse/safety reports on individual messages
export const jobMessageReportsTable = pgTable("job_message_reports", {
  id: text("id").primaryKey(),
  messageId: text("message_id").notNull().references(() => jobMessagesTable.id, { onDelete: "cascade" }),
  reportedByUserId: text("reported_by_user_id"),
  reportedByGuestAccessId: text("reported_by_guest_access_id"),
  /** 'inappropriate' | 'harassment' | 'unsafe_request' | 'suspected_fraud' | 'private_information' | 'other' */
  reason: text("reason").notNull(),
  explanation: text("explanation"),
  status: text("status").notNull().default("pending"), // 'pending' | 'reviewed' | 'dismissed'
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("job_message_reports_message_id_idx").on(t.messageId),
  index("job_message_reports_status_idx").on(t.status),
]);

// job_chat_admin_access — audit trail of admin access to conversations
export const jobChatAdminAccessTable = pgTable("job_chat_admin_access", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => jobConversationsTable.id, { onDelete: "cascade" }),
  administratorId: text("administrator_id").notNull(),
  accessReason: text("access_reason").notNull(),
  sentMessage: boolean("sent_message").notNull().default(false),
  accessedAt: timestamp("accessed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("job_chat_admin_access_conversation_id_idx").on(t.conversationId),
]);

// conversation_mutes — per-participant mute preferences for notification suppression.
// muted_until = NULL means "muted indefinitely until unmuted".
// Muting suppresses 'normal' level notifications; 'critical' events still notify.
export const conversationMutesTable = pgTable("conversation_mutes", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => jobConversationsTable.id, { onDelete: "cascade" }),
  participantId: text("participant_id").notNull().references(() => jobConversationParticipantsTable.id, { onDelete: "cascade" }),
  mutedUntil: timestamp("muted_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("conversation_mutes_conversation_participant_idx").on(t.conversationId, t.participantId),
]);

// job_property_access_grants — tracks when an admin shares Lucha property credentials
// with a provider via a chat message. Credentials are NEVER stored here; only metadata.
// When revokedAt is set or expiresAt has passed, the provider can no longer retrieve
// credentials via the dedicated endpoint.
export const jobPropertyAccessGrantsTable = pgTable("job_property_access_grants", {
  id: text("id").primaryKey(),
  /** FK to the conversation the share card lives in */
  conversationId: text("conversation_id").notNull().references(() => jobConversationsTable.id, { onDelete: "cascade" }),
  /** FK to the job_messages row displaying the card */
  messageId: text("message_id").notNull().references(() => jobMessagesTable.id, { onDelete: "cascade" }),
  /** FK to direct_assignments */
  jobId: text("job_id").notNull(),
  /** FK to lucha_properties */
  propertyId: text("property_id").notNull().references(() => luchaPropertiesTable.id),
  /** Admin email who shared the access */
  sharedByAdminId: text("shared_by_admin_id").notNull(),
  /** Snapshot of the assigned provider at share-time — used for reassignment invalidation */
  assignedProviderId: text("assigned_provider_id").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  /** Admin email who revoked (null for system/reassignment revocation) */
  revokedByAdminId: text("revoked_by_admin_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("jpag_job_id_idx").on(t.jobId),
  index("jpag_property_id_idx").on(t.propertyId),
  index("jpag_conversation_id_idx").on(t.conversationId),
]);

// job_property_access_views — append-only audit log of each credential retrieval.
export const jobPropertyAccessViewsTable = pgTable("job_property_access_views", {
  id: text("id").primaryKey(),
  grantId: text("grant_id").notNull().references(() => jobPropertyAccessGrantsTable.id, { onDelete: "cascade" }),
  viewedByProviderId: text("viewed_by_provider_id").notNull(),
  viewedAt: timestamp("viewed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("jpav_grant_id_idx").on(t.grantId),
]);

export type JobConversation = typeof jobConversationsTable.$inferSelect;
export type JobConversationParticipant = typeof jobConversationParticipantsTable.$inferSelect;
export type JobMessage = typeof jobMessagesTable.$inferSelect;
export type JobMessageAttachment = typeof jobMessageAttachmentsTable.$inferSelect;
export type JobMessageReport = typeof jobMessageReportsTable.$inferSelect;
export type JobChatAdminAccess = typeof jobChatAdminAccessTable.$inferSelect;
export type ConversationMute = typeof conversationMutesTable.$inferSelect;
export type JobPropertyAccessGrant = typeof jobPropertyAccessGrantsTable.$inferSelect;
export type JobPropertyAccessView = typeof jobPropertyAccessViewsTable.$inferSelect;
