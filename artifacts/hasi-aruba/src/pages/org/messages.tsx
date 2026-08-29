/**
 * /org/messages — Central inbox + conversation thread.
 *
 * API shapes (actual):
 *   GET /api/org/conversations              → OrgConversation[] (flat array)
 *   GET /api/org/conversations/:id/messages → SerializedMessage[] (flat array, newest first)
 *   POST /api/org/conversations/:id/messages → SerializedMessage
 *
 * Conversation fields: id, conversationStatus, directAssignmentId, assignmentNumber,
 *   propertyName, assignmentStatus, title, createdAt, unreadCount, lastReadAt
 * Message fields: id, conversationId, senderType, senderUserId, messageType, body,
 *   editedAt, removedAt, createdAt
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation, useParams } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  MessageSquare, Search, Loader2, RefreshCw, ArrowLeft,
  AlertCircle, Send,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Shape returned by GET /api/org/conversations */
interface OrgConversation {
  id: string;
  conversationStatus: string;
  directAssignmentId: string | null;
  assignmentNumber: string | null;
  propertyName: string | null;
  assignmentStatus: string | null;
  title: string | null;
  createdAt: string;
  unreadCount: number;
  lastReadAt: string | null;
}

/** Shape returned by GET /api/org/conversations/:id/messages (serializeMessage) */
interface OrgMessage {
  id: string;
  conversationId: string;
  senderType: string;
  senderUserId: string | null;
  messageType: string;
  body: string | null;
  editedAt: string | null;
  removedAt: string | null;
  createdAt: string;
}

function relativeTime(iso: string): string {
  try { return formatDistanceToNow(new Date(iso), { addSuffix: true }); } catch { return ''; }
}

function convTitle(conv: OrgConversation): string {
  return conv.title ?? conv.propertyName ?? 'Conversation';
}

function convLabel(conv: OrgConversation): string {
  return conv.assignmentNumber ?? '';
}

function previewText(conv: OrgConversation): string {
  // We don't have the latest message body in the conversation list response,
  // so show the assignment status as a preview hint.
  if (conv.assignmentStatus) {
    const map: Record<string, string> = {
      in_progress: 'Work in progress', quoted: 'Quote sent — review needed',
      quote_accepted: 'Quote accepted', changes_requested: 'Changes requested',
      completed: 'Completed', admin_approved: 'Approved', invoiced: 'Invoiced',
    };
    return map[conv.assignmentStatus] ?? conv.assignmentStatus.replace(/_/g, ' ');
  }
  return 'No messages yet';
}

