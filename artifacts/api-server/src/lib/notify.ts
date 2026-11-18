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
import { db, notificationsTable, pushSubscriptionsTable, customerPushSubscriptionsTable, customerRequestsTable, jobConversationsTable, jobConversationParticipantsTable, directAssignmentsTable, providerProfilesTable, providerAccountsTable, adminAccountsTable, conversationMutesTable, orgAccountsTable } from "@workspace/db";
import { eq, and, sql, isNull, gt } from "drizzle-orm";
import { generateId } from "./tokens";
import { logger } from "./logger";
import { activeChatViewers } from "./chatService";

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
  recipientType: "provider" | "admin" | "org_user";
  /** false: bell and push only, no WhatsApp copy (the caller sends one combined WhatsApp message itself). */
  whatsapp?: boolean;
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
  /**
   * Notification category used by the service worker to select a badge icon.
   * "chat" → chat bubble badge, "quote" → document badge, "invoice" → coin badge.
   * Defaults to "chat" when omitted.
   */
  type?: "chat" | "quote" | "invoice";
}

export async function notify(opts: NotifyOptions): Promise<void> {
  try {
    // Insert notification — silently ignore if this eventKey already exists
    const [created] = await db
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
      .onConflictDoNothing({ target: notificationsTable.eventKey })
      .returning({ id: notificationsTable.id });

    // The event already has an in-app record, so it has also already triggered
    // its push fan-out. Do not repeat a Web Push delivery on scheduler retries.
    if (!created) return;

    // Mirror provider notifications to WhatsApp for providers who opted in (no-op when
    // WhatsApp is not configured). Fire-and-forget, like the push fan-out below.
    if (opts.recipientType === "provider" && opts.recipientId && opts.whatsapp !== false) {
      import("./whatsapp/providerNotify")
        .then((m) => m.mirrorProviderNotification(opts))
        .catch((err) => logger.warn({ err, eventKey: opts.eventKey }, "WhatsApp mirror of provider notification failed"));
    }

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
                eq(pushSubscriptionsTable.recipientType, opts.recipientType),
                eq(pushSubscriptionsTable.recipientId, opts.recipientId),
              ),
            )
        : [];

    if (subs.length === 0) return;

    const payload = JSON.stringify({
      title: opts.title,
      body: opts.body,
      url: opts.linkPath ?? "/provider/dashboard",
      type: opts.type ?? "chat",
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

/**
 * Notify every active account in the organization that owns a Direct assignment.
 * Recipient IDs are org account IDs, allowing the shared notification bell and
 * push subscription system to preserve individual read state and device choice.
 */
export async function notifyOrgAssignmentParticipants(
  assignmentId: string,
  opts: Omit<NotifyOptions, "recipientType" | "recipientId" | "linkPath">,
): Promise<void> {
  try {
    const [assignment] = await db
      .select({ clientOrgId: directAssignmentsTable.clientOrgId })
      .from(directAssignmentsTable)
      .where(eq(directAssignmentsTable.id, assignmentId))
      .limit(1);
    if (!assignment?.clientOrgId) return;

    const accounts = await db
      .select({ id: orgAccountsTable.id })
      .from(orgAccountsTable)
      .where(and(
        eq(orgAccountsTable.orgId, assignment.clientOrgId),
        eq(orgAccountsTable.isActive, true),
      ));
    await Promise.all(accounts.map((account) => notify({
      ...opts,
      recipientType: "org_user",
      recipientId: account.id,
      eventKey: `${opts.eventKey}:org:${account.id}`,
      linkPath: `/org/requests/${assignmentId}`,
    })));
  } catch (err) {
    logger.error({ err, assignmentId, eventKey: opts.eventKey }, "notifyOrgAssignmentParticipants() internal error");
  }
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
  /**
   * Notification category forwarded to the service worker for badge icon selection.
   * Defaults to "chat" when omitted.
   */
  type?: "chat" | "quote" | "invoice";
}

/**
 * Send a push notification to every device subscribed to a specific request.
 * Silently skips if: request not found, status is cancelled/completed (unless `evenIfClosed`: the one
 * message that tells the customer it was closed), no subs, or VAPID not set.
 * Never throws.
 */
export async function notifyCustomersByRequest(
  requestId: string,
  opts: CustomerNotifyOptions,
  o: { evenIfClosed?: boolean } = {},
): Promise<void> {
  try {
    // Guard: skip for terminal states
    const [request] = await db
      .select({ status: customerRequestsTable.status, statusToken: customerRequestsTable.statusToken })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.id, requestId))
      .limit(1);
    if (!request) return;
    if (!o.evenIfClosed && (request.status === "cancelled" || request.status === "completed")) return;
    if (!request.statusToken) return;

    const linkPath = `/status/${request.statusToken}`;

    // Mirror to WhatsApp for customers who wrote to the WhatsApp number themselves
    // (no-op when WhatsApp is not configured). Fire-and-forget, like the push fan-out below.
    import("./whatsapp/customerNotify")
      .then((m) => m.mirrorCustomerNotification(requestId, opts))
      .catch((err) => logger.warn({ err, eventKey: opts.eventKey }, "WhatsApp mirror of customer notification failed"));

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
      type: opts.type ?? "chat",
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

// ─────────────────────────────────────────────────────────────────────────────
// Chat message notifications
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Per-conversation debounce state for push notifications.
 * Multiple rapid messages within the window are batched into one push.
 */
interface PushDebounceEntry {
  count: number;
  timer: ReturnType<typeof setTimeout>;
}
const pushDebounce = new Map<string, PushDebounceEntry>();

/**
 * Notify all conversation participants (except the sender) about a new message.
 * - Inserts an in-app notification for provider/admin/org_user participants.
 * - Debounces and sends push notifications, skipping active viewers.
 * - Never throws.
 */
export async function notifyChatMessage(
  conversationId: string,
  senderParticipantId: string,
  messageId: string,
): Promise<void> {
  // Copy the message to WhatsApp for customers/providers who use it (no-op when not configured).
  import("./whatsapp/chatMirror")
    .then((m) => m.mirrorJobMessage(conversationId, senderParticipantId, messageId))
    .catch((err) => logger.warn({ err, conversationId }, "WhatsApp chat mirror failed"));
  try {
    // Load conversation for job reference info
    const [conversation] = await db
      .select()
      .from(jobConversationsTable)
      .where(eq(jobConversationsTable.id, conversationId))
      .limit(1);
    if (!conversation) return;

    // Resolve privacy-safe job reference number (never expose customer details)
    let jobRef = "a job";
    if (conversation.requestId) {
      const [req] = await db
        .select({ requestNumber: customerRequestsTable.requestNumber })
        .from(customerRequestsTable)
        .where(eq(customerRequestsTable.id, conversation.requestId))
        .limit(1);
      if (req) jobRef = req.requestNumber;
    } else if (conversation.directAssignmentId) {
      const [asgn] = await db
        .select({ assignmentNumber: directAssignmentsTable.assignmentNumber })
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, conversation.directAssignmentId))
        .limit(1);
      if (asgn) jobRef = asgn.assignmentNumber;
    }

    // Load all active participants except the sender
    const participants = await db
      .select()
      .from(jobConversationParticipantsTable)
      .where(
        and(
          eq(jobConversationParticipantsTable.conversationId, conversationId),
          sql`${jobConversationParticipantsTable.id} <> ${senderParticipantId}`,
          sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
        ),
      );

    if (participants.length === 0) return;

    // Insert in-app notifications for provider/admin/org_user participants (not customers)
    for (const participant of participants) {
      if (participant.participantType === "customer") continue;
      // Map participant type to the notification recipientType column value.
      // org_user is first-class — do NOT collapse to 'admin'.
      const recipientType: "provider" | "admin" | "org_user" =
        participant.participantType === "provider"
          ? "provider"
          : participant.participantType === "org_user"
          ? "org_user"
          : "admin";
      const recipientId = participant.userId ?? null;
      // eventKey is per-message-per-recipient; idempotent via DB unique constraint
      const eventKey = `chat_msg:${messageId}:${participant.id}`;

      // Route to the correct app page based on participant role and job type
      let linkPath: string;
      if (participant.participantType === "provider") {
        linkPath = conversation.requestId
          ? `/provider/jobs/${conversation.requestId}`
          : `/provider/direct/${conversation.directAssignmentId}`;
      } else if (participant.participantType === "org_user") {
        // Org users navigate to the org portal, not the admin panel
        linkPath = `/org/requests/${conversation.directAssignmentId}`;
      } else {
        // admin / staff
        linkPath = conversation.requestId
          ? `/admin/requests`
          : `/admin/direct/assignments/${conversation.directAssignmentId}`;
      }

      await db
        .insert(notificationsTable)
        .values({
          id: generateId(),
          recipientType,
          recipientId,
          eventKey,
          title: `New message about ${jobRef}`,
          body: "You have a new message",
          linkPath,
        })
        .onConflictDoNothing({ target: notificationsTable.eventKey });
    }

    // Schedule debounced push — if no VAPID, skip entirely
    if (!VAPID_PUBLIC || !VAPID_PRIVATE) return;

    // Always delete entry before firing so stale state is never reused across bursts
    const makeTimer = (): ReturnType<typeof setTimeout> =>
      setTimeout(() => {
        const e = pushDebounce.get(conversationId);
        const cnt = e?.count ?? 1;
        pushDebounce.delete(conversationId);
        // Re-query participants at fire time — recipient set may have changed during window
        _fireChatPush(conversationId, cnt, jobRef, senderParticipantId).catch(
          (err) => logger.warn({ err, conversationId }, "Chat push dispatch failed"),
        );
      }, 5_000);

    const existing = pushDebounce.get(conversationId);
    if (existing) {
      // Another message arrived before the timer fired — increment count, reset timer
      clearTimeout(existing.timer);
      existing.count += 1;
      existing.timer = makeTimer();
    } else {
      pushDebounce.set(conversationId, { count: 1, timer: makeTimer() });
    }
  } catch (err) {
    logger.error({ err, conversationId, messageId }, "notifyChatMessage() internal error");
  }
}

