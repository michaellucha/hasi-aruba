import { useState, useEffect, useCallback } from 'react';
import { useParams, useLocation } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { ChatView } from '@/components/chat';
import type { Conversation } from '@/components/chat/types';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import {
  Loader2,
  ShieldCheck,
  Users,
  Clock,
  AlertTriangle,
  ArrowLeft,
  Flag,
  CheckCircle2,
  XCircle,
  Info,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

// ── Types ─────────────────────────────────────────────────────────────────────

interface LuchaProperty {
  id: string;
  name: string;
  address: string;
  mapLink: string | null;
}

interface AssignmentContext {
  mapLink: string | null;
  luchaProperty: LuchaProperty | null;
}

interface Report {
  id: string;
  messageId: string;
  reason: string;
  explanation: string | null;
  status: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

interface Message {
  id: string;
  body: string | null;
  senderType: string;
  reports: Report[];
}

interface Participant {
  id: string;
  conversationId: string;
  participantType: string;
  userId: string | null;
  displayName: string;
  joinedAt: string;
  removedAt: string | null;
  unreadCount: number;
}

interface AdminAccess {
  id: string;
  administratorId: string;
  accessReason: string;
  sentMessage: boolean;
  accessedAt: string;
}

interface ConversationMeta {
  id: string;
  jobType: string;
  requestId: string | null;
  directAssignmentId: string | null;
  conversationStatus: string;
  createdAt: string;
  closedAt: string | null;
}

interface ConversationData {
  conversation: ConversationMeta;
  participants: Participant[];
  messages?: Message[];
  accessHistory: AdminAccess[];
  isParticipant: boolean;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const ACCESS_REASONS = [
  { value: 'support', label: 'Customer Support' },
  { value: 'reported_issue', label: 'Reported Issue' },
  { value: 'dispute', label: 'Dispute Resolution' },
  { value: 'safety', label: 'Safety Concern' },
  { value: 'technical', label: 'Technical Investigation' },
];

const STATUS_BADGE_CLS: Record<string, string> = {
  active: 'bg-green-50 text-green-700 border-green-200',
  read_only: 'bg-amber-50 text-amber-700 border-amber-200',
  cancelled: 'bg-muted text-muted-foreground border-border',
};

// ── Helper: infer the best "other participant" label from the participant list ──

function inferOtherParticipant(participants: Participant[]): { name: string; role: 'customer' | 'provider'; title?: string } {
  const non = participants.find((p) => p.participantType !== 'admin' && p.participantType !== 'staff');
  if (!non) return { name: 'Participant', role: 'customer' };
  const role: 'customer' | 'provider' = non.participantType === 'provider' ? 'provider' : 'customer';
  const title = role === 'customer' ? 'Customer' : undefined;
  return { name: non.displayName, role, title };
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function AdminJobChatPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const [, navigate] = useLocation();
  const { token } = useAuth();
  const { t } = useI18n();
  const { toast } = useToast();

  const authHeaders: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};
  const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

  // ── Meta state (participants, access history, reports) ────────────────────────
  const [data, setData] = useState<ConversationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ── Assignment context (map link + Lucha property for direct convs) ───────────
  const [assignmentCtx, setAssignmentCtx] = useState<AssignmentContext | null>(null);

  // ── UI state ─────────────────────────────────────────────────────────────────
  const [showAccessModal, setShowAccessModal] = useState(false);
  const [accessReason, setAccessReason] = useState('');
  const [accessLoading, setAccessLoading] = useState(false);
  const [showInfoSheet, setShowInfoSheet] = useState(false);


  // ── Load conversation metadata ────────────────────────────────────────────────
  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/admin/jobs/${jobId}/conversations`, {
        headers: authHeaders,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json() as ConversationData;
      setData(json);

      // If this is a direct assignment conversation, fetch the assignment context
      // in parallel (fire-and-forget — share options simply won't appear if it fails)
      if (json.conversation.directAssignmentId) {
        fetch(`${API}/api/admin/direct/assignments/${json.conversation.directAssignmentId}`, {
          headers: authHeaders,
        })
          .then((r) => r.ok ? r.json() : null)
          .then((a: { mapLink?: string | null; luchaProperty?: LuchaProperty | null } | null) => {
            if (a) {
              setAssignmentCtx({
                mapLink: a.mapLink ?? null,
                luchaProperty: a.luchaProperty
                  ? { id: a.luchaProperty.id, name: a.luchaProperty.name, address: a.luchaProperty.address, mapLink: a.luchaProperty.mapLink }
                  : null,
              });
            }
          })
          .catch(() => {/* share options just won't appear */});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load conversation');
    } finally {
      setLoading(false);
    }
  }, [jobId, token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); }, [load]);

  // ── Join conversation ─────────────────────────────────────────────────────────
  const handleAccessConversation = async () => {
    if (!accessReason) return;
    setAccessLoading(true);
    try {
      const res = await fetch(`${API}/api/admin/jobs/${jobId}/conversations/access`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ reason: accessReason }),
      });
      if (!res.ok) {
        const j = await res.json() as { error?: string };
        throw new Error(j.error ?? 'Failed to access conversation');
      }
      toast({ title: t('admin.chat.accessGranted'), description: t('admin.chat.accessGrantedHint') });
      setShowAccessModal(false);
      setAccessReason('');
      await load();
    } catch (e) {
      toast({
        title: 'Error',
        description: e instanceof Error ? e.message : 'Failed',
        variant: 'destructive',
      });
    } finally {
      setAccessLoading(false);
    }
  };

  // ── Review a pending report ───────────────────────────────────────────────────
  const handleReviewReport = async (reportId: string, action: 'reviewed' | 'dismissed') => {
    try {
      const res = await fetch(`${API}/api/admin/reports/${reportId}/review`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error('Failed to update report');
      toast({ title: t('admin.chat.reportUpdated') });
      await load();
    } catch (e) {
      toast({
        title: 'Error',
        description: e instanceof Error ? e.message : 'Failed',
        variant: 'destructive',
      });
    }
  };

  // ── Loading / error states ────────────────────────────────────────────────────
  if (loading) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </AdminLayout>
    );
  }

  if (error || !data) {
    return (
      <AdminLayout>
        <div className="space-y-4">
          <Button variant="ghost" onClick={() => navigate('/admin/reported-messages')}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            {t('common.back')}
          </Button>
          <div className="rounded-xl border bg-card px-6 py-10 text-center text-muted-foreground text-sm">
            {error ?? 'Conversation not found'}
          </div>
        </div>
      </AdminLayout>
    );
  }

  const { conversation, participants, messages = [], accessHistory, isParticipant } = data;
  const pendingReports = messages.flatMap((m) => m.reports.filter((r) => r.status === 'pending'));

  // Build the Conversation object ChatView expects
  const chatConversation: Conversation = {
    id: conversation.id,
    conversationStatus: conversation.conversationStatus,
    jobTitle: null,
    jobNumber: jobId.slice(0, 8),
    jobStatus: null,
    otherParticipant: inferOtherParticipant(participants),
    unreadCount: 0,
    lastReadAt: null,
  };

  const conversationType = conversation.requestId ? 'marketplace' : 'direct';

  return (
    <AdminLayout>
      {/* Full-height container — matches messages hub pattern */}
      <div
        className="flex flex-col -m-4 sm:-m-6 lg:-m-8"
        style={{ height: 'calc(100dvh - 56px)' }}
      >
        {/* ── Page header ── */}
        <div className="flex items-center gap-3 px-4 py-3 border-b bg-background shrink-0">
          <button
            onClick={() => history.back()}
            className="flex items-center justify-center h-8 w-8 rounded-full hover:bg-muted transition-colors shrink-0"
            aria-label={t('common.back')}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-sm">{t('admin.chat.title')}</span>
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${
                  STATUS_BADGE_CLS[conversation.conversationStatus] ?? 'bg-muted text-muted-foreground border-border'
                }`}
              >
                {conversation.conversationStatus}
              </span>
              <span className="text-xs text-muted-foreground border rounded px-1.5 py-0.5 capitalize font-mono">
                {conversation.jobType}
              </span>
            </div>
            <p className="text-xs text-muted-foreground font-mono mt-0.5 truncate">{jobId}</p>
          </div>

          {/* Pending reports badge */}
          {pendingReports.length > 0 && (
            <button
              onClick={() => setShowInfoSheet(true)}
              className="flex items-center gap-1.5 rounded-full bg-red-50 border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 transition-colors shrink-0"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              {pendingReports.length} report{pendingReports.length > 1 ? 's' : ''}
            </button>
          )}

          {/* Info button */}
          <button
            onClick={() => setShowInfoSheet(true)}
            className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-muted transition-colors shrink-0"
            aria-label="Conversation info"
          >
            <Info className="h-4 w-4 text-muted-foreground" />
          </button>
        </div>

        {/* ── Chat area ── */}
        <div className="flex-1 relative overflow-hidden">
          {!isParticipant ? (
            /* Access gate — shown when admin hasn't joined yet */
            <div className="flex flex-col items-center justify-center h-full gap-5 px-6 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-amber-100">
                <ShieldCheck className="h-7 w-7 text-amber-600" />
              </div>
              <div className="max-w-xs">
                <p className="font-semibold text-amber-800 text-base">{t('admin.chat.notParticipant')}</p>
                <p className="text-sm text-muted-foreground mt-1">{t('admin.chat.notParticipantHint')}</p>
              </div>
              <Button onClick={() => setShowAccessModal(true)}>
                <ShieldCheck className="h-4 w-4 mr-2" />
                {t('admin.chat.accessConversation')}
              </Button>
            </div>
          ) : (
            /* Full ChatView — WhatsApp-style immersive chat */
            <ChatView
              conversationId={jobId}
              conversation={chatConversation}
              currentSenderType="admin"
              authHeaders={authHeaders}
              conversationType={conversationType}
              assignmentMapLink={assignmentCtx?.mapLink ?? null}
              luchaProperty={assignmentCtx?.luchaProperty ?? null}
            />
          )}
        </div>
      </div>

      {/* ── Access reason modal ── */}
      <Dialog open={showAccessModal} onOpenChange={setShowAccessModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.chat.accessConversation')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">{t('admin.chat.accessModalHint')}</p>
            <div className="space-y-2">
              <label className="text-sm font-medium">{t('admin.chat.reasonForAccess')}</label>
              <Select value={accessReason} onValueChange={setAccessReason}>
                <SelectTrigger>
                  <SelectValue placeholder={t('admin.chat.selectReason')} />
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
              {t('common.cancel')}
            </Button>
            <Button
              onClick={() => void handleAccessConversation()}
              disabled={!accessReason || accessLoading}
            >
              {accessLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {t('admin.chat.confirmAccess')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Info sheet — participants, access history, pending reports ── */}
      <Sheet open={showInfoSheet} onOpenChange={setShowInfoSheet}>
        <SheetContent className="w-80 sm:w-96 overflow-y-auto">
          <SheetHeader className="mb-4">
            <SheetTitle>Conversation Info</SheetTitle>
          </SheetHeader>

          <div className="space-y-6">
            {/* Pending reports */}
            {pendingReports.length > 0 && (
              <section>
                <div className="flex items-center gap-2 mb-3">
                  <AlertTriangle className="h-4 w-4 text-red-500" />
                  <h3 className="text-sm font-semibold text-red-700">
                    {t('admin.chat.pendingReports')} ({pendingReports.length})
                  </h3>
                </div>
                <div className="space-y-3">
                  {pendingReports.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-lg border border-red-100 bg-red-50 px-3 py-2.5 space-y-2"
                    >
                      <div className="flex items-start gap-2">
                        <Flag className="h-3.5 w-3.5 text-red-500 mt-0.5 shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-red-700 capitalize">
                            {r.reason.replace(/_/g, ' ')}
                          </p>
                          {r.explanation && (
                            <p className="text-xs text-muted-foreground mt-0.5">{r.explanation}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="flex-1 h-7 text-xs text-green-700 border-green-300 hover:bg-green-50"
                          onClick={() => void handleReviewReport(r.id, 'reviewed')}
                        >
                          <CheckCircle2 className="h-3 w-3 mr-1" />
                          Reviewed
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="flex-1 h-7 text-xs text-gray-600 border-gray-300 hover:bg-gray-50"
                          onClick={() => void handleReviewReport(r.id, 'dismissed')}
                        >
                          <XCircle className="h-3 w-3 mr-1" />
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Join button — if not yet a participant */}
            {!isParticipant && (
              <section>
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-4 text-center space-y-3">
                  <ShieldCheck className="h-8 w-8 text-amber-500 mx-auto" />
                  <p className="text-sm font-medium text-amber-800">{t('admin.chat.notParticipant')}</p>
                  <Button
                    size="sm"
                    onClick={() => {
                      setShowInfoSheet(false);
                      setShowAccessModal(true);
                    }}
                  >
                    {t('admin.chat.accessConversation')}
                  </Button>
                </div>
              </section>
            )}

            {/* Participants */}
            <section>
              <div className="flex items-center gap-2 mb-3">
                <Users className="h-4 w-4 text-muted-foreground" />
                <h3 className="text-sm font-semibold">
                  {t('admin.chat.participants')} ({participants.length})
                </h3>
              </div>
              <div className="space-y-2">
                {participants.map((p) => (
                  <div key={p.id} className="flex items-start gap-2.5 text-xs rounded-lg border px-3 py-2.5">
                    <Badge variant="outline" className="text-[10px] capitalize shrink-0 mt-0.5">
                      {p.participantType}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium truncate text-foreground">{p.displayName}</p>
                      <p className="text-muted-foreground mt-0.5">
                        Joined {new Date(p.joinedAt).toLocaleDateString()}
                        {p.removedAt && ` · Removed ${new Date(p.removedAt).toLocaleDateString()}`}
                      </p>
                      {p.unreadCount > 0 && (
                        <p className="text-amber-600 font-medium mt-0.5">{p.unreadCount} unread</p>
                      )}
                    </div>
                  </div>
                ))}
                {participants.length === 0 && (
                  <p className="text-xs text-muted-foreground text-center py-3">No participants yet</p>
                )}
              </div>
            </section>

            {/* Admin access history */}
            <section>
              <div className="flex items-center gap-2 mb-3">
                <Clock className="h-4 w-4 text-muted-foreground" />
                <h3 className="text-sm font-semibold">
                  {t('admin.chat.accessHistory')} ({accessHistory.length})
                </h3>
              </div>
              <div className="space-y-2">
                {accessHistory.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-3">
                    {t('admin.chat.noAccessHistory')}
                  </p>
                ) : (
                  accessHistory.map((a) => (
                    <div key={a.id} className="rounded-lg border px-3 py-2.5 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-mono truncate">{a.administratorId}</p>
                        {a.sentMessage && (
                          <Badge className="bg-purple-100 text-purple-700 text-[10px] py-0 px-1.5 shrink-0">
                            Sent msg
                          </Badge>
                        )}
                      </div>
                      <p className="capitalize text-muted-foreground">
                        {a.accessReason.replace(/_/g, ' ')}
                      </p>
                      <p className="text-muted-foreground">
                        {new Date(a.accessedAt).toLocaleString()}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </SheetContent>
      </Sheet>
    </AdminLayout>
  );
}
