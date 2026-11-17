/**
 * Chat API — conversation and message endpoints
 *
 * All endpoints are mounted under /api/jobs/:jobId/... where jobId is the
 * job_conversations.id (conversation identifier).
 *
 * Authentication:
 *   - JWT bearer → provider / admin / staff
 *   - x-guest-token header / guestToken query param → guest customer (status or comparison link)
 *
 * Authorization helper resolves caller identity and confirms they are a
 * participant in the requested conversation before any data is returned.
 */
import { Router, type Request, type Response } from "express";
import {
  db,
  jobConversationsTable,
  jobConversationParticipantsTable,
  jobMessagesTable,
  jobMessageAttachmentsTable,
  jobMessageReportsTable,
  jobChatAdminAccessTable,
  customerRequestsTable,
  mediaUploadTokensTable,
  conversationMutesTable,
  jobsTable,
  jobStatusHistoryTable,
  requestStatusHistoryTable,
  providerProfilesTable,
  providerInvoiceTemplatesTable,
  providerFeeEntriesTable,
  providerResponsesTable,
  platformSettingsTable,
  completionConfirmationsTable,
  directAssignmentsTable,
  luchaPropertiesTable,
  luchaPropertyCredentialsTable,
  jobPropertyAccessGrantsTable,
  jobPropertyAccessViewsTable,
  orgAccountsTable,
} from "@workspace/db";
import { ObjectNotFoundError } from "../lib/objectStorage";
import { eq, and, or, lt, sql, desc, inArray, isNull, gt } from "drizzle-orm";
import { decryptCredentials } from "../lib/credential-crypto";
import { verifyToken, extractBearerToken } from "../lib/auth";
import {
  registerSse,
  unregisterSse,
  fanOutSse,
  serializeMessage,
  postSystemMessage as _postSystemMessage,
  markConversationReadOnly,
  addActiveViewer,
  removeActiveViewer,
  publishJobEvent,
} from "../lib/chatService";
import { notifyChatMessage, notify } from "../lib/notify";
import { generateId, generateSecureToken } from "../lib/tokens";
import { ACCESS_ENDED_STATUSES } from "../lib/propertyAccess";
import { endEntryApprovalForGrant, entryAccessForGrant } from "../lib/entryApprovals";
import { providerEnabledForOrg } from "../lib/directAccess";
import { sendEmail, completionConfirmationEmail, reviewInvitationEmail } from "../lib/email";
import { logAudit } from "../lib/audit";
import { deactivateCustomerPushSubscriptions } from "../lib/notify";
import { logger } from "../lib/logger";
import { ObjectStorageService } from "../lib/objectStorage";
import { directChatBody, keepHiddenOriginal, relayAcrossSides } from "../lib/chatRelay";
import { isInternalCall } from "../lib/whatsapp/internalApi";
import { emailOrWhatsapp } from "../lib/customerContact";

const router = Router();
const objectStorageService = new ObjectStorageService();

const ALLOWED_CHAT_IMAGE_TYPES = new Set([
  "image/jpeg", "image/jpg", "image/png", "image/webp",
  "video/mp4", "video/quicktime", "video/webm", "video/x-m4v",
  "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/aac",
]);
const MAX_CHAT_FILE_SIZE = 100 * 1024 * 1024; // 100 MB (raised for video support)

// ── Auth / Authorization helper ───────────────────────────────────────────────

interface CallerIdentity {
  /** 'provider' | 'admin' | 'staff' | 'customer' | 'org_user' */
  role: string;
  /** JWT sub for providers/admins/org_users */
  userId?: string;
  providerId?: string;
  /** statusToken used by guest customers */
  guestToken?: string;
  /** Set when role === 'org_user' */
  orgId?: string;
  orgRole?: string;
}

interface ConversationCtx {
  conversation: typeof jobConversationsTable.$inferSelect;
  participant: typeof jobConversationParticipantsTable.$inferSelect;
  caller: CallerIdentity;
}

/**
 * Resolve caller identity from the request (JWT or guest token).
 * Returns null if neither is present/valid.
 */
function resolveCaller(req: Request): CallerIdentity | null {
  // 1. Try JWT bearer
  const token = extractBearerToken(req);
  if (token) {
    const payload = verifyToken(token);
    if (payload) {
      return {
        role: payload.role,
        userId: payload.sub,
        providerId: payload.providerId,
        orgId: payload.orgId,
        orgRole: payload.orgRole,
      };
    }
  }

  // 2. Try guest token (x-guest-token header or ?guestToken query param)
  const guestToken =
    (req.headers["x-guest-token"] as string | undefined) ??
    (req.query.guestToken as string | undefined);
  if (guestToken) {
    return { role: "customer", guestToken };
  }

  return null;
}

/**
 * Full authorization check:
 * 1. Resolve conversation by conversationId param.
 * 2. Confirm caller is a participant.
 * Returns ConversationCtx or sends 401/403/404.
 */
async function authorizeConversation(
  req: Request,
  res: Response,
): Promise<ConversationCtx | null> {
  const conversationId = String(req.params.jobId);

  const caller = resolveCaller(req);
  if (!caller) {
    res.status(401).json({ error: "Authentication required" });
    return null;
  }

  // Load conversation
  const [conversation] = await db
    .select()
    .from(jobConversationsTable)
    .where(eq(jobConversationsTable.id, conversationId))
    .limit(1);

  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return null;
  }

  // Org user: must have an explicit participant row with participantType='org_user' and
  // organizationId matching the caller's orgId. Org users can only access conversations
  // belonging to their own org — cross-org access is always 403.
  // Current account state is rechecked on every request (deactivation revokes immediately).
  if (caller.role === "org_user") {
    if (!caller.orgId || !caller.userId) {
      res.status(403).json({ error: "Org authentication incomplete" });
      return null;
    }
    // Recheck current account state — JWT alone is not sufficient
    const [orgAcct] = await db
      .select({ isActive: orgAccountsTable.isActive, orgId: orgAccountsTable.orgId })
      .from(orgAccountsTable)
      .where(eq(orgAccountsTable.id, caller.userId))
      .limit(1);
    if (!orgAcct) {
      res.status(401).json({ error: "Account not found" });
      return null;
    }
    if (!orgAcct.isActive) {
      res.status(403).json({ error: "Account has been deactivated" });
      return null;
    }
    if (orgAcct.orgId !== caller.orgId) {
      res.status(403).json({ error: "Org membership has changed — please log in again" });
      return null;
    }
    const [participant] = await db
      .select()
      .from(jobConversationParticipantsTable)
      .where(
        and(
          eq(jobConversationParticipantsTable.conversationId, conversationId),
          eq(jobConversationParticipantsTable.participantType, "org_user"),
          eq(jobConversationParticipantsTable.userId, caller.userId),
          eq(jobConversationParticipantsTable.organizationId, caller.orgId),
          sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
        ),
      )
      .limit(1);
    if (!participant) {
      res.status(403).json({ error: "Not a participant in this conversation" });
      return null;
    }
    return { conversation, participant, caller };
  }

  // Admin/staff: must have an explicit participant row (added by POST /conversations/admin-access
  // or as an org_user on a Hasi Direct assignment). There is NO automatic bypass — admins who have
  // not been granted access to a specific conversation get 403 just like anyone else.
  if (caller.role === "admin" || caller.role === "staff") {
    const [participant] = await db
      .select()
      .from(jobConversationParticipantsTable)
      .where(
        and(
          eq(jobConversationParticipantsTable.conversationId, conversationId),
          eq(jobConversationParticipantsTable.userId, caller.userId ?? ""),
          sql`${jobConversationParticipantsTable.participantType} IN ('admin', 'org_user')`,
          sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
        ),
      )
      .limit(1);
    if (!participant) {
      res.status(403).json({ error: "Not a participant in this conversation. Use POST /conversations/admin-access to request access." });
      return null;
    }
    return { conversation, participant, caller };
  }

  // Provider participant check
  if (caller.role === "provider" && caller.providerId) {
    // Providers may only access provider-side conversations
    if (conversation.conversationSide !== "provider") {
      res.status(403).json({ error: "Not a participant in this conversation" });
      return null;
    }
    const [participant] = await db
      .select()
      .from(jobConversationParticipantsTable)
      .where(
        and(
          eq(jobConversationParticipantsTable.conversationId, conversationId),
          eq(jobConversationParticipantsTable.participantType, "provider"),
          eq(jobConversationParticipantsTable.userId, caller.providerId),
          sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
        ),
      )
      .limit(1);
    if (!participant) {
      res.status(403).json({ error: "Not a participant in this conversation" });
      return null;
    }
    return { conversation, participant, caller };
  }

  // Guest links are limited to their request's customer-side conversation.
  // A status token supports the existing status page; a comparison token supports
  // the comparison page without exposing the more broadly useful status link.
  if (caller.role === "customer" && caller.guestToken) {
    // Customers may only access customer-side conversations
    if (conversation.conversationSide !== "customer") {
      res.status(403).json({ error: "Not a participant in this conversation" });
      return null;
    }
    // Verify the token belongs to the conversation's request
    if (conversation.requestId) {
      const [request] = await db
        .select({ id: customerRequestsTable.id })
        .from(customerRequestsTable)
        .where(
          and(
            eq(customerRequestsTable.id, conversation.requestId),
            or(
              eq(customerRequestsTable.statusToken, caller.guestToken),
              eq(customerRequestsTable.comparisonToken, caller.guestToken),
            ),
          ),
        )
        .limit(1);
      if (!request) {
        res.status(403).json({ error: "Not a participant in this conversation" });
        return null;
      }
      // Customer participants store requestId in userId (no FK violation — guestAccessId is reserved
      // for secure_tokens FK which customers don't use).
      const [participant] = await db
        .select()
        .from(jobConversationParticipantsTable)
        .where(
          and(
            eq(jobConversationParticipantsTable.conversationId, conversationId),
            eq(jobConversationParticipantsTable.participantType, "customer"),
            eq(jobConversationParticipantsTable.userId, request.id),
            sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
          ),
        )
        .limit(1);
      if (!participant) {
        res.status(403).json({ error: "Not a participant in this conversation" });
        return null;
      }
      return { conversation, participant, caller };
    }
    res.status(403).json({ error: "Guest access not supported for this conversation type" });
    return null;
  }

  // JWT-authenticated customer (logged-in account via /account/messages inbox)
  // caller.userId is the customer account ID (JWT sub); participant.userId is requestId.
  if (caller.role === "customer" && caller.userId) {
    if (conversation.conversationSide !== "customer") {
      res.status(403).json({ error: "Not a participant in this conversation" });
      return null;
    }
    if (conversation.requestId) {
      // Verify the request belongs to this customer account
      const [request] = await db
        .select({ id: customerRequestsTable.id })
        .from(customerRequestsTable)
        .where(
          and(
            eq(customerRequestsTable.id, conversation.requestId),
            eq(customerRequestsTable.customerId, caller.userId),
          ),
        )
        .limit(1);
      if (!request) {
        res.status(403).json({ error: "Not a participant in this conversation" });
        return null;
      }
      // Customer participant row stores requestId as userId
      const [participant] = await db
        .select()
        .from(jobConversationParticipantsTable)
        .where(
          and(
            eq(jobConversationParticipantsTable.conversationId, conversationId),
            eq(jobConversationParticipantsTable.participantType, "customer"),
            eq(jobConversationParticipantsTable.userId, request.id),
            sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
          ),
        )
        .limit(1);
      if (!participant) {
        res.status(403).json({ error: "Not a participant in this conversation" });
        return null;
      }
      return { conversation, participant, caller };
    }
    res.status(403).json({ error: "Conversation type not accessible via account" });
    return null;
  }

  res.status(403).json({ error: "Insufficient permissions" });
  return null;
}

