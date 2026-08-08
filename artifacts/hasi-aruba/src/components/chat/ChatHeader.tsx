import React, { useState } from 'react';
import { ArrowLeft, MessageCircle, MoreVertical, BellOff, Bell, Check } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/contexts/i18n-context';
import { useMuteStatus, useSetMute } from '@/lib/chat-hooks';
import type { Conversation } from './types';

interface ChatHeaderProps {
  conversation: Conversation;
  onBack?: () => void;
  showBack?: boolean;
  /** Auth headers — required to show mute controls (not available for guest customers) */
  authHeaders?: Record<string, string>;
}

const STATUS_BADGE_CLS: Record<string, string> = {
  completed: 'bg-green-50 text-green-700 border-green-200',
  in_progress: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  cancelled: 'bg-muted text-muted-foreground border-border',
};

type MuteDuration = '1h' | '8h' | 'indefinite';

const MUTE_OPTIONS: Array<{ value: MuteDuration; label: string }> = [
  { value: '1h', label: 'Mute for 1 hour' },
  { value: '8h', label: 'Mute for 8 hours' },
  { value: 'indefinite', label: 'Mute until I unmute' },
];

export function ChatHeader({ conversation, onBack, showBack, authHeaders }: ChatHeaderProps) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = React.useRef<HTMLDivElement>(null);

  const { data: muteStatus } = useMuteStatus(conversation.id, authHeaders);
  const setMute = useSetMute(conversation.id, authHeaders);

  const isMuted = muteStatus?.muted ?? false;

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

  const handleMute = (duration: MuteDuration) => {
    setMute.mutate(duration);
    setMenuOpen(false);
  };

  const handleUnmute = () => {
    setMute.mutate(null);
    setMenuOpen(false);
  };

  const badgeCls = STATUS_BADGE_CLS[conversation.jobStatus ?? ''] ?? 'bg-muted text-muted-foreground border-border';

  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b bg-background shrink-0">
      {showBack && onBack && (
        <button
          onClick={onBack}
          className="flex items-center justify-center h-8 w-8 rounded-full hover:bg-muted transition-colors shrink-0"
          aria-label={t('common.back')}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
      )}

      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary/15 text-secondary">
        <MessageCircle className="h-4 w-4" />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          {conversation.jobTitle && (
            <p className="font-semibold text-sm leading-tight truncate">{conversation.jobTitle}</p>
          )}
          {conversation.jobNumber && (
            <span className="font-mono text-xs text-muted-foreground shrink-0">{conversation.jobNumber}</span>
          )}
          {conversation.jobStatus && (
            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border shrink-0 ${badgeCls}`}>
              {conversation.jobStatus.replace(/_/g, ' ')}
            </span>
          )}
          {isMuted && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border bg-muted text-muted-foreground border-border shrink-0">
              <BellOff className="h-3 w-3" />
              Muted
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground mt-0.5 truncate">
          {conversation.otherParticipant.name}
          {' · '}
          <span className="capitalize">{conversation.otherParticipant.role}</span>
        </p>
      </div>

      {(conversation.unreadCount ?? 0) > 0 && (
        <Badge className="shrink-0 bg-secondary text-secondary-foreground text-xs min-w-[1.25rem] justify-center">
          {(conversation.unreadCount ?? 0) > 99 ? '99+' : conversation.unreadCount}
        </Badge>
      )}

      {/* ⋮ menu — only shown when authHeaders present (non-guest) */}
      {authHeaders && (
        <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-muted transition-colors"
            aria-label="More options"
          >
            <MoreVertical className="h-4 w-4 text-muted-foreground" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 z-40 w-52 rounded-xl bg-card border shadow-lg overflow-hidden">
              {isMuted ? (
                <button
                  type="button"
                  onClick={handleUnmute}
                  disabled={setMute.isPending}
                  className="flex items-center gap-2.5 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left"
                >
                  <Bell className="h-4 w-4 text-muted-foreground" />
                  Unmute notifications
                  {setMute.isPending && <span className="ml-auto text-xs text-muted-foreground">…</span>}
                </button>
              ) : (
                <>
                  <div className="px-3 py-2 border-b">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                      Mute notifications
                    </span>
                  </div>
                  {MUTE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleMute(opt.value)}
                      disabled={setMute.isPending}
                      className="flex items-center gap-2.5 w-full px-3.5 py-2.5 text-sm hover:bg-muted transition-colors text-left"
                    >
                      <BellOff className="h-4 w-4 text-muted-foreground shrink-0" />
                      {opt.label}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
