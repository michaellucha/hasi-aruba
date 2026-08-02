import { pgTable, text, boolean, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const notificationsTable = pgTable("notifications", {
  id: text("id").primaryKey(),
  recipientType: text("recipient_type").notNull(), // 'provider' | 'admin'
  recipientId: text("recipient_id"),               // provider UUID; null = all admins
  eventKey: text("event_key").notNull().unique(),  // prevents duplicate notifications
  title: text("title").notNull(),
  body: text("body").notNull(),
  linkPath: text("link_path"),
  isRead: boolean("is_read").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Notification = typeof notificationsTable.$inferSelect;