// ── Conversation discovery endpoints ─────────────────────────────────────────

/**
 * GET /api/jobs/by-request/:requestId/conversation
 * Resolve the active conversation for a marketplace job given the customer's requestId.
 * Auth: JWT provider/admin, or guest x-guest-token (status or comparison token).
 */
router.get("/by-request/:requestId/conversation", async (req: Request, res: Response) => {
  const requestId = String(req.params.requestId);

  const caller = resolveCaller(req);
  if (!caller) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  // For guests, verify their status or comparison token belongs to this request.
  if (caller.role === "customer") {
    if (!caller.guestToken) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const [request] = await db
      .select({ id: customerRequestsTable.id })
      .from(customerRequestsTable)
      .where(
        and(
          eq(customerRequestsTable.id, requestId),
          or(
            eq(customerRequestsTable.statusToken, caller.guestToken),
            eq(customerRequestsTable.comparisonToken, caller.guestToken),
          ),
        ),
      )
      .limit(1);
    if (!request) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
  }

  // Resolve conversation_side based on caller role:
  //   customers/guests  → 'customer' side (their Customer↔HASI thread)
  //   providers         → 'provider' side (their Provider↔HASI thread)
  //   admins/staff      → respect ?side= query param; default 'provider' for backwards compat
  const sideParam = req.query.side as string | undefined;
  let targetSide: string;
  if (caller.role === "customer") {
    targetSide = "customer";
  } else if (caller.role === "provider") {
    targetSide = "provider";
  } else {
    // admin / staff
    targetSide = sideParam === "customer" ? "customer" : "provider";
  }

  // For providers, ensure they are listed as providerId on the conversation
  const conditions: ReturnType<typeof eq>[] = [eq(jobConversationsTable.requestId, requestId)];
  if (caller.role === "provider" && caller.providerId) {
    conditions.push(eq(jobConversationsTable.providerId, caller.providerId));
  }
  conditions.push(eq(jobConversationsTable.conversationSide, targetSide));

  const [conversation] = await db
    .select()
    .from(jobConversationsTable)
    .where(
      and(
        ...conditions,
        sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
      ),
    )
    .limit(1);

  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  // Resolve provider logo (invoice template logo → profile logo → null) and business title
  let providerLogoUrl: string | null = null;
  let providerTitle: string | null = null;
  if (conversation.providerId) {
    const [logoRow] = await db
      .select({
        invoiceLogo: providerInvoiceTemplatesTable.logoUrl,
        profileLogo: providerProfilesTable.logoUrl,
        companyName: providerProfilesTable.companyName,
        providerDisplayName: providerProfilesTable.displayName,
      })
      .from(providerProfilesTable)
      .leftJoin(
        providerInvoiceTemplatesTable,
        eq(providerInvoiceTemplatesTable.providerId, providerProfilesTable.id),
      )
      .where(eq(providerProfilesTable.id, conversation.providerId))
      .limit(1);
    if (logoRow) {
      const rawLogo = logoRow.invoiceLogo ?? logoRow.profileLogo ?? null;
      if (rawLogo) {
        try {
          // Storage keys are /objects/... — resolve to a short-lived signed URL so
          // the browser can load them directly without auth headers.
          providerLogoUrl = rawLogo.startsWith('http')
            ? rawLogo  // already a full URL (legacy data)
            : await objectStorageService.getSignedDownloadURL(rawLogo, 3600);
        } catch {
          providerLogoUrl = null;
        }
      }
      // Company name is the preferred subtitle; fall back to display name
      providerTitle = (logoRow.companyName?.trim())
        ? logoRow.companyName
        : (logoRow.providerDisplayName ?? null);
    }
  }

  res.json({
    conversationId: conversation.id,
    conversationStatus: conversation.conversationStatus,
    conversationSide: conversation.conversationSide,
    providerLogoUrl,
    providerTitle,
  });
});

/**
 * GET /api/jobs/by-assignment/:assignmentId/conversation
 * Resolve the active conversation for a Hasi Direct assignment.
 * Auth: JWT provider/admin/staff/org_user.
 */
router.get("/by-assignment/:assignmentId/conversation", async (req: Request, res: Response) => {
  const assignmentId = String(req.params.assignmentId);

  const caller = resolveCaller(req);
  if (!caller) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  if (caller.role !== "admin" && caller.role !== "staff" && caller.role !== "provider" && caller.role !== "org_user") {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  // Org user: recheck current account state and verify they belong to the assignment's org
  if (caller.role === "org_user") {
    if (!caller.orgId || !caller.userId) {
      res.status(403).json({ error: "Org authentication incomplete" });
      return;
    }
    const [orgAcct] = await db
      .select({ isActive: orgAccountsTable.isActive, orgId: orgAccountsTable.orgId })
      .from(orgAccountsTable)
      .where(eq(orgAccountsTable.id, caller.userId))
      .limit(1);
    if (!orgAcct || !orgAcct.isActive || orgAcct.orgId !== caller.orgId) {
      res.status(403).json({ error: "Access denied" });
      return;
    }
    // Verify the assignment belongs to this org (prevents cross-org enumeration)
    const [asgn] = await db
      .select({ clientOrgId: directAssignmentsTable.clientOrgId })
      .from(directAssignmentsTable)
      .where(eq(directAssignmentsTable.id, assignmentId))
      .limit(1);
    if (!asgn || asgn.clientOrgId !== caller.orgId) {
      res.status(403).json({ error: "Not authorized to access this assignment" });
      return;
    }
  }

  const conditions: ReturnType<typeof eq>[] = [
    eq(jobConversationsTable.directAssignmentId, assignmentId),
  ];
  // Providers can only see their own conversation
  if (caller.role === "provider" && caller.providerId) {
    conditions.push(eq(jobConversationsTable.providerId, caller.providerId));
  }

  const [conversation] = await db
    .select()
    .from(jobConversationsTable)
    .where(
      and(
        ...conditions,
        sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
      ),
    )
    .limit(1);

  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  // Org user: verify they have a participant row in THIS specific resolved conversation
  if (caller.role === "org_user" && caller.userId && caller.orgId) {
    const [participant] = await db
      .select({ id: jobConversationParticipantsTable.id })
      .from(jobConversationParticipantsTable)
      .where(
        and(
          eq(jobConversationParticipantsTable.conversationId, conversation.id),
          eq(jobConversationParticipantsTable.participantType, "org_user"),
          eq(jobConversationParticipantsTable.userId, caller.userId),
          eq(jobConversationParticipantsTable.organizationId, caller.orgId),
          sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
        ),
      )
      .limit(1);
    if (!participant) {
      res.status(403).json({ error: "Not a participant in this conversation" });
      return;
    }
  }

  // Resolve provider logo (invoice template logo → profile logo → null) and business title
  let providerLogoUrl: string | null = null;
  let providerTitle: string | null = null;
  if (conversation.providerId) {
    const [logoRow] = await db
      .select({
        invoiceLogo: providerInvoiceTemplatesTable.logoUrl,
        profileLogo: providerProfilesTable.logoUrl,
        companyName: providerProfilesTable.companyName,
        providerDisplayName: providerProfilesTable.displayName,
      })
      .from(providerProfilesTable)
      .leftJoin(
        providerInvoiceTemplatesTable,
        eq(providerInvoiceTemplatesTable.providerId, providerProfilesTable.id),
      )
      .where(eq(providerProfilesTable.id, conversation.providerId))
      .limit(1);
    if (logoRow) {
      const rawLogo = logoRow.invoiceLogo ?? logoRow.profileLogo ?? null;
      if (rawLogo) {
        try {
          providerLogoUrl = rawLogo.startsWith('http')
            ? rawLogo
            : await objectStorageService.getSignedDownloadURL(rawLogo, 3600);
        } catch {
          providerLogoUrl = null;
        }
      }
      providerTitle = (logoRow.companyName?.trim())
        ? logoRow.companyName
        : (logoRow.providerDisplayName ?? null);
    }
  }

  res.json({
    conversationId: conversation.id,
    conversationStatus: conversation.conversationStatus,
    providerLogoUrl,
    providerTitle,
  });
});

// ── SSE stream endpoint ───────────────────────────────────────────────────────

/**
 * GET /api/jobs/:jobId/messages/stream
 * Real-time SSE delivery. Client must reconnect on drop (retry hint sent).
 */
router.get("/:jobId/messages/stream", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const conversationId = ctx.conversation.id;

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  // Reconnection hint
  res.write("retry: 3000\n\n");

  registerSse(conversationId, res);
  addActiveViewer(conversationId, ctx.participant.id);

  // Heartbeat every 25 seconds
  const heartbeat = setInterval(() => {
    try {
      res.write(": heartbeat\n\n");
    } catch {
      clearInterval(heartbeat);
    }
  }, 25_000);

  req.on("close", () => {
    clearInterval(heartbeat);
    unregisterSse(conversationId, res);
    removeActiveViewer(conversationId, ctx.participant.id);
  });
});

// ── GET messages (paginated) ──────────────────────────────────────────────────

/**
 * GET /api/jobs/:jobId/messages
 * Query params: before (cursor message ID), limit (default 50), markRead=true
 */
