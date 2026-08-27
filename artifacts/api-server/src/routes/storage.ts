import { Readable } from 'stream';
import { RequestUploadUrlBody, RequestUploadUrlResponse } from '@workspace/api-zod';
import { Router, type IRouter, type Request, type Response } from 'express';
import { eq, and, sql } from 'drizzle-orm';
import {
  ObjectNotFoundError,
  ObjectStorageService,
} from '../lib/objectStorage';
import { requireAuth, verifyToken, type AuthenticatedRequest } from '../lib/auth';
import { db, requestMediaTable, requestProviderInvitesTable, providerResponsesTable, mediaUploadTokensTable, directAssignmentMediaTable, directAssignmentsTable, providerWorkPhotosTable, providerInvoiceTemplatesTable, jobMessageAttachmentsTable, jobMessagesTable, jobConversationParticipantsTable, jobConversationsTable, customerRequestsTable, orgAccountsTable } from '@workspace/db';
import { generateId } from '../lib/tokens';

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg', 'image/jpg', 'image/png',
  'image/webp', 'image/gif', 'image/heic', 'image/heif',
]);
const ALLOWED_VIDEO_TYPES = new Set([
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v',
]);
const ALLOWED_MEDIA_TYPES = new Set([...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES]);
const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB (raised for video support)

/**
 * POST /storage/uploads/request-url
 *
 * Public endpoint — issues a presigned GCS PUT URL for a single customer photo.
 * Enforces image-only MIME types and 10 MB limit on the declared metadata.
 * Each call inserts a server-side `media_upload_tokens` record so the request-
 * submission endpoint can verify that submitted paths were truly minted here.
 */
router.post('/storage/uploads/request-url', async (req: Request, res: Response) => {
  const parsed = RequestUploadUrlBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Missing or invalid required fields' });
    return;
  }

  const { name, size, contentType } = parsed.data;

  // Enforce positive finite size
  if (!Number.isFinite(size) || size <= 0) {
    res.status(400).json({ error: 'size must be a positive number.' });
    return;
  }

  // Enforce image/video uploads only
  const mimeBase = contentType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_MEDIA_TYPES.has(mimeBase)) {
    res.status(400).json({ error: 'Only image or video files are accepted (JPEG, PNG, WebP, GIF, HEIC, MP4, MOV, WebM)' });
    return;
  }

  // Enforce 10 MB per-file limit
  if (size > MAX_FILE_SIZE_BYTES) {
    res.status(400).json({ error: `File too large. Maximum size is ${MAX_FILE_SIZE_BYTES / 1024 / 1024} MB.` });
    return;
  }

  try {
    const uploadURL = await objectStorageService.getObjectEntityUploadURL();
    const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);

    // Record the token server-side; expires in 2 hours
    const tokenId = generateId();
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    await db.insert(mediaUploadTokensTable).values({
      id: tokenId,
      objectPath,
      contentType: mimeBase,
      sizeBytes: size,
      expiresAt,
    });

    res.json(
      RequestUploadUrlResponse.parse({
        uploadURL,
        objectPath,
        uploadTokenId: tokenId,
        metadata: { name, size, contentType },
      }),
    );
  } catch (error) {
    req.log.error({ err: error }, 'Error generating upload URL');
    res.status(500).json({ error: 'Failed to generate upload URL' });
  }
});

/**
 * GET /storage/public-objects/*
 *
 * Unconditionally public — serves assets from PUBLIC_OBJECT_SEARCH_PATHS.
 */
router.get('/storage/public-objects/*filePath', async (req: Request, res: Response) => {
  try {
    const raw = req.params.filePath;
    const filePath = Array.isArray(raw) ? raw.join('/') : raw;
    const file = await objectStorageService.searchPublicObject(filePath);
    if (!file) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    const response = await objectStorageService.downloadObject(file);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    req.log.error({ err: error }, 'Error serving public object');
    res.status(500).json({ error: 'Failed to serve public object' });
  }
});

/**
 * GET /storage/provider-work-photos/*
 *
 * Public (no auth) — serves provider portfolio/work photos.
 * Validates the path exists in providerWorkPhotosTable so this cannot be used
 * to expose arbitrary private objects.
 */
router.get('/storage/provider-work-photos/*path', async (req: Request, res: Response) => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join('/') : raw;
    const objectPath = `/objects/${wildcardPath}`;

    const [photoRow] = await db
      .select({ id: providerWorkPhotosTable.id })
      .from(providerWorkPhotosTable)
      .where(eq(providerWorkPhotosTable.url, objectPath))
      .limit(1);

    if (!photoRow) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
    const response = await objectStorageService.downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) { res.status(404).json({ error: 'Not found' }); return; }
    res.status(500).json({ error: 'Failed to serve photo' });
  }
});

/**
 * GET /storage/invoice-logo/*path
 *
 * Serves a provider's invoice logo image.
 * Validates the path is stored as `logo_url` in provider_invoice_templates for the
 * requesting provider (or allows admin access to any template logo).
 */