export default function OrgMessagesPage() {
  const { token, sub: myUserId } = useOrgAuth();
  const [, navigate] = useLocation();
  const params = useParams<{ conversationId?: string }>();
  const initialConvId = params.conversationId ?? null;

  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  // Conversation list state
  const [conversations, setConversations] = useState<OrgConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');

  // Selected conversation + messages
  const [selectedId, setSelectedId] = useState<string | null>(initialConvId);
  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [msgText, setMsgText] = useState('');
  const [sending, setSending] = useState(false);
  const [msgLoading, setMsgLoading] = useState(false);
  const [convNotFound, setConvNotFound] = useState(false);

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const msgIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const msgEndRef = useRef<HTMLDivElement>(null);

  // ── Fetch conversation list ───────────────────────────────────────────────

  const fetchConversations = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    else setRefreshing(true);
    try {
      const res = await fetch(`${API}/api/org/conversations`, { headers: authHeaders });
      if (!res.ok) return;
      const data = await res.json() as OrgConversation[];
      const list = Array.isArray(data) ? data : [];
      setConversations(list);
    } finally {
      if (!quiet) setLoading(false);
      else setRefreshing(false);
    }
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Fetch messages ────────────────────────────────────────────────────────

  const fetchMessages = useCallback(async (convId: string) => {
    const res = await fetch(
      `${API}/api/org/conversations/${convId}/messages?limit=100`,
      { headers: authHeaders },
    );
    if (!res.ok) return;
    // API already returns oldest-first (server reverses its DESC query)
    const data = await res.json() as OrgMessage[];
    const list = Array.isArray(data) ? data : [];
    setMessages(list);
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Initial load + 30s list refresh
  useEffect(() => {
    void fetchConversations();
    intervalRef.current = setInterval(() => void fetchConversations(true), 30_000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [fetchConversations]);

  // Message poll when conversation selected
  useEffect(() => {
    if (msgIntervalRef.current) clearInterval(msgIntervalRef.current);
    if (!selectedId) return;
    setConvNotFound(false);
    setMsgLoading(true);
    setMessages([]);
    fetchMessages(selectedId).finally(() => setMsgLoading(false));
    msgIntervalRef.current = setInterval(() => void fetchMessages(selectedId), 10_000);
    return () => { if (msgIntervalRef.current) clearInterval(msgIntervalRef.current); };
  }, [selectedId, fetchMessages]);

  // Scroll to bottom
  useEffect(() => { msgEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const selectConversation = (id: string) => {
    setSelectedId(id);
    navigate(`/org/messages/${id}`, { replace: true });
  };

  const clearSelection = () => {
    setSelectedId(null);
    setMessages([]);
    navigate('/org/messages', { replace: true });
  };

  const sendMessage = async () => {
    if (!msgText.trim() || !selectedId) return;
    setSending(true);
    try {
      const res = await fetch(`${API}/api/org/conversations/${selectedId}/messages`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: msgText.trim() }),
      });
      if (res.ok) {
        setMsgText('');
        await fetchMessages(selectedId);
        // Refresh conversation list to reset unread count
        void fetchConversations(true);
      }
    } finally {
      setSending(false);
    }
  };

  // Filter conversations client-side by search
  const filteredConversations = search.trim()
    ? conversations.filter(c =>
        (c.title ?? '').toLowerCase().includes(search.toLowerCase()) ||
        (c.assignmentNumber ?? '').toLowerCase().includes(search.toLowerCase()) ||
        (c.propertyName ?? '').toLowerCase().includes(search.toLowerCase())
      )
    : conversations;

  const selectedConv = conversations.find(c => c.id === selectedId) ?? null;

  // ── List panel ──────────────────────────────────────────────────────────────

  const listPanel = (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b space-y-2 shrink-0">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search conversations…"
              className="pl-8 h-8 text-sm"
            />
          </div>
          <button
            onClick={() => void fetchConversations(true)}
            className="text-muted-foreground hover:text-foreground transition-colors p-1"
            disabled={refreshing}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : filteredConversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-center px-6">
            <MessageSquare className="h-10 w-10 text-muted-foreground/30" />
            <p className="text-sm text-muted-foreground">
              {search ? 'No conversations match your search.' : 'No conversations yet.'}
            </p>
          </div>
        ) : (
          filteredConversations.map(conv => {
            const isSelected = conv.id === selectedId;
            const hasUnread = (conv.unreadCount ?? 0) > 0;
            return (
              <button
                key={conv.id}
                onClick={() => selectConversation(conv.id)}
                className={`w-full text-left px-4 py-3 border-b hover:bg-muted/40 transition-colors ${
                  isSelected ? 'border-l-2' : ''
                }`}
                style={isSelected ? { borderLeftColor: '#10A6A6' } : {}}
              >
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0 space-y-0.5">
                    {convLabel(conv) && (
                      <span className="font-mono text-xs text-muted-foreground">{convLabel(conv)}</span>
                    )}
                    <p className={`text-sm leading-tight truncate ${hasUnread ? 'font-semibold' : 'text-foreground/80'}`}>
                      {convTitle(conv)}
                    </p>
                    <p className="text-xs leading-tight truncate text-muted-foreground">
                      {previewText(conv)}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                      {relativeTime(conv.createdAt)}
                    </span>
                    {hasUnread && (
                      <span
                        className="flex h-4 min-w-[1rem] items-center justify-center rounded-full text-[10px] font-bold text-white px-1"
                        style={{ background: '#10A6A6' }}
                      >
                        {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  // ── Chat panel ──────────────────────────────────────────────────────────────

  const chatPanel = (() => {
    if (selectedId && convNotFound) {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-3 px-8 text-center">
          <AlertCircle className="h-8 w-8 text-muted-foreground/40" />
          <p className="font-medium text-muted-foreground">Conversation not found</p>
          <Button variant="ghost" size="sm" onClick={clearSelection}>Back to messages</Button>
        </div>
      );
    }
    if (!selectedConv && !selectedId) {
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
    if (!selectedConv && selectedId && !msgLoading) {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-3">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Opening conversation…</p>
        </div>
      );
    }

    const conv = selectedConv ?? conversations.find(c => c.id === selectedId);
    return (
      <div className="flex flex-col h-full">
        {/* Back (mobile) */}
        <div className="md:hidden px-4 py-2 border-b shrink-0">
          <Button variant="ghost" size="sm" className="gap-1.5 -ml-1" onClick={clearSelection}>
            <ArrowLeft className="h-4 w-4" />Back
          </Button>
        </div>
        {/* Context bar */}
        {conv && (
          <div className="px-4 py-3 border-b shrink-0 bg-muted/30">
            <div className="flex items-center gap-2 flex-wrap">
              {conv.assignmentNumber && (
                <span className="font-mono text-xs text-muted-foreground">{conv.assignmentNumber}</span>
              )}
              <span className="text-sm font-medium truncate">{convTitle(conv)}</span>
            </div>
            {conv.directAssignmentId && (
              <button
                onClick={() => navigate(`/org/requests/${conv.directAssignmentId}`)}
                className="text-xs hover:underline mt-0.5"
                style={{ color: '#10A6A6' }}
              >
                View request →
              </button>
            )}
          </div>
        )}
        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
          {msgLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : messages.length === 0 ? (
            <div className="text-center text-sm text-muted-foreground py-8">
              No messages yet. Start the conversation below.
            </div>
          ) : (
            messages.map(msg => {
              if (msg.removedAt) return null;
              if (msg.messageType === 'system_event') {
                return (
                  <div key={msg.id} className="flex justify-center">
                    <div className="inline-flex items-center text-xs text-muted-foreground bg-muted rounded-full px-3 py-1">
                      {msg.body}
                    </div>
                  </div>
                );
              }
              const isOrg = msg.senderType === 'org_user';
              return (
                <div key={msg.id} className={`flex flex-col ${isOrg ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${isOrg ? 'text-white' : 'bg-muted text-foreground'}`}
                    style={isOrg ? { background: '#10A6A6' } : {}}
                  >
                    {msg.body}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-muted-foreground">
                    {!isOrg && <span className="font-medium">HASI</span>}
                    <span>{relativeTime(msg.createdAt)}</span>
                  </div>
                </div>
              );
            })
          )}
          <div ref={msgEndRef} />
        </div>
        {/* Input */}
        <div className="border-t px-4 py-3 flex gap-2 shrink-0">
          <Input
            value={msgText}
            onChange={e => setMsgText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendMessage(); }
            }}
            placeholder="Type a message…"
            className="flex-1 h-10"
            disabled={sending}
          />
          <Button
            size="icon"
            disabled={sending || !msgText.trim()}
            onClick={() => void sendMessage()}
            style={{ background: '#10A6A6' }}
            className="h-10 w-10 shrink-0"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    );
  })();

  const inboxHeight = 'calc(100dvh - 56px - 64px)';

  return (
    <OrgLayout title="Messages" maxWidth="max-w-6xl">
      <div className="flex w-full bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs" style={{ height: inboxHeight }}>
        {/* List panel */}
        <div className={`
          ${selectedId ? 'hidden md:flex' : 'flex'}
          flex-col w-full md:w-80 lg:w-96 border-r bg-background shrink-0
        `}>
          <div className="px-4 py-4 border-b shrink-0">
            <h1 className="font-display text-lg font-bold" style={{ color: '#062B4F' }}>Messages</h1>
            <p className="text-xs text-muted-foreground mt-0.5">Conversations with HASI</p>
          </div>
          {listPanel}
        </div>

        {/* Chat panel */}
        <div className={`
          ${selectedId ? 'flex' : 'hidden md:flex'}
          flex-1 flex-col min-w-0 bg-background
        `}>
          {chatPanel}
        </div>
      </div>
    </OrgLayout>
  );
}