router.get("/:jobId/messages", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const conversationId = ctx.conversation.id;
  const { before, markRead } = req.query as { before?: string; markRead?: string };
  const limit = Math.min(parseInt((req.query.limit as string) ?? "50", 10) || 50, 100);

  // Cursor: messages created before the given message id
  let cursorDate: Date | null = null;
  if (before) {
    const [cursorMsg] = await db
      .select({ createdAt: jobMessagesTable.createdAt })
      .from(jobMessagesTable)
      .where(
        and(
          eq(jobMessagesTable.id, before),
          eq(jobMessagesTable.conversationId, conversationId),
        ),
      )
      .limit(1);
    if (cursorMsg) cursorDate = cursorMsg.createdAt;
  }

  const isAdminOrStaff = ctx.caller.role === "admin" || ctx.caller.role === "staff";

  const conditions = [eq(jobMessagesTable.conversationId, conversationId)];
  if (cursorDate) conditions.push(lt(jobMessagesTable.createdAt, cursorDate));
  // Internal notes are only visible to admin/staff callers
  if (!isAdminOrStaff) {
    conditions.push(sql`${jobMessagesTable.messageType} <> 'internal_note'`);
  }

  const messages = await db
    .select()
    .from(jobMessagesTable)
    .where(and(...conditions))
    .orderBy(desc(jobMessagesTable.createdAt))
    .limit(limit);

  // Reverse so oldest-first
  messages.reverse();

  // Load attachments for all messages in one query
  const msgIds = messages.map((m) => m.id);
  const attachments =
    msgIds.length > 0
      ? await db
          .select()
          .from(jobMessageAttachmentsTable)
          .where(inArray(jobMessageAttachmentsTable.messageId, msgIds))
          .catch(() => [] as (typeof jobMessageAttachmentsTable.$inferSelect)[])
      : [];

  // Group attachments by messageId
  const attachmentsByMsgId = new Map<string, (typeof jobMessageAttachmentsTable.$inferSelect)[]>();
  for (const a of attachments) {
    const list = attachmentsByMsgId.get(a.messageId) ?? [];
    list.push(a);
    attachmentsByMsgId.set(a.messageId, list);
  }

  const serialized = messages.map((m) =>
    serializeMessage(m, (attachmentsByMsgId.get(m.id) ?? []).map((a) => ({
      id: a.id,
      storageKey: a.storageKey,
      mediaType: a.mediaType,
      originalFileName: a.originalFileName,
      fileSize: a.fileSize,
      durationSeconds: a.durationSeconds ?? null,
    }))),
  );

  // Mark read: update participant's last_read_message_id if viewing latest page (no cursor).
  // Applies to all participant types including admin — the legacy `ctx.participant.id !== "admin"`
  // sentinel is gone; every explicit participant row (customer, provider, org_user, admin)
  // gets its read-state cleared when they load the latest page.
  if (markRead === "true" && !before && messages.length > 0) {
    const lastMsg = messages[messages.length - 1];
    await db
      .update(jobConversationParticipantsTable)
      .set({
        lastReadMessageId: lastMsg.id,
        lastReadAt: new Date(),
        unreadCount: 0,
        unreadSince: null,
      })
      .where(eq(jobConversationParticipantsTable.id, ctx.participant.id));

    // Notify the other party's open chat sessions so their read-receipt icons
    // update immediately when the recipient opens the conversation.
    fanOutSse(ctx.conversation.id, "read_receipt", {
      participantId: ctx.participant.id,
      participantType: ctx.participant.participantType,
      lastReadMessageId: lastMsg.id,
    });
  }

  res.json({
    messages: serialized,
    hasMore: messages.length === limit,
    oldestCursor: messages.length > 0 ? messages[0].id : null,
  });
});

// ── POST message ──────────────────────────────────────────────────────────────

/**
 * POST /api/jobs/:jobId/messages
 * Body: { body, messageType?, clientMessageId? }
 */
router.post("/:jobId/messages", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  if (ctx.conversation.conversationStatus === "cancelled") {
    res.status(403).json({ error: "Conversation is cancelled" });
    return;
  }
  if (ctx.conversation.conversationStatus === "read_only") {
    res.status(403).json({ error: "Conversation is read-only" });
    return;
  }

  const conversationId = ctx.conversation.id;
  const { body, messageType, clientMessageId: rawClientMessageId, uploadTokenIds, durationSeconds } = req.body as {
    body?: string;
    messageType?: string;
    clientMessageId?: string;
    /** Server-issued token IDs from POST /messages/attachments/upload-url */
    uploadTokenIds?: string[];
    /** Duration in seconds — provided for voice messages */
    durationSeconds?: number;
  };
  // The WhatsApp tags ("wa:", "wa-hasi:", "relay:") steer the chat relay; only the server's own
  // WhatsApp bot may set them. A website client sending one gets it neutralised.
  const clientMessageId = rawClientMessageId && /^(wa|wa-hasi|relay):/.test(rawClientMessageId) && !isInternalCall(req.header("x-hasi-internal"))
    ? `web:${rawClientMessageId}`
    : rawClientMessageId;

  if (!body && (!uploadTokenIds || uploadTokenIds.length === 0)) {
    res.status(400).json({ error: "body or uploadTokenIds is required" });
    return;
  }

  // Internal notes are admin/staff only
  if (messageType === "internal_note") {
    if (ctx.caller.role !== "admin" && ctx.caller.role !== "staff") {
      res.status(403).json({ error: "Only admins can send internal notes" });
      return;
    }
  }

  // Determine sender identity
  const senderType =
    ctx.caller.role === "admin" || ctx.caller.role === "staff"
      ? ctx.caller.role
      : ctx.caller.role === "provider"
      ? "provider"
      : ctx.caller.role === "org_user"
      ? "org_user"
      : "customer";

  const msgId = generateId();
  // Hasi Direct: contact details the provider or the organization types are hidden from the others.
  const guarded = directChatBody(ctx.conversation, senderType, body, messageType);

  // Idempotent insert via ON CONFLICT DO NOTHING on (conversation_id, client_message_id)
  if (clientMessageId) {
    await db
      .insert(jobMessagesTable)
      .values({
        id: msgId,
        conversationId,
        senderType,
        senderUserId: ctx.caller.providerId ?? ctx.caller.userId ?? null,
        senderGuestAccessId: null,
        clientMessageId,
        messageType: messageType ?? "text",
        body: guarded.body ?? null,
      })
      .onConflictDoNothing();
  } else {
    await db.insert(jobMessagesTable).values({
      id: msgId,
      conversationId,
      senderType,
      senderUserId: ctx.caller.providerId ?? ctx.caller.userId ?? null,
      senderGuestAccessId: null,
      clientMessageId: null,
      messageType: messageType ?? "text",
      body: guarded.body ?? null,
    });
  }

  // Reload the saved message (handles both insert and idempotent no-op cases)
  let savedMsg = await db
    .select()
    .from(jobMessagesTable)
    .where(
      clientMessageId
        ? and(
            eq(jobMessagesTable.conversationId, conversationId),
            eq(jobMessagesTable.clientMessageId, clientMessageId),
          )
        : eq(jobMessagesTable.id, msgId),
    )
    .limit(1)
    .then((rows) => rows[0] ?? null);

  if (!savedMsg) {
    res.status(500).json({ error: "Failed to save message" });
    return;
  }

  // Detect idempotent retry: if the row already existed its id won't match the
  // freshly-generated msgId.  Return the existing message without any side effects
  // (no unread increment, no SSE fan-out, no push notifications).
  if (clientMessageId && savedMsg.id !== msgId) {
    // Security: re-check the *persisted* message type against the caller's role.
    // A non-admin caller must never receive an internal_note, even on a retry where
    // the clientMessageId happens to collide with a note posted by an admin.
    const isPersistedNote = savedMsg.messageType === "internal_note";
    const callerIsAdminOrStaff = ctx.caller.role === "admin" || ctx.caller.role === "staff";
    if (isPersistedNote && !callerIsAdminOrStaff) {
      res.status(403).json({ error: "Not authorized" });
      return;
    }

    const existingAtts = await db
      .select()
      .from(jobMessageAttachmentsTable)
      .where(eq(jobMessageAttachmentsTable.messageId, savedMsg.id));
    res.status(201).json(
      serializeMessage(
        savedMsg,
        existingAtts.map((a) => ({
          id: a.id,
          storageKey: a.storageKey,
          mediaType: a.mediaType,
          originalFileName: a.originalFileName,
          fileSize: a.fileSize,
        })),
      ),
    );
    return;
  }

  // Validate, claim, and persist attachments from server-issued upload tokens.
  // Each token ID must: exist, not be expired, not already be claimed, and the
  // uploaded GCS object must exist with an allowed MIME type and within size limits.
  const savedAttachments: Array<{ id: string; storageKey: string; mediaType: string; originalFileName: string | null; fileSize: number | null; durationSeconds?: number | null }> = [];
  if (uploadTokenIds && uploadTokenIds.length > 0) {
    const now = new Date();
    for (const tokenId of uploadTokenIds.slice(0, 5)) {
      // Fetch token
      const [token] = await db
        .select()
        .from(mediaUploadTokensTable)
        .where(eq(mediaUploadTokensTable.id, tokenId))
        .limit(1);

      if (!token || token.expiresAt < now) continue; // expired or not found

      // Verify actual GCS object metadata
      let actualContentType: string;
      let actualSize: number;
      try {
        const meta = await objectStorageService.getObjectEntityMetadata(token.objectPath);
        actualContentType = meta.contentType.split(";")[0].trim().toLowerCase();
        actualSize = meta.size;
      } catch (err) {
        if (err instanceof ObjectNotFoundError) continue; // not uploaded yet
        throw err;
      }

      if (!ALLOWED_CHAT_IMAGE_TYPES.has(actualContentType)) continue;
      if (actualSize > MAX_CHAT_FILE_SIZE) continue;

      // Atomic claim: set usedAt only if still unclaimed and not expired
      const claimed = await db
        .update(mediaUploadTokensTable)
        .set({ usedAt: now })
        .where(
          and(
            eq(mediaUploadTokensTable.id, tokenId),
            sql`${mediaUploadTokensTable.usedAt} IS NULL`,
            sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
          ),
        )
        .returning({ objectPath: mediaUploadTokensTable.objectPath });

      if (claimed.length === 0) continue; // already claimed by another request

      const objectPath = claimed[0].objectPath;
      const attId = generateId();
      const attDurationSeconds = actualContentType.startsWith("audio/") && typeof durationSeconds === "number" && durationSeconds > 0
        ? Math.round(durationSeconds)
        : null;
      await db.insert(jobMessageAttachmentsTable).values({
        id: attId,
        messageId: savedMsg.id,
        storageKey: objectPath,
        mediaType: actualContentType,
        originalFileName: null,
        safeFileName: null,
        fileSize: actualSize,
        durationSeconds: attDurationSeconds,
      });
      savedAttachments.push({ id: attId, storageKey: objectPath, mediaType: actualContentType, originalFileName: null, fileSize: actualSize, durationSeconds: attDurationSeconds });
    }
  }

  const isInternalNote = (savedMsg.messageType ?? messageType) === "internal_note";
  if (guarded.original) await keepHiddenOriginal(conversationId, savedMsg, guarded.original);

  // Increment unread_count for other participants.
  // Internal notes only count as unread for admin/staff — never for customers or providers.
  // Also set unread_since on the 0→1 transition so the fallback email job knows when the streak started.
  await db.execute(sql`
    UPDATE job_conversation_participants
    SET unread_count = unread_count + 1,
        unread_since = COALESCE(unread_since, NOW())
    WHERE conversation_id = ${conversationId}
      AND id <> ${ctx.participant.id}
      AND removed_at IS NULL
      AND (
        ${isInternalNote ? sql`participant_type IN ('admin', 'staff')` : sql`TRUE`}
      )
  `);

  const serialized = serializeMessage(savedMsg, savedAttachments);

  // If admin/staff, mark sentMessage = true on the LATEST access record for
  // this admin/conversation pair only (not every historical row).
  if (senderType === "admin" || senderType === "staff") {
    const [latestAccess] = await db
      .select({ id: jobChatAdminAccessTable.id })
      .from(jobChatAdminAccessTable)
      .where(
        and(
          eq(jobChatAdminAccessTable.conversationId, conversationId),
          eq(jobChatAdminAccessTable.administratorId, ctx.caller.userId ?? ""),
        ),
      )
      .orderBy(desc(jobChatAdminAccessTable.accessedAt))
      .limit(1);

    if (latestAccess) {
      await db
        .update(jobChatAdminAccessTable)
        .set({ sentMessage: true })
        .where(eq(jobChatAdminAccessTable.id, latestAccess.id));
    }
  }

  // Fan out via SSE.
  // Internal notes are only delivered to admin/staff SSE connections.
  // Until the SSE registry tracks participant roles, we skip SSE fan-out for
  // internal notes entirely — admins see the note in the 201 response immediately.
  if (!isInternalNote) {
    fanOutSse(conversationId, "message", serialized);
  }

  // Fire-and-forget: in-app + push notifications for all other participants.
  // Skip push for internal notes — they are admin-only and never notify customers/providers.
  if (!isInternalNote) {
    notifyChatMessage(conversationId, ctx.participant.id, savedMsg.id).catch(
      (err) => logger.warn({ err, conversationId }, "notifyChatMessage fire-and-forget failed"),
    );
    // Customer ↔ provider relay once a provider is chosen (see lib/chatRelay.ts).
    if (senderType === "customer" || senderType === "provider") {
      relayAcrossSides(conversationId, savedMsg.id).catch(() => {});
    }
  }

  res.status(201).json(serialized);
});

