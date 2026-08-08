import { pgTable, text, boolean, timestamp } from "drizzle-orm/pg-core";
import { directClientOrganizationsTable } from "./direct";

// ─── Org User Accounts ────────────────────────────────────────────────────────
// Individual users who belong to a client organization and can log in to the
// Property Operations portal. Each org_account is scoped to exactly one org.

export const orgAccountsTable = pgTable("org_accounts", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => directClientOrganizationsTable.id),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"),
  hasPassword: boolean("has_password").notNull().default(false),
  name: text("name").notNull(),
  phone: text("phone"),
  /** 'manager' | 'agent' */
  role: text("role").notNull().default("agent"),
  isActive: boolean("is_active").notNull().default(true),
  resetToken: text("reset_token"),
  resetTokenExpiresAt: timestamp("reset_token_expires_at", { withTimezone: true }),
  /** Admin account ID that created this org user */
  invitedBy: text("invited_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type OrgAccount = typeof orgAccountsTable.$inferSelect;
