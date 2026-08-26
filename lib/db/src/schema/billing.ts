import { pgTable, text, boolean, timestamp, real, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { providerProfilesTable } from "./providers";
import { directClientOrganizationsTable } from "./direct";
import { serviceCategoriesTable } from "./categories";
import { jobsTable } from "./jobs";

export const providerFeeRulesTable = pgTable("provider_fee_rules", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  clientOrgId: text("client_org_id").references(() => directClientOrganizationsTable.id, { onDelete: "cascade" }),
  categoryId: text("category_id").references(() => serviceCategoriesTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  percentage: real("percentage").notNull(),
  feeBasis: text("fee_basis").notNull().default("labor_only"), // labor_only
  effectiveFrom: text("effective_from"), // YYYY-MM-DD
  effectiveTo: text("effective_to"), // YYYY-MM-DD
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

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
  source: text("source").notNull().default("hasi_public"), // hasi_public | hasi_direct
  clientOrgId: text("client_org_id"),
  categoryId: text("category_id"),
  propertyName: text("property_name"),
  jobNumber: text("job_number"),
  labourAmount: real("labour_amount"),
  materialsAmount: real("materials_amount"),
  feeRate: real("fee_rate"),
  feeBasis: text("fee_basis"),
  feeRuleId: text("fee_rule_id"),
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
  pdfStorageKey: text("pdf_storage_key"),
  paymentUrl: text("payment_url"),
  paymentRequestedAt: timestamp("payment_requested_at", { withTimezone: true }),
  paymentSentAt: timestamp("payment_sent_at", { withTimezone: true }),
  paymentReference: text("payment_reference"),
  paidDate: text("paid_date"),
  paidNote: text("paid_note"),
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
  providerFeeEntryId: text("provider_fee_entry_id"),
  directAssignmentId: text("direct_assignment_id"),
  source: text("source").notNull().default("hasi_public"),
  propertyName: text("property_name"),
  serviceDate: text("service_date"),
  labourAmount: real("labour_amount"),
  materialsAmount: real("materials_amount"),
  feeRate: real("fee_rate"),
  feeBasis: text("fee_basis"),
  feeRuleId: text("fee_rule_id"),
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

export const statementShareTokensTable = pgTable("statement_share_tokens", {
  id: text("id").primaryKey(),
  statementId: text("statement_id").notNull().unique().references(() => monthlyStatementsTable.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (table) => ({
  statementShareTokenHashIdx: uniqueIndex("statement_share_tokens_hash_idx").on(table.tokenHash),
}));

export const insertFeeEntrySchema = createInsertSchema(providerFeeEntriesTable).omit({ createdAt: true });
export type ProviderFeeEntry = typeof providerFeeEntriesTable.$inferSelect;
export type MonthlyStatement = typeof monthlyStatementsTable.$inferSelect;
export type ProviderFeeRule = typeof providerFeeRulesTable.$inferSelect;
export type StatementItem = typeof statementItemsTable.$inferSelect;
export type StatementShareToken = typeof statementShareTokensTable.$inferSelect;
export type InsertFeeEntry = z.infer<typeof insertFeeEntrySchema>;