// ── POST mark read ────────────────────────────────────────────────────────────

router.post("/:jobId/messages/:messageId/read", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const messageId = String(req.params.messageId);

  // Verify message belongs to this conversation
  const [msg] = await db
    .select({ id: jobMessagesTable.id })
    .from(jobMessagesTable)
    .where(
      and(
        eq(jobMessagesTable.id, messageId),
        eq(jobMessagesTable.conversationId, ctx.conversation.id),
      ),
    )
    .limit(1);

  if (!msg) {
    res.status(404).json({ error: "Message not found" });
    return;
  }

  // Update read-state unconditionally for all participant types (including admin).
  const now = new Date();
  await db
    .update(jobConversationParticipantsTable)
    .set({ lastReadMessageId: messageId, lastReadAt: now, unreadCount: 0, unreadSince: null })
    .where(eq(jobConversationParticipantsTable.id, ctx.participant.id));

  // Broadcast read receipt to all SSE clients for this conversation so the
  // sender's UI can update its checkmark in real-time.
  fanOutSse(ctx.conversation.id, "read_receipt", {
    participantId: ctx.participant.id,
    participantType: ctx.participant.participantType,
    lastReadMessageId: messageId,
  });

  res.json({ ok: true });
});

/**
 * GET /api/jobs/:jobId/read-state
 * Returns per-participant read cursors from counterpart participants only
 * (participantType differs from the caller's).  Returns a `cursors` array so
 * the client can track read state at the individual-participant level and avoid
 * false "seen" indicators when multiple people of the same role are present.
 */
router.get("/:jobId/read-state", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const conversationId = ctx.conversation.id;

  // Fetch active COUNTERPART participants only — those with a different
  // participantType than the caller.  This prevents one admin's read from
  // appearing as a read-receipt on another admin's sent messages.
  const others = await db
    .select({
      participantId: jobConversationParticipantsTable.id,
      participantType: jobConversationParticipantsTable.participantType,
      lastReadMessageId: jobConversationParticipantsTable.lastReadMessageId,
    })
    .from(jobConversationParticipantsTable)
    .where(
      and(
        eq(jobConversationParticipantsTable.conversationId, conversationId),
        sql`${jobConversationParticipantsTable.id} <> ${ctx.participant.id}`,
        sql`${jobConversationParticipantsTable.participantType} <> ${ctx.participant.participantType}`,
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    );

  res.json({
    cursors: others.map((p) => ({
      participantId: p.participantId,
      participantType: p.participantType,
      lastReadMessageId: p.lastReadMessageId,
    })),
  });
});

// ── POST edit message ─────────────────────────────────────────────────────────

router.post("/:jobId/messages/:messageId/edit", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const messageId = String(req.params.messageId);
  const { body } = req.body as { body?: string };

  if (!body) {
    res.status(400).json({ error: "body is required" });
    return;
  }

  const [msg] = await db
    .select()
    .from(jobMessagesTable)
    .where(
      and(
        eq(jobMessagesTable.id, messageId),
        eq(jobMessagesTable.conversationId, ctx.conversation.id),
      ),
    )
    .limit(1);

  if (!msg) {
    res.status(404).json({ error: "Message not found" });
    return;
  }

  // Only sender can edit
  const isOwner =
    msg.senderUserId === (ctx.caller.providerId ?? ctx.caller.userId) ||
    (ctx.caller.role === "customer" && msg.senderType === "customer");
  if (!isOwner) {
    res.status(403).json({ error: "Cannot edit another user's message" });
    return;
  }

  // System messages cannot be edited
  if (msg.messageType === "system" || msg.senderType === "system") {
    res.status(403).json({ error: "System messages cannot be edited" });
    return;
  }

  // Removed messages cannot be edited
  if (msg.removedAt) {
    res.status(403).json({ error: "Removed messages cannot be edited" });
    return;
  }

  // 5-minute window
  const ageMs = Date.now() - msg.createdAt.getTime();
  if (ageMs > 5 * 60 * 1000) {
    res.status(403).json({ error: "Edit window has passed (5 minutes)" });
    return;
  }

  const now = new Date();
  await db
    .update(jobMessagesTable)
    .set({ body, editedAt: now })
    .where(eq(jobMessagesTable.id, messageId));

  const updated = { ...msg, body, editedAt: now };
  const serialized = serializeMessage(updated, []);
  fanOutSse(ctx.conversation.id, "message_edited", serialized);

  res.json(serialized);
});

// ── POST remove message ───────────────────────────────────────────────────────

router.post("/:jobId/messages/:messageId/remove", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const messageId = String(req.params.messageId);

  const [msg] = await db
    .select()
    .from(jobMessagesTable)
    .where(
      and(
        eq(jobMessagesTable.id, messageId),
        eq(jobMessagesTable.conversationId, ctx.conversation.id),
      ),
    )
    .limit(1);

  if (!msg) {
    res.status(404).json({ error: "Message not found" });
    return;
  }

  // System messages cannot be removed
  if (msg.messageType === "system" || msg.senderType === "system") {
    res.status(403).json({ error: "System messages cannot be removed" });
    return;
  }

  // Only sender or admin/staff can remove
  const isOwner =
    msg.senderUserId === (ctx.caller.providerId ?? ctx.caller.userId) ||
    (ctx.caller.role === "customer" && msg.senderType === "customer");
  const isAdminOrStaff = ctx.caller.role === "admin" || ctx.caller.role === "staff";

  if (!isOwner && !isAdminOrStaff) {
    res.status(403).json({ error: "Cannot remove another user's message" });
    return;
  }

  if (msg.removedAt) {
    res.json({ ok: true, message: "Already removed" });
    return;
  }

  await db
    .update(jobMessagesTable)
    .set({ removedAt: new Date(), body: null })
    .where(eq(jobMessagesTable.id, messageId));

  fanOutSse(ctx.conversation.id, "message_removed", { id: messageId, conversationId: ctx.conversation.id });

  res.json({ ok: true });
});

// ── POST report message ───────────────────────────────────────────────────────

router.post("/:jobId/messages/:messageId/report", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const messageId = String(req.params.messageId);
  const { reason, explanation } = req.body as { reason?: string; explanation?: string };

  const VALID_REASONS = [
    "inappropriate",
    "harassment",
    "unsafe_request",
    "suspected_fraud",
    "private_information",
    "other",
  ];
  if (!reason || !VALID_REASONS.includes(reason)) {
    res.status(400).json({ error: `reason must be one of: ${VALID_REASONS.join(", ")}` });
    return;
  }

  const [msg] = await db
    .select({ id: jobMessagesTable.id })
    .from(jobMessagesTable)
    .where(
      and(
        eq(jobMessagesTable.id, messageId),
        eq(jobMessagesTable.conversationId, ctx.conversation.id),
      ),
    )
    .limit(1);

  if (!msg) {
    res.status(404).json({ error: "Message not found" });
    return;
  }

  await db.insert(jobMessageReportsTable).values({
    id: generateId(),
    messageId,
    reportedByUserId: ctx.caller.providerId ?? ctx.caller.userId ?? null,
    reportedByGuestAccessId: null,
    reason,
    explanation: explanation ?? null,
    status: "pending",
  });

  res.status(201).json({ ok: true });
});

// ── POST attachment upload URL ────────────────────────────────────────────────

/**
 * POST /api/jobs/:jobId/messages/attachments/upload-url
 * Returns a presigned GCS PUT URL for a chat photo.
 */
