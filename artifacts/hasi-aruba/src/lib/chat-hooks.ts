/**
 * Chat API hooks — aligned with api-server/src/routes/chat.ts
 *
 * Discovery routes:
 *   GET /api/jobs/by-request/:requestId/conversation   (marketplace, auth: JWT bearer or x-guest-token)
 *   GET /api/jobs/by-assignment/:assignmentId/conversation  (direct, auth: JWT bearer)
 *
 * Per-conversation routes (all use the conversationId UUID as :jobId):
 *   GET    /api/jobs/:conversationId/messages?before=&limit=&markRead=
 *   POST   /api/jobs/:conversationId/messages
 *   POST   /api/jobs/:conversationId/messages/:messageId/edit
 *   POST   /api/jobs/:conversationId/messages/:messageId/remove
 *   POST   /api/jobs/:conversationId/messages/:messageId/report
 *   POST   /api/jobs/:conversationId/messages/:messageId/read
 *   POST   /api/jobs/:conversationId/messages/attachments/upload-url
 *   GET    /api/jobs/:conversationId/messages/stream   (SSE)
 *
 * Authentication:
 *   JWT provider/admin: Authorization: Bearer <token>  (for regular calls; fetch-based SSE)
 *   Guest customer: x-guest-token: <statusToken>  (for regular calls);
 *                   ?guestToken=<statusToken>  (for native EventSource SSE)
 */
import { useQuery, useMutation, useQueryClient, useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useRef, useCallback } from 'react';
import type { DiscoveryResult, ChatMessage, MessagesPage } from '@/components/chat/types';

// ── HTTP helper ───────────────────────────────────────────────────────────────

async function apiFetch<T>(
  url: string,
  opts?: RequestInit,
  extraHeaders?: Record<string, string>,
): Promise<T | null> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(extraHeaders ?? {}),
  };
  const res = await fetch(url, {
    ...opts,
    headers: { ...headers, ...((opts?.headers as Record<string, string>) ?? {}) },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

// ── Conversation discovery ────────────────────────────────────────────────────

/**
 * Discover the active conversation for a marketplace job by requestId.
 * For customers, pass x-guest-token in headers: { 'x-guest-token': statusToken }.
 * For providers/admins, pass bearer token: { Authorization: 'Bearer <token>' }.
 */
export function useMarketplaceConversation(
  requestId: string | undefined,
  headers?: Record<string, string>,
) {
  return useQuery<DiscoveryResult | null>({
    queryKey: ['conversation', 'by-request', requestId],
    queryFn: () =>
      apiFetch<DiscoveryResult>(`/api/jobs/by-request/${requestId}/conversation`, undefined, headers),
    enabled: !!requestId,
    staleTime: 30_000,
    retry: false,
  });
}

/**
 * Discover the active conversation for a Hasi Direct assignment by assignmentId.
 * Auth: JWT bearer only (no guest access).
 */
export function useAssignmentConversation(
  assignmentId: string | undefined,
  headers?: Record<string, string>,
) {
  return useQuery<DiscoveryResult | null>({
    queryKey: ['conversation', 'by-assignment', assignmentId],
    queryFn: () =>
      apiFetch<DiscoveryResult>(
        `/api/jobs/by-assignment/${assignmentId}/conversation`,
        undefined,
        headers,
      ),
    enabled: !!assignmentId,
    staleTime: 30_000,
    retry: false,
  });
}

// ── Messages (infinite paginated) ────────────────────────────────────────────

/**
 * Load messages for a conversation.
 * Pages load oldest-to-newest within each page; reverse pages for oldest-first display.
 * Initial load includes ?markRead=true to auto-mark the latest page as read.
 */
export function useJobMessages(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  return useInfiniteQuery<MessagesPage>({
    queryKey: ['messages', conversationId],
    queryFn: async ({ pageParam }) => {
      if (!conversationId) return { messages: [], hasMore: false, oldestCursor: null };
      const url = pageParam
        ? `/api/jobs/${conversationId}/messages?before=${pageParam}&limit=40`
        : `/api/jobs/${conversationId}/messages?limit=40&markRead=true`;
      const result = await apiFetch<MessagesPage>(url, undefined, headers);
      return result ?? { messages: [], hasMore: false, oldestCursor: null };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.oldestCursor ? lastPage.oldestCursor : undefined,
    enabled: !!conversationId,
    staleTime: 0,
    retry: false,
  });
}

// ── Send message ──────────────────────────────────────────────────────────────

export function useSendMessage(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      body: string;
      clientMessageId?: string;
      uploadTokenIds?: string[];
      messageType?: string;
      /** Duration in seconds — provided for voice messages */
      durationSeconds?: number;
    }) => {
      if (!conversationId) throw new Error('No conversation');
      return apiFetch<ChatMessage>(
        `/api/jobs/${conversationId}/messages`,
        { method: 'POST', body: JSON.stringify(payload) },
        headers,
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messages', conversationId] });
    },
  });
}

