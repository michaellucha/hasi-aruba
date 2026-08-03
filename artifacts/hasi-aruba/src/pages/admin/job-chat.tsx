import { useState, useEffect, useRef } from 'react';
import { useParams, useLocation } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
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
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import {
  Loader2,
  MessageSquare,
  ShieldCheck,
  Users,
  Clock,
  AlertTriangle,
  ArrowLeft,
  Send,
  Flag,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface Message {
  id: string;
  conversationId: string;
  senderType: string;
  senderUserId: string | null;
  messageType: string;
  body: string | null;
  editedAt: string | null;
  removedAt: string | null;
  createdAt: string;
  attachments: Attachment[];
  reports: Report[];
}

interface Attachment {
  id: string;
  storageKey: string;
  mediaType: string;
  originalFileName: string | null;
  fileSize: number | null;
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

interface Participant {
  id: string;
  conversationId: string;
  participantType: string;
  userId: string | null;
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

interface Conversation {
  id: string;
  jobType: string;
  requestId: string | null;
  directAssignmentId: string | null;
  conversationStatus: string;
  createdAt: string;
  closedAt: string | null;
}

interface ConversationData {
  conversation: Conversation;
  participants: Participant[];
  /** Omitted by the API when the calling admin is not yet a participant */
  messages?: Message[];
  accessHistory: AdminAccess[];
  isParticipant: boolean;
}

const ACCESS_REASONS = [
  { value: 'support', label: 'Customer Support' },
  { value: 'reported_issue', label: 'Reported Issue' },
  { value: 'dispute', label: 'Dispute Resolution' },
  { value: 'safety', label: 'Safety Concern' },
  { value: 'technical', label: 'Technical Investigation' },
];

const STATUS_COLORS: Record<string, string> = {
  active: 'bg-green-100 text-green-700',
  read_only: 'bg-amber-100 text-amber-700',
  cancelled: 'bg-red-100 text-red-700',
};

const SENDER_COLORS: Record<string, string> = {
  admin: 'bg-purple-100 border-purple-200',
  staff: 'bg-purple-100 border-purple-200',
  provider: 'bg-blue-50 border-blue-100',
  customer: 'bg-gray-50 border-gray-200',
  system: 'bg-yellow-50 border-yellow-100',
};

function formatRelative(dateStr: string) {
  const d = new Date(dateStr);
  return d.toLocaleString();
}

function MessageBubble({
  message,
  onReviewReport,
}: {
  message: Message;
  onReviewReport: (reportId: string, action: 'reviewed' | 'dismissed') => void;
}) {
  const isAdmin = message.senderType === 'admin' || message.senderType === 'staff';
  const isSystem = message.senderType === 'system';
  const pendingReports = message.reports.filter((r) => r.status === 'pending');

  return (
    <div className={`rounded-lg border px-4 py-3 text-sm ${SENDER_COLORS[message.senderType] ?? 'bg-gray-50 border-gray-200'}`}>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-2">
          {isAdmin && (
            <Badge className="bg-purple-600 text-white text-[10px] py-0 px-1.5 flex items-center gap-1">
              <ShieldCheck className="h-3 w-3" />
              Hasi Support
            </Badge>
          )}
          {isSystem && (
            <Badge variant="outline" className="text-[10px] py-0 px-1.5">System</Badge>
          )}
          {!isAdmin && !isSystem && (
            <Badge variant="outline" className="text-[10px] py-0 px-1.5 capitalize">
              {message.senderType}
            </Badge>
          )}
          {message.senderUserId && (
            <span className="text-xs text-muted-foreground font-mono truncate max-w-[120px]">
              {message.senderUserId}
            </span>
          )}
        </div>
        <span className="text-xs text-muted-foreground shrink-0">
          {formatRelative(message.createdAt)}
        </span>
      </div>

      {message.removedAt ? (
        <p className="text-muted-foreground italic">Message removed</p>
      ) : (
        <p className="whitespace-pre-wrap break-words">{message.body}</p>
      )}

      {message.editedAt && !message.removedAt && (
        <p className="text-[10px] text-muted-foreground mt-1">(edited)</p>
      )}

      {message.attachments.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {message.attachments.map((a) => (
            <span key={a.id} className="text-xs bg-white border rounded px-2 py-1 text-muted-foreground">
              📎 {a.originalFileName ?? a.mediaType} {a.fileSize ? `(${Math.round(a.fileSize / 1024)}KB)` : ''}
            </span>
          ))}
        </div>
      )}

      {pendingReports.length > 0 && (
        <div className="mt-3 border-t pt-2 space-y-2">
          {pendingReports.map((r) => (
            <div key={r.id} className="flex items-start gap-2">
              <Flag className="h-3.5 w-3.5 text-red-500 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-red-700">
                  Reported: {r.reason.replace(/_/g, ' ')}
                </p>
                {r.explanation && (
                  <p className="text-xs text-muted-foreground">{r.explanation}</p>
                )}
              </div>
              <div className="flex gap-1 shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 text-[10px] px-2 text-green-700 border-green-300 hover:bg-green-50"
                  onClick={() => onReviewReport(r.id, 'reviewed')}
                >
                  <CheckCircle2 className="h-3 w-3 mr-1" />
                  Reviewed
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 text-[10px] px-2 text-gray-600 border-gray-300 hover:bg-gray-50"
                  onClick={() => onReviewReport(r.id, 'dismissed')}
                >
                  <XCircle className="h-3 w-3 mr-1" />
                  Dismiss
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AdminJobChatPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const [, navigate] = useLocation();
  const { token } = useAuth();
  const { t } = useI18n();
  const { toast } = useToast();

  const [data, setData] = useState<ConversationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showAccessModal, setShowAccessModal] = useState(false);
  const [accessReason, setAccessReason] = useState('');
  const [accessLoading, setAccessLoading] = useState(false);

  const [messageBody, setMessageBody] = useState('');
  const [sending, setSending] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  async function load() {
    try {
      const res = await fetch(`${API}/api/admin/jobs/${jobId}/conversations`, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load conversation');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [jobId]);

  useEffect(() => {
    if (data) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [data?.messages?.length]);

  async function handleAccessConversation() {
    if (!accessReason) return;
    setAccessLoading(true);
    try {
      const res = await fetch(`${API}/api/admin/jobs/${jobId}/conversations/access`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: accessReason }),
      });
      if (!res.ok) {
        const j = await res.json();
        throw new Error(j.error ?? 'Failed to access conversation');
      }
      toast({ title: t('admin.chat.accessGranted'), description: t('admin.chat.accessGrantedHint') });
      setShowAccessModal(false);
      await load();
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setAccessLoading(false);
    }
  }

  async function handleSendMessage() {
    if (!messageBody.trim()) return;
    setSending(true);
    try {
      const res = await fetch(`${API}/api/jobs/${jobId}/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ body: messageBody.trim() }),
      });
      if (!res.ok) {
        const j = await res.json();
        throw new Error(j.error ?? 'Failed to send');
      }
      setMessageBody('');
      await load();
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setSending(false);
    }
  }

  async function handleReviewReport(reportId: string, action: 'reviewed' | 'dismissed') {
    try {
      const res = await fetch(`${API}/api/admin/reports/${reportId}/review`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error('Failed to update report');
      toast({ title: t('admin.chat.reportUpdated') });
      await load();
    } catch (e) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    }
  }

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
          <Card>
            <CardContent className="pt-6 text-center text-muted-foreground">
              {error ?? 'Conversation not found'}
            </CardContent>
          </Card>
        </div>
      </AdminLayout>
    );
  }

  const { conversation, participants, messages = [], accessHistory, isParticipant } = data;
  const pendingReports = messages.flatMap((m) => m.reports.filter((r) => r.status === 'pending'));

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-5xl">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => history.back()}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            {t('common.back')}
          </Button>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-2xl font-bold">{t('admin.chat.title')}</h1>
              <Badge className={STATUS_COLORS[conversation.conversationStatus] ?? 'bg-gray-100 text-gray-700'}>
                {conversation.conversationStatus}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground font-mono mt-0.5">{jobId}</p>
          </div>
          {!isParticipant && (
            <Button onClick={() => setShowAccessModal(true)} className="shrink-0">
              <ShieldCheck className="h-4 w-4 mr-2" />
              {t('admin.chat.accessConversation')}
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main: messages */}
          <div className="lg:col-span-2 space-y-4">
            {/* Access gate if not yet a participant */}
            {!isParticipant && (
              <Card className="border-amber-200 bg-amber-50">
                <CardContent className="pt-6 text-center space-y-3">
                  <ShieldCheck className="h-10 w-10 text-amber-500 mx-auto" />
                  <p className="font-semibold text-amber-800">{t('admin.chat.notParticipant')}</p>
                  <p className="text-sm text-amber-700">{t('admin.chat.notParticipantHint')}</p>
                  <Button onClick={() => setShowAccessModal(true)}>
                    {t('admin.chat.accessConversation')}
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* Message timeline */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <MessageSquare className="h-4 w-4" />
                  {t('admin.chat.messageTimeline')} ({messages.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 max-h-[600px] overflow-y-auto">
                {messages.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">{t('admin.chat.noMessages')}</p>
                ) : (
                  messages.map((m) => (
                    <MessageBubble key={m.id} message={m} onReviewReport={handleReviewReport} />
                  ))
                )}
                <div ref={messagesEndRef} />
              </CardContent>
            </Card>

            {/* Composer — only when admin is participant and conversation active */}
            {isParticipant && conversation.conversationStatus === 'active' && (
              <Card className="border-purple-200">
                <CardContent className="pt-4 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-medium text-purple-700">
                    <ShieldCheck className="h-4 w-4" />
                    {t('admin.chat.sendAsSupport')}
                  </div>
                  <Textarea
                    value={messageBody}
                    onChange={(e) => setMessageBody(e.target.value)}
                    placeholder={t('admin.chat.composerPlaceholder')}
                    rows={3}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleSendMessage();
                    }}
                  />
                  <div className="flex justify-end">
                    <Button onClick={handleSendMessage} disabled={sending || !messageBody.trim()}>
                      {sending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
                      {t('admin.chat.send')}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          {/* Sidebar */}
          <div className="space-y-4">
            {/* Pending reports */}
            {pendingReports.length > 0 && (
              <Card className="border-red-200 bg-red-50">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2 text-red-700">
                    <AlertTriangle className="h-4 w-4" />
                    {t('admin.chat.pendingReports')} ({pendingReports.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {pendingReports.map((r) => (
                    <div key={r.id} className="text-xs bg-white rounded p-2 border border-red-100">
                      <p className="font-medium capitalize">{r.reason.replace(/_/g, ' ')}</p>
                      {r.explanation && <p className="text-muted-foreground mt-0.5">{r.explanation}</p>}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* Participants */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Users className="h-4 w-4" />
                  {t('admin.chat.participants')} ({participants.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {participants.map((p) => (
                  <div key={p.id} className="flex items-start gap-2 text-xs">
                    <Badge variant="outline" className="text-[10px] capitalize shrink-0">
                      {p.participantType}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      <p className="font-mono truncate">{p.userId ?? '(guest)'}</p>
                      <p className="text-muted-foreground">
                        Joined: {new Date(p.joinedAt).toLocaleDateString()}
                        {p.removedAt && ` · Removed: ${new Date(p.removedAt).toLocaleDateString()}`}
                      </p>
                      {p.unreadCount > 0 && (
                        <p className="text-amber-600 font-medium">{p.unreadCount} unread</p>
                      )}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Admin access history */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Clock className="h-4 w-4" />
                  {t('admin.chat.accessHistory')} ({accessHistory.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {accessHistory.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t('admin.chat.noAccessHistory')}</p>
                ) : (
                  accessHistory.map((a) => (
                    <div key={a.id} className="text-xs border rounded p-2 space-y-1">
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
                      <p className="text-muted-foreground">{new Date(a.accessedAt).toLocaleString()}</p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Access reason modal */}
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
              <Button onClick={handleAccessConversation} disabled={!accessReason || accessLoading}>
                {accessLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                {t('admin.chat.confirmAccess')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AdminLayout>
  );
}