router.post("/:jobId/messages/attachments/upload-url", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  if (ctx.conversation.conversationStatus !== "active") {
    res.status(403).json({ error: "Conversation is not active" });
    return;
  }

  const { contentType, size, name } = req.body as {
    contentType?: string;
    size?: number;
    name?: string;
  };

  if (!contentType || !size) {
    res.status(400).json({ error: "contentType and size are required" });
    return;
  }

  const mimeBase = contentType.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_CHAT_IMAGE_TYPES.has(mimeBase)) {
    res.status(400).json({ error: "Only image (JPEG, PNG, WebP), video (MP4, MOV, WebM), and audio (WebM, OGG, MP4, MP3) files are accepted for chat attachments" });
    return;
  }

  if (!Number.isFinite(size) || size <= 0 || size > MAX_CHAT_FILE_SIZE) {
    res.status(400).json({ error: `File size must be between 1 byte and ${MAX_CHAT_FILE_SIZE / 1024 / 1024} MB` });
    return;
  }

  try {
    const uploadURL = await objectStorageService.getObjectEntityUploadURL();
    const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);

    // Record token for validation
    const tokenId = generateId();
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    await db.insert(mediaUploadTokensTable).values({
      id: tokenId,
      objectPath,
      contentType: mimeBase,
      sizeBytes: size,
      expiresAt,
    });

    res.json({ uploadURL, objectPath, uploadTokenId: tokenId, metadata: { name, size, contentType } });
  } catch (err) {
    logger.error({ err }, "Failed to generate chat attachment upload URL");
    res.status(500).json({ error: "Failed to generate upload URL" });
  }
});

// ── POST admin access ─────────────────────────────────────────────────────────

/**
 * POST /api/jobs/:jobId/conversations/admin-access
 * Requires admin/staff JWT. Records access and adds admin as participant.
 */
router.post("/:jobId/conversations/admin-access", async (req: Request, res: Response) => {
  const caller = resolveCaller(req);
  if (!caller) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  if (caller.role !== "admin" && caller.role !== "staff") {
    res.status(403).json({ error: "Admin or staff access required" });
    return;
  }

  const conversationId = String(req.params.jobId);
  const { reason } = req.body as { reason?: string };

  if (!reason) {
    res.status(400).json({ error: "reason is required" });
    return;
  }

  const [conversation] = await db
    .select()
    .from(jobConversationsTable)
    .where(eq(jobConversationsTable.id, conversationId))
    .limit(1);

  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  const VALID_ACCESS_REASONS = ["support", "reported_issue", "dispute", "safety", "technical"];
  if (!VALID_ACCESS_REASONS.includes(reason)) {
    res.status(400).json({ error: `reason must be one of: ${VALID_ACCESS_REASONS.join(", ")}` });
    return;
  }

  const administratorId = caller.userId ?? "unknown";

  // Record admin access
  await db.insert(jobChatAdminAccessTable).values({
    id: generateId(),
    conversationId,
    administratorId,
    accessReason: reason,
    sentMessage: false,
  });

  // Add admin as participant only if not already an active participant.
  const [existingParticipant] = await db
    .select({ id: jobConversationParticipantsTable.id })
    .from(jobConversationParticipantsTable)
    .where(
      and(
        eq(jobConversationParticipantsTable.conversationId, conversationId),
        eq(jobConversationParticipantsTable.participantType, "admin"),
        eq(jobConversationParticipantsTable.userId, administratorId),
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    )
    .limit(1);

  if (!existingParticipant) {
    await db
      .insert(jobConversationParticipantsTable)
      .values({
        id: generateId(),
        conversationId,
        participantType: "admin",
        userId: administratorId,
        guestAccessId: null,
        organizationId: null,
      });
  }

  // Load message history
  const messages = await db
    .select()
    .from(jobMessagesTable)
    .where(eq(jobMessagesTable.conversationId, conversationId))
    .orderBy(jobMessagesTable.createdAt);

  const serialized = messages.map((m) => serializeMessage(m, []));

  res.json({ conversation, messages: serialized });
});

// ── Conversation mute ─────────────────────────────────────────────────────────

/**
 * GET /api/jobs/:conversationId/mute-status
 * Returns current mute state for the calling participant.
 */
router.get("/:jobId/mute-status", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const [mute] = await db
    .select()
    .from(conversationMutesTable)
    .where(eq(conversationMutesTable.participantId, ctx.participant.id))
    .limit(1);

  const now = new Date();
  const isMuted = !!mute && (!mute.mutedUntil || mute.mutedUntil > now);
  res.json({ muted: isMuted, mutedUntil: mute?.mutedUntil?.toISOString() ?? null });
});

/**
 * POST /api/jobs/:conversationId/mute
 * Body: { duration: '1h' | '8h' | 'indefinite' } to mute, or {} to unmute.
 */
router.post("/:jobId/mute", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const { duration } = req.body as { duration?: '1h' | '8h' | 'indefinite' };

  if (!duration) {
    // Unmute: delete the mute row
    await db
      .delete(conversationMutesTable)
      .where(eq(conversationMutesTable.participantId, ctx.participant.id));
    res.json({ muted: false, mutedUntil: null });
    return;
  }

  let mutedUntil: Date | null = null;
  if (duration === '1h') mutedUntil = new Date(Date.now() + 60 * 60 * 1000);
  else if (duration === '8h') mutedUntil = new Date(Date.now() + 8 * 60 * 60 * 1000);
  // 'indefinite' → mutedUntil remains null

  await db
    .insert(conversationMutesTable)
    .values({
      id: generateId(),
      conversationId: ctx.conversation.id,
      participantId: ctx.participant.id,
      mutedUntil,
    })
    .onConflictDoUpdate({
      target: [conversationMutesTable.conversationId, conversationMutesTable.participantId],
      set: { mutedUntil, createdAt: new Date() },
    });

  res.json({ muted: true, mutedUntil: mutedUntil?.toISOString() ?? null });
});

// ── Conversation actions ───────────────────────────────────────────────────────

/**
 * Statuses a provider can set from within the chat composer.
 * Intentionally narrow: only in-transit quick updates.
 * Completion, cancellation, and inspection flows each have dedicated endpoints
 * with their own side-effects and must not be triggered from here.
 */
const PROVIDER_CHAT_STATUS_ALLOWLIST = new Set([
  "on_my_way",
  "arrived",
  "work_started",
]);

/** Human-readable label pairs for provider status quick-updates.
 *  internal = shown in the provider↔HASI conversation
 *  customer = safe phrasing shown in the customer↔HASI conversation
 */
const PROVIDER_STATUS_LABELS: Record<string, { internal: string; customer: string }> = {
  on_my_way: {
    internal: "Status — On My Way",
    customer: "Your provider is on the way",
  },
  arrived: {
    internal: "Status — Arrived",
    customer: "Your provider has arrived at the property",
  },
  work_started: {
    internal: "Status — Work Started",
    customer: "Work has begun on your request",
  },
};

/**
 * Statuses an admin/staff can set from within the chat composer.
 * Terminal states (completed, cancelled) and confirmation-requiring states
 * (completion_pending) are excluded — they have dedicated workflows.
 */
const ADMIN_CHAT_STATUS_ALLOWLIST = new Set([
  "under_review",
  "options_available",
  "provider_selected",
  "inspection_scheduled",
  "work_in_progress",
  "issue_reported",
]);

/** Human-readable label pairs for admin status updates.
 *  internal = shown in provider↔HASI conversation (more detailed)
 *  customer = safe phrasing for customer↔HASI conversation
 */
const ADMIN_STATUS_LABELS: Record<string, { internal: string; customer: string }> = {
  under_review: {
    internal: "Status — Under Review",
    customer: "Your request is being reviewed by our team",
  },
  options_available: {
    internal: "Status — Options Available",
    customer: "Your provider options are now ready for you to review",
  },
  provider_selected: {
    internal: "Status — Provider Selected",
    customer: "A provider has been selected for your request",
  },
  inspection_scheduled: {
    internal: "Status — Inspection Scheduled",
    customer: "An inspection has been scheduled for your request",
  },
  work_in_progress: {
    internal: "Status — Work In Progress",
    customer: "Work is now in progress on your request",
  },
  issue_reported: {
    internal: "Status — Issue Reported",
    customer: "An issue has been noted with your request. Our team is looking into it",
  },
};

/**
 * POST /api/jobs/:conversationId/actions/status
 * Provider or admin changes job/request status from within the chat.
 * Body: { status: string }
 *
 * Only marketplace conversations (conv.requestId non-null) are supported.
 * Direct-assignment conversations return 400 — they have a different status flow.
 * Each role is limited to an explicit allowlist; arbitrary strings are rejected.
 */
router.post("/:jobId/actions/status", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const { status } = req.body as { status: string };
  if (!status || typeof status !== "string") {
    res.status(400).json({ error: "status is required" });
    return;
  }

  const conv = ctx.conversation;

  // Direct-assignment conversations are not supported — they have a different lifecycle
  if (!conv.requestId) {
    res.status(400).json({
      error: "Status changes via chat are only available for marketplace conversations. Direct assignment jobs have a separate status workflow.",
    });
    return;
  }

  // Provider: update their own job's status
  if (ctx.caller.role === "provider" && ctx.caller.providerId) {
    if (!PROVIDER_CHAT_STATUS_ALLOWLIST.has(status)) {
      res.status(400).json({
        error: `'${status}' cannot be set from chat. Allowed quick-status values: ${[...PROVIDER_CHAT_STATUS_ALLOWLIST].join(", ")}.`,
      });
      return;
    }

    const [job] = await db
      .select({ id: jobsTable.id, status: jobsTable.status })
      .from(jobsTable)
      .where(
        and(
          eq(jobsTable.requestId, conv.requestId),
          eq(jobsTable.providerId, ctx.caller.providerId),
        ),
      )
      .limit(1);

    if (!job) {
      res.status(404).json({ error: "Job not found for this provider in this conversation." });
      return;
    }

    // Use a conditional update so terminal jobs are never reopened — returns
    // empty array if job is already completed, disputed, or cancelled.
    const CHAT_TERMINAL = ["completed", "dispute", "cancelled"];
    const updated = await db
      .update(jobsTable)
      .set({ status })
      .where(and(eq(jobsTable.id, job.id), sql`${jobsTable.status} NOT IN ('completed','dispute','cancelled')`))
      .returning({ id: jobsTable.id });

    if (updated.length === 0) {
      res.status(409).json({ error: `Cannot update status — job is in a terminal state (${job.status}) and cannot be changed.` });
      return;
    }

    await db.insert(jobStatusHistoryTable).values({
      id: generateId(),
      jobId: job.id,
      status,
      changedBy: ctx.caller.providerId,
    });

    const labels = PROVIDER_STATUS_LABELS[status] ?? {
      internal: `Status — ${status.replace(/_/g, " ")}`,
      customer: `Your provider status has been updated`,
    };

    // Post to both sides: provider sees internal label, customer sees friendly message
    publishJobEvent({
      requestId: conv.requestId,
      providerId: ctx.caller.providerId,
      side: "both",
      eventKey: `status_chat:${job.id}:${status}:${Date.now()}`,
      body: labels.customer,
      providerBody: labels.internal,
      notificationLevel: "silent",
    }).catch(() => {});

    res.json({ ok: true, status });
    return;
  }

  // Admin / staff: update the customer request status
  if (ctx.caller.role === "admin" || ctx.caller.role === "staff") {
    if (!ADMIN_CHAT_STATUS_ALLOWLIST.has(status)) {
      res.status(400).json({
        error: `'${status}' cannot be set from chat. Allowed admin values: ${[...ADMIN_CHAT_STATUS_ALLOWLIST].join(", ")}.`,
      });
      return;
    }

    await db
      .update(customerRequestsTable)
      .set({ status })
      .where(eq(customerRequestsTable.id, conv.requestId));

    await db.insert(requestStatusHistoryTable).values({
      id: generateId(),
      requestId: conv.requestId,
      status,
      changedBy: ctx.caller.userId ?? "admin",
    });

    const adminLabels = ADMIN_STATUS_LABELS[status] ?? {
      internal: `Status — ${status.replace(/_/g, " ")}`,
      customer: `Your request status has been updated`,
    };

    publishJobEvent({
      requestId: conv.requestId,
      side: "both",
      eventKey: `admin_status_chat:${conv.requestId}:${status}:${Date.now()}`,
      body: adminLabels.customer,
      providerBody: adminLabels.internal,
      notificationLevel: "silent",
    }).catch(() => {});

    res.json({ ok: true, status });
    return;
  }

  res.status(403).json({ error: "Action not permitted for your role in this conversation." });
});

