/**
 * Chat service helpers — conversation lifecycle management.
 * - openJobConversation: idempotent conversation opener
 * - postSystemMessage: inject system messages + SSE fan-out
 * - markConversationReadOnly: set conversation_status = 'read_only'
 * - sseRegistry: in-process SSE subscriber map
 */
import { Response } from "express";
import { db, jobConversationsTable, jobConversationParticipantsTable, jobMessagesTable, orgAccountsTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";
import { generateId } from "./tokens";
import { logger } from "./logger";

// ── SSE registry ─────────────────────────────────────────────────────────────
// Map<conversationId, Set<Response>> — connections keyed by conversation
export const sseRegistry = new Map<string, Set<Response>>();

export function registerSse(conversationId: string, res: Response): void {
  if (!sseRegistry.has(conversationId)) sseRegistry.set(conversationId, new Set());
  sseRegistry.get(conversationId)!.add(res);
}

export function unregisterSse(conversationId: string, res: Response): void {
  const bucket = sseRegistry.get(conversationId);
  if (!bucket) return;
  bucket.delete(res);
  if (bucket.size === 0) sseRegistry.delete(conversationId);
}

// ── Active viewer tracking (for push suppression) ─────────────────────────────
// Tracks which participants currently have the conversation open via SSE.
// Key format: "conversationId:participantId"
// Used by notifyChatMessage() to skip push for participants who are actively viewing.
export const activeChatViewers = new Set<string>();

export function addActiveViewer(conversationId: string, participantId: string): void {
  activeChatViewers.add(`${conversationId}:${participantId}`);
}

export function removeActiveViewer(conversationId: string, participantId: string): void {
  activeChatViewers.delete(`${conversationId}:${participantId}`);
}

export function fanOutSse(conversationId: string, eventName: string, data: unknown): void {
  const bucket = sseRegistry.get(conversationId);
  if (!bucket || bucket.size === 0) return;
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of [...bucket]) {
    try {
      res.write(payload);
    } catch {
      bucket.delete(res);
    }
  }
}

// ── Conversation opener ───────────────────────────────────────────────────────

export type JobType = "marketplace" | "direct";
export type ConversationSide = "customer" | "provider";

export interface OpenConversationOptions {
  /** FK to customer_requests (marketplace) */
  requestId?: string | null;
  /** FK to direct_assignments (direct) */
  directAssignmentId?: string | null;
  jobType: JobType;
  /** Provider UUID for provider-side marketplace conversations; null/undefined for customer-side */
  providerId?: string | null;
  conversationType?: string;
  /**
   * 'customer' | 'provider' — which party (other than HASI) this conversation is with.
   * Defaults to 'provider' for backwards compatibility.
   * Customer-side conversations have providerId = null.
   */
  conversationSide?: ConversationSide;
  /**
   * For marketplace conversations: the customer participant is identified by
   * their requestId stored in the `userId` column (no guestAccessId FK needed).
   * Pass the requestId here to create a customer participant row.
   */
  customerRequestId?: string | null;
  /** Provider user id for participant row */
  providerUserId?: string | null;
  /** Single org user id (legacy — prefer orgAccountIds) */
  orgUserId?: string | null;
  /** org id for direct assignments */
  organizationId?: string | null;
  /**
   * Array of org_accounts.id values to add as org_user participants.
   * When provided, these are used instead of orgUserId.
   * organizationId must be set when using this option.
   */
  orgAccountIds?: string[];
}

/**
 * Idempotent: inserts a job_conversations row and its participant rows.
 * If a prior read_only conversation exists for same job+provider+side, reopens it.
 * Returns the conversation id.
 */
