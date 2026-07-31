import { pgTable, text, boolean, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const arubaAreasTable = pgTable("aruba_areas", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  nameEs: text("name_es").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertAreaSchema = createInsertSchema(arubaAreasTable).omit({ createdAt: true });
export type InsertArea = z.infer<typeof insertAreaSchema>;
export type ArubaArea = typeof arubaAreasTable.$inferSelect;
