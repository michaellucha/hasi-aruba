import { pgTable, text, boolean, timestamp, integer, real } from "drizzle-orm/pg-core";

/**
 * Audit table for every Hasi Assist AI writing request.
 * Raw protected values (phone, email, address, financial) are NEVER stored here —
 * only the sanitized input and its hash.
 */
export const aiAssistEventsTable = pgTable("ai_assist_events", {
  id: text("id").primaryKey(),
  tenantId: text("tenant_id").notNull(), // 'platform' | org id (for direct clients)
  userId: text("user_id").notNull(), // provider account id or admin user id
  userRole: text("user_role").notNull(), // 'admin' | 'staff' | 'provider'
  featureType: text("feature_type").notNull(),
  // job-draft | provider-response | inspection-response | progress-update |
  // delay-update | completion-description | invoice-description | translate
  relatedRecordId: text("related_record_id"), // assignment/job/request id if provided
  promptVersion: text("prompt_version").notNull().default("v1"),
  modelName: text("model_name").notNull(),
  requestStatus: text("request_status").notNull().default("pending"),
  // pending | success | ai_error | validation_failed | rate_limited | disabled
  sanitizedInput: text("sanitized_input"), // the text that was sent to AI (no protected values)
  sanitizedInputHash: text("sanitized_input_hash"), // SHA-256 of sanitized input
  aiDraft: text("ai_draft"), // JSON string of the structured draft returned
  finalApprovedText: text("final_approved_text"), // set via record-approval endpoint
  approvedByUser: text("approved_by_user"), // user id who approved
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  estimatedCost: real("estimated_cost"), // USD estimate
  errorCode: text("error_code"), // structured error code, no raw messages
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type AiAssistEvent = typeof aiAssistEventsTable.$inferSelect;