router.get('/storage/invoice-logo/*path', requireAuth(), async (req: Request, res: Response) => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join('/') : raw;
    const objectPath = `/objects/${wildcardPath}`;

    const authReq = req as AuthenticatedRequest;
    const { role, providerId } = authReq.auth;

    // Verify the path is a known invoice logo
    const logoRows = await db
      .select({ providerId: providerInvoiceTemplatesTable.providerId })
      .from(providerInvoiceTemplatesTable)
      .where(eq(providerInvoiceTemplatesTable.logoUrl, objectPath))
      .limit(1);

    if (logoRows.length === 0) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    // Providers can only fetch their own template logo; admins can fetch any
    if (role === 'provider') {
      if (!providerId || logoRows[0].providerId !== providerId) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    } else if (role !== 'admin' && role !== 'staff') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
    const response = await objectStorageService.downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) { res.status(404).json({ error: 'Not found' }); return; }
    res.status(500).json({ error: 'Failed to serve logo' });
  }
});

/**
 * GET /storage/objects/*
 *
 * Serves uploaded customer request photos with object-level authorization:
 * - Admin/staff: access any request photo
 * - Provider: access only photos from requests they have an active invite for
 * - Anyone else: 403
 */
router.get('/storage/objects/*path', requireAuth(), async (req: Request, res: Response) => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join('/') : raw;
    const objectPath = `/objects/${wildcardPath}`;

    // Object-level authorization: look up which request owns this path
    const [mediaRow] = await db
      .select({ requestId: requestMediaTable.requestId })
      .from(requestMediaTable)
      .where(eq(requestMediaTable.url, objectPath))
      .limit(1);

    const authReq = req as AuthenticatedRequest;
    const { role, providerId, orgId, sub } = authReq.auth;

    if (!mediaRow) {
      // Not a customer-request photo — check direct assignment media.
      const [directMediaRow] = await db
        .select({
          assignmentId: directAssignmentMediaTable.assignmentId,
        })
        .from(directAssignmentMediaTable)
        .where(eq(directAssignmentMediaTable.url, objectPath))
        .limit(1);

      if (!directMediaRow) {
        // Not linked to any known asset — deny.
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      // Authorize: admins/staff pass unconditionally; providers must be the
      // assigned provider; org users must be active and belong to the owning org.
      if (role === 'admin' || role === 'staff') {
        // allowed
      } else if (role === 'provider' && providerId) {
        const [assignment] = await db
          .select({ assignedProviderId: directAssignmentsTable.assignedProviderId })
          .from(directAssignmentsTable)
          .where(eq(directAssignmentsTable.id, directMediaRow.assignmentId))
          .limit(1);
        if (!assignment || assignment.assignedProviderId !== providerId) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }
      } else if (role === 'org_user' && orgId) {
        const [orgAccount] = await db
          .select({ id: orgAccountsTable.id })
          .from(orgAccountsTable)
          .where(and(
            eq(orgAccountsTable.id, sub),
            eq(orgAccountsTable.orgId, orgId),
            eq(orgAccountsTable.isActive, true),
          ))
          .limit(1);
        const [assignment] = await db
          .select({ clientOrgId: directAssignmentsTable.clientOrgId })
          .from(directAssignmentsTable)
          .where(eq(directAssignmentsTable.id, directMediaRow.assignmentId))
          .limit(1);
        if (!orgAccount || !assignment || assignment.clientOrgId !== orgId) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }
      } else {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      // Authorized — serve the object directly (skip request-media flow below).
      const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
      const response = await objectStorageService.downloadObject(objectFile);
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      if (response.body) {
        const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
        nodeStream.pipe(res);
      } else {
        res.end();
      }
      return;
    }

    if (role === 'admin' || role === 'staff') {
      // Admins and staff can view all request photos
    } else if (role === 'provider' && providerId) {
      // Provider must have a non-declined, non-expired active invite for this request
      const now = new Date();
      const [invite] = await db
        .select({
          id: requestProviderInvitesTable.id,
          status: requestProviderInvitesTable.status,
          expiresAt: requestProviderInvitesTable.expiresAt,
        })
        .from(requestProviderInvitesTable)
        .where(
          and(
            eq(requestProviderInvitesTable.requestId, mediaRow.requestId),
            eq(requestProviderInvitesTable.providerId, providerId),
          ),
        )
        .limit(1);

      // Deny if no invite, explicitly declined invite, or expired invite
      if (
        !invite ||
        invite.status === 'declined' ||
        invite.status === 'expired' ||
        (invite.expiresAt !== null && invite.expiresAt < now)
      ) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      // Deny if the provider's response was a decline (invites move to 'responded'
      // for all response types, so we must check the response record itself)
      if (invite.status === 'responded') {
        const [declineResponse] = await db
          .select({ id: providerResponsesTable.id })
          .from(providerResponsesTable)
          .where(
            and(
              eq(providerResponsesTable.requestId, mediaRow.requestId),
              eq(providerResponsesTable.providerId, providerId),
              eq(providerResponsesTable.responseType, 'decline'),
            ),
          )
          .limit(1);
        if (declineResponse) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }
      }
    } else {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
    const response = await objectStorageService.downloadObject(objectFile);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, 'Object not found');
      res.status(404).json({ error: 'Object not found' });
      return;
    }
    req.log.error({ err: error }, 'Error serving object');
    res.status(500).json({ error: 'Failed to serve object' });
  }
});

