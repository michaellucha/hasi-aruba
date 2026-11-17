import React, { useEffect, useRef, useState, useCallback } from 'react';
import { differenceInMinutes, isSameDay } from 'date-fns';
import { MessageSquare, Loader2, ChevronDown } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@/contexts/i18n-context';
import {
  useJobMessages,
  useSendMessage,
  useEditMessage,
  useRemoveMessage,
  useReportMessage,
  useMarkMessageRead,
  useOtherReadState,
  type ReadCursor,
  useChatStream,
  requestAttachmentUploadUrl,
  useConversationAction,
} from '@/lib/chat-hooks';
import { MessageBubble } from './MessageBubble';
import { SystemMessage } from './SystemMessage';
import { DateSeparator } from './DateSeparator';
import { NewMessagesDivider } from './NewMessagesDivider';
import { MessageComposer } from './MessageComposer';
import { ReportMessageModal } from './ReportMessageModal';
import { SharePropertyAccessModal } from './SharePropertyAccessModal';
import type { Conversation, ChatMessage, MessagesPage } from './types';
import type { ChatAction } from './ChatActionMenu';

type LuchaProperty = { id: string; name: string; address: string; mapLink: string | null };

interface ChatViewProps {
  /** Conversation UUID from discovery — used for all API calls */
  conversationId: string;
  /** Conversation metadata for display (built by parent from local context) */
  conversation: Conversation;
  /** Determines sent (self) vs received (other) bubble direction */
  currentSenderType: 'customer' | 'provider' | 'admin';
  /** Customer status token — used for guest SSE auth (?guestToken=) */
  guestToken?: string;
  /** Provider / admin auth headers — used for fetch-based SSE and API calls */
  authHeaders?: Record<string, string>;
  /**
   * 'marketplace' | 'direct' — controls which action-menu items are available.
   * Status changes from chat are only supported for marketplace conversations.
   * Defaults to 'marketplace' when omitted.
   */
  conversationType?: 'marketplace' | 'direct';
  /** Lucha property linked to this Direct assignment — enables "Share Access Details" for admins */
  luchaProperty?: LuchaProperty | null;
  /** Map link on the assignment itself — enables "Share Location" even without a linked Lucha property */
  assignmentMapLink?: string | null;
}

