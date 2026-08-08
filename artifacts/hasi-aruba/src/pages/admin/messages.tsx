import { useState, useEffect, useRef, useCallback } from 'react';
import { useLocation } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { ChatView } from '@/components/chat';
import type { Conversation } from '@/components/chat/types';
import { useAuth } from '@/contexts/auth-context';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  MessageSquare,
  Search,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Users,
  Building2,
  ArrowRight,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { formatDistanceToNow } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

// ── Types ─────────────────────────────────────────────────────────────────────

interface ConversationSummary {
  id: string;
  jobType: string; // 'marketplace' | 'direct'
  conversationSide: string; // 'customer' | 'provider'
  conversationStatus: string;
  requestId: string | null;
  directAssignmentId: string | null;
  providerId: string | null;
  createdAt: string;
  latestMessage: {
    body: string | null;
    senderType: string;
    messageType: string;
    createdAt: string;
  } | null;
  adminUnreadCount: number;
  isAdminParticipant: boolean;
  // Job metadata
  requestNumber: string | null;
  assignmentNumber: string | null;
  jobTitle: string | null;
  jobStatus: string | null;
  customerName: string | null;
  providerName: string | null;
}

const ACCESS_REASONS = [
  { value: 'support', label: 'Customer Support' },
  { value: 'reported_issue', label: 'Reported Issue' },
  { value: 'dispute', label: 'Dispute Resolution' },
  { value: 'safety', label: 'Safety Concern' },
  { value: 'technical', label: 'Technical Investigation' },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function sideLabel(conv: ConversationSummary): string {
  if (conv.jobType === 'direct') return 'Direct';
  return conv.conversationSide === 'customer' ? 'Customer' : 'Provider';
}

function sideBadgeClass(conv: ConversationSummary): string {
  if (conv.jobType === 'direct') return 'bg-purple-100 text-purple-700 border-purple-200';
  return conv.conversationSide === 'customer'
    ? 'bg-blue-100 text-blue-700 border-blue-200'
    : 'bg-amber-100 text-amber-700 border-amber-200';
}

function messagePreview(conv: ConversationSummary): string {
  if (!conv.latestMessage) return 'No messages yet';
  const msg = conv.latestMessage;
  if (msg.messageType === 'system' || msg.senderType === 'system') {
    return `● ${msg.body ?? ''}`;
  }
  if (!msg.body) return 'Photo';
  return msg.body.length > 80 ? msg.body.slice(0, 80) + '…' : msg.body;
}

function jobNumberDisplay(conv: ConversationSummary): string {
  return conv.requestNumber ?? conv.assignmentNumber ?? conv.id.slice(0, 8);
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function AdminMessagesPage() {
  const { token } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();

  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  // ── List state ───────────────────────────────────────────────────────────────
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [sideFilter, setSideFilter] = useState<'all' | 'customer' | 'provider'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active'>('active');

  // ── Selection state ──────────────────────────────────────────────────────────
  const [selected, setSelected] = useState<ConversationSummary | null>(null);
  // For marketplace jobs, the admin can switch between customer and provider side
  const [activeSide, setActiveSide] = useState<'customer' | 'provider'>('customer');
  // Peer conversation (the other side of the same request)
  const [peerConversation, setPeerConversation] = useState<ConversationSummary | null>(null);

  // ── Access modal ─────────────────────────────────────────────────────────────
  const [showAccessModal, setShowAccessModal] = useState(false);
  const [accessReason, setAccessReason] = useState('');
  const [accessLoading, setAccessLoading] = useState(false);
  // The conversation that needs access grant (might be the peer)
  const [accessTarget, setAccessTarget] = useState<ConversationSummary | null>(null);

  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Load conversations ───────────────────────────────────────────────────────
  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const params = new URLSearchParams({ side: sideFilter, status: statusFilter, limit: '60' });
      if (search.trim()) params.set('search', search.trim());
      const res = await fetch(`${API}/api/admin/conversations?${params}`, { headers: authHeaders });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json() as { conversations: ConversationSummary[] };
      setConversations(json.conversations);
    } catch (e) {
      toast({ title: 'Failed to load conversations', description: e instanceof Error ? e.message : 'Unknown error', variant: 'destructive' });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [sideFilter, statusFilter, search, token]);

  useEffect(() => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => { void load(); }, search ? 350 : 0);
    return () => { if (searchTimeout.current) clearTimeout(searchTimeout.current); };
  }, [load]);

  // Auto-refresh every 30s
  useEffect(() => {
    const id = setInterval(() => { void load(true); }, 30_000);
    return () => clearInterval(id);
  }, [load]);

  // ── Select a conversation ────────────────────────────────────────────────────
  const handleSelect = useCallback((conv: ConversationSummary) => {
    setSelected(conv);
    // For marketplace conversations, determine the active side and look for peer
    if (conv.jobType === 'marketplace') {
      setActiveSide(conv.conversationSide as 'customer' | 'provider');
      // Find peer conversation (same requestId, opposite side)
      const peer = conversations.find(
        (c) =>
          c.requestId === conv.requestId &&
          c.id !== conv.id &&
          c.conversationSide !== conv.conversationSide,
      ) ?? null;
      setPeerConversation(peer);
    } else {
      // Direct assignment — only one conversation
      setActiveSide('provider');
      setPeerConversation(null);
    }
  }, [conversations]);

  // ── Switch between customer/provider side ────────────────────────────────────
  const switchToSide = useCallback((side: 'customer' | 'provider') => {
    setActiveSide(side);
    // Find the conversation for that side
    if (!selected?.requestId) return;
    if (selected.conversationSide === side) return;
    if (peerConversation) {
      // Swap selected and peer
      setSelected(peerConversation);
      setPeerConversation(selected);
    }
  }, [selected, peerConversation]);

  // ── Active conversation (the one ChatView should render) ─────────────────────
  // selected is always the active conversation
  const activeConversation = selected;

  // ── Grant access ─────────────────────────────────────────────────────────────
  const openAccessModal = useCallback((conv: ConversationSummary) => {
    setAccessTarget(conv);
    setAccessReason('');
    setShowAccessModal(true);
  }, []);

  const handleGrantAccess = async () => {
    if (!accessTarget || !accessReason) return;
    setAccessLoading(true);
    try {
      const res = await fetch(`${API}/api/admin/jobs/${accessTarget.id}/conversations/access`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: accessReason }),
      });
      if (!res.ok) {
        const j = await res.json() as { error?: string };
        throw new Error(j.error ?? 'Failed to grant access');
      }
      toast({ title: 'Access granted', description: 'You can now read and send messages.' });
      setShowAccessModal(false);
      // Mark as participant locally
      const updateLocal = (prev: ConversationSummary[]) =>
        prev.map((c) => c.id === accessTarget.id ? { ...c, isAdminParticipant: true } : c);
      setConversations(updateLocal);
      if (selected?.id === accessTarget.id) setSelected((s) => s ? { ...s, isAdminParticipant: true } : s);
      if (peerConversation?.id === accessTarget.id) setPeerConversation((p) => p ? { ...p, isAdminParticipant: true } : p);
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setAccessLoading(false);
    }
  };

  // ── Build Conversation object for ChatView ────────────────────────────────────
  const conversationForChatView = (conv: ConversationSummary): Conversation => ({
    id: conv.id,
    conversationStatus: conv.conversationStatus,
    jobTitle: conv.jobTitle,
    jobNumber: conv.requestNumber ?? conv.assignmentNumber,
    jobStatus: conv.jobStatus,
    otherParticipant: {
      name: conv.conversationSide === 'customer'
        ? (conv.customerName ?? 'Customer')
        : (conv.providerName ?? 'Provider'),
      role: conv.conversationSide === 'customer' ? 'customer' : 'provider',
    },
    unreadCount: conv.adminUnreadCount,
    lastReadAt: null,
  });

  // ── Render ────────────────────────────────────────────────────────────────────
  const hasMarketplaceSides = selected?.jobType === 'marketplace' && peerConversation !== null;

  return (
    <AdminLayout>
      <div className="flex -m-4 sm:-m-6 lg:-m-8" style={{ height: 'calc(100dvh - 56px)' }}>

        {/* ── Left panel: conversation list ── */}
        <div className="w-full lg:w-80 xl:w-96 flex flex-col border-r bg-background shrink-0">
          {/* Header */}
          <div className="px-4 py-3 border-b">
            <div className="flex items-center justify-between mb-3">
              <h1 className="font-display text-base font-bold">Messages</h1>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => void load(true)}
                disabled={refreshing}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              </Button>
            </div>

            {/* Search */}
            <div className="relative mb-2">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                className="pl-8 h-8 text-sm"
                placeholder="Search by job # or title…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            {/* Filters */}
            <div className="flex gap-2">
              <Select value={sideFilter} onValueChange={(v) => setSideFilter(v as typeof sideFilter)}>
                <SelectTrigger className="h-7 text-xs flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All sides</SelectItem>
                  <SelectItem value="customer">Customer</SelectItem>
                  <SelectItem value="provider">Provider</SelectItem>
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
                <SelectTrigger className="h-7 text-xs flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active only</SelectItem>
                  <SelectItem value="all">All statuses</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* List */}
          <div className="flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center h-32">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : conversations.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 gap-2 text-muted-foreground px-4 text-center">
                <MessageSquare className="h-8 w-8 opacity-30" />
                <p className="text-sm">No conversations found</p>
                {search && <p className="text-xs">Try a different search term</p>}
              </div>
            ) : (
              conversations.map((conv) => {
                const isActive = selected?.id === conv.id;
                const preview = messagePreview(conv);
                const isSystemMsg = conv.latestMessage?.messageType === 'system' || conv.latestMessage?.senderType === 'system';

                return (
                  <button
                    key={conv.id}
                    onClick={() => handleSelect(conv)}
                    className={`w-full text-left px-4 py-3 border-b transition-colors hover:bg-muted/50 ${isActive ? 'bg-muted border-l-2 border-l-primary' : ''}`}
                  >
                    <div className="flex items-start gap-2">
                      <div className="flex-1 min-w-0">
                        {/* Job number + side badge */}
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <span className="font-mono text-xs font-semibold text-foreground">
                            {jobNumberDisplay(conv)}
                          </span>
                          <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full border ${sideBadgeClass(conv)}`}>
                            {sideLabel(conv)}
                          </span>
                          {conv.conversationStatus !== 'active' && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground">
                              {conv.conversationStatus}
                            </span>
                          )}
                        </div>

                        {/* Job title */}
                        {conv.jobTitle && (
                          <p className="text-xs font-medium text-foreground truncate mb-0.5">{conv.jobTitle}</p>
                        )}

                        {/* Latest message preview */}
                        <p className={`text-xs truncate ${isSystemMsg ? 'text-muted-foreground italic' : conv.adminUnreadCount > 0 ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>
                          {preview}
                        </p>

                        {/* Parties */}
                        <div className="flex items-center gap-2 mt-1">
                          {conv.customerName && (
                            <span className="text-[10px] text-muted-foreground truncate">👤 {conv.customerName}</span>
                          )}
                          {conv.providerName && (
                            <span className="text-[10px] text-muted-foreground truncate">🔧 {conv.providerName}</span>
                          )}
                        </div>
                      </div>

                      {/* Right side: time + unread badge */}
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {conv.latestMessage && (
                          <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                            {formatDistanceToNow(new Date(conv.latestMessage.createdAt), { addSuffix: false })}
                          </span>
                        )}
                        {conv.adminUnreadCount > 0 && (
                          <span className="flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                            {conv.adminUnreadCount}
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

        {/* ── Right panel: ChatView ── */}
        <div className="hidden lg:flex flex-col flex-1 min-w-0">
          {!activeConversation ? (
            <div className="flex flex-col items-center justify-center h-full gap-4 text-muted-foreground">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted/60">
                <MessageSquare className="h-7 w-7 opacity-40" />
              </div>
              <div className="text-center">
                <p className="font-medium text-sm">Select a conversation</p>
                <p className="text-xs mt-1">Choose a conversation from the list to read and reply</p>
              </div>
            </div>
          ) : (
            <div className="flex flex-col h-full">
              {/* Context header */}
              <div className="flex items-center gap-3 px-4 py-3 border-b bg-background shrink-0">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-sm font-semibold">
                      {jobNumberDisplay(activeConversation)}
                    </span>
                    {activeConversation.jobTitle && (
                      <span className="text-sm text-muted-foreground truncate">{activeConversation.jobTitle}</span>
                    )}
                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full border ${sideBadgeClass(activeConversation)}`}>
                      {sideLabel(activeConversation)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 mt-0.5">
                    {activeConversation.customerName && (
                      <span className="text-xs text-muted-foreground flex items-center gap-1">
                        <Users className="h-3 w-3" />
                        {activeConversation.customerName}
                      </span>
                    )}
                    {activeConversation.providerName && (
                      <span className="text-xs text-muted-foreground flex items-center gap-1">
                        <Building2 className="h-3 w-3" />
                        {activeConversation.providerName}
                      </span>
                    )}
                    <button
                      onClick={() => {
                        const jobId = activeConversation.requestId ?? activeConversation.directAssignmentId;
                        if (jobId) navigate(`/admin/${activeConversation.jobType === 'direct' ? 'direct/assignments' : 'conversations'}/${jobId}`);
                      }}
                      className="text-xs text-primary hover:underline flex items-center gap-1 ml-auto"
                    >
                      View job <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Side switcher — only for marketplace jobs with both sides present */}
              {hasMarketplaceSides && (
                <div className="flex gap-0 border-b bg-background shrink-0">
                  <button
                    onClick={() => switchToSide('customer')}
                    className={`flex-1 py-2 text-xs font-medium transition-colors border-b-2 ${
                      activeSide === 'customer'
                        ? 'border-blue-500 text-blue-700 bg-blue-50'
                        : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40'
                    }`}
                  >
                    👤 Customer Chat
                    {(selected?.conversationSide === 'customer' ? selected : peerConversation)?.adminUnreadCount
                      ? <span className="ml-1.5 inline-flex h-4 px-1 items-center rounded-full bg-blue-200 text-[10px] font-bold text-blue-800">
                          {(selected?.conversationSide === 'customer' ? selected : peerConversation)?.adminUnreadCount}
                        </span>
                      : null}
                  </button>
                  <button
                    onClick={() => switchToSide('provider')}
                    className={`flex-1 py-2 text-xs font-medium transition-colors border-b-2 ${
                      activeSide === 'provider'
                        ? 'border-amber-500 text-amber-700 bg-amber-50'
                        : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/40'
                    }`}
                  >
                    🔧 Provider Chat
                    {(selected?.conversationSide === 'provider' ? selected : peerConversation)?.adminUnreadCount
                      ? <span className="ml-1.5 inline-flex h-4 px-1 items-center rounded-full bg-amber-200 text-[10px] font-bold text-amber-800">
                          {(selected?.conversationSide === 'provider' ? selected : peerConversation)?.adminUnreadCount}
                        </span>
                      : null}
                  </button>
                </div>
              )}

              {/* Access gate or ChatView */}
              {!activeConversation.isAdminParticipant ? (
                <div className="flex flex-col items-center justify-center flex-1 gap-4 text-center px-6">
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-100">
                    <ShieldCheck className="h-6 w-6 text-amber-600" />
                  </div>
                  <div>
                    <p className="font-semibold text-amber-800">Access required</p>
                    <p className="text-sm text-muted-foreground mt-1 max-w-xs">
                      You must enter this conversation before reading or sending messages. Access is logged for audit.
                    </p>
                  </div>
                  <Button onClick={() => openAccessModal(activeConversation)}>
                    <ShieldCheck className="h-4 w-4 mr-2" />
                    Enter conversation
                  </Button>
                </div>
              ) : (
                <div className="flex-1 relative overflow-hidden">
                  <ChatView
                    key={activeConversation.id}
                    conversationId={activeConversation.id}
                    conversation={conversationForChatView(activeConversation)}
                    currentSenderType="admin"
                    authHeaders={authHeaders}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Access reason modal */}
      <Dialog open={showAccessModal} onOpenChange={setShowAccessModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enter Conversation</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Select a reason for accessing this conversation. This action is logged for audit purposes.
            </p>
            <div className="space-y-2">
              <label className="text-sm font-medium">Reason for access</label>
              <Select value={accessReason} onValueChange={setAccessReason}>
                <SelectTrigger>
                  <SelectValue placeholder="Select a reason…" />
                </SelectTrigger>
                <SelectContent>
                  {ACCESS_REASONS.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAccessModal(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleGrantAccess()} disabled={!accessReason || accessLoading}>
              {accessLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Confirm access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
