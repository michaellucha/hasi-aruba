import { pgTable, text, boolean, timestamp, real, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { jobsTable } from "./jobs";
import { providerProfilesTable } from "./providers";

// ─── Provider Invoice Template ────────────────────────────────────────────────
// One row per provider. Sensitive fields (persoonsnummer, bankAccountNumber) are
// stored as plain text; the API layer masks them to last-4 before returning.

export const providerInvoiceTemplatesTable = pgTable("provider_invoice_templates", {
  id: text("id").primaryKey(), // == providerId (one-to-one)
  providerId: text("provider_id").notNull().unique().references(() => providerProfilesTable.id),
  // ── Required fields ──────────────────────────────────────────────────────
  legalName: text("legal_name"),
  kvkNumber: text("kvk_number"),
  persoonsnummer: text("persoonsnummer"), // sensitive — masked in public GET
  invoiceEmail: text("invoice_email"),
  invoicePhone: text("invoice_phone"),
  accountHolderName: text("account_holder_name"),
  bankName: text("bank_name"),
  bankAccountNumber: text("bank_account_number"), // sensitive — masked in public GET
  defaultCurrency: text("default_currency").notNull().default("AWG"),
  // ── Optional fields ──────────────────────────────────────────────────────
  logoUrl: text("logo_url"),
  businessAddress: text("business_address"),
  taxNumber: text("tax_number"),
  taxApplicable: boolean("tax_applicable").notNull().default(false),
  taxPercentage: real("tax_percentage"),
  taxDescription: text("tax_description"),
  invoiceColor: text("invoice_color").default("#1a56db"),
  invoicePrefix: text("invoice_prefix").notNull().default("INV"),
  startingInvoiceNumber: integer("starting_invoice_number").notNull().default(1),
  paymentInstructions: text("payment_instructions"),
  invoiceNotes: text("invoice_notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const invoicesTable = pgTable("invoices", {
  id: text("id").primaryKey(),
  providerId: text("provider_id").notNull().references(() => providerProfilesTable.id),
  jobId: text("job_id").references(() => jobsTable.id),
  invoiceNumber: text("invoice_number").notNull(),
  revisionNumber: integer("revision_number").notNull().default(1),
  status: text("status").notNull().default("draft"), // 'draft' | 'generated' | 'cancelled' | 'replaced'
  replacedById: text("replaced_by_id"),
  language: text("language").notNull().default("en"),
  invoiceDate: text("invoice_date"),
  dueDate: text("due_date"),
  serviceDate: text("service_date"),
  // Customer info
  customerName: text("customer_name"),
  customerAddress: text("customer_address"),
  customerEmail: text("customer_email"),
  customerWhatsapp: text("customer_whatsapp"),
  // Content
  description: text("description"),
  itemsJson: text("items_json").notNull().default("[]"), // JSON array
  subtotal: real("subtotal").notNull().default(0),
  discountAmount: real("discount_amount").notNull().default(0),
  depositPaid: real("deposit_paid").notNull().default(0),
  totalAmount: real("total_amount").notNull().default(0),
  balanceDue: real("balance_due").notNull().default(0),
  // Provider payment info
  paymentInstructions: text("payment_instructions"),
  bankInfo: text("bank_info"),
  warrantyInfo: text("warranty_info"),
  notes: text("notes"),
  // Generation
  pdfUrl: text("pdf_url"),
  generationFeeCharged: boolean("generation_fee_charged").notNull().default(false),
  generatedAt: timestamp("generated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const invoiceDeliveryRequestsTable = pgTable("invoice_delivery_requests", {
  id: text("id").primaryKey(),
  invoiceId: text("invoice_id").notNull().references(() => invoicesTable.id),
  deliveryType: text("delivery_type").notNull(), // 'email' | 'whatsapp' | 'download'
  status: text("status").notNull().default("pending"), // 'pending' | 'sent' | 'failed'
  sentAt: timestamp("sent_at", { withTimezone: true }),
  sentBy: text("sent_by"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const invoiceSequenceTable = pgTable("invoice_sequence", {
  id: text("id").primaryKey(), // always 'global' — one shared counter across all providers
  lastNumber: integer("last_number").notNull().default(0),
});

export const insertInvoiceSchema = createInsertSchema(invoicesTable).omit({ createdAt: true, updatedAt: true });
export type Invoice = typeof invoicesTable.$inferSelect;
export type InsertInvoice = z.infer<typeof insertInvoiceSchema>;