// ── Conversation mute ─────────────────────────────────────────────────────────

export interface MuteStatus {
  muted: boolean;
  mutedUntil: string | null;
}

export function useMuteStatus(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  return useQuery<MuteStatus | null>({
    queryKey: ['mute-status', conversationId],
    queryFn: () => {
      if (!conversationId) throw new Error('No conversation');
      return apiFetch<MuteStatus>(`/api/jobs/${conversationId}/mute-status`, {}, headers);
    },
    enabled: !!conversationId && !!headers, // only fetch when authenticated (not customer guest)
    staleTime: 30_000,
  });
}

export function useSetMute(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (duration: '1h' | '8h' | 'indefinite' | null): Promise<MuteStatus> => {
      if (!conversationId) throw new Error('No conversation');
      const result = await apiFetch<MuteStatus>(
        `/api/jobs/${conversationId}/mute`,
        { method: 'POST', body: JSON.stringify(duration ? { duration } : {}) },
        headers,
      );
      if (!result) throw new Error('Mute update failed');
      return result;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['mute-status', conversationId], data);
    },
  });
}

export type ConversationActionPayload =
  | { type: 'status'; status: string }
  | { type: 'labor_update'; amount: number }
  | { type: 'schedule'; datetime: string; notes?: string }
  | { type: 'approval'; action: 'request' | 'approve' | 'reject' };
export function useConversationAction(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  return useMutation({
    mutationFn: async (payload: ConversationActionPayload) => {
      if (!conversationId) throw new Error('No conversation');
      if (payload.type === 'status') {
        return apiFetch<{ ok: boolean; status: string }>(
          `/api/jobs/${conversationId}/actions/status`,
          { method: 'POST', body: JSON.stringify({ status: payload.status }) },
          headers,
        );
      }
      if (payload.type === 'labor_update') {
        return apiFetch<{ ok: boolean; amount: number }>(
          `/api/jobs/${conversationId}/actions/labor_update`,
          { method: 'POST', body: JSON.stringify({ amount: payload.amount }) },
          headers,
        );
      }
      if (payload.type === 'schedule') {
        return apiFetch<{ ok: boolean; appointmentAt: string }>(
          `/api/jobs/${conversationId}/actions/schedule`,
          { method: 'POST', body: JSON.stringify({ datetime: payload.datetime, notes: payload.notes }) },
          headers,
        );
      }
      if (payload.type === 'approval') {
        return apiFetch<{ ok: boolean; action: string; newStatus: string }>(
          `/api/jobs/${conversationId}/actions/approval`,
          { method: 'POST', body: JSON.stringify({ action: payload.action }) },
          headers,
        );
      }
      throw new Error(`Unknown action type: ${(payload as { type: string }).type}`);
    },
  });
}

// ── Edit message ──────────────────────────────────────────────────────────────

export function useEditMessage(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ messageId, body }: { messageId: string; body: string }) => {
      if (!conversationId) throw new Error('No conversation');
      return apiFetch<ChatMessage>(
        `/api/jobs/${conversationId}/messages/${messageId}/edit`,
        { method: 'POST', body: JSON.stringify({ body }) },
        headers,
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messages', conversationId] });
    },
  });
}

// ── Remove message ────────────────────────────────────────────────────────────

export function useRemoveMessage(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (messageId: string) => {
      if (!conversationId) throw new Error('No conversation');
      return apiFetch<{ ok: boolean }>(
        `/api/jobs/${conversationId}/messages/${messageId}/remove`,
        { method: 'POST', body: '{}' },
        headers,
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messages', conversationId] });
    },
  });
}

// ── Report message ────────────────────────────────────────────────────────────

export function useReportMessage(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  return useMutation({
    mutationFn: async ({
      messageId,
      reason,
      explanation,
    }: {
      messageId: string;
      reason: string;
      explanation?: string;
    }) => {
      if (!conversationId) throw new Error('No conversation');
      return apiFetch<{ ok: boolean }>(
        `/api/jobs/${conversationId}/messages/${messageId}/report`,
        { method: 'POST', body: JSON.stringify({ reason, explanation }) },
        headers,
      );
    },
  });
}

// ── Other participant read state ──────────────────────────────────────────────

export interface ReadCursor {
  participantId: string;
  participantType: string;
  lastReadMessageId: string | null;
}

interface OtherReadStateResponse {
  cursors: ReadCursor[];
}

/**
 * Fetch per-participant read cursors from counterpart participants.
 * Returns one entry per counterpart participant so the caller can track
 * read state at the individual-participant level (avoids cross-role false
 * receipts in multi-admin conversations).
 */
