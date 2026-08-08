import React, { useState, useRef, useCallback } from 'react';
import { Check, CheckCheck, Clock, AlertCircle, RotateCcw, Pencil, Trash2, Flag, MoreVertical, Lock } from 'lucide-react';
import { format } from 'date-fns';
import { useI18n } from '@/contexts/i18n-context';
import { PhotoAttachmentPreview } from './PhotoAttachmentPreview';
import type { ChatMessage } from './types';

interface MessageBubbleProps {
  message: ChatMessage;
  isSelf: boolean;
  onEdit?: (message: ChatMessage) => void;
  onRemove?: (messageId: string) => void;
  onReport?: (messageId: string) => void;
  onRetry?: (message: ChatMessage) => void;
  /** Whether edit is still within the 5-minute window */
  canEdit?: boolean;
  /** Guest token for customer attachment auth */
  guestToken?: string;
  /** Provider/admin auth headers for attachment auth */
  authHeaders?: Record<string, string>;
  /**
   * Whether the other participant has read this specific message.
   * Determined by the parent by comparing message position to otherLastReadMessageId.
   * Only used for self (sent) messages.
   */
  isRead?: boolean;
}

function StatusIcon({
  sendStatus,
  isRead,
}: {
  sendStatus?: ChatMessage['sendStatus'];
  isRead?: boolean;
}) {
  switch (sendStatus) {
    case 'sending':
      return <Clock className="h-3 w-3 text-muted-foreground/60" />;
    case 'failed':
      return <AlertCircle className="h-3 w-3 text-destructive" />;
    default:
      // Confirmed server message — show read receipt if the other party has seen it
      if (isRead) {
        return <CheckCheck className="h-3 w-3 text-teal-500" />;
      }
      return <Check className="h-3 w-3 text-muted-foreground/60" />;
  }
}

export function MessageBubble({
  message,
  isSelf,
  onEdit,
  onRemove,
  onReport,
  onRetry,
  canEdit = false,
  guestToken,
  authHeaders,
  isRead,
}: MessageBubbleProps) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const time = format(new Date(message.createdAt), 'h:mm a');

  // ── Long-press to open menu ─────────────────────────────────────────────
  const handlePointerDown = useCallback(() => {
    longPressTimer.current = setTimeout(() => setMenuOpen(true), 500);
  }, []);

  const handlePointerUp = useCallback(() => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
  }, []);

  const handlePointerCancel = useCallback(() => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
  }, []);

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setMenuOpen(true);
  }, []);

  // Close menu when clicking outside
  React.useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  // Removed placeholder
  if (message.removed) {
    return (
      <div className={`flex ${isSelf ? 'justify-end' : 'justify-start'} px-4 my-1`}>
        <span className="text-xs text-muted-foreground italic px-3 py-1.5 rounded-xl border bg-muted/40">
          {t('chat.messageRemoved')}
        </span>
      </div>
    );
  }

  const isInternalNote = message.messageType === 'internal_note';
  const hasMenu = (isSelf && (canEdit || onRemove)) || (!isSelf && onReport);

  return (
    <div className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'} px-4 my-1`}>
      {/* Internal note label */}
      {isInternalNote && (
        <div className={`flex items-center gap-1 mb-0.5 ${isSelf ? 'flex-row-reverse' : 'flex-row'}`}>
          <Lock className="h-2.5 w-2.5 text-amber-500" />
          <span className="text-[10px] font-medium text-amber-600 uppercase tracking-wide">Admin only</span>
        </div>
      )}
      <div
        className={`relative max-w-[80%] sm:max-w-[60%] group select-none`}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onContextMenu={handleContextMenu}
      >
        {/* Bubble */}
        <div
          className={`rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed shadow-sm ${
            isInternalNote
              ? 'bg-amber-50 border border-amber-200 rounded-br-md italic text-amber-900'
              : isSelf
              ? 'bg-secondary text-secondary-foreground rounded-br-md'
              : 'bg-card border rounded-bl-md text-foreground'
          }`}
        >
          {/* Photo attachments */}
          {message.attachments.length > 0 && (
            <div className="mb-2 space-y-1">
              {message.attachments.map((att) => (
                <PhotoAttachmentPreview
                  key={att.id}
                  storageKey={att.storageKey}
                  mimeType={att.mediaType}
                  guestToken={guestToken}
                  authHeaders={authHeaders}
                  expandable
                />
              ))}
            </div>
          )}

          {/* Text body */}
          {message.body && (
            <p className="whitespace-pre-wrap break-words">{message.body}</p>
          )}

          {/* Footer row */}
          <div
            className={`flex items-center gap-1.5 mt-1 ${isSelf ? 'justify-end' : 'justify-start'}`}
          >
            {message.edited && (
              <span className="text-[10px] opacity-70">{t('chat.edited')}</span>
            )}
            <span className="text-[10px] opacity-60">{time}</span>
            {isSelf && (
              <StatusIcon
                sendStatus={message.sendStatus}
                isRead={!message.isOptimistic && (isRead ?? false)}
              />
            )}
          </div>
        </div>

        {/* Floating menu button — visible on hover on desktop */}
        {hasMenu && (
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className={`absolute top-1 ${isSelf ? '-left-7' : '-right-7'} h-6 w-6 flex items-center justify-center rounded-full bg-muted border opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity`}
            type="button"
          >
            <MoreVertical className="h-3.5 w-3.5 text-muted-foreground" />
          </button>
        )}

        {/* Dropdown menu */}
        {menuOpen && hasMenu && (
          <div
            ref={menuRef}
            className={`absolute z-30 mt-1 w-44 rounded-xl bg-card border shadow-lg overflow-hidden ${
              isSelf ? 'right-0' : 'left-0'
            }`}
            style={{ top: '100%' }}
          >
            {isSelf && canEdit && onEdit && (
              <button
                className="flex items-center gap-2 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left"
                onClick={() => {
                  setMenuOpen(false);
                  onEdit(message);
                }}
              >
                <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                {t('chat.editMessage')}
              </button>
            )}
            {isSelf && onRemove && (
              <button
                className="flex items-center gap-2 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left text-destructive"
                onClick={() => {
                  setMenuOpen(false);
                  onRemove(message.id);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t('chat.removeMessage')}
              </button>
            )}
            {!isSelf && onReport && (
              <button
                className="flex items-center gap-2 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left text-muted-foreground"
                onClick={() => {
                  setMenuOpen(false);
                  onReport(message.id);
                }}
              >
                <Flag className="h-3.5 w-3.5" />
                {t('chat.reportMessage')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Retry on failed optimistic message */}
      {message.sendStatus === 'failed' && onRetry && (
        <button
          onClick={() => onRetry(message)}
          className="flex items-center gap-1.5 text-xs text-destructive mt-1 hover:underline"
        >
          <RotateCcw className="h-3 w-3" />
          {t('chat.tapToRetry')}
        </button>
      )}
    </div>
  );
}