/**
 * POST /api/jobs/:jobId/actions/labor_update
 * Provider: update the estimated job amount and post a system event.
 * Body: { amount: number }
 * Only marketplace conversations are supported.
 */
router.post("/:jobId/actions/labor_update", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  if (ctx.caller.role !== "provider" || !ctx.caller.providerId) {
    res.status(403).json({ error: "Only providers can update the job estimate" });
    return;
  }

  const conv = ctx.conversation;
  if (!conv.requestId) {
    res.status(400).json({ error: "Estimate updates are only available for marketplace conversations" });
    return;
  }

  const { amount } = req.body as { amount?: unknown };
  const parsed = Number(amount);
  if (!isFinite(parsed) || parsed <= 0) {
    res.status(400).json({ error: "amount must be a positive number" });
    return;
  }

  const [job] = await db
    .select({ id: jobsTable.id, status: jobsTable.status })
    .from(jobsTable)
    .where(
      and(
        eq(jobsTable.requestId, conv.requestId),
        eq(jobsTable.providerId, ctx.caller.providerId),
      ),
    )
    .limit(1);

  if (!job) {
    res.status(404).json({ error: "Job not found for this provider in this conversation" });
    return;
  }

  // Update the job's final price estimate
  await db.update(jobsTable).set({ finalPrice: parsed }).where(eq(jobsTable.id, job.id));

  const formatted = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(parsed);

  publishJobEvent({
    requestId: conv.requestId,
    providerId: ctx.caller.providerId,
    side: "provider",
    eventKey: `labor_update:${job.id}:${Date.now()}`,
    body: `Estimate Updated — AWG ${formatted}`,
    notificationLevel: "normal",
  }).catch(() => {});

  res.json({ ok: true, amount: parsed });
});

/**
 * POST /api/jobs/:jobId/actions/schedule
 * Admin: set or update the appointment datetime on the job.
 * Body: { datetime: string (ISO), notes?: string }
 * Only marketplace conversations are supported.
 */
router.post("/:jobId/actions/schedule", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  if (ctx.caller.role !== "admin" && ctx.caller.role !== "staff") {
    res.status(403).json({ error: "Only admins can schedule appointments via chat" });
    return;
  }

  const conv = ctx.conversation;
  if (!conv.requestId) {
    res.status(400).json({ error: "Appointment scheduling via chat is only available for marketplace conversations" });
    return;
  }

  const { datetime, notes } = req.body as { datetime?: string; notes?: string };
  if (!datetime || typeof datetime !== "string") {
    res.status(400).json({ error: "datetime is required (ISO 8601 string)" });
    return;
  }

  const appointmentAt = new Date(datetime);
  if (isNaN(appointmentAt.getTime())) {
    res.status(400).json({ error: "datetime must be a valid ISO 8601 date-time string" });
    return;
  }

  const [job] = await db
    .select({ id: jobsTable.id, providerId: jobsTable.providerId })
    .from(jobsTable)
    .where(
      and(
        eq(jobsTable.requestId, conv.requestId),
        sql`${jobsTable.status} NOT IN ('completed', 'cancelled')`,
      ),
    )
    .limit(1);

  if (!job) {
    res.status(404).json({ error: "No active job found for this conversation" });
    return;
  }

  await db.update(jobsTable).set({
    proposedAppointmentAt: appointmentAt,
    appointmentNotes: notes?.trim() ?? null,
    appointmentConfirmedAt: null,
    appointmentChangeRequestedAt: null,
  }).where(eq(jobsTable.id, job.id));

  // Format for display: "Mon, Jan 15 at 9:00 AM"
  const formatted = appointmentAt.toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
    timeZone: "America/Aruba",
  });

  publishJobEvent({
    requestId: conv.requestId,
    providerId: job.providerId ?? undefined,
    side: "both",
    eventKey: `schedule_chat:${job.id}:${Date.now()}`,
    body: `Appointment scheduled for ${formatted}`,
    providerBody: `Appointment Scheduled — ${formatted}`,
    notificationLevel: "normal",
  }).catch(() => {});

  res.json({ ok: true, appointmentAt: appointmentAt.toISOString() });
});

/**
 * POST /api/jobs/:jobId/actions/approval
 * Admin: request customer approval (→ completion_pending), approve (→ completed),
 * or reject (→ issue_reported) a marketplace job via chat.
 * Body: { action: 'request' | 'approve' | 'reject' }
 *
 * All three actions synchronize both jobsTable and customerRequestsTable atomically
 * and guard invalid source states. "approve" runs the same canonical confirmation
 * flow as POST /api/admin/jobs/:id/confirm (fee entry, review token, push deactivation).
 * "request" generates a fresh confirmationToken and sends the completion email so the
 * customer receives the standard confirmation link.
 *
 * Only marketplace conversations are supported; direct assignments have a dedicated flow.
 */
