/**
 * Chat service helpers — conversation lifecycle management.
 * - openJobConversation: idempotent conversation opener
 * - postSystemMessage: inject system messages + SSE fan-out
 * - markConversationReadOnly: set conversation_status = 'read_only'
 * - sseRegistry: in-process SSE subscriber map
 */
import { Response } from "express";
import { db, jobConversationsTable, jobConversationParticipantsTable, jobMessagesTable } from "@workspace/db";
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
  /** org user id for direct assignments */
  orgUserId?: string | null;
  /** org id for direct assignments */
  organizationId?: string | null;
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

    if (opts.orgUserId) {
      participants.push({
        id: generateId(),
        conversationId,
        participantType: "org_user",
        userId: opts.orgUserId,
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

export function serializeMessage(
  msg: { id: string; conversationId: string; senderType: string; senderUserId: string | null; senderGuestAccessId: string | null; clientMessageId: string | null; messageType: string; body: string | null; editedAt: Date | null; removedAt: Date | null; createdAt: Date; notificationLevel?: string | null },
  attachments: Array<{ id: string; storageKey: string; mediaType: string; originalFileName: string | null; fileSize: number | null }>,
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
    attachments,
  };
}
