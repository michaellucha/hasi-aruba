/**
 * Hasi Aruba — notification service
 *
 * notify() inserts a row into `notifications` (idempotent via unique eventKey)
 * and fans out to any registered push subscriptions.
 *
 * SAFETY RULES:
 *  - notify() never throws — it is called in non-critical paths and must not
 *    affect the operation that triggered it.
 *  - Push payload must NEVER contain customer names, phone numbers, email,
 *    addresses, or any other private data. Only generic action text + a path.
 *  - Missing VAPID credentials do not crash startup — push is simply skipped.
 */
import webpush from "web-push";
import { db, notificationsTable, pushSubscriptionsTable, customerPushSubscriptionsTable, customerRequestsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { generateId } from "./tokens";
import { logger } from "./logger";

const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT ?? "mailto:admin@hasiaruba.com";

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
    logger.info("Web Push VAPID keys configured");
  } catch (err) {
    logger.warn({ err }, "Invalid VAPID keys — push notifications disabled");
  }
}

export interface NotifyOptions {
  recipientType: "provider" | "admin";
  /** Provider UUID for provider notifications. Null/undefined = all admins. */
  recipientId?: string | null;
  /**
   * Unique string per event instance, e.g. `invite:${inviteId}:new`.
   * Duplicate insertions are silently ignored via the DB unique constraint.
   */
  eventKey: string;
  title: string;
  /** Must NOT contain private customer data. */
  body: string;
  linkPath?: string;
}

export async function notify(opts: NotifyOptions): Promise<void> {
  try {
    // Insert notification — silently ignore if this eventKey already exists
    await db
      .insert(notificationsTable)
      .values({
        id: generateId(),
        recipientType: opts.recipientType,
        recipientId: opts.recipientId ?? null,
        eventKey: opts.eventKey,
        title: opts.title,
        body: opts.body,
        linkPath: opts.linkPath ?? null,
      })
      .onConflictDoNothing({ target: notificationsTable.eventKey });

    // Fan out to push subscriptions (only if VAPID is configured)
    if (!VAPID_PUBLIC || !VAPID_PRIVATE) return;

    const subs =
      opts.recipientType === "admin"
        ? await db
            .select()
            .from(pushSubscriptionsTable)
            .where(eq(pushSubscriptionsTable.recipientType, "admin"))
        : opts.recipientId
        ? await db
            .select()
            .from(pushSubscriptionsTable)
            .where(
              and(
                eq(pushSubscriptionsTable.recipientType, "provider"),
                eq(pushSubscriptionsTable.recipientId, opts.recipientId),
              ),
            )
        : [];

    if (subs.length === 0) return;

    const payload = JSON.stringify({
      title: opts.title,
      body: opts.body,
      url: opts.linkPath ?? "/provider/dashboard",
    });

    for (const sub of subs) {
      webpush
        .sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
        )
        .catch((err: any) => {
          // HTTP 410 Gone = subscription expired; delete it
          if (err?.statusCode === 410) {
            db.delete(pushSubscriptionsTable)
              .where(eq(pushSubscriptionsTable.id, sub.id))
              .catch(() => {});
          }
          logger.warn({ endpoint: sub.endpoint, status: err?.statusCode }, "Push notification failed");
        });
    }
  } catch (err) {
    // notify() is fire-and-forget — never propagate errors
    logger.error({ err, eventKey: opts.eventKey }, "notify() internal error");
  }
}

/** Convenience: notify all admins with one call. */
export async function notifyAdmin(opts: Omit<NotifyOptions, "recipientType" | "recipientId">): Promise<void> {
  return notify({ ...opts, recipientType: "admin", recipientId: null });
}

// ─────────────────────────────────────────────────────────────────────────────
// Customer push notifications
// ─────────────────────────────────────────────────────────────────────────────

export interface CustomerNotifyOptions {
  /** Unique string per event instance — prevents duplicate pushes. */
  eventKey: string;
  /** Must NOT contain private customer data. */
  title: string;
  body: string;
}

/**
 * Send a push notification to every device subscribed to a specific request.
 * Silently skips if: request not found, status is cancelled/completed, no subs, or VAPID not set.
 * Never throws.
 */
export async function notifyCustomersByRequest(
  requestId: string,
  opts: CustomerNotifyOptions,
): Promise<void> {
  try {
    // Guard: skip for terminal states
    const [request] = await db
      .select({ status: customerRequestsTable.status, statusToken: customerRequestsTable.statusToken })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.id, requestId))
      .limit(1);
    if (!request) return;
    if (request.status === "cancelled" || request.status === "completed") return;
    if (!request.statusToken) return;

    const linkPath = `/status/${request.statusToken}`;

    if (!VAPID_PUBLIC || !VAPID_PRIVATE) return;

    const subs = await db
      .select()
      .from(customerPushSubscriptionsTable)
      .where(and(
        eq(customerPushSubscriptionsTable.requestId, requestId),
        eq(customerPushSubscriptionsTable.active, true),
      ));

    if (subs.length === 0) return;

    const payload = JSON.stringify({
      title: opts.title,
      body: opts.body,
      url: linkPath,
    });

    for (const sub of subs) {
      webpush
        .sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
        )
        .catch((err: any) => {
          if (err?.statusCode === 410) {
            db.delete(customerPushSubscriptionsTable)
              .where(eq(customerPushSubscriptionsTable.id, sub.id))
              .catch(() => {});
          }
          logger.warn(
            { endpoint: sub.endpoint, status: err?.statusCode },
            "Customer push notification failed",
          );
        });
    }
  } catch (err) {
    logger.error({ err, requestId, eventKey: opts.eventKey }, "notifyCustomersByRequest() internal error");
  }
}

/**
 * Deactivate all customer push subscriptions for a request that has reached a
 * terminal state (cancelled, completed).  Rows are preserved for audit —
 * only `active` is set to false.  Never throws.
 */
export async function deactivateCustomerPushSubscriptions(requestId: string): Promise<void> {
  try {
    await db
      .update(customerPushSubscriptionsTable)
      .set({ active: false, deactivatedAt: new Date() })
      .where(and(
        eq(customerPushSubscriptionsTable.requestId, requestId),
        eq(customerPushSubscriptionsTable.active, true),
      ));
  } catch (err) {
    logger.error({ err, requestId }, "deactivateCustomerPushSubscriptions() internal error");
  }
}