router.post("/:jobId/actions/approval", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  if (ctx.caller.role !== "admin" && ctx.caller.role !== "staff") {
    res.status(403).json({ error: "Only admins can perform approval actions" });
    return;
  }

  const conv = ctx.conversation;
  if (!conv.requestId) {
    res.status(400).json({ error: "Approval actions via chat are only available for marketplace conversations" });
    return;
  }

  const { action } = req.body as { action?: string };
  if (!action || !["request", "approve", "reject"].includes(action)) {
    res.status(400).json({ error: "action must be one of: request, approve, reject" });
    return;
  }

  // Load current state of both records so we can guard invalid transitions
  const [request] = await db
    .select()
    .from(customerRequestsTable)
    .where(eq(customerRequestsTable.id, conv.requestId))
    .limit(1);
  if (!request) {
    res.status(404).json({ error: "Request not found" });
    return;
  }

  // Find the active (non-cancelled, non-terminal) job for this request
  const [job] = await db
    .select()
    .from(jobsTable)
    .where(
      and(
        eq(jobsTable.requestId, conv.requestId),
        sql`${jobsTable.status} NOT IN ('cancelled', 'dispute')`,
      ),
    )
    .orderBy(desc(jobsTable.createdAt))
    .limit(1);
  if (!job) {
    res.status(404).json({ error: "No active job found for this request" });
    return;
  }

  const TERMINAL = ["completed", "dispute", "cancelled"];

  // ── "request" — admin manually triggers the completion confirmation flow ───────
  if (action === "request") {
    if (TERMINAL.includes(job.status)) {
      res.status(409).json({ error: `Cannot request approval — job is already in terminal state: ${job.status}` });
      return;
    }

    const confirmationToken = generateSecureToken();
    const now = new Date();

    // Atomically update both records
    let requestAlreadyProcessed = false;

    await db.transaction(async (tx) => {
      const jobUpdated = await tx
        .update(jobsTable)
        .set({ status: "completion_pending", completionPendingAt: now })
        .where(and(eq(jobsTable.id, job.id), sql`${jobsTable.status} NOT IN ('completed','dispute','cancelled','completion_pending')`))
        .returning({ id: jobsTable.id });

      if (jobUpdated.length === 0) {
        requestAlreadyProcessed = true;
        return;
      }

      await tx
        .update(customerRequestsTable)
        .set({ status: "completion_pending", confirmationToken })
        .where(eq(customerRequestsTable.id, request.id));

      await tx.insert(jobStatusHistoryTable).values({
        id: generateId(),
        jobId: job.id,
        status: "completion_pending",
        changedBy: ctx.caller.userId ?? "admin",
      });

      await tx.insert(requestStatusHistoryTable).values({
        id: generateId(),
        requestId: request.id,
        status: "completion_pending",
        changedBy: ctx.caller.userId ?? "admin",
      });
    });

    if (requestAlreadyProcessed) {
      res.status(409).json({ error: "Job is already in a terminal or completion_pending state" });
      return;
    }

    // Send completion confirmation email (non-fatal)
    try {
      const [settings] = await db
        .select()
        .from(platformSettingsTable)
        .where(eq(platformSettingsTable.id, "singleton"))
        .limit(1);
      const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
      const confirmUrl = `${publicUrl}/confirm/${confirmationToken}`;
      const lang = (request.preferredLanguage as "en" | "es") ?? "en";
      const [providerProfile] = job.providerId
        ? await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1)
        : [{ displayName: "Your provider" }];
      if (request.email) {
        const html = completionConfirmationEmail(
          lang,
          request.requestNumber,
          providerProfile?.displayName ?? "Your provider",
          job.finalPrice ?? 0,
          confirmUrl,
        );
        await sendEmail({
          to: request.email,
          subject: lang === "es" ? "Confirma que el trabajo fue completado" : "Confirm work completion",
          html,
        });
      }
    } catch { /* non-fatal — state has already been committed */ }

    publishJobEvent({
      requestId: request.id,
      providerId: job.providerId ?? undefined,
      side: "both",
      eventKey: `approval_request_chat:${job.id}:${Date.now()}`,
      body: "Your job is complete! Please check your email to review and confirm.",
      providerBody: "Approval Requested — customer confirmation email sent",
      notificationLevel: "critical",
    }).catch(() => {});

    res.json({ ok: true, action, newStatus: "completion_pending" });
    return;
  }

  // ── "approve" — admin directly confirms completion (canonical confirm flow) ────
  if (action === "approve") {
    // Both job and request must be in completion_pending — approve/reject only make
    // sense after the completion confirmation flow has been started.
    if (job.status !== "completion_pending" || request.status !== "completion_pending") {
      res.status(409).json({
        error: `Cannot approve — job must be in completion_pending state (current: job=${job.status}, request=${request.status})`,
      });
      return;
    }

    // Look up fee from the provider's pricing snapshot (same as admin confirm endpoint)
    const [response] = job.responseId
      ? await db
          .select({ estimatedHasiFee: providerResponsesTable.estimatedHasiFee, pricingSnapshotJson: providerResponsesTable.pricingSnapshotJson })
          .from(providerResponsesTable)
          .where(eq(providerResponsesTable.id, job.responseId))
          .limit(1)
      : [null];

    let amountOwedToHasi = response?.estimatedHasiFee ?? 0;
    if (response?.pricingSnapshotJson) {
      try {
        const snap = JSON.parse(response.pricingSnapshotJson) as { amountDueToHasi?: number };
        if (typeof snap.amountDueToHasi === "number") amountOwedToHasi = snap.amountDueToHasi;
      } catch { /* use estimatedHasiFee */ }
    }

    let alreadyCompleted = false;
    let reviewToken: string | null = null;

    await db.transaction(async (tx) => {
      const updated = await tx
        .update(jobsTable)
        .set({ status: "completed", completedAt: new Date(), feeConfirmed: true })
        .where(and(eq(jobsTable.id, job.id), eq(jobsTable.status, "completion_pending")))
        .returning({ id: jobsTable.id });

      if (updated.length === 0) {
        alreadyCompleted = true;
        return;
      }

      // Canonical completion confirmation record — isManualConfirmation distinguishes
      // admin-initiated approvals from customer self-confirmation
      await tx.insert(completionConfirmationsTable).values({
        id: generateId(),
        jobId: job.id,
        outcome: "confirmed",
        confirmedFinalPrice: job.finalPrice ?? 0,
        confirmedAt: new Date(),
        isManualConfirmation: true,
        manualConfirmReason: "admin approved via chat action",
      });

      if (amountOwedToHasi > 0 && job.providerId) {
        await tx.insert(providerFeeEntriesTable).values({
          id: generateId(),
          providerId: job.providerId,
          jobId: job.id,
          entryType: "hasi_fee",
          amountAwg: amountOwedToHasi,
          isBilled: false,
          description: "Hasi platform fee — admin approved via chat",
        });
      }

      reviewToken = generateSecureToken();
      await tx.update(customerRequestsTable)
        .set({ status: "completed", reviewToken })
        .where(eq(customerRequestsTable.id, request.id));

      await tx.insert(jobStatusHistoryTable).values({
        id: generateId(),
        jobId: job.id,
        status: "completed",
        changedBy: ctx.caller.userId ?? "admin",
      });

      await tx.insert(requestStatusHistoryTable).values({
        id: generateId(),
        requestId: request.id,
        status: "completed",
        changedBy: ctx.caller.userId ?? "admin",
      });
    });

    if (alreadyCompleted) {
      res.json({ ok: true, action, newStatus: "completed", alreadyCompleted: true });
      return;
    }

    await logAudit({
      actor: ctx.caller.userId ?? "admin",
      actorRole: "admin",
      action: "approve_job_via_chat",
      entityType: "job",
      entityId: job.id,
      description: "Admin approved job completion via chat action",
    });

    deactivateCustomerPushSubscriptions(request.id).catch(() => {});

    // Send review invitation (non-fatal)
    if (reviewToken) {
      try {
        const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1);
        const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
        const lang = (request.preferredLanguage as "en" | "es") ?? "en";
        const reviewUrl = `${publicUrl}/review/${reviewToken}`;
        const [providerProfile] = job.providerId
          ? await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1)
          : [{ displayName: "Provider" }];
        const html = reviewInvitationEmail(lang, request.requestNumber, providerProfile?.displayName ?? "Provider", reviewUrl);
        await emailOrWhatsapp(request, { subject: lang === "es" ? "Deja tu reseña" : "Leave your review", html },
          { key: "cust.link_review", title: "How did it go?", path: `/review/${reviewToken}`, vars: { provider: providerProfile?.displayName ?? "Provider" } });
      } catch { /* non-fatal */ }
    }

    publishJobEvent({
      requestId: request.id,
      providerId: job.providerId ?? undefined,
      side: "both",
      eventKey: `approved_chat:${job.id}:${Date.now()}`,
      body: "Your job has been marked as complete. Thank you for using Hasi!",
      providerBody: "Job Approved — marked as complete by admin",
      notificationLevel: "normal",
    }).catch(() => {});

    res.json({ ok: true, action, newStatus: "completed" });
    return;
  }

  // ── "reject" — admin marks the job as issue_reported ─────────────────────────
  if (action === "reject") {
    // Must be in completion_pending — rejection is a response to a pending confirmation request
    if (job.status !== "completion_pending" || request.status !== "completion_pending") {
      res.status(409).json({
        error: `Cannot reject — job must be in completion_pending state (current: job=${job.status}, request=${request.status})`,
      });
      return;
    }

    // Canonical pattern: job → "dispute", request → "issue_reported" (mirrors /confirm/:token flow)
    let rejectAlreadyProcessed = false;

    await db.transaction(async (tx) => {
      const jobUpdated = await tx
        .update(jobsTable)
        .set({ status: "dispute" })
        .where(and(eq(jobsTable.id, job.id), eq(jobsTable.status, "completion_pending")))
        .returning({ id: jobsTable.id });

      if (jobUpdated.length === 0) {
        rejectAlreadyProcessed = true;
        return;
      }

      // Canonical completion confirmation record for the rejection outcome
      await tx.insert(completionConfirmationsTable).values({
        id: generateId(),
        jobId: job.id,
        outcome: "issue",
        confirmedFinalPrice: job.finalPrice ?? 0,
        confirmedAt: new Date(),
        isManualConfirmation: true,
        manualConfirmReason: "admin rejected via chat action",
      });

      await tx
        .update(customerRequestsTable)
        .set({ status: "issue_reported" })
        .where(eq(customerRequestsTable.id, request.id));

      await tx.insert(jobStatusHistoryTable).values({
        id: generateId(),
        jobId: job.id,
        status: "dispute",
        changedBy: ctx.caller.userId ?? "admin",
      });

      await tx.insert(requestStatusHistoryTable).values({
        id: generateId(),
        requestId: request.id,
        status: "issue_reported",
        changedBy: ctx.caller.userId ?? "admin",
      });
    });

    if (rejectAlreadyProcessed) {
      res.status(409).json({ error: "Job is no longer in completion_pending state — concurrent request may have already processed this transition" });
      return;
    }

    publishJobEvent({
      requestId: request.id,
      providerId: job.providerId ?? undefined,
      side: "both",
      eventKey: `rejected_chat:${job.id}:${Date.now()}`,
      body: "An issue has been reported with your job. Our team will be in touch shortly.",
      providerBody: "Job Rejected — issue reported by admin",
      notificationLevel: "normal",
    }).catch(() => {});

    res.json({ ok: true, action, newStatus: "dispute" });
    return;
  }
});

/**
 * GET /api/jobs/:jobId/participants
 * Returns active participants with resolved display names.
 * Auth: any conversation participant (customer, provider, admin).
 */
router.get("/:jobId/participants", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  const conversationId = ctx.conversation.id;

  const rows = await db
    .select()
    .from(jobConversationParticipantsTable)
    .where(
      and(
        eq(jobConversationParticipantsTable.conversationId, conversationId),
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    )
    .orderBy(jobConversationParticipantsTable.joinedAt);

  // Resolve display names — only providers need a DB lookup;
  // admin/staff/org_user rows always surface as "Hasi Staff" to avoid
  // exposing individual admin identities.
  const providerIds = rows
    .filter((p) => p.participantType === "provider" && p.userId)
    .map((p) => p.userId as string);

  const providerProfiles =
    providerIds.length > 0
      ? await db
          .select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
          .from(providerProfilesTable)
          .where(inArray(providerProfilesTable.id, providerIds))
      : [];

  const providerMap = new Map(providerProfiles.map((p) => [p.id, p.displayName]));

  const participants = rows.map((p) => {
    let displayName: string;
    if (p.participantType === "provider" && p.userId) {
      displayName = providerMap.get(p.userId) ?? "Provider";
    } else if (["admin", "staff", "org_user"].includes(p.participantType)) {
      displayName = "Hasi Admin";
    } else if (p.participantType === "customer") {
      displayName = "Customer";
    } else {
      displayName = p.participantType;
    }
    return {
      id: p.id,
      participantType: p.participantType,
      userId: p.userId,
      displayName,
      joinedAt: p.joinedAt,
    };
  });

  res.json({ participants });
});

/**
 * POST /api/jobs/:jobId/participants/invite
 * Admin-only: add a provider as a participant and notify them.
 * Body: { providerId }
 */
router.post("/:jobId/participants/invite", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  if (ctx.caller.role !== "admin") {
    res.status(403).json({ error: "Admin only" });
    return;
  }

  const { providerId } = req.body as { providerId?: string };
  if (!providerId) {
    res.status(400).json({ error: "providerId is required" });
    return;
  }

  const [provider] = await db
    .select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, providerId))
    .limit(1);

  if (!provider) {
    res.status(404).json({ error: "Provider not found" });
    return;
  }

  const conversationId = ctx.conversation.id;

  // Idempotency — skip if already an active participant
  const [existing] = await db
    .select({ id: jobConversationParticipantsTable.id })
    .from(jobConversationParticipantsTable)
    .where(
      and(
        eq(jobConversationParticipantsTable.conversationId, conversationId),
        eq(jobConversationParticipantsTable.participantType, "provider"),
        eq(jobConversationParticipantsTable.userId, providerId),
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    )
    .limit(1);

  if (existing) {
    res.status(409).json({ error: "Provider is already a participant" });
    return;
  }

  const newParticipantId = generateId();
  await db.insert(jobConversationParticipantsTable).values({
    id: newParticipantId,
    conversationId,
    participantType: "provider",
    userId: providerId,
  });

  // Notify provider — fire and forget
  notify({
    recipientType: "provider",
    recipientId: providerId,
    eventKey: `chat_invite:${conversationId}:${providerId}`,
    title: "You have been added to a conversation",
    body: "An admin has added you to a job conversation",
    linkPath: "/provider/messages",
  }).catch(() => {});

  res.json({ ok: true, participantId: newParticipantId, displayName: provider.displayName });
});

// ── Property Access endpoints ─────────────────────────────────────────────────