// ── Helper: stream an object to the response ─────────────────────────────────
async function serveObject(objectPath: string, res: Response): Promise<void> {
  const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
  const response = await objectStorageService.downloadObject(objectFile);
  res.status(response.status);
  response.headers.forEach((value, key) => res.setHeader(key, value));
  if (response.body) {
    const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
    nodeStream.pipe(res);
  } else {
    res.end();
  }
}

/**
 * GET /storage/chat-objects/*path
 *
 * Serves chat message attachment images.
 * Auth: Bearer JWT (provider/admin) OR x-guest-token header / ?guestToken query param (customer).
 * Authorization: verified via jobMessageAttachmentsTable → jobMessagesTable → conversation participant check.
 */
router.get('/storage/chat-objects/*path', async (req: Request, res: Response) => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join('/') : raw;
    const objectPath = `/objects/${wildcardPath}`;

    // ── Resolve caller identity ──────────────────────────────────────────────
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const guestToken =
      (req.headers['x-guest-token'] as string | undefined) ??
      (req.query.guestToken as string | undefined);

    if (!bearerToken && !guestToken) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    // ── Look up the attachment ───────────────────────────────────────────────
    const [attachment] = await db
      .select({ messageId: jobMessageAttachmentsTable.messageId })
      .from(jobMessageAttachmentsTable)
      .where(eq(jobMessageAttachmentsTable.storageKey, objectPath))
      .limit(1);

    if (!attachment) {
      res.status(404).json({ error: 'Attachment not found' });
      return;
    }

    // ── Look up conversation ─────────────────────────────────────────────────
    const [msg] = await db
      .select({ conversationId: jobMessagesTable.conversationId })
      .from(jobMessagesTable)
      .where(eq(jobMessagesTable.id, attachment.messageId))
      .limit(1);

    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    const { conversationId } = msg;

    // ── Authorize ────────────────────────────────────────────────────────────
    if (bearerToken) {
      const payload = verifyToken(bearerToken);
      if (!payload) {
        res.status(401).json({ error: 'Invalid token' });
        return;
      }

      const { role, providerId } = payload as { role: string; providerId?: string; sub?: string };

      if (role === 'admin' || role === 'staff') {
        // Admin/staff: must have an explicit participant row (same policy as authorizeConversation
        // in chat.ts — there is NO automatic bypass for admins).
        const userId = (payload as { sub?: string }).sub;
        if (!userId) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }
        const [adminParticipant] = await db
          .select({ id: jobConversationParticipantsTable.id })
          .from(jobConversationParticipantsTable)
          .where(
            and(
              eq(jobConversationParticipantsTable.conversationId, conversationId),
              sql`${jobConversationParticipantsTable.participantType} IN ('admin', 'org_user')`,
              eq(jobConversationParticipantsTable.userId, userId),
              sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
            ),
          )
          .limit(1);
        if (!adminParticipant) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }
      } else if (role === 'provider' && providerId) {
        // Provider: must be a participant in this conversation
        const [participant] = await db
          .select({ id: jobConversationParticipantsTable.id })
          .from(jobConversationParticipantsTable)
          .where(
            and(
              eq(jobConversationParticipantsTable.conversationId, conversationId),
              eq(jobConversationParticipantsTable.participantType, 'provider'),
              eq(jobConversationParticipantsTable.userId, providerId),
              sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
            ),
          )
          .limit(1);
        if (!participant) {
          res.status(403).json({ error: 'Forbidden' });
          return;
        }
      } else {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    } else if (guestToken) {
      // Guest customer: verify the statusToken belongs to the conversation's request
      const [conversation] = await db
        .select({ requestId: jobConversationsTable.requestId })
        .from(jobConversationsTable)
        .where(eq(jobConversationsTable.id, conversationId))
        .limit(1);

      if (!conversation?.requestId) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }

      const [request] = await db
        .select({ id: customerRequestsTable.id })
        .from(customerRequestsTable)
        .where(
          and(
            eq(customerRequestsTable.id, conversation.requestId),
            eq(customerRequestsTable.statusToken, guestToken),
          ),
        )
        .limit(1);

      if (!request) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }

    // ── Serve the object ─────────────────────────────────────────────────────
    await serveObject(objectPath, res);
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(404).json({ error: 'Attachment not found' });
      return;
    }
    res.status(500).json({ error: 'Failed to serve chat attachment' });
  }
});

export default router;