export async function openJobConversation(opts: OpenConversationOptions): Promise<string> {
  const side: ConversationSide = opts.conversationSide ?? "provider";

  try {
    // Look for existing non-cancelled conversation
    const existing = await (async () => {
      if (opts.jobType === "marketplace" && opts.requestId) {
        if (side === "customer") {
          // Customer-side: unique per request (no provider FK needed)
          const [row] = await db
            .select({ id: jobConversationsTable.id, status: jobConversationsTable.conversationStatus })
            .from(jobConversationsTable)
            .where(
              and(
                eq(jobConversationsTable.requestId, opts.requestId),
                eq(jobConversationsTable.conversationSide, "customer"),
                sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
              ),
            )
            .limit(1);
          return row ?? null;
        }
        // Provider-side: unique per request + provider
        if (!opts.providerId) return null;
        const [row] = await db
          .select({ id: jobConversationsTable.id, status: jobConversationsTable.conversationStatus })
          .from(jobConversationsTable)
          .where(
            and(
              eq(jobConversationsTable.requestId, opts.requestId),
              eq(jobConversationsTable.providerId, opts.providerId),
              sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
            ),
          )
          .limit(1);
        return row ?? null;
      }
      if (opts.jobType === "direct" && opts.directAssignmentId) {
        const [row] = await db
          .select({ id: jobConversationsTable.id, status: jobConversationsTable.conversationStatus })
          .from(jobConversationsTable)
          .where(
            and(
              eq(jobConversationsTable.directAssignmentId, opts.directAssignmentId),
              sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
            ),
          )
          .limit(1);
        return row ?? null;
      }
      return null;
    })();

    if (existing) {
      // If previously read_only, reopen
      if (existing.status === "read_only") {
        await db
          .update(jobConversationsTable)
          .set({ conversationStatus: "active", readOnlyAt: null, closedAt: null })
          .where(eq(jobConversationsTable.id, existing.id));
      }

      // Idempotently ensure all supplied org account IDs have participant rows.
      // This handles the case where org users are created after the conversation
      // already exists, or when a conversation is reused across multiple acceptances.
      const orgIds = opts.orgAccountIds && opts.orgAccountIds.length > 0
        ? opts.orgAccountIds
        : opts.orgUserId ? [opts.orgUserId] : [];
      if (orgIds.length > 0 && opts.organizationId) {
        const orgParticipants: Array<typeof jobConversationParticipantsTable.$inferInsert> = orgIds.map((uid) => ({
          id: generateId(),
          conversationId: existing.id,
          participantType: "org_user",
          userId: uid,
          guestAccessId: null,
          organizationId: opts.organizationId ?? null,
        }));
        await db.insert(jobConversationParticipantsTable).values(orgParticipants).onConflictDoNothing();
      }

      return existing.id;
    }

    // Build participant rows before the transaction.
    // guestAccessId has a FK to secure_tokens — we NEVER write there for customers.
    // Customer participants store the requestId in the `userId` column so the auth
    // layer can look them up without a FK violation.
    const conversationId = generateId();
    const participants: Array<typeof jobConversationParticipantsTable.$inferInsert> = [];

    if (opts.customerRequestId) {
      // Customer participant — userId holds requestId (no FK violation); guestAccessId is null.
      participants.push({
        id: generateId(),
        conversationId,
        participantType: "customer",
        userId: opts.customerRequestId,
        guestAccessId: null,
        organizationId: null,
      });
    }

    if (opts.providerUserId) {
      participants.push({
        id: generateId(),
        conversationId,
        participantType: "provider",
        userId: opts.providerUserId,
        guestAccessId: null,
        organizationId: null,
      });
    }

    // Prefer orgAccountIds array; fall back to legacy single orgUserId
    const orgIds = opts.orgAccountIds && opts.orgAccountIds.length > 0
      ? opts.orgAccountIds
      : opts.orgUserId ? [opts.orgUserId] : [];
    for (const uid of orgIds) {
      participants.push({
        id: generateId(),
        conversationId,
        participantType: "org_user",
        userId: uid,
        guestAccessId: null,
        organizationId: opts.organizationId ?? null,
      });
    }

    // Wrap conversation + participant inserts in a single transaction so a
    // participant-insert failure never leaves a conversation without members.
    await db.transaction(async (tx) => {
      await tx.insert(jobConversationsTable).values({
        id: conversationId,
        jobType: opts.jobType,
        requestId: opts.requestId ?? null,
        directAssignmentId: opts.directAssignmentId ?? null,
        providerId: opts.providerId ?? null,
        conversationType: opts.conversationType ?? opts.jobType,
        conversationStatus: "active",
        conversationSide: side,
      });

      if (participants.length > 0) {
        await tx.insert(jobConversationParticipantsTable).values(participants).onConflictDoNothing();
      }
    });

    return conversationId;
  } catch (err) {
    logger.error({ err }, "openJobConversation failed");
    throw err;
  }
}

/**
 * Add an org user as a participant in all active direct-assignment conversations
 * that belong to their org. Idempotent — skips if a participant row already exists.
 * Used when a new org_account is created so they can access existing conversations.
 *
 * @param orgAccountId  - The org_accounts.id of the newly created account
 * @param organizationId - The org's direct_client_organizations.id
 */
