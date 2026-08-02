import { pgTable, text, timestamp, uniqueIndex, boolean } from "drizzle-orm/pg-core";

export const customerPushSubscriptionsTable = pgTable(
  "customer_push_subscriptions",
  {
    id:             text("id").primaryKey(),
    requestId:      text("request_id").notNull(),
    statusToken:    text("status_token").notNull(),
    endpoint:       text("endpoint").notNull(),
    p256dh:         text("p256dh").notNull(),
    auth:           text("auth").notNull(),
    active:         boolean("active").notNull().default(true),
    deactivatedAt:  timestamp("deactivated_at", { withTimezone: true }),
    createdAt:      timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    endpointRequestUnique: uniqueIndex("cps_endpoint_request_id_idx").on(
      table.endpoint,
      table.requestId,
    ),
  }),
);

export type CustomerPushSubscription = typeof customerPushSubscriptionsTable.$inferSelect;
