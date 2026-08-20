import { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation, useParams } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ChatView } from '@/components/chat';
import type { Conversation } from '@/components/chat/types';
import { useAuth } from '@/contexts/auth-context';
import {
  MessageSquare,
  Search,
  Loader2,
  RefreshCw,
  ArrowLeft,
  Building2,
  Briefcase,
  FileText,
  AlertCircle,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

// ── Types ─────────────────────────────────────────────────────────────────────

interface ProviderConversation {
  id: string;
  jobType: string; // 'marketplace' | 'direct'
  conversationStatus: string;
  requestId: string | null;
  directAssignmentId: string | null;
  createdAt: string;
  latestMessage: {
    body: string | null;
    senderType: string | null;
    createdAt: string;
  } | null;
  providerUnreadCount: number;
  requestNumber: string | null;
  assignmentNumber: string | null;
  jobTitle: string | null;
  jobStatus: string | null;
  categoryName: string | null;
  inviteToken?: string | null;
}

interface ListResponse {
  conversations: ProviderConversation[];
  hasMore: boolean;
  nextCursor: string | null;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function jobLabel(conv: ProviderConversation): string {
  return conv.requestNumber ?? conv.assignmentNumber ?? '—';
}

function jobTitle(conv: ProviderConversation): string {
  return conv.jobTitle ?? conv.categoryName ?? 'Untitled job';
}

function jobTypeBadge(conv: ProviderConversation) {
  if (conv.jobType === 'direct') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-purple-50 text-purple-700 border-purple-200">
        <Building2 className="h-2.5 w-2.5" />Direct
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-blue-50 text-blue-700 border-blue-200">
      <Briefcase className="h-2.5 w-2.5" />Public
    </span>
  );
}

function relativeTime(iso: string): string {
  try {
    return formatDistanceToNow(new Date(iso), { addSuffix: true });
  } catch {
    return '';
  }
}

function previewText(conv: ProviderConversation): string {
  const body = conv.latestMessage?.body;
  if (!body) return 'No messages yet';
  return body.length > 80 ? body.slice(0, 80) + '…' : body;
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function ProviderMessagesPage() {
  const { token } = useAuth();
  const [, navigate] = useLocation();
  // Deep-link: /provider/messages/:conversationId
  const params = useParams<{ conversationId?: string }>();
  const initialConvId = params.conversationId ?? null;
  const quoteInviteToken = new URLSearchParams(window.location.search).get('quoteInvite');

  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  // ── Conversation list state ──
  const [conversations, setConversations] = useState<ProviderConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // ── Selection state ──
  const [selectedId, setSelectedId] = useState<string | null>(initialConvId);
  // Deep-linked conversation that may not be in the current page yet
  const [deepLinkedConv, setDeepLinkedConv] = useState<ProviderConversation | null>(null);
  const [deepLinkStatus, setDeepLinkStatus] = useState<'idle' | 'loading' | 'not-found'>('idle');

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── Fetch list ────────────────────────────────────────────────────────────

  const fetchConversations = useCallback(async (
    opts: { quiet?: boolean; append?: boolean; cursor?: string } = {},
  ) => {
    const { quiet = false, append = false, cursor } = opts;
    if (!append && !quiet) setLoading(true);
    if (append) setLoadingMore(true);
    if (!append && quiet) setRefreshing(true);

    try {
      const qs = new URLSearchParams({ limit: '60' });
      if (search.trim()) qs.set('search', search.trim());
      if (unreadOnly) qs.set('unread_only', 'true');
      if (cursor) qs.set('cursor', cursor);

      const res = await fetch(`${API}/api/provider/conversations?${qs}`, {
        headers: authHeaders,
      });
      if (!res.ok) return;

      const data = await res.json() as ListResponse;

      setConversations(prev => append ? [...prev, ...data.conversations] : data.conversations);
      setHasMore(data.hasMore);
      setNextCursor(data.nextCursor);
    } finally {
      if (!append && !quiet) setLoading(false);
      if (append) setLoadingMore(false);
      if (!append && quiet) setRefreshing(false);
    }
  }, [search, unreadOnly, token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Initial load + 30s refresh (refresh resets to page 1)
  useEffect(() => {
    void fetchConversations();
    intervalRef.current = setInterval(() => void fetchConversations({ quiet: true }), 30_000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [fetchConversations]);

  // ── Deep-link resolution ──────────────────────────────────────────────────
  // When a conversationId comes from the URL and isn't in the loaded list
  // (e.g. it's beyond the first page), fetch its metadata independently so
  // we can still open the chat panel without paging through the entire history.

  useEffect(() => {
    if (!initialConvId) return;

    const isInList = conversations.some(c => c.id === initialConvId);
    if (isInList) {
      setDeepLinkedConv(null);
      setDeepLinkStatus('idle');
      return;
    }

    // Only fetch once loading is done (to avoid a flash)
    if (loading) return;

    // Already fetched this conv
    if (deepLinkedConv?.id === initialConvId) return;
    if (deepLinkStatus === 'not-found') return;

    setDeepLinkStatus('loading');
    fetch(`${API}/api/provider/conversations/${initialConvId}`, { headers: authHeaders })
      .then(async r => {
        if (!r.ok) {
          setDeepLinkStatus('not-found');
          return;
        }
        const conv = await r.json() as ProviderConversation;
        setDeepLinkedConv(conv);
        setDeepLinkStatus('idle');
      })
      .catch(() => setDeepLinkStatus('not-found'));
  }, [initialConvId, conversations, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Navigation helpers ────────────────────────────────────────────────────

  const selectConversation = (id: string) => {
    setSelectedId(id);
    navigate(`/provider/messages/${id}`, { replace: true });
  };

  const clearSelection = () => {
    setSelectedId(null);
    setDeepLinkedConv(null);
    setDeepLinkStatus('idle');
    navigate('/provider/messages', { replace: true });
  };

  // The "effective" selected conversation — prefer list; fall back to deep-link fetch
  const selectedConv =
    conversations.find(c => c.id === selectedId) ??
    (deepLinkedConv?.id === selectedId ? deepLinkedConv : null);

  const chatConversation: Conversation | null = selectedConv
    ? {
        id: selectedConv.id,
        conversationStatus: selectedConv.conversationStatus,
        jobTitle: jobTitle(selectedConv),
        jobNumber: jobLabel(selectedConv),
        jobStatus: selectedConv.jobStatus,
        otherParticipant: { name: 'HASI', role: 'customer' as const },
        unreadCount: selectedConv.providerUnreadCount,
      }
    : null;

  // ── List panel ────────────────────────────────────────────────────────────

  const listPanel = (
    <div className="flex flex-col h-full">
      {/* Search + filter bar */}
      <div className="p-3 border-b space-y-2 shrink-0">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search jobs…"
            className="pl-8 h-8 text-sm"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setUnreadOnly(u => !u)}
            className={`text-xs px-2.5 py-1 rounded-full border font-medium transition-colors ${
              unreadOnly
                ? 'bg-secondary text-white border-secondary'
                : 'border-border text-muted-foreground hover:border-secondary/50'
            }`}
          >
            Unread only
          </button>
          <button
            onClick={() => void fetchConversations({ quiet: true })}
            className="ml-auto text-muted-foreground hover:text-foreground transition-colors"
            disabled={refreshing}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Conversation list */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : conversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-center px-6">
            <MessageSquare className="h-10 w-10 text-muted-foreground/30" />
            <p className="text-sm text-muted-foreground">
              {search || unreadOnly ? 'No conversations match your filters.' : 'No conversations yet.'}
            </p>
          </div>
        ) : (
          <>
            {conversations.map(conv => {
              const isSelected = conv.id === selectedId;
              const hasUnread = conv.providerUnreadCount > 0;
              const latestAt = conv.latestMessage?.createdAt ?? conv.createdAt;
              return (
                <button
                  key={conv.id}
                  onClick={() => selectConversation(conv.id)}
                  className={`w-full text-left px-4 py-3 border-b hover:bg-muted/40 transition-colors ${
                    isSelected ? 'bg-secondary/8 border-l-2 border-l-secondary' : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs text-muted-foreground">{jobLabel(conv)}</span>
                        {jobTypeBadge(conv)}
                      </div>
                      <p className={`text-sm leading-tight truncate ${hasUnread ? 'font-semibold text-foreground' : 'text-foreground/80'}`}>
                        {jobTitle(conv)}
                      </p>
                      <p className={`text-xs leading-tight truncate ${hasUnread ? 'text-foreground/70' : 'text-muted-foreground'}`}>
                        {previewText(conv)}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span className="text-[10px] text-muted-foreground whitespace-nowrap">{relativeTime(latestAt)}</span>
                      {hasUnread && (
                        <span className="flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-secondary text-[10px] font-bold text-white px-1">
                          {conv.providerUnreadCount > 99 ? '99+' : conv.providerUnreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}

            {/* Load more */}
            {hasMore && (
              <div className="p-3 text-center border-t">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full text-xs text-muted-foreground"
                  disabled={loadingMore}
                  onClick={() => void fetchConversations({ append: true, cursor: nextCursor ?? undefined })}
                >
                  {loadingMore ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Loading…</>
                  ) : (
                    'Load more conversations'
                  )}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  // ── Chat panel ────────────────────────────────────────────────────────────

  const chatPanel = (() => {
    // Still fetching the deep-linked conversation
    if (selectedId && !selectedConv && deepLinkStatus === 'loading') {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-3">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Opening conversation…</p>
        </div>
      );
    }

    // Deep link resolved to 404 or forbidden
    if (selectedId && !selectedConv && deepLinkStatus === 'not-found') {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-3 px-8 text-center">
          <AlertCircle className="h-8 w-8 text-muted-foreground/40" />
          <div>
            <p className="font-medium text-muted-foreground">Conversation not found</p>
            <p className="text-sm text-muted-foreground/60 mt-1">This conversation may have been removed or doesn't belong to your account.</p>
          </div>
          <Button variant="ghost" size="sm" onClick={clearSelection}>Back to messages</Button>
        </div>
      );
    }

    if (!chatConversation) {
      return (
        <div className="hidden md:flex flex-col items-center justify-center h-full gap-4 text-center px-8">
          <MessageSquare className="h-12 w-12 text-muted-foreground/20" />
          <div>
            <p className="font-medium text-muted-foreground">Select a conversation</p>
            <p className="text-sm text-muted-foreground/60 mt-1">Choose a job from the list to open the chat.</p>
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col h-full">
        {/* Back button (mobile only) */}
        <div className="md:hidden px-4 py-2 border-b shrink-0">
          <Button variant="ghost" size="sm" className="gap-1.5 -ml-1" onClick={clearSelection}>
            <ArrowLeft className="h-4 w-4" />Back to messages
          </Button>
        </div>
        {/* Job context bar */}
        <div className="px-4 py-3 border-b shrink-0 bg-muted/30">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-xs text-muted-foreground">{jobLabel(selectedConv!)}</span>
            {jobTypeBadge(selectedConv!)}
            <span className="text-sm font-medium truncate">{jobTitle(selectedConv!)}</span>
          </div>
          <button
            onClick={() => {
              if (selectedConv!.jobType === 'direct' && selectedConv!.directAssignmentId) {
                navigate(`/provider/direct/${selectedConv!.directAssignmentId}`);
              } else {
                navigate('/provider/jobs');
              }
            }}
            className="text-xs text-secondary hover:underline mt-0.5"
          >
            View job →
          </button>
          {(quoteInviteToken ?? selectedConv?.inviteToken) && selectedConv?.jobType === 'marketplace' && (
            <Button
              size="sm"
              className="mt-2 h-8 gap-1.5"
              onClick={() => navigate(`/provider/invites/${quoteInviteToken ?? selectedConv?.inviteToken}`)}
            >
              <FileText className="h-3.5 w-3.5" />
              Send official quotation
            </Button>
          )}
        </div>
        {/* Chat */}
        <div className="flex-1 relative overflow-hidden">
          <ChatView
            conversationId={chatConversation.id}
            conversation={chatConversation}
            currentSenderType="provider"
            authHeaders={authHeaders}
          />
        </div>
      </div>
    );
  })();

  // ── Layout ────────────────────────────────────────────────────────────────

  return (
    <ProviderLayout>
      <div
        className="-mx-4 sm:-mx-6 -my-6 flex"
        style={{ height: 'calc(100dvh - 64px)' }}
      >
        {/* Left panel: conversation list */}
        {/* On mobile: hidden when a conversation is selected */}
        <div className={`
          ${selectedId ? 'hidden md:flex' : 'flex'}
          flex-col
          w-full md:w-80 lg:w-96
          border-r bg-background
          shrink-0
        `}>
          <div className="px-4 py-4 border-b shrink-0">
            <h1 className="font-display text-lg font-bold">Messages</h1>
            <p className="text-xs text-muted-foreground mt-0.5">Your conversations with HASI</p>
          </div>
          {listPanel}
        </div>

        {/* Right panel: chat view */}
        {/* On mobile: only shown when a conversation is selected */}
        <div className={`
          ${selectedId ? 'flex' : 'hidden md:flex'}
          flex-1 flex-col min-w-0
          bg-background
        `}>
          {chatPanel}
        </div>
      </div>
    </ProviderLayout>
  );
}
