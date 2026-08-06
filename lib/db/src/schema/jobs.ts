import { pgTable, text, boolean, timestamp, real } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { customerRequestsTable } from "./requests";
import { providerProfilesTable } from "./providers";
import { providerResponsesTable } from "./invites";

export const jobsTable = pgTable("jobs", {
  id: text("id").primaryKey(),
  jobNumber: text("job_number").notNull().unique(), // JOB-1042
  requestId: text("request_id").notNull().references(() => customerRequestsTable.id),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  responseId: text("response_id").references(() => providerResponsesTable.id),
  status: text("status").notNull().default("selected"),
  finalPrice: real("final_price"),
  priceChangeExplanation: text("price_change_explanation"),
  completionDate: text("completion_date"),
  completionNotes: text("completion_notes"),
  warrantyInfo: text("warranty_info"),
  hasiFee: real("hasi_fee"),
  providerEarnings: real("provider_earnings"),
  foundingDiscount: real("founding_discount"),
  feeConfirmed: boolean("fee_confirmed").notNull().default(false),
  selectionReversedReason: text("selection_reversed_reason"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  contactRevealedAt: timestamp("contact_revealed_at", { withTimezone: true }),
  completionPendingAt: timestamp("completion_pending_at", { withTimezone: true }),
  confirmationReminderSentAt: timestamp("confirmation_reminder_sent_at", { withTimezone: true }),
  antiBypassToken: text("anti_bypass_token"),
  antiBypassSentAt: timestamp("anti_bypass_sent_at", { withTimezone: true }),
  antiBypassReminderSentAt: timestamp("anti_bypass_reminder_sent_at", { withTimezone: true }),
  // Appointment scheduling (proposed by provider, confirmed/changed by customer)
  proposedAppointmentAt: timestamp("proposed_appointment_at", { withTimezone: true }),
  appointmentWindowEndAt: timestamp("appointment_window_end_at", { withTimezone: true }),
  appointmentConfirmedAt: timestamp("appointment_confirmed_at", { withTimezone: true }),
  appointmentChangeRequestedAt: timestamp("appointment_change_requested_at", { withTimezone: true }),
  appointmentNotes: text("appointment_notes"),
  appointmentReminderSentAt: timestamp("appointment_reminder_sent_at", { withTimezone: true }),
  // Inspection completion tracking
  inspectionCompletedAt: timestamp("inspection_completed_at", { withTimezone: true }),
  inspectionOutcome: text("inspection_outcome"), // 'final_quote_submitted' | 'final_quote_accepted' | 'declined_by_customer' | 'provider_declined_work'
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// Permanent, append-only record of every Hasi-introduced job.
// Providers cannot edit or delete these rows; written server-side only.
export const jobOriginRecordsTable = pgTable("job_origin_records", {
  id: text("id").primaryKey(),
  requestId: text("request_id").notNull().references(() => customerRequestsTable.id),
  requestNumber: text("request_number").notNull(),
  customerReference: text("customer_reference").notNull(), // customer email used as stable ref
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  invitationDate: timestamp("invitation_date", { withTimezone: true }),
  responseDate: timestamp("response_date", { withTimezone: true }),
  responseType: text("response_type").notNull(), // 'quote' | 'inspection'
  customerSelectionDate: timestamp("customer_selection_date", { withTimezone: true }).notNull(),
  contactRevealedAt: timestamp("contact_revealed_at", { withTimezone: true }).notNull(),
  quotedPrice: real("quoted_price"),
  finalPrice: real("final_price"),
  completionStatus: text("completion_status"), // filled when job completes
  cancellationStatus: boolean("cancellation_status").notNull().default(false),
  jobId: text("job_id"), // nullable FK — filled at insert for quotes; null initially for inspections
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const jobStatusHistoryTable = pgTable("job_status_history", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().references(() => jobsTable.id),
  status: text("status").notNull(),
  notes: text("notes"),
  changedBy: text("changed_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const jobMediaTable = pgTable("job_media", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().references(() => jobsTable.id),
  url: text("url").notNull(),
  mediaType: text("media_type").notNull(), // 'before' | 'after'
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const completionConfirmationsTable = pgTable("completion_confirmations", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().references(() => jobsTable.id),
  outcome: text("outcome"), // 'confirmed' | 'issue' | 'not_completed'
  issueDescription: text("issue_description"),
  confirmedFinalPrice: real("confirmed_final_price"),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  isManualConfirmation: boolean("is_manual_confirmation").notNull().default(false),
  manualConfirmReason: text("manual_confirm_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const disputesTable = pgTable("disputes", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().references(() => jobsTable.id),
  description: text("description").notNull(),
  status: text("status").notNull().default("open"), // 'open' | 'resolved' | 'closed'
  resolutionNotes: text("resolution_notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const jobSequenceTable = pgTable("job_sequence", {
  id: text("id").primaryKey().default("singleton"),
  lastNumber: text("last_number").notNull().default("1000"),
});

export const antiBypassResponsesTable = pgTable("anti_bypass_responses", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().unique().references(() => jobsTable.id),
  response: text("response"), // 'yes' | 'no' | 'help', null until responded
  respondedAt: timestamp("responded_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
  reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const circumventionFlagsTable = pgTable("circumvention_flags", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().references(() => jobsTable.id),
  flagType: text("flag_type").notNull(), // 'customer_confirmed_bypass' | 'support_request'
  flagSource: text("flag_source").notNull().default("anti_bypass_response"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertJobSchema = createInsertSchema(jobsTable).omit({ createdAt: true, updatedAt: true });
export type Job = typeof jobsTable.$inferSelect;
export type InsertJob = z.infer<typeof insertJobSchema>;
export type CompletionConfirmation = typeof completionConfirmationsTable.$inferSelect;
export type JobOriginRecord = typeof jobOriginRecordsTable.$inferSelect;
export type AntiBypassResponse = typeof antiBypassResponsesTable.$inferSelect;
export type CircumventionFlag = typeof circumventionFlagsTable.$inferSelect;
