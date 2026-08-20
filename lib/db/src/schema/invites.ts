import { pgTable, text, boolean, timestamp, real } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { customerRequestsTable } from "./requests";
import { providerProfilesTable } from "./providers";

export const requestProviderInvitesTable = pgTable("request_provider_invites", {
  id: text("id").primaryKey(),
  requestId: text("request_id").notNull().references(() => customerRequestsTable.id),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  inviteToken: text("invite_token").notNull().unique(),
  status: text("status").notNull().default("pending"), // 'pending' | 'responded' | 'expired' | 'declined'
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow(),
  whatsappSentAt: timestamp("whatsapp_sent_at", { withTimezone: true }), // set by admin after manually sending WhatsApp
  isEarlyAccess: boolean("is_early_access").notNull().default(false), // true = preferred provider early-access invite
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const providerResponsesTable = pgTable("provider_responses", {
  id: text("id").primaryKey(),
  requestId: text("request_id").notNull().references(() => customerRequestsTable.id),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  inviteId: text("invite_id").references(() => requestProviderInvitesTable.id),
  responseType: text("response_type").notNull(), // 'quote' | 'inspection' | 'decline' | 'clarification'
  status: text("status").notNull().default("submitted"), // 'submitted' | 'approved' | 'selected' | 'not_selected' | 'withdrawn'
  // Non-binding provider estimate fields (used when responseType = 'interested')
  estimateMinAwg: real("estimate_min_awg"),
  estimateMaxAwg: real("estimate_max_awg"),
  estimateNote: text("estimate_note"),
  estimateInspectionNeeded: boolean("estimate_inspection_needed").notNull().default(false),
  // Quote fields
  quoteTitle: text("quote_title"),
  lineItemsJson: text("line_items_json"), // JSON array of line items
  totalClientPrice: real("total_client_price"),
  whatsIncluded: text("whats_included"),
  whatsExcluded: text("whats_excluded"),
  earliestAvailability: text("earliest_availability"),
  estimatedDuration: text("estimated_duration"),
  paymentTerms: text("payment_terms"),
  depositRequired: real("deposit_required"),
  warrantyInfo: text("warranty_info"),
  quoteExpiresAt: text("quote_expires_at"),
  providerNotes: text("provider_notes"),
  // Inspection fields
  inspectionType: text("inspection_type"), // 'free' | 'paid' | 'deducted'
  inspectionFee: real("inspection_fee"),
  appointmentOptionsJson: text("appointment_options_json"), // JSON array of datetime strings
  // Fee snapshot at time of response
  estimatedHasiFee: real("estimated_hasi_fee"),
  estimatedProviderEarnings: real("estimated_provider_earnings"),
  pricingSnapshotJson: text("pricing_snapshot_json"),
  // Clarification / decline
  clarificationMessage: text("clarification_message"),
  declineReason: text("decline_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertProviderResponseSchema = createInsertSchema(providerResponsesTable).omit({ createdAt: true, updatedAt: true });
export type ProviderResponse = typeof providerResponsesTable.$inferSelect;
export type ProviderInvite = typeof requestProviderInvitesTable.$inferSelect;
export type InsertProviderResponse = z.infer<typeof insertProviderResponseSchema>;