export async function addOrgUserToExistingConversations(
  orgAccountId: string,
  organizationId: string,
): Promise<void> {
  try {
    // Find all active (non-cancelled) conversations linked to direct assignments for this org
    const rows = await db.execute<{ id: string }>(sql`
      SELECT jc.id
      FROM job_conversations jc
      JOIN direct_assignments da ON da.id = jc.direct_assignment_id
      WHERE da.client_org_id = ${organizationId}
        AND jc.conversation_status <> 'cancelled'
        AND jc.direct_assignment_id IS NOT NULL
    `);

    if (rows.rows.length === 0) return;

    // Insert all participant rows in one shot — the unique partial index
    // jcp_active_participant_unique_idx(conversation_id, participant_type, user_id WHERE removed_at IS NULL)
    // makes onConflictDoNothing() truly idempotent without a racy check-then-insert.
    const newRows = rows.rows.map((row) => ({
      id: generateId(),
      conversationId: row.id,
      participantType: "org_user",
      userId: orgAccountId,
      guestAccessId: null,
      organizationId,
    }));
    await db.insert(jobConversationParticipantsTable).values(newRows).onConflictDoNothing();
  } catch (err) {
    logger.warn({ err, orgAccountId, organizationId }, "addOrgUserToExistingConversations failed");
  }
}

/**
 * Idempotent helper: ensure a Customer↔HASI conversation exists for a marketplace request.
 * Called immediately after a HASI Public request is submitted.
 * Never throws — non-fatal if it fails (the request itself is already persisted).
 */
export async function ensureCustomerConversation(requestId: string): Promise<string | null> {
  try {
    return await openJobConversation({
      jobType: "marketplace",
      requestId,
      conversationSide: "customer",
      customerRequestId: requestId,
    });
  } catch (err) {
    logger.error({ err, requestId }, "ensureCustomerConversation failed");
    return null;
  }
}

// ── System message poster ─────────────────────────────────────────────────────

/**
 * Insert a system message and fan out via SSE.
 * Never throws — fire-and-forget safe.
 * System messages default to 'silent' notification level.
 */
export async function postSystemMessage(
  conversationId: string,
  eventKey: string,
  body: string,
  notificationLevel: "silent" | "normal" | "critical" = "silent",
): Promise<void> {
  try {
    const id = generateId();
    await db
      .insert(jobMessagesTable)
      .values({
        id,
        conversationId,
        senderType: "system",
        messageType: "system",
        clientMessageId: eventKey,
        body,
        notificationLevel,
      })
      .onConflictDoNothing();

    const [msg] = await db
      .select()
      .from(jobMessagesTable)
      .where(eq(jobMessagesTable.id, id))
      .limit(1);
    if (msg) {
      fanOutSse(conversationId, "message", serializeMessage(msg, []));
    }
  } catch (err) {
    logger.error({ err, conversationId, eventKey }, "postSystemMessage failed");
  }
}

// ── Job event publisher ───────────────────────────────────────────────────────

export interface PublishJobEventOpts {
  /** HASI Public marketplace request ID */
  requestId?: string | null;
  /** HASI Direct assignment ID */
  directAssignmentId?: string | null;
  /**
   * Which conversation(s) to write into:
   *  'customer'  — customer↔HASI conversation only
   *  'provider'  — provider↔HASI conversation(s) only
   *  'both'      — both sides (uses body for customer, providerBody ?? body for provider)
   */
  side: "customer" | "provider" | "both";
  /**
   * For marketplace provider-side: target a specific provider conversation.
   * Omit to target ALL active provider conversations for the request.
   */
  providerId?: string | null;
  /** Deduplication / idempotency key — unique per event occurrence. */
  eventKey: string;
  /** Text shown in the customer-side conversation (or sole conversation for side='provider'). */
  body: string;
  /** Override text for the provider-side conversation when side='both'. Defaults to body. */
  providerBody?: string;
  /** Notification urgency — defaults to 'silent' for system events. */
  notificationLevel?: "silent" | "normal" | "critical";
}

/**
 * Look up the conversation(s) for a job and post a system event to each.
 * Never throws — safe to call fire-and-forget.
 *
 * When side='both', the customer conversation gets eventKey+':c' and the
 * provider conversation(s) get eventKey+':p' so they can coexist across
 * different conversations without unique-key conflicts.
 */
