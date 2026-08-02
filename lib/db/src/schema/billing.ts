import { pgTable, text, boolean, timestamp, real } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { providerProfilesTable } from "./providers";
import { jobsTable } from "./jobs";

export const providerFeeEntriesTable = pgTable("provider_fee_entries", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  jobId: text("job_id").references(() => jobsTable.id),
  // Nullable — set when fee is linked to a Hasi Direct assignment (not a regular job)
  directAssignmentId: text("direct_assignment_id"),
  entryType: text("entry_type").notNull(), // 'hasi_fee' | 'founding_discount' | 'invoice_fee' | 'adjustment' | 'credit'
  amountAwg: real("amount_awg").notNull(),
  description: text("description").notNull(),
  statementId: text("statement_id"),
  isBilled: boolean("is_billed").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const monthlyStatementsTable = pgTable("monthly_statements", {
  id: text("id").primaryKey(),
  statementNumber: text("statement_number").notNull().unique(), // HS-2026-0001
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  periodStart: text("period_start").notNull(), // YYYY-MM-DD
  periodEnd: text("period_end").notNull(), // YYYY-MM-DD
  totalDueAwg: real("total_due_awg").notNull().default(0),
  status: text("status").notNull().default("draft"), // 'draft' | 'issued' | 'payment_submitted' | 'paid' | 'overdue' | 'disputed' | 'cancelled'
  pdfUrl: text("pdf_url"),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  paidVerifiedBy: text("paid_verified_by"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const statementItemsTable = pgTable("statement_items", {
  id: text("id").primaryKey(),
  statementId: text("statement_id").notNull().references(() => monthlyStatementsTable.id),
  jobId: text("job_id").references(() => jobsTable.id),
  jobNumber: text("job_number"),
  description: text("description").notNull(),
  finalPrice: real("final_price").notNull().default(0),
  hasiFee: real("hasi_fee").notNull().default(0),
  foundingDiscount: real("founding_discount").notNull().default(0),
  amountDue: real("amount_due").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const paymentProofsTable = pgTable("payment_proofs", {
  id: text("id").primaryKey(),
  statementId: text("statement_id").notNull().references(() => monthlyStatementsTable.id),
  url: text("url").notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
});

export const statementSequenceTable = pgTable("statement_sequence", {
  id: text("id").primaryKey().default("singleton"),
  lastNumber: text("last_number").notNull().default("0"),
});

export const insertFeeEntrySchema = createInsertSchema(providerFeeEntriesTable).omit({ createdAt: true });
export type ProviderFeeEntry = typeof providerFeeEntriesTable.$inferSelect;
export type MonthlyStatement = typeof monthlyStatementsTable.$inferSelect;
export type InsertFeeEntry = z.infer<typeof insertFeeEntrySchema>;
