import React, { useState, useRef, useCallback } from 'react';
import { Check, CheckCheck, Clock, AlertCircle, RotateCcw, Pencil, Trash2, Flag, MoreVertical, Lock, MapPin } from 'lucide-react';
import { format } from 'date-fns';
import { useI18n } from '@/contexts/i18n-context';
import { PhotoAttachmentPreview } from './PhotoAttachmentPreview';
import { VoiceMessageBubble } from './VoiceMessageBubble';
import { PropertyAccessCard } from './PropertyAccessCard';
import type { ChatMessage } from './types';

// ── Avatar ────────────────────────────────────────────────────────────────────
function initials(name: string) {
  return name
    .split(' ')
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

interface AvatarProps {
  url?: string | null;
  name: string;
  size?: 'sm' | 'xs';
}

function Avatar({ url, name, size = 'sm' }: AvatarProps) {
  const dim = size === 'sm' ? 'h-7 w-7 text-[10px]' : 'h-5 w-5 text-[8px]';
  if (url) {
    return (
      <img
        src={url}
        alt={name}
        className={`${dim} rounded-full object-cover shrink-0 border border-black/5 bg-muted`}
        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
      />
    );
  }
  return (
    <div className={`${dim} rounded-full shrink-0 flex items-center justify-center font-bold bg-secondary/20 text-secondary`}>
      {initials(name)}
    </div>
  );
}

// ── Status icon (adapts to bubble background color) ───────────────────────────
function StatusIcon({
  sendStatus,
  isRead,
}: {
  sendStatus?: ChatMessage['sendStatus'];
  isRead?: boolean;
}) {
  switch (sendStatus) {
    case 'sending':
      // On teal self-bubble: white/50
      return <Clock className="h-3 w-3 text-white/50" />;
    case 'failed':
      return <AlertCircle className="h-3 w-3 text-red-300" />;
    default:
      if (isRead) {
        return <CheckCheck className="h-3 w-3 text-white" />;
      }
      return <Check className="h-3 w-3 text-white/50" />;
  }
}

// ── Props ─────────────────────────────────────────────────────────────────────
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
  /** Whether the other participant has read this specific message (self-only) */
  isRead?: boolean;
  /** True when this is the first message in a consecutive run from the same sender */
  isFirstInRun?: boolean;
  /** Avatar URL to show beside incoming messages (e.g. provider logo) */
  avatarUrl?: string | null;
  /** Sender display name shown above the first bubble in a run */
  senderName?: string;
  /** Set of grant IDs that have been revoked via SSE — used to instantly clear credentials */
  revokedGrantIds?: Set<string>;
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
  isFirstInRun = false,
  avatarUrl,
  senderName,
  revokedGrantIds,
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

  // Close menu on outside click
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

  // ── Removed placeholder ─────────────────────────────────────────────────
  if (message.removed) {
    return (
      <div className={`flex items-end gap-2 px-3 my-0.5 ${isSelf ? 'flex-row-reverse' : 'flex-row'}`}>
        {!isSelf && <div className="w-7 shrink-0" />}
        <span className="text-xs text-muted-foreground italic px-3 py-1.5 rounded-xl bg-black/5">
          {t('chat.messageRemoved')}
        </span>
      </div>
    );
  }

  // ── Map link card — tappable location card ──────────────────────────────────
  if (message.messageType === 'map_link') {
    const url = message.body ?? '';
    return (
      <div className={`flex items-end gap-2 px-3 my-1 ${isSelf ? 'flex-row-reverse' : 'flex-row'}`}>
        {!isSelf && (
          <div className="shrink-0 w-7">
            {isFirstInRun ? <Avatar url={avatarUrl ?? null} name={senderName ?? 'Hasi'} /> : null}
          </div>
        )}
        <div className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'} max-w-[85%] sm:max-w-[72%]`}>
          {!isSelf && isFirstInRun && senderName && (
            <p className="text-[11px] font-semibold text-secondary/80 mb-0.5 ml-0.5">{senderName}</p>
          )}
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 rounded-2xl border bg-white px-4 py-3 shadow-sm hover:bg-blue-50 transition-colors max-w-xs"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100">
              <MapPin className="h-5 w-5 text-blue-600" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-blue-700 leading-tight">View Location</p>
              <p className="text-[11px] text-muted-foreground mt-0.5 truncate max-w-[180px]">{url}</p>
            </div>
          </a>
          <span className="text-[10px] text-gray-500 mt-0.5 mx-1">{time}</span>
        </div>
      </div>
    );
  }

  // ── Property access card — special full-width layout for both roles ─────────
  if (message.messageType === 'property_access') {
    let body: Parameters<typeof PropertyAccessCard>[0]['body'] | null = null;
    try { body = message.body ? JSON.parse(message.body) : null; } catch { body = null; }

    return (
      <div className={`flex items-end gap-2 px-3 my-1 ${isSelf ? 'flex-row-reverse' : 'flex-row'}`}>
        {!isSelf && (
          <div className="shrink-0 w-7">
            {isFirstInRun ? <Avatar url={avatarUrl ?? null} name={senderName ?? 'Hasi'} /> : null}
          </div>
        )}
        <div className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'} max-w-[85%] sm:max-w-[72%]`}>
          {!isSelf && isFirstInRun && senderName && (
            <p className="text-[11px] font-semibold text-secondary/80 mb-0.5 ml-0.5">{senderName}</p>
          )}
          {body ? (
            <PropertyAccessCard
              body={body}
              conversationId={message.conversationId}
              isSelf={isSelf}
              authHeaders={authHeaders}
              forceRevoked={revokedGrantIds?.has(body.grantId) ?? false}
            />
          ) : (
            <div className="text-xs text-muted-foreground italic px-3 py-2 rounded-xl bg-muted/50 border">
              Property access card (unable to load)
            </div>
          )}
          <span className="text-[10px] text-gray-500 mt-0.5 mx-1">{time}</span>
        </div>
      </div>
    );
  }

  const isInternalNote = message.messageType === 'internal_note';
  const hasMenu = (isSelf && (canEdit || onRemove)) || (!isSelf && onReport);

  // ── SELF (outgoing) bubble ────────────────────────────────────────────────
  if (isSelf) {
    return (
      <div className="flex flex-col items-end px-3 my-0.5">
        {isInternalNote && (
          <div className="flex items-center gap-1 mb-0.5 mr-1">
            <Lock className="h-2.5 w-2.5 text-amber-500" />
            <span className="text-[10px] font-medium text-amber-600 uppercase tracking-wide">Admin only</span>
          </div>
        )}
        <div
          className="relative max-w-[78%] sm:max-w-[62%] group select-none"
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onContextMenu={handleContextMenu}
        >
          <div
            className={`shadow-sm ${
              isInternalNote
                ? 'px-3.5 py-2 bg-amber-50 border border-amber-200 rounded-2xl rounded-br-sm italic text-amber-900'
                : message.messageType === 'voice'
                ? 'px-2 py-1.5 bg-teal-600 text-white rounded-2xl rounded-br-sm'
                : 'px-3.5 py-2 bg-teal-600 text-white rounded-2xl rounded-br-sm'
            } text-sm leading-relaxed`}
          >
            {/* Voice message */}
            {message.messageType === 'voice' && message.attachments.length > 0 && (
              <>
                {message.attachments.map((att) => (
                  <VoiceMessageBubble
                    key={att.id}
                    storageKey={att.storageKey}
                    attachmentId={att.id}
                    durationSeconds={att.durationSeconds}
                    isSelf
                    guestToken={guestToken}
                    authHeaders={authHeaders}
                  />
                ))}
              </>
            )}
            {/* Regular attachments */}
            {message.messageType !== 'voice' && message.attachments.length > 0 && (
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
            {message.body && (
              <p className="whitespace-pre-wrap break-words">{message.body}</p>
            )}
            {/* Footer */}
            <div className="flex items-center justify-end gap-1.5 mt-1">
              {message.edited && (
                <span className={`text-[10px] ${isInternalNote ? 'opacity-70' : 'text-white/50'}`}>
                  {t('chat.edited')}
                </span>
              )}
              <span className={`text-[10px] ${isInternalNote ? 'opacity-60' : 'text-white/50'}`}>{time}</span>
              {!isInternalNote && (
                <StatusIcon
                  sendStatus={message.sendStatus}
                  isRead={!message.isOptimistic && (isRead ?? false)}
                />
              )}
            </div>
          </div>

          {/* Floating menu button */}
          {hasMenu && (
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="absolute top-1 -left-7 h-6 w-6 flex items-center justify-center rounded-full bg-muted border opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
              type="button"
            >
              <MoreVertical className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          )}

          {/* Dropdown menu */}
          {menuOpen && hasMenu && (
            <div
              ref={menuRef}
              className="absolute z-30 mt-1 w-44 rounded-xl bg-card border shadow-lg overflow-hidden right-0"
              style={{ top: '100%' }}
            >
              {isSelf && canEdit && onEdit && (
                <button
                  className="flex items-center gap-2 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left"
                  onClick={() => { setMenuOpen(false); onEdit(message); }}
                >
                  <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                  {t('chat.editMessage')}
                </button>
              )}
              {isSelf && onRemove && (
                <button
                  className="flex items-center gap-2 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left text-destructive"
                  onClick={() => { setMenuOpen(false); onRemove(message.id); }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t('chat.removeMessage')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Retry on failed */}
        {message.sendStatus === 'failed' && onRetry && (
          <button
            onClick={() => onRetry(message)}
            className="flex items-center gap-1.5 text-xs text-destructive mt-0.5 mr-1 hover:underline"
          >
            <RotateCcw className="h-3 w-3" />
            {t('chat.tapToRetry')}
          </button>
        )}
      </div>
    );
  }

  // ── INCOMING bubble ───────────────────────────────────────────────────────
  const displayName = senderName ?? 'Unknown';

  return (
    <div className="flex items-end gap-2 px-3 my-0.5">
      {/* Avatar column — spacer on subsequent messages in the same run */}
      <div className="shrink-0 w-7">
        {isFirstInRun ? (
          <Avatar url={avatarUrl} name={displayName} />
        ) : null}
      </div>

      {/* Bubble column */}
      <div className="flex flex-col items-start max-w-[78%] sm:max-w-[62%]">
        {/* Sender name on first in run */}
        {isFirstInRun && senderName && (
          <p className="text-[11px] font-semibold text-secondary/80 mb-0.5 ml-0.5">
            {senderName}
          </p>
        )}

        <div
          className="relative group select-none"
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onContextMenu={handleContextMenu}
        >
          <div className={`bg-white rounded-2xl rounded-bl-sm text-sm leading-relaxed shadow-sm border border-black/[0.06] text-gray-800 ${message.messageType === 'voice' ? 'px-2 py-1.5' : 'px-3.5 py-2'}`}>
            {/* Voice message */}
            {message.messageType === 'voice' && message.attachments.length > 0 && (
              <>
                {message.attachments.map((att) => (
                  <VoiceMessageBubble
                    key={att.id}
                    storageKey={att.storageKey}
                    attachmentId={att.id}
                    durationSeconds={att.durationSeconds}
                    isSelf={false}
                    guestToken={guestToken}
                    authHeaders={authHeaders}
                  />
                ))}
              </>
            )}
            {/* Regular attachments */}
            {message.messageType !== 'voice' && message.attachments.length > 0 && (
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
            {message.body && (
              <p className="whitespace-pre-wrap break-words">{message.body}</p>
            )}
            {/* Footer */}
            <div className="flex items-center gap-1.5 mt-1">
              {message.edited && (
                <span className="text-[10px] text-gray-400">{t('chat.edited')}</span>
              )}
              <span className="text-[10px] text-gray-400">{time}</span>
            </div>
          </div>

          {/* Floating menu button */}
          {hasMenu && (
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="absolute top-1 -right-7 h-6 w-6 flex items-center justify-center rounded-full bg-muted border opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
              type="button"
            >
              <MoreVertical className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          )}

          {/* Dropdown menu */}
          {menuOpen && hasMenu && (
            <div
              ref={menuRef}
              className="absolute z-30 mt-1 w-44 rounded-xl bg-card border shadow-lg overflow-hidden left-0"
              style={{ top: '100%' }}
            >
              {!isSelf && onReport && (
                <button
                  className="flex items-center gap-2 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left text-muted-foreground"
                  onClick={() => { setMenuOpen(false); onReport(message.id); }}
                >
                  <Flag className="h-3.5 w-3.5" />
                  {t('chat.reportMessage')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
