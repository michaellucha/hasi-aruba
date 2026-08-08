import { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation, useParams } from 'wouter';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { PageHead } from '@/components/PageHead';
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
  AlertCircle,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

// ── Types ─────────────────────────────────────────────────────────────────────

interface CustomerConversation {
  id: string;
  conversationStatus: string;
  requestId: string | null;
  createdAt: string;
  latestMessage: {
    body: string | null;
    senderType: string | null;
    createdAt: string;
  } | null;
  customerUnreadCount: number;
  requestNumber: string | null;
  jobTitle: string | null;
  jobStatus: string | null;
  categoryName: string | null;
}

interface ListResponse {
  conversations: CustomerConversation[];
  hasMore: boolean;
  nextCursor: string | null;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function convLabel(conv: CustomerConversation): string {
  return conv.requestNumber ?? '—';
}

function convTitle(conv: CustomerConversation): string {
  return conv.jobTitle ?? conv.categoryName ?? 'Untitled request';
}

function relativeTime(iso: string): string {
  try {
    return formatDistanceToNow(new Date(iso), { addSuffix: true });
  } catch {
    return '';
  }
}

function previewText(conv: CustomerConversation): string {
  const body = conv.latestMessage?.body;
  if (!body) return 'No messages yet';
  return body.length > 80 ? body.slice(0, 80) + '…' : body;
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function AccountMessagesPage() {
  const { token } = useAuth();
  const [, navigate] = useLocation();
  const params = useParams<{ conversationId?: string }>();
  const initialConvId = params.conversationId ?? null;

  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  // ── Conversation list state ──
  const [conversations, setConversations] = useState<CustomerConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // ── Selection state ──
  const [selectedId, setSelectedId] = useState<string | null>(initialConvId);
  const [deepLinkedConv, setDeepLinkedConv] = useState<CustomerConversation | null>(null);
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
      if (cursor) qs.set('cursor', cursor);

      const res = await fetch(`${API}/api/customer/conversations?${qs}`, {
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
  }, [search, token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Initial load + 30s refresh
  useEffect(() => {
    void fetchConversations();
    intervalRef.current = setInterval(() => void fetchConversations({ quiet: true }), 30_000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [fetchConversations]);

  // ── Deep-link resolution ──────────────────────────────────────────────────

  useEffect(() => {
    if (!initialConvId) return;
    const isInList = conversations.some(c => c.id === initialConvId);
    if (isInList) { setDeepLinkedConv(null); setDeepLinkStatus('idle'); return; }
    if (loading) return;
    if (deepLinkedConv?.id === initialConvId) return;
    if (deepLinkStatus === 'not-found') return;

    setDeepLinkStatus('loading');
    fetch(`${API}/api/customer/conversations/${initialConvId}`, { headers: authHeaders })
      .then(async r => {
        if (!r.ok) { setDeepLinkStatus('not-found'); return; }
        const conv = await r.json() as CustomerConversation;
        setDeepLinkedConv(conv);
        setDeepLinkStatus('idle');
      })
      .catch(() => setDeepLinkStatus('not-found'));
  }, [initialConvId, conversations, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Navigation helpers ────────────────────────────────────────────────────

  const selectConversation = (id: string) => {
    setSelectedId(id);
    navigate(`/account/messages/${id}`, { replace: true });
  };

  const clearSelection = () => {
    setSelectedId(null);
    setDeepLinkedConv(null);
    setDeepLinkStatus('idle');
    navigate('/account/messages', { replace: true });
  };

  const selectedConv =
    conversations.find(c => c.id === selectedId) ??
    (deepLinkedConv?.id === selectedId ? deepLinkedConv : null);

  const chatConversation: Conversation | null = selectedConv
    ? {
        id: selectedConv.id,
        conversationStatus: selectedConv.conversationStatus,
        jobTitle: convTitle(selectedConv),
        jobNumber: convLabel(selectedConv),
        jobStatus: selectedConv.jobStatus,
        otherParticipant: { name: 'HASI Support', role: 'provider' as const },
        unreadCount: selectedConv.customerUnreadCount,
      }
    : null;

  // ── List panel ────────────────────────────────────────────────────────────

  const listPanel = (
    <div className="flex flex-col h-full">
      {/* Search bar */}
      <div className="p-3 border-b space-y-2 shrink-0">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search requests…"
            className="pl-8 h-8 text-sm"
          />
        </div>
        <div className="flex items-center justify-end">
          <button
            onClick={() => void fetchConversations({ quiet: true })}
            className="text-muted-foreground hover:text-foreground transition-colors"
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
              {search ? 'No conversations match your search.' : 'No conversations yet.'}
            </p>
          </div>
        ) : (
          <>
            {conversations.map(conv => {
              const isSelected = conv.id === selectedId;
              const hasUnread = conv.customerUnreadCount > 0;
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
                      <span className="font-mono text-xs text-muted-foreground">{convLabel(conv)}</span>
                      <p className={`text-sm leading-tight truncate ${hasUnread ? 'font-semibold text-foreground' : 'text-foreground/80'}`}>
                        {convTitle(conv)}
                      </p>
                      <p className={`text-xs leading-tight truncate ${hasUnread ? 'text-foreground/70' : 'text-muted-foreground'}`}>
                        {previewText(conv)}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span className="text-[10px] text-muted-foreground whitespace-nowrap">{relativeTime(latestAt)}</span>
                      {hasUnread && (
                        <span className="flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-secondary text-[10px] font-bold text-white px-1">
                          {conv.customerUnreadCount > 99 ? '99+' : conv.customerUnreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}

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
    if (selectedId && !selectedConv && deepLinkStatus === 'loading') {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-3">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Opening conversation…</p>
        </div>
      );
    }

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
            <p className="text-sm text-muted-foreground/60 mt-1">Choose a request from the list to open the chat.</p>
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
        {/* Request context bar */}
        <div className="px-4 py-3 border-b shrink-0 bg-muted/30">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-xs text-muted-foreground">{convLabel(selectedConv!)}</span>
            <span className="text-sm font-medium truncate">{convTitle(selectedConv!)}</span>
          </div>
          {selectedConv!.requestId && (
            <button
              onClick={() => navigate(`/account`)}
              className="text-xs hover:underline mt-0.5"
              style={{ color: '#10A6A6' }}
            >
              View request →
            </button>
          )}
        </div>
        {/* Chat */}
        <div className="flex-1 relative overflow-hidden">
          <ChatView
            conversationId={chatConversation.id}
            conversation={chatConversation}
            currentSenderType="customer"
            authHeaders={authHeaders}
          />
        </div>
      </div>
    );
  })();

  // ── Layout ────────────────────────────────────────────────────────────────

  // Inbox fills the space between header and footer; the two inner panels scroll independently
  const inboxHeight = 'calc(100dvh - 64px - 64px)'; // header ~64px, footer ~64px

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Messages | My Account | Hasi Aruba" />
      <Header />
      <main className="flex-1 flex flex-col overflow-hidden">
        <div
          className="flex w-full"
          style={{ height: inboxHeight }}
        >
          {/* Left panel: conversation list */}
          <div className={`
            ${selectedId ? 'hidden md:flex' : 'flex'}
            flex-col
            w-full md:w-80 lg:w-96
            border-r bg-background
            shrink-0
          `}>
            <div className="px-4 py-4 border-b shrink-0">
              <h1 className="font-display text-lg font-bold" style={{ color: '#062B4F' }}>Messages</h1>
              <p className="text-xs text-muted-foreground mt-0.5">Your conversations with HASI</p>
            </div>
            {listPanel}
          </div>

          {/* Right panel: chat view */}
          <div className={`
            ${selectedId ? 'flex' : 'hidden md:flex'}
            flex-1 flex-col min-w-0
            bg-background
          `}>
            {chatPanel}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