export async function publishJobEvent(opts: PublishJobEventOpts): Promise<void> {
  const {
    requestId, directAssignmentId, side, providerId,
    eventKey, body, providerBody,
    notificationLevel = "silent",
  } = opts;

  try {
    const tasks: Array<{ conversationId: string; key: string; text: string }> = [];

    // ── Customer-side conversation ─────────────────────────────────────────
    if ((side === "customer" || side === "both") && requestId) {
      const [conv] = await db
        .select({ id: jobConversationsTable.id })
        .from(jobConversationsTable)
        .where(and(
          eq(jobConversationsTable.requestId, requestId),
          eq(jobConversationsTable.conversationSide, "customer"),
          sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
        ))
        .limit(1);
      if (conv) {
        // Use ':c' suffix when posting to both sides so keys don't collide across conversations
        tasks.push({ conversationId: conv.id, key: side === "both" ? `${eventKey}:c` : eventKey, text: body });
      }
    }

    // ── Provider-side conversation(s) — marketplace or direct ─────────────
    if (side === "provider" || side === "both") {
      const provText = providerBody ?? body;
      const provKeySuffix = side === "both" ? ":p" : "";

      if (requestId) {
        // Marketplace: find active provider-side conversation(s)
        const whereConditions = [
          eq(jobConversationsTable.requestId, requestId),
          eq(jobConversationsTable.conversationSide, "provider"),
          sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
        ] as Parameters<typeof and>;
        if (providerId) whereConditions.push(eq(jobConversationsTable.providerId, providerId));

        const convRows = await db
          .select({ id: jobConversationsTable.id })
          .from(jobConversationsTable)
          .where(and(...whereConditions));

        for (const conv of convRows) {
          tasks.push({ conversationId: conv.id, key: `${eventKey}${provKeySuffix}`, text: provText });
        }
      } else if (directAssignmentId) {
        // Direct: one conversation per assignment
        const [conv] = await db
          .select({ id: jobConversationsTable.id })
          .from(jobConversationsTable)
          .where(and(
            eq(jobConversationsTable.directAssignmentId, directAssignmentId),
            sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
          ))
          .limit(1);
        if (conv) {
          tasks.push({ conversationId: conv.id, key: eventKey, text: provText });
        }
      }
    }

    await Promise.all(
      tasks.map(({ conversationId, key, text }) =>
        postSystemMessage(conversationId, key, text, notificationLevel),
      ),
    );
  } catch (err) {
    logger.error({ err, requestId, directAssignmentId, eventKey }, "publishJobEvent failed");
  }
}

// ── Conversation status transitions ──────────────────────────────────────────

export async function markConversationReadOnly(conversationId: string): Promise<void> {
  await db
    .update(jobConversationsTable)
    .set({ conversationStatus: "read_only", readOnlyAt: new Date() })
    .where(
      and(
        eq(jobConversationsTable.id, conversationId),
        eq(jobConversationsTable.conversationStatus, "active"),
      ),
    );
}

export async function markConversationCancelled(conversationId: string): Promise<void> {
  await db
    .update(jobConversationsTable)
    .set({ conversationStatus: "cancelled", closedAt: new Date() })
    .where(eq(jobConversationsTable.id, conversationId));
}

// ── Serialization helper ─────────────────────────────────────────────────────

/**
 * The sender name shown to the others for a message an organization sent through its server API
 * (job_messages.org_meta, e.g. "Colin · Lucha" or "Lucha"); null for every other message.
 */
export function chatSenderLabel(msg: { orgMeta?: unknown }): string | null {
  const m = msg.orgMeta as { label?: unknown } | null | undefined;
  return m && typeof m.label === "string" && m.label ? m.label : null;
}

export function serializeMessage(
  msg: { id: string; conversationId: string; senderType: string; senderUserId: string | null; senderGuestAccessId: string | null; clientMessageId: string | null; messageType: string; body: string | null; editedAt: Date | null; removedAt: Date | null; createdAt: Date; notificationLevel?: string | null; orgMeta?: unknown },
  attachments: Array<{ id: string; storageKey: string; mediaType: string; originalFileName: string | null; fileSize: number | null; durationSeconds?: number | null }>,
) {
  return {
    id: msg.id,
    conversationId: msg.conversationId,
    senderType: msg.senderType,
    senderUserId: msg.senderUserId,
    messageType: msg.messageType,
    body: msg.removedAt ? null : msg.body,
    removed: !!msg.removedAt,
    edited: !!msg.editedAt,
    editedAt: msg.editedAt,
    createdAt: msg.createdAt,
    notificationLevel: msg.notificationLevel ?? "normal",
    // Only the label, never the rest of org_meta (who at the organization, proposal ids).
    senderLabel: chatSenderLabel(msg),
    attachments,
  };
}
