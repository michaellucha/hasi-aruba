import React, { useState, useCallback } from 'react';
import {
  ArrowLeft, MoreVertical, BellOff, Bell,
  Users, UserPlus, ChevronLeft, Search, Loader2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/contexts/i18n-context';
import { useToast } from '@/hooks/use-toast';
import { useMuteStatus, useSetMute } from '@/lib/chat-hooks';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { Conversation } from './types';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface ChatHeaderProps {
  conversation: Conversation;
  onBack?: () => void;
  showBack?: boolean;
  /** Auth headers — required to show mute controls and participants (not available for guest customers) */
  authHeaders?: Record<string, string>;
  /**
   * Role of the viewer:
   *   'admin'    → shows participants panel with "Add Provider" button
   *   'provider' → shows participants panel read-only
   *   'customer' → participants panel hidden
   *   undefined  → hidden (treated as customer)
   */
  senderRole?: 'customer' | 'provider' | 'admin';
}

const STATUS_BADGE_CLS: Record<string, string> = {
  completed: 'bg-green-50 text-green-700 border-green-200',
  in_progress: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  cancelled: 'bg-muted text-muted-foreground border-border',
};

const ROLE_COLOR: Record<string, string> = {
  provider: 'bg-secondary/15 text-secondary border-secondary/30',
  admin:    'bg-amber-50 text-amber-700 border-amber-200',
  staff:    'bg-blue-50 text-blue-700 border-blue-200',
  org_user: 'bg-purple-50 text-purple-700 border-purple-200',
  customer: 'bg-green-50 text-green-700 border-green-200',
};

type MuteDuration = '1h' | '8h' | 'indefinite';

const MUTE_OPTIONS: Array<{ value: MuteDuration; label: string }> = [
  { value: '1h', label: 'Mute for 1 hour' },
  { value: '8h', label: 'Mute for 8 hours' },
  { value: 'indefinite', label: 'Mute until I unmute' },
];

interface ChatParticipant {
  id: string;
  participantType: string;
  userId: string | null;
  displayName: string;
  joinedAt: string;
}

interface ProviderOption {
  id: string;
  displayName: string;
  companyName: string | null;
  status: string;
}

function initials(name: string) {
  return name
    .split(' ')
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function ChatHeader({ conversation, onBack, showBack, authHeaders, senderRole }: ChatHeaderProps) {
  const { t } = useI18n();
  const { toast } = useToast();
  const menuRef = React.useRef<HTMLDivElement>(null);

  // ── Mute ─────────────────────────────────────────────────────────────────────
  const [menuOpen, setMenuOpen] = useState(false);
  const { data: muteStatus } = useMuteStatus(conversation.id, authHeaders);
  const setMute = useSetMute(conversation.id, authHeaders);
  const isMuted = muteStatus?.muted ?? false;

  // ── Participants sheet ────────────────────────────────────────────────────────
  const [sheetOpen, setSheetOpen] = useState(false);
  const [participants, setParticipants] = useState<ChatParticipant[]>([]);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [inviteMode, setInviteMode] = useState(false);
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providerSearch, setProviderSearch] = useState('');
  const [inviting, setInviting] = useState<string | null>(null);

  const loadParticipants = useCallback(async () => {
    if (!authHeaders) return;
    setParticipantsLoading(true);
    try {
      const res = await fetch(`${API}/api/jobs/${conversation.id}/participants`, {
        headers: authHeaders,
      });
      if (res.ok) {
        const json = (await res.json()) as { participants: ChatParticipant[] };
        setParticipants(json.participants);
      }
    } finally {
      setParticipantsLoading(false);
    }
  }, [conversation.id, authHeaders]);

  const loadProviders = useCallback(async () => {
    if (!authHeaders) return;
    setProvidersLoading(true);
    try {
      const res = await fetch(`${API}/api/admin/providers?limit=100`, {
        headers: authHeaders,
      });
      if (res.ok) {
        const json = (await res.json()) as { providers: ProviderOption[] };
        setProviders(json.providers);
      }
    } finally {
      setProvidersLoading(false);
    }
  }, [authHeaders]);

  const handleOpenSheet = useCallback(() => {
    setSheetOpen(true);
    setInviteMode(false);
    setProviderSearch('');
    void loadParticipants();
  }, [loadParticipants]);

  const handleInviteMode = useCallback(() => {
    setInviteMode(true);
    setProviderSearch('');
    if (providers.length === 0) void loadProviders();
  }, [providers.length, loadProviders]);

  const handleInvite = useCallback(
    async (providerId: string) => {
      if (!authHeaders || inviting) return;
      setInviting(providerId);
      try {
        const res = await fetch(`${API}/api/jobs/${conversation.id}/participants/invite`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ providerId }),
        });
        const json = (await res.json()) as { ok?: boolean; error?: string; displayName?: string };
        if (!res.ok) {
          toast({
            title: json.error ?? 'Could not add provider',
            variant: 'destructive',
          });
        } else {
          toast({ title: `${json.displayName ?? 'Provider'} added to conversation` });
          setInviteMode(false);
          void loadParticipants();
        }
      } catch {
        toast({ title: 'Could not add provider', variant: 'destructive' });
      } finally {
        setInviting(null);
      }
    },
    [authHeaders, inviting, conversation.id, loadParticipants, toast],
  );

  // Close mute menu on outside click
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

  const badgeCls =
    STATUS_BADGE_CLS[conversation.jobStatus ?? ''] ?? 'bg-muted text-muted-foreground border-border';

  const showParticipantsBtn =
    authHeaders && senderRole && senderRole !== 'customer';

  // Filtered provider list
  const filteredProviders = providers.filter((p) => {
    const q = providerSearch.toLowerCase();
    if (!q) return true;
    return (
      p.displayName.toLowerCase().includes(q) ||
      (p.companyName?.toLowerCase().includes(q) ?? false)
    );
  });

  return (
    <>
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

        {/* Conversation avatar — provider logo if available, otherwise initials */}
        <div className="h-9 w-9 shrink-0 rounded-full overflow-hidden bg-secondary/15 flex items-center justify-center">
          {conversation.providerLogoUrl ? (
            <img
              src={conversation.providerLogoUrl}
              alt={conversation.otherParticipant.name}
              className="h-full w-full object-cover"
              onError={(e) => {
                const el = e.currentTarget;
                el.style.display = 'none';
                const parent = el.parentElement;
                if (parent) {
                  parent.setAttribute('data-fallback', 'true');
                  parent.innerHTML = `<span class="text-xs font-bold text-secondary">${initials(conversation.otherParticipant.name)}</span>`;
                }
              }}
            />
          ) : (
            <span className="text-xs font-bold text-secondary">
              {initials(conversation.otherParticipant.name)}
            </span>
          )}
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
            <span className="capitalize">
              {conversation.otherParticipant.title ?? conversation.otherParticipant.role}
            </span>
          </p>
        </div>

        {(conversation.unreadCount ?? 0) > 0 && (
          <Badge className="shrink-0 bg-secondary text-secondary-foreground text-xs min-w-[1.25rem] justify-center">
            {(conversation.unreadCount ?? 0) > 99 ? '99+' : conversation.unreadCount}
          </Badge>
        )}

        {/* Participants button — admins and providers only */}
        {showParticipantsBtn && (
          <button
            type="button"
            onClick={handleOpenSheet}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-muted transition-colors shrink-0"
            aria-label="View participants"
          >
            <Users className="h-4 w-4 text-muted-foreground" />
          </button>
        )}

        {/* ⋮ mute menu — only shown when authHeaders present (non-guest) */}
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

      {/* ── Participants sheet ──────────────────────────────────────────────── */}
      {showParticipantsBtn && (
        <Sheet
          open={sheetOpen}
          onOpenChange={(open) => {
            setSheetOpen(open);
            if (!open) setInviteMode(false);
          }}
        >
          <SheetContent className="w-80 sm:w-96 flex flex-col p-0">
            <SheetHeader className="px-5 pt-5 pb-3 border-b shrink-0">
              <div className="flex items-center gap-2">
                {inviteMode && (
                  <button
                    type="button"
                    onClick={() => setInviteMode(false)}
                    className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-muted transition-colors shrink-0"
                    aria-label="Back"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                )}
                <SheetTitle className="text-base">
                  {inviteMode
                    ? 'Add Provider'
                    : `Participants${participants.length > 0 ? ` (${participants.length})` : ''}`}
                </SheetTitle>
              </div>
            </SheetHeader>

            <div className="flex-1 overflow-y-auto">
              {inviteMode ? (
                /* ── Provider picker ─────────────────────────────────── */
                <div className="p-4 space-y-3">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                    <input
                      type="text"
                      value={providerSearch}
                      onChange={(e) => setProviderSearch(e.target.value)}
                      placeholder="Search providers…"
                      className="w-full pl-9 pr-3 py-2 text-sm border rounded-lg bg-muted/40 focus:outline-none focus:ring-2 focus:ring-secondary/30"
                      autoFocus
                    />
                  </div>

                  {providersLoading ? (
                    <div className="flex justify-center py-8">
                      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : filteredProviders.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-8">
                      {providerSearch ? 'No providers match your search' : 'No providers found'}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {filteredProviders.map((p) => {
                        const alreadyIn = participants.some(
                          (pt) => pt.participantType === 'provider' && pt.userId === p.id,
                        );
                        const isInviting = inviting === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            disabled={!!inviting || alreadyIn}
                            onClick={() => void handleInvite(p.id)}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border hover:bg-muted active:bg-muted/80 transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary/15 text-secondary text-xs font-bold">
                              {initials(p.displayName)}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium truncate">{p.displayName}</p>
                              {p.companyName && p.companyName !== p.displayName && (
                                <p className="text-xs text-muted-foreground truncate">{p.companyName}</p>
                              )}
                            </div>
                            {isInviting ? (
                              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground shrink-0" />
                            ) : alreadyIn ? (
                              <span className="text-xs text-green-600 font-medium shrink-0">Added</span>
                            ) : (
                              <UserPlus className="h-4 w-4 text-muted-foreground shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                /* ── Participant list ────────────────────────────────── */
                <div className="p-4 space-y-2">
                  {participantsLoading ? (
                    <div className="flex justify-center py-8">
                      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : participants.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-8">No participants found</p>
                  ) : (
                    participants.map((p) => {
                      const avatarCls =
                        p.participantType === 'provider'
                          ? 'bg-secondary/15 text-secondary'
                          : p.participantType === 'customer'
                          ? 'bg-green-50 text-green-700'
                          : 'bg-amber-50 text-amber-700';
                      return (
                        <div
                          key={p.id}
                          className="flex items-center gap-3 px-3 py-2.5 rounded-lg border"
                        >
                          <div
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarCls}`}
                          >
                            {initials(p.displayName)}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">{p.displayName}</p>
                            <p className="text-xs text-muted-foreground">
                              Joined {new Date(p.joinedAt).toLocaleDateString()}
                            </p>
                          </div>
                          <span
                            className={`text-[10px] font-medium px-2 py-0.5 rounded-full border capitalize shrink-0 ${
                              ROLE_COLOR[p.participantType] ?? 'bg-muted text-muted-foreground border-border'
                            }`}
                          >
                            {p.participantType.replace(/_/g, ' ')}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Add provider button — admin only, on participant list view */}
            {!inviteMode && senderRole === 'admin' && (
              <div className="p-4 border-t shrink-0">
                <button
                  type="button"
                  onClick={handleInviteMode}
                  className="w-full flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-secondary/40 py-2.5 text-sm font-medium text-secondary hover:border-secondary hover:bg-secondary/5 transition-colors"
                >
                  <UserPlus className="h-4 w-4" />
                  Add Provider
                </button>
              </div>
            )}
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}
