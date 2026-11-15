import { pgTable, text, boolean, timestamp } from "drizzle-orm/pg-core";

export const customerAccountsTable = pgTable("customer_accounts", {
  id: text("id").primaryKey(),
  // Null for an account that exists only through its WhatsApp number.
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  hasPassword: boolean("has_password").notNull().default(true),
  googleId: text("google_id"),
  name: text("name").notNull(),
  phone: text("phone"),
  // Digits with country code. Set only from a message Meta delivered from that number, never from a form.
  whatsappId: text("whatsapp_id").unique(),
  whatsappVerifiedAt: timestamp("whatsapp_verified_at", { withTimezone: true }),
  preferredLanguage: text("preferred_language").notNull().default("en"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const customerPropertiesTable = pgTable("customer_properties", {
  id: text("id").primaryKey(),
  customerId: text("customer_id").notNull().references(() => customerAccountsTable.id, { onDelete: "cascade" }),
  label: text("label").notNull(), // e.g. "My Villa", "Unit 3B", "Eagle Beach House"
  addressLine: text("address_line"),
  areaId: text("area_id"), // FK to aruba_areas — not enforced at Drizzle level to avoid circular import
  type: text("type").notNull().default("home"), // home | apartment | vacation_rental | commercial
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type CustomerAccount = typeof customerAccountsTable.$inferSelect;
export type CustomerProperty = typeof customerPropertiesTable.$inferSelect;