/**
 * Fire the batched push notification after the debounce window.
 * Re-queries participants and conversation at fire time (state may have changed
 * during the 5-second window). Skips active viewers. Privacy-safe payload only.
 */
async function _fireChatPush(
  conversationId: string,
  messageCount: number,
  jobRef: string,
  senderParticipantId: string,
): Promise<void> {
  // Re-load conversation for routing
  const [conversation] = await db
    .select()
    .from(jobConversationsTable)
    .where(eq(jobConversationsTable.id, conversationId))
    .limit(1);
  if (!conversation) return;

  // Re-query current non-sender participants at fire time
  const participants = await db
    .select()
    .from(jobConversationParticipantsTable)
    .where(
      and(
        eq(jobConversationParticipantsTable.conversationId, conversationId),
        sql`${jobConversationParticipantsTable.id} <> ${senderParticipantId}`,
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    );

  if (participants.length === 0) return;

  // Pre-fetch customer statusToken for accurate CTA URLs (marketplace only)
  let customerStatusToken: string | null = null;
  if (conversation.requestId) {
    const [req] = await db
      .select({ statusToken: customerRequestsTable.statusToken })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.id, conversation.requestId))
      .limit(1);
    customerStatusToken = req?.statusToken ?? null;
  }

  const title =
    messageCount === 1
      ? `New message about ${jobRef}`
      : `${messageCount} new messages about ${jobRef}`;
  const body = "Tap to view";

  // Pre-fetch active mutes for this conversation to skip muted participants
  const now = new Date();
  const mutes = await db
    .select({ participantId: conversationMutesTable.participantId, mutedUntil: conversationMutesTable.mutedUntil })
    .from(conversationMutesTable)
    .where(
      and(
        eq(conversationMutesTable.conversationId, conversationId),
        // muted_until IS NULL (indefinite) OR muted_until > now (still active)
        sql`(${conversationMutesTable.mutedUntil} IS NULL OR ${conversationMutesTable.mutedUntil} > ${now.toISOString()})`,
      ),
    );
  const mutedParticipantIds = new Set(mutes.map((m) => m.participantId));

  for (const participant of participants) {
    // Skip participants who currently have the conversation open
    if (activeChatViewers.has(`${conversationId}:${participant.id}`)) continue;

    // Skip muted participants (they opted out of normal-level pushes)
    if (mutedParticipantIds.has(participant.id)) continue;

    // Build per-participant CTA URL (specific to their role and job type)
    let url: string;
    if (participant.participantType === "provider") {
      url = conversation.requestId
        ? `/provider/jobs/${conversation.requestId}`
        : `/provider/direct/${conversation.directAssignmentId}`;
    } else if (participant.participantType === "org_user") {
      // Org users navigate to the org portal
      url = `/org/requests/${conversation.directAssignmentId}`;
    } else if (participant.participantType === "admin") {
      url = conversation.requestId
        ? `/admin/requests`
        : `/admin/direct/assignments/${conversation.directAssignmentId}`;
    } else {
      // customer: link to their tokenized status page
      url = customerStatusToken ? `/status/${customerStatusToken}` : `/status`;
    }

    const payload = JSON.stringify({ title, body, url, type: "chat" });

    try {
      if (participant.participantType === "provider" && participant.userId) {
        const subs = await db
          .select()
          .from(pushSubscriptionsTable)
          .where(
            and(
              eq(pushSubscriptionsTable.recipientType, "provider"),
              eq(pushSubscriptionsTable.recipientId, participant.userId),
            ),
          );
        for (const sub of subs) {
          webpush
            .sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              payload,
            )
            .catch((err: any) => {
              if (err?.statusCode === 410) {
                db.delete(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.id, sub.id)).catch(() => {});
              }
              logger.warn({ endpoint: sub.endpoint, status: err?.statusCode }, "Chat push (provider) failed");
            });
        }
      } else if (participant.participantType === "org_user" && participant.userId) {
        // Org users have their own recipientType in push_subscriptions
        const subs = await db
          .select()
          .from(pushSubscriptionsTable)
          .where(
            and(
              eq(pushSubscriptionsTable.recipientType, "org_user"),
              eq(pushSubscriptionsTable.recipientId, participant.userId),
            ),
          );
        for (const sub of subs) {
          webpush
            .sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              payload,
            )
            .catch((err: any) => {
              if (err?.statusCode === 410) {
                db.delete(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.id, sub.id)).catch(() => {});
              }
              logger.warn({ endpoint: sub.endpoint, status: err?.statusCode }, "Chat push (org_user) failed");
            });
        }
      } else if (participant.participantType === "admin" && participant.userId) {
        const subs = await db
          .select()
          .from(pushSubscriptionsTable)
          .where(
            and(
              eq(pushSubscriptionsTable.recipientType, "admin"),
              eq(pushSubscriptionsTable.recipientId, participant.userId),
            ),
          );
        for (const sub of subs) {
          webpush
            .sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              payload,
            )
            .catch((err: any) => {
              if (err?.statusCode === 410) {
                db.delete(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.id, sub.id)).catch(() => {});
              }
              logger.warn({ endpoint: sub.endpoint, status: err?.statusCode }, "Chat push (admin) failed");
            });
        }
      } else if (participant.participantType === "customer" && participant.userId) {
        // Customer push subscriptions keyed by requestId (stored in userId)
        const subs = await db
          .select()
          .from(customerPushSubscriptionsTable)
          .where(
            and(
              eq(customerPushSubscriptionsTable.requestId, participant.userId),
              eq(customerPushSubscriptionsTable.active, true),
            ),
          );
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
              logger.warn({ endpoint: sub.endpoint, status: err?.statusCode }, "Chat push (customer) failed");
            });
        }
      }
    } catch (err) {
      logger.warn({ err, participantId: participant.id }, "Chat push dispatch error for participant");
    }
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