export function ChatView({
  conversationId,
  conversation,
  currentSenderType,
  guestToken,
  authHeaders,
  conversationType = 'marketplace',
  luchaProperty,
  assignmentMapLink,
}: ChatViewProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  // ── Internal note state (admin only) ────────────────────────────────────────
  const [isInternalNote, setIsInternalNote] = useState(false);

  // ── Share Property Access modal (admin only) ─────────────────────────────────
  const [sharePropertyAccessOpen, setSharePropertyAccessOpen] = useState(false);

  // ── Revoked property access grant IDs ────────────────────────────────────────
  // Populated by SSE `property_access_revoked` events so open cards immediately
  // clear credentials without requiring a page reload.
  const [revokedGrantIds, setRevokedGrantIds] = useState<Set<string>>(new Set());

  // ── Action error (shown in chat area for failed actions) ─────────────────────
  const [actionError, setActionError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const prevScrollHeightRef = useRef<number>(0);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [newCount, setNewCount] = useState(0);
  const firstUnreadId = useRef<string | null>(null);
  const hasInitialScrolled = useRef(false);

  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [reportMessageId, setReportMessageId] = useState<string | null>(null);

  // ── Effective auth headers ───────────────────────────────────────────────
  // Providers pass a Bearer JWT via authHeaders; customers pass a guestToken.
  // All REST hooks receive the same merged object so both auth paths work.
  const effectiveHeaders: Record<string, string> | undefined =
    authHeaders ?? (guestToken ? { 'x-guest-token': guestToken } : undefined);

  // ── Data ────────────────────────────────────────────────────────────────────
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
  } = useJobMessages(conversationId, effectiveHeaders);

  const sendMessage = useSendMessage(conversationId, effectiveHeaders);
  const conversationAction = useConversationAction(conversationId, effectiveHeaders);
  const editMessage = useEditMessage(conversationId, effectiveHeaders);
  const removeMessage = useRemoveMessage(conversationId, effectiveHeaders);
  const reportMessage = useReportMessage(conversationId, effectiveHeaders);
  const markRead = useMarkMessageRead(conversationId, effectiveHeaders);

  // ── Other participant read state (drives read-receipt checkmarks) ────────────
  // Tracks per-participant read cursors keyed by participantId.  Using
  // individual participant identity (not just role) prevents one admin's
  // read from creating false "seen" indicators on another admin's messages,
  // and avoids the org_user vs "admin" display-type mismatch in Direct convs.
  const { data: otherReadStateData } = useOtherReadState(conversationId, effectiveHeaders);
  // Map<participantId, lastReadMessageId>
  const [otherReadCursors, setOtherReadCursors] = useState<Map<string, string>>(() => new Map());
  // Set of counterpart participant IDs returned by the API — used as the
  // authoritative allow-list for SSE receipt events (avoids type-string comparisons).
  const counterpartParticipantIds = React.useRef<Set<string>>(new Set());

  // Seed from initial fetch; keep local state so SSE updates propagate instantly.
  useEffect(() => {
    if (!otherReadStateData || otherReadStateData.length === 0) return;
    // Record which participant IDs are legitimate counterparts
    const ids = new Set<string>();
    setOtherReadCursors((prev) => {
      const next = new Map(prev);
      for (const cursor of otherReadStateData as ReadCursor[]) {
        ids.add(cursor.participantId);
        if (cursor.lastReadMessageId) {
          next.set(cursor.participantId, cursor.lastReadMessageId);
        }
      }
      counterpartParticipantIds.current = ids;
      return next;
    });
  }, [otherReadStateData]);

  // Flatten pages — pages[0] = latest, reverse so oldest page first for display
  const allMessages: ChatMessage[] = React.useMemo(() => {
    if (!data) return [];
    return [...data.pages].reverse().flatMap((p) => p.messages);
  }, [data]);

  // ── SSE — append / update / remove messages from stream ───────────────────
  const handleSSEEvent = useCallback(
    (eventType: string, payload: unknown) => {
      // Read receipt — update the specific participant's cursor when they read
      if (eventType === 'read_receipt') {
        const rr = payload as {
          participantId: string;
          participantType: string;
          lastReadMessageId: string;
        };
        // Use the API-returned counterpart participant ID set as the allow-list.
        // Avoids type-string mismatches (e.g. org_user vs "admin" in Direct convs)
        // and prevents own markRead broadcasts from creating false receipts.
        if (counterpartParticipantIds.current.has(rr.participantId)) {
          setOtherReadCursors((prev) => {
            const next = new Map(prev);
            next.set(rr.participantId, rr.lastReadMessageId);
            return next;
          });
        }
        return;
      }

      // Property access grant revoked (admin manual revoke or system reassignment revoke)
      if (eventType === 'property_access_revoked') {
        const { grantId } = payload as { grantId: string };
        if (grantId) {
          setRevokedGrantIds((prev) => {
            const next = new Set(prev);
            next.add(grantId);
            return next;
          });
        }
        return;
      }

      const update = payload as ChatMessage & { id?: string; conversationId?: string };

      queryClient.setQueryData(['messages', conversationId], (old: { pages: MessagesPage[]; pageParams: unknown[] } | undefined) => {
        if (!old) return old;
        const pages = [...old.pages];

        if (eventType === 'message') {
          // Append new message to the last (latest) page
          const lastIdx = pages.length - 1;
          const lastPage = { ...pages[lastIdx] };
          const exists = lastPage.messages.some((m) => m.id === update.id);
          if (!exists) {
            lastPage.messages = [...lastPage.messages, update];
            pages[lastIdx] = lastPage;
            if (!isAtBottom) setNewCount((c) => c + 1);
          }
        } else if (eventType === 'message_edited') {
          // Update body/edited fields on the matching message
          for (let i = 0; i < pages.length; i++) {
            const idx = pages[i].messages.findIndex((m) => m.id === update.id);
            if (idx !== -1) {
              const msgs = [...pages[i].messages];
              msgs[idx] = { ...msgs[idx], ...update };
              pages[i] = { ...pages[i], messages: msgs };
              break;
            }
          }
        } else if (eventType === 'message_removed') {
          // Mark the message as removed
          for (let i = 0; i < pages.length; i++) {
            const idx = pages[i].messages.findIndex((m) => m.id === update.id);
            if (idx !== -1) {
              const msgs = [...pages[i].messages];
              msgs[idx] = { ...msgs[idx], removed: true, body: null };
              pages[i] = { ...pages[i], messages: msgs };
              break;
            }
          }
        }

        return { ...old, pages };
      });
    },
    [conversationId, queryClient, isAtBottom],
  );

  useChatStream(conversationId, handleSSEEvent, guestToken, authHeaders);

  // ── Scroll tracking ─────────────────────────────────────────────────────────
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distFromBottom < 60;
    setIsAtBottom(atBottom);

    if (atBottom) {
      setNewCount(0);
      firstUnreadId.current = null;
      // Mark last message read when scrolling to bottom
      if (allMessages.length > 0) {
        const lastMsg = allMessages[allMessages.length - 1];
        if (!lastMsg.isOptimistic) {
          markRead.mutate(lastMsg.id);
        }
      }
    }

    // Load older messages when scrolled to the top
    if (el.scrollTop < 80 && hasNextPage && !isFetchingNextPage) {
      prevScrollHeightRef.current = el.scrollHeight;
      fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, allMessages, markRead]);

  // Maintain scroll position when older messages are prepended
  useEffect(() => {
    if (isFetchingNextPage || !prevScrollHeightRef.current || !scrollRef.current) return;
    const el = scrollRef.current;
    const delta = el.scrollHeight - prevScrollHeightRef.current;
    if (delta > 0) {
      el.scrollTop += delta;
      prevScrollHeightRef.current = 0;
    }
  }, [data?.pages.length, isFetchingNextPage]);

  // Initial scroll to bottom + mark read
  useEffect(() => {
    if (!hasInitialScrolled.current && allMessages.length > 0 && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      hasInitialScrolled.current = true;
      // Initial page was loaded with ?markRead=true (handled by useJobMessages)
    }
  }, [allMessages.length]);

  // Auto-scroll on new messages if already at bottom
  useEffect(() => {
    if (isAtBottom && scrollRef.current && hasInitialScrolled.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [allMessages.length, isAtBottom]);

  const scrollToBottom = useCallback(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    setNewCount(0);
    firstUnreadId.current = null;
    if (allMessages.length > 0) {
      const last = allMessages[allMessages.length - 1];
      if (!last.isOptimistic) markRead.mutate(last.id);
    }
  }, [allMessages, markRead]);

  // ── Send / Edit / Remove / Report ──────────────────────────────────────────
  const handleSend = useCallback(
    async (body: string, uploadTokenId?: string, messageType?: string, durationSeconds?: number) => {
      const clientMessageId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      await sendMessage.mutateAsync({
        body,
        clientMessageId,
        uploadTokenIds: uploadTokenId ? [uploadTokenId] : undefined,
        messageType,
        durationSeconds,
      });
      // Reset internal note mode after sending a note
      if (messageType === 'internal_note') setIsInternalNote(false);
      setTimeout(scrollToBottom, 50);
    },
    [sendMessage, scrollToBottom],
  );

  // ── Chat action menu handler ─────────────────────────────────────────────────
  const handleChatAction = useCallback(
    async (action: ChatAction) => {
      if (action.type === 'toggle_internal_note') {
        setIsInternalNote((v) => !v);
        setActionError(null);
        return;
      }
      if (action.type === 'change_status') {
        setActionError(null);
        try {
          await conversationAction.mutateAsync({ type: 'status', status: action.status });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          setActionError(`Could not update status: ${msg}`);
          setTimeout(() => setActionError(null), 6000);
        }
        return;
      }
      if (action.type === 'labor_update') {
        setActionError(null);
        try {
          await conversationAction.mutateAsync({ type: 'labor_update', amount: action.amount });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          setActionError(`Could not update estimate: ${msg}`);
          setTimeout(() => setActionError(null), 6000);
        }
        return;
      }
      if (action.type === 'schedule') {
        setActionError(null);
        try {
          await conversationAction.mutateAsync({ type: 'schedule', datetime: action.datetime, notes: action.notes });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          setActionError(`Could not schedule appointment: ${msg}`);
          setTimeout(() => setActionError(null), 6000);
        }
        return;
      }
      if (action.type === 'approval_request' || action.type === 'approve' || action.type === 'reject') {
        setActionError(null);
        const approvalAction = action.type === 'approval_request' ? 'request'
          : action.type === 'approve' ? 'approve' : 'reject';
        try {
          await conversationAction.mutateAsync({ type: 'approval', action: approvalAction });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          setActionError(`Could not perform approval action: ${msg}`);
          setTimeout(() => setActionError(null), 6000);
        }
        return;
      }
      if (action.type === 'share_property_access') {
        setSharePropertyAccessOpen(true);
        return;
      }
      if (action.type === 'share_location') {
        setActionError(null);
        try {
          await handleSend(action.url, undefined, 'map_link');
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          setActionError(`Could not share location: ${msg}`);
          setTimeout(() => setActionError(null), 6000);
        }
        return;
      }
    },
    [conversationAction, handleSend],
  );

  const handleEditSave = useCallback(
    async (body: string) => {
      if (!editingMessage) return;
      await editMessage.mutateAsync({ messageId: editingMessage.id, body });
      setEditingMessage(null);
    },
    [editingMessage, editMessage],
  );

  const handleRemove = useCallback(
    async (messageId: string) => {
      await removeMessage.mutateAsync(messageId);
    },
    [removeMessage],
  );

  const handleReport = useCallback(
    async (reason: string, explanation?: string) => {
      if (!reportMessageId) return;
      await reportMessage.mutateAsync({ messageId: reportMessageId, reason, explanation });
      setReportMessageId(null);
    },
    [reportMessageId, reportMessage],
  );

  // ── Build render list ───────────────────────────────────────────────────────
  type RenderItem =
    | {
        type: 'message';
        msg: ChatMessage;
        isSelf: boolean;
        canEdit: boolean;
        isRead: boolean;
        isFirstInRun: boolean;
        avatarUrl: string | null;
        senderName: string;
      }
    | { type: 'date'; date: Date }
    | { type: 'system'; content: string }
    | { type: 'newDivider' };

  const renderItems: RenderItem[] = React.useMemo(() => {
    // Build a lookup of messageId → array-index for the current page window.
    const msgIdToIdx = new Map<string, number>();
    for (let i = 0; i < allMessages.length; i++) {
      msgIdToIdx.set(allMessages[i].id, i);
    }

    // Compute the maximum read-cursor index across all tracked counterpart
    // participants.  Each participant's cursor is represented by the index of
    // their lastReadMessageId in allMessages.  If a cursor message is not in
    // the current window, we cannot place it — be conservative and skip it
    // (avoids false-read indicators when the cursor is outside this page).
    let effectiveReadIdx = -1;
    for (const msgId of otherReadCursors.values()) {
      const idx = msgIdToIdx.get(msgId);
      if (idx !== undefined && idx > effectiveReadIdx) {
        effectiveReadIdx = idx;
      }
    }

    const items: RenderItem[] = [];
    let lastDate: Date | null = null;
    // Track the last non-system senderType to detect run boundaries
    let lastSenderType: string | null = null;

    for (let i = 0; i < allMessages.length; i++) {
      const msg = allMessages[i];
      const msgDate = new Date(msg.createdAt);

      // Date separator — also resets run tracking
      if (!lastDate || !isSameDay(lastDate, msgDate)) {
        items.push({ type: 'date', date: msgDate });
        lastDate = msgDate;
        lastSenderType = null; // new day = new run
      }

      // System messages — don't affect run tracking
      if (msg.messageType === 'system' || msg.senderType === 'system') {
        items.push({ type: 'system', content: msg.body ?? '' });
        lastSenderType = null; // break run after system msg
        continue;
      }

      // Unread divider above first unread message from the other party
      if (
        msg.senderType !== currentSenderType &&
        conversation.lastReadAt &&
        new Date(msg.createdAt) > new Date(conversation.lastReadAt) &&
        firstUnreadId.current === null
      ) {
        firstUnreadId.current = msg.id;
        items.push({ type: 'newDivider' });
        lastSenderType = null; // break run at divider
      }

      const isSelf = msg.senderType === currentSenderType;
      const canEdit =
        isSelf && !msg.removed && differenceInMinutes(new Date(), new Date(msg.createdAt)) < 5;
      const isRead = isSelf && !msg.isOptimistic && i <= effectiveReadIdx;
      // First in run: sender changed from previous non-system message
      const isFirstInRun = msg.senderType !== lastSenderType;
      lastSenderType = msg.senderType;

      // Resolve incoming avatar + sender name for display
      let avatarUrl: string | null = null;
      let senderName = '';
      if (!isSelf) {
        if (msg.senderType === 'provider') {
          avatarUrl = conversation.providerLogoUrl ?? null;
          senderName = conversation.otherParticipant.name;
        } else if (msg.senderType === 'admin' || msg.senderType === 'staff') {
          avatarUrl = null;
          senderName = 'Hasi Admin';
        } else if (msg.senderType === 'customer') {
          avatarUrl = null;
          senderName = conversation.otherParticipant.name;
        }
        // Lucha staff or Lucha's AI writing through the organization API: "Colin · Lucha".
        if (msg.senderLabel) senderName = msg.senderLabel;
      }

      items.push({ type: 'message', msg, isSelf, canEdit, isRead, isFirstInRun, avatarUrl, senderName });
    }

    return items;
  }, [allMessages, currentSenderType, conversation.lastReadAt, conversation.otherParticipant.name, conversation.providerLogoUrl, otherReadCursors]);

  // ── Render ───────────────────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span className="text-sm">{t('common.loading')}</span>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col" style={{ height: '100%' }}>
      {/* Scrollable message area */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overscroll-contain bg-[#e5ddd5]"
      >
        {/* Inner wrapper: min-h-full + flex-col justify-end so messages anchor to
            the bottom and the warm background always fills the full scroll area */}
        <div className="min-h-full flex flex-col justify-end py-2">

        {/* Load older messages spinner */}
        {isFetchingNextPage && (
          <div className="flex justify-center py-3">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        )}

        {/* Empty state */}
        {renderItems.length === 0 && (
          <div className="flex flex-col items-center justify-center h-64 gap-3 text-muted-foreground/70 px-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/10">
              <MessageSquare className="h-6 w-6 text-neutral-500/50" />
            </div>
            <p className="font-medium text-sm text-neutral-600">{t('chat.emptyState')}</p>
            <p className="text-xs text-neutral-500">{t('chat.emptyStateHint')}</p>
          </div>
        )}

        {/* Message list */}
        {renderItems.map((item, i) => {
          if (item.type === 'date') {
            return <DateSeparator key={`date-${i}`} date={item.date} />;
          }
          if (item.type === 'system') {
            return <SystemMessage key={`sys-${i}`} content={item.content} />;
          }
          if (item.type === 'newDivider') {
            return <NewMessagesDivider key="newDivider" />;
          }
          const { msg, isSelf, canEdit, isRead, isFirstInRun, avatarUrl, senderName } = item;
          return (
            <MessageBubble
              key={msg.id}
              message={msg}
              isSelf={isSelf}
              canEdit={canEdit}
              onEdit={setEditingMessage}
              onRemove={handleRemove}
              onReport={(id) => setReportMessageId(id)}
              onRetry={(m) => handleSend(m.body ?? '', undefined)}
              guestToken={guestToken}
              authHeaders={authHeaders}
              isRead={isRead}
              isFirstInRun={isFirstInRun}
              avatarUrl={avatarUrl}
              senderName={senderName}
              revokedGrantIds={revokedGrantIds}
            />
          );
        })}

        </div>{/* end min-h-full inner wrapper */}
      </div>

      {/* "New messages ↓" floating button */}
      {!isAtBottom && newCount > 0 && (
        <button
          onClick={scrollToBottom}
          className="absolute bottom-36 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-secondary text-secondary-foreground text-xs font-semibold shadow-lg hover:bg-secondary/90 transition-colors"
        >
          <ChevronDown className="h-3.5 w-3.5" />
          {t('chat.scrollToNew')}
        </button>
      )}

      {/* Action error toast */}
      {actionError && (
        <div className="absolute bottom-36 left-4 right-4 z-30 flex items-center gap-2 rounded-xl bg-destructive/10 border border-destructive/20 px-3.5 py-2.5 text-xs text-destructive shadow-sm">
          <span className="flex-1">{actionError}</span>
          <button onClick={() => setActionError(null)} className="shrink-0 opacity-60 hover:opacity-100">✕</button>
        </div>
      )}

      {/* Composer */}
      <MessageComposer
        conversationId={conversationId}
        authHeaders={effectiveHeaders}
        onSend={editingMessage ? handleEditSave : handleSend}
        disabled={sendMessage.isPending}
        initialValue={editingMessage?.body ?? ''}
        editMode={!!editingMessage}
        onCancelEdit={() => setEditingMessage(null)}
        senderRole={currentSenderType === 'admin' ? 'admin' : currentSenderType === 'provider' ? 'provider' : 'customer'}
        jobStatus={conversation.jobStatus}
        onAction={currentSenderType !== 'customer' ? handleChatAction : undefined}
        isInternalNote={isInternalNote && currentSenderType === 'admin'}
        conversationType={conversationType}
        luchaProperty={luchaProperty}
        assignmentMapLink={assignmentMapLink}
      />

      {/* Report modal */}
      <ReportMessageModal
        open={!!reportMessageId}
        onClose={() => setReportMessageId(null)}
        onSubmit={handleReport}
        isPending={reportMessage.isPending}
      />

      {/* Share Property Access modal (admin only) */}
      {luchaProperty && (
        <SharePropertyAccessModal
          open={sharePropertyAccessOpen}
          onClose={() => setSharePropertyAccessOpen(false)}
          property={luchaProperty}
          conversationId={conversationId}
          authHeaders={effectiveHeaders}
          onShared={() => {
            setSharePropertyAccessOpen(false);
            setTimeout(scrollToBottom, 200);
          }}
        />
      )}
    </div>
  );
}