/**
 * POST /api/jobs/:jobId/chat/property-access
 * Admin only. Share Lucha property access with the assigned provider.
 * Body: { expiresIn?: number (seconds), expiresAt?: string (ISO datetime) }
 * Creates a property_access message and a grant row. Does NOT store credentials.
 */
router.post("/:jobId/chat/property-access", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  if (ctx.caller.role !== "admin") {
    res.status(403).json({ error: "Only admins can share property access" });
    return;
  }

  const conversation = ctx.conversation;

  // Must be a Direct assignment conversation
  if (!conversation.directAssignmentId) {
    res.status(400).json({ error: "Property access can only be shared on Direct assignment conversations" });
    return;
  }

  const assignmentId = conversation.directAssignmentId;

  // Load the assignment + linked property
  const [assignment] = await db
    .select({
      id: directAssignmentsTable.id,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      assignedProviderId: directAssignmentsTable.assignedProviderId,
      luchaPropertyId: directAssignmentsTable.luchaPropertyId,
    })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);

  if (!assignment) {
    res.status(404).json({ error: "Assignment not found" });
    return;
  }

  if (!assignment.luchaPropertyId) {
    res.status(400).json({ error: "This assignment is not linked to a Lucha property" });
    return;
  }

  if (!assignment.assignedProviderId) {
    res.status(400).json({ error: "No provider is assigned to this assignment" });
    return;
  }

  // Load property (non-sensitive fields only)
  const [property] = await db
    .select({
      id: luchaPropertiesTable.id,
      name: luchaPropertiesTable.name,
      address: luchaPropertiesTable.address,
      mapLink: luchaPropertiesTable.mapLink,
      accessInstructions: luchaPropertiesTable.accessInstructions,
      isActive: luchaPropertiesTable.isActive,
    })
    .from(luchaPropertiesTable)
    .where(eq(luchaPropertiesTable.id, assignment.luchaPropertyId))
    .limit(1);

  if (!property || !property.isActive) {
    res.status(400).json({ error: "Property not found or inactive" });
    return;
  }

  // Compute expiry time
  const { expiresIn, expiresAt: expiresAtParam } = req.body as { expiresIn?: number; expiresAt?: string };
  let expiresAt: Date;
  if (expiresAtParam) {
    expiresAt = new Date(expiresAtParam);
    if (isNaN(expiresAt.getTime())) {
      res.status(400).json({ error: "expiresAt must be a valid ISO datetime string" });
      return;
    }
  } else if (typeof expiresIn === "number" && expiresIn > 0) {
    expiresAt = new Date(Date.now() + expiresIn * 1000);
  } else {
    res.status(400).json({ error: "expiresIn (seconds) or expiresAt (ISO datetime) is required" });
    return;
  }

  if (expiresAt <= new Date()) {
    res.status(400).json({ error: "expiresAt must be in the future" });
    return;
  }

  const adminId = ctx.caller.userId ?? "admin";
  const grantId = generateId();
  const messageId = generateId();
  const conversationId = conversation.id;

  // Store only safe (non-credential) fields in the message body
  const messageBody = JSON.stringify({
    grantId,
    propertyName: property.name,
    address: property.address,
    mapLink: property.mapLink ?? null,
    accessInstructions: property.accessInstructions ?? null,
    expiresAt: expiresAt.toISOString(),
  });

  // Atomically insert the message and grant in a single transaction so that
  // an open card is never visible without a backing grant (or vice versa).
  await db.transaction(async (tx) => {
    await tx.insert(jobMessagesTable).values({
      id: messageId,
      conversationId,
      senderType: "admin",
      senderUserId: adminId,
      messageType: "property_access",
      body: messageBody,
      notificationLevel: "critical",
    });

    await tx.insert(jobPropertyAccessGrantsTable).values({
      id: grantId,
      conversationId,
      messageId,
      jobId: assignmentId,
      propertyId: property.id,
      sharedByAdminId: adminId,
      assignedProviderId: assignment.assignedProviderId!, // non-null validated above
      expiresAt,
    });
  });

  // Fan out via SSE to open chat sessions (after commit)
  const [savedMsg] = await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.id, messageId)).limit(1);
  if (savedMsg) {
    fanOutSse(conversationId, "message", serializeMessage(savedMsg, []));
  }

  // Increment unread for provider participant (after commit)
  await db.execute(sql`
    UPDATE job_conversation_participants
    SET unread_count = unread_count + 1,
        unread_since = COALESCE(unread_since, NOW())
    WHERE conversation_id = ${conversationId}
      AND id <> ${ctx.participant.id}
      AND removed_at IS NULL
  `);

  // Push notification — safe text only, no credentials
  notify({
    recipientType: "provider",
    recipientId: assignment.assignedProviderId,
    eventKey: `property_access:${grantId}:shared`,
    title: "Property Access Shared",
    body: "Property access information is available for your assigned job.",
    linkPath: `/provider/direct/${assignmentId}`,
    type: "chat",
  }).catch(() => {});

  res.status(201).json({
    messageId,
    grantId,
    expiresAt: expiresAt.toISOString(),
  });
});

/**
 * GET /api/jobs/:jobId/chat/property-access/:grantId/credentials
 * Provider JWT only. Returns decrypted credentials if the grant is valid.
 * - Caller must be the assignedProviderId snapshot on the grant.
 * - Caller must still be the current assignedProviderId on the assignment.
 * - Grant must not be expired or revoked.
 * Records a view row for the audit log.
 */
router.get("/:jobId/chat/property-access/:grantId/credentials", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  if (ctx.caller.role !== "provider" || !ctx.caller.providerId) {
    res.status(403).json({ error: "Provider authentication required", reason: "unauthorized" });
    return;
  }

  const grantId = req.params.grantId as string;
  const providerId = ctx.caller.providerId;

  // Load the grant
  const [grant] = await db
    .select()
    .from(jobPropertyAccessGrantsTable)
    .where(
      and(
        eq(jobPropertyAccessGrantsTable.id, grantId),
        eq(jobPropertyAccessGrantsTable.conversationId, ctx.conversation.id),
      ),
    )
    .limit(1);

  if (!grant) {
    res.status(404).json({ error: "Grant not found" });
    return;
  }

  // Check caller matches the snapshot
  if (grant.assignedProviderId !== providerId) {
    res.status(403).json({ error: "Access denied", reason: "unauthorized" });
    return;
  }

  // Check expiry
  if (grant.expiresAt <= new Date()) {
    res.status(403).json({ error: "This access grant has expired", reason: "expired" });
    return;
  }

  // Check revocation
  if (grant.revokedAt !== null) {
    res.status(403).json({ error: "This access grant has been revoked", reason: "revoked" });
    return;
  }

  // Check the provider is still the current assignee (reassignment invalidation)
  const [assignment] = await db
    .select({ assignedProviderId: directAssignmentsTable.assignedProviderId, status: directAssignmentsTable.status, clientOrgId: directAssignmentsTable.clientOrgId })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, grant.jobId))
    .limit(1);

  if (!assignment || assignment.assignedProviderId !== providerId) {
    res.status(403).json({ error: "You are no longer the assigned provider on this job", reason: "unauthorized" });
    return;
  }
  // Declined, cancelled or approved work: the provider no longer needs the codes.
  if (ACCESS_ENDED_STATUSES.includes(assignment.status)) {
    res.status(403).json({ error: "This job no longer needs property access", reason: "revoked" });
    return;
  }
  // A provider taken off the organization's list no longer gets the property's codes.
  if (!(await providerEnabledForOrg(providerId, assignment.clientOrgId))) {
    res.status(403).json({ error: "You are no longer enabled for this organization's jobs", reason: "unauthorized" });
    return;
  }

  // A card from an organization's entry approval (Lucha API) shows that approval's access for its
  // window only, never the property's stored codes.
  const entry = await entryAccessForGrant(grantId);
  if (entry === "ended") {
    res.status(403).json({ error: "This access grant has been revoked", reason: "revoked" });
    return;
  }
  if (entry) {
    await db.insert(jobPropertyAccessViewsTable).values({ id: generateId(), grantId, viewedByProviderId: providerId as string });
    res.json({ grantId, ...entry });
    return;
  }

  // Fetch and decrypt credentials — NO credential values logged
  const [credRow] = await db
    .select()
    .from(luchaPropertyCredentialsTable)
    .where(eq(luchaPropertyCredentialsTable.propertyId, grant.propertyId))
    .limit(1);

  const credentials = decryptCredentials(credRow ?? null);

  // Record view in audit log
  await db.insert(jobPropertyAccessViewsTable).values({
    id: generateId(),
    grantId: grantId as string,
    viewedByProviderId: providerId as string,
  });

  res.json({
    grantId,
    smartLockCode: credentials?.smartLockCode ?? null,
    keyboxCode: credentials?.keyboxCode ?? null,
    alarmCode: credentials?.alarmCode ?? null,
    sensitiveNotes: credentials?.sensitiveNotes ?? null,
  });
});

/**
 * POST /api/jobs/:jobId/chat/property-access/:grantId/revoke
 * Admin only. Revoke an active property access grant.
 */
router.post("/:jobId/chat/property-access/:grantId/revoke", async (req: Request, res: Response) => {
  const ctx = await authorizeConversation(req, res);
  if (!ctx) return;

  if (ctx.caller.role !== "admin") {
    res.status(403).json({ error: "Only admins can revoke property access grants" });
    return;
  }

  const grantId = req.params.grantId as string;

  const [grant] = await db
    .select({ id: jobPropertyAccessGrantsTable.id, revokedAt: jobPropertyAccessGrantsTable.revokedAt })
    .from(jobPropertyAccessGrantsTable)
    .where(
      and(
        eq(jobPropertyAccessGrantsTable.id, grantId),
        eq(jobPropertyAccessGrantsTable.conversationId, ctx.conversation.id),
      ),
    )
    .limit(1);

  if (!grant) {
    res.status(404).json({ error: "Grant not found" });
    return;
  }

  if (grant.revokedAt !== null) {
    res.status(409).json({ error: "Grant is already revoked" });
    return;
  }

  await db
    .update(jobPropertyAccessGrantsTable)
    .set({ revokedAt: new Date(), revokedByAdminId: ctx.caller.userId ?? "admin" })
    .where(eq(jobPropertyAccessGrantsTable.id, grantId as string));

  // Fan out SSE so the card refreshes for all open viewers
  fanOutSse(ctx.conversation.id, "property_access_revoked", { grantId });
  // A card from an organization's entry approval: the approval ends and its access is dropped.
  await endEntryApprovalForGrant(grantId as string, ctx.caller.userId ?? "admin");

  res.json({ ok: true });
});

export default router;
export { markConversationReadOnly, postSystemMessage } from "../lib/chatService";