export function useOtherReadState(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  return useQuery<ReadCursor[]>({
    queryKey: ['otherReadState', conversationId],
    queryFn: async () => {
      if (!conversationId) return [];
      const res = await apiFetch<OtherReadStateResponse>(
        `/api/jobs/${conversationId}/read-state`,
        undefined,
        headers,
      );
      return res?.cursors ?? [];
    },
    enabled: !!conversationId,
    staleTime: 60_000,
    retry: false,
  });
}

// ── Mark message read ─────────────────────────────────────────────────────────

/**
 * Mark a specific message (and all before it) as read.
 * Called with the ID of the last visible message.
 */
export function useMarkMessageRead(
  conversationId: string | null,
  headers?: Record<string, string>,
) {
  return useMutation({
    mutationFn: async (messageId: string) => {
      if (!conversationId || !messageId) return;
      return apiFetch<{ ok: boolean }>(
        `/api/jobs/${conversationId}/messages/${messageId}/read`,
        { method: 'POST', body: '{}' },
        headers,
      );
    },
  });
}

// ── Attachment upload ─────────────────────────────────────────────────────────

export interface UploadResult {
  uploadURL: string;
  objectPath: string;
  uploadTokenId: string;
}

/**
 * Request a presigned upload URL for a chat photo attachment.
 * Returns { uploadURL, objectPath, uploadTokenId }.
 * The uploadTokenId must then be passed in uploadTokenIds when sending the message.
 */
export async function requestAttachmentUploadUrl(
  conversationId: string,
  file: File,
  headers?: Record<string, string>,
): Promise<UploadResult | null> {
  return apiFetch<UploadResult>(
    `/api/jobs/${conversationId}/messages/attachments/upload-url`,
    {
      method: 'POST',
      body: JSON.stringify({
        contentType: file.type,
        size: file.size,
        name: file.name,
      }),
    },
    headers,
  );
}

// ── SSE stream ────────────────────────────────────────────────────────────────

type SSEEventHandler = (eventType: string, data: unknown) => void;

/**
 * Real-time SSE subscription for a conversation.
 *
 * For customers: uses native EventSource with ?guestToken=<statusToken>.
 * For providers/admins: uses fetch-based SSE with Authorization header.
 *
 * Reconnects automatically on disconnect (5 s delay).
 */
export function useChatStream(
  conversationId: string | null,
  onEvent: SSEEventHandler,
  guestToken?: string,
  authHeaders?: Record<string, string>,
) {
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;

  const authToken = authHeaders?.Authorization;

  useEffect(() => {
    if (!conversationId) return;

    // Customer path: native EventSource with guestToken query param
    if (guestToken && !authToken) {
      const url = `/api/jobs/${conversationId}/messages/stream?guestToken=${encodeURIComponent(guestToken)}`;
      let es: EventSource | null = null;
      let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
      let cancelled = false;

      const connect = () => {
        if (cancelled) return;
        es = new EventSource(url);

        const handleEvent =
          (type: string) =>
          (e: MessageEvent) => {
            if (cancelled) return;
            try {
              callbackRef.current(type, JSON.parse(e.data));
            } catch {
              /* ignore malformed events */
            }
          };

        es.addEventListener('message', handleEvent('message'));
        es.addEventListener('message_edited', handleEvent('message_edited'));
        es.addEventListener('message_removed', handleEvent('message_removed'));
        es.addEventListener('read_receipt', handleEvent('read_receipt'));
        es.addEventListener('property_access_revoked', handleEvent('property_access_revoked'));

        es.onerror = () => {
          es?.close();
          es = null;
          if (!cancelled) {
            reconnectTimer = setTimeout(connect, 5_000);
          }
        };
      };

      connect();

      return () => {
        cancelled = true;
        es?.close();
        if (reconnectTimer) clearTimeout(reconnectTimer);
      };
    }

    // Provider/admin path: fetch-based SSE with Authorization header
    if (authToken) {
      const url = `/api/jobs/${conversationId}/messages/stream`;
      const headers: Record<string, string> = { ...authHeaders };
      let cancelled = false;
      const controller = new AbortController();

      const connect = async () => {
        while (!cancelled) {
          try {
            const response = await fetch(url, {
              headers,
              signal: controller.signal,
            });

            if (!response.ok || !response.body) {
              await sleep(5_000);
              continue;
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let currentEventType = 'message';

            while (!cancelled) {
              const { done, value } = await reader.read();
              if (done) break;

              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';

              for (const line of lines) {
                if (line.startsWith('event: ')) {
                  currentEventType = line.slice(7).trim();
                } else if (line.startsWith('data: ')) {
                  const data = line.slice(6).trim();
                  if (data && !data.startsWith(':')) {
                    try {
                      callbackRef.current(currentEventType, JSON.parse(data));
                    } catch {
                      /* ignore */
                    }
                  }
                  currentEventType = 'message';
                }
              }
            }
          } catch {
            if (cancelled) break;
            await sleep(5_000);
          }
        }
      };

      connect();

      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    // No auth — no connection
    return undefined;
  }, [conversationId, guestToken, authToken]);
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
