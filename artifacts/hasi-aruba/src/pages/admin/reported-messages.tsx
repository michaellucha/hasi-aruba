import { useState, useEffect, useCallback } from 'react';
import { useLocation } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import {
  Loader2,
  Flag,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface Report {
  id: string;
  messageId: string;
  reportedByUserId: string | null;
  reason: string;
  explanation: string | null;
  status: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  /** Null when caller has not yet accessed the conversation */
  messageBody: string | null;
  messageSenderType: string | null;
  messageCreatedAt: string | null;
  conversationId: string | null;
  requestId: string | null;
  requestNumber: string | null;
  /** True only when the calling admin is an active participant in the conversation */
  callerIsParticipant: boolean;
}

const STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'dismissed', label: 'Dismissed' },
  { value: 'all', label: 'All' },
];

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-red-100 text-red-700 border-red-200',
  reviewed: 'bg-green-100 text-green-700 border-green-200',
  dismissed: 'bg-gray-100 text-gray-600 border-gray-200',
};

const PAGE_SIZE = 20;

export default function AdminReportedMessagesPage() {
  const [, navigate] = useLocation();
  const { token } = useAuth();
  const { t } = useI18n();
  const { toast } = useToast();

  const [reports, setReports] = useState<Report[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        status: statusFilter,
        page: String(page),
        limit: String(PAGE_SIZE),
      });
      const res = await fetch(`${API}/api/admin/reports?${params}`, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setReports(json.reports);
      setTotal(json.total);
    } catch (e) {
      toast({ title: 'Error', description: 'Failed to load reports', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, page]);

  useEffect(() => { load(); }, [load]);

  async function handleAction(reportId: string, action: 'reviewed' | 'dismissed') {
    setActionLoading(reportId);
    try {
      const res = await fetch(`${API}/api/admin/reports/${reportId}/review`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error('Failed');
      toast({ title: action === 'reviewed' ? t('admin.chat.markReviewed') : t('admin.chat.dismissReport') });
      await load();
    } catch {
      toast({ title: 'Error', description: 'Action failed', variant: 'destructive' });
    } finally {
      setActionLoading(null);
    }
  }

  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display text-3xl font-bold flex items-center gap-2">
              <Flag className="h-7 w-7 text-red-500" />
              {t('admin.reportedMessages')}
            </h1>
            <p className="text-muted-foreground mt-1">{t('admin.reportedMessagesHint')}</p>
          </div>
          <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Report count */}
        <p className="text-sm text-muted-foreground">
          {total} {total === 1 ? 'report' : 'reports'} found
        </p>

        {/* Reports list */}
        {loading ? (
          <div className="flex items-center justify-center h-48">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : reports.length === 0 ? (
          <Card>
            <CardContent className="py-16 text-center space-y-2">
              <Flag className="h-10 w-10 text-muted-foreground/30 mx-auto" />
              <p className="font-semibold text-muted-foreground">{t('admin.chat.noReports')}</p>
              <p className="text-sm text-muted-foreground">{t('admin.chat.noReportsHint')}</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {reports.map((r) => (
              <Card key={r.id} className={`border ${r.status === 'pending' ? 'border-red-200' : ''}`}>
                <CardContent className="pt-4 pb-4">
                  <div className="flex items-start gap-4">
                    <div className="flex-1 min-w-0 space-y-2">
                      {/* Status + reason */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge className={`text-xs border ${STATUS_COLORS[r.status] ?? 'bg-gray-100 text-gray-600'}`}>
                          {r.status}
                        </Badge>
                        <span className="text-sm font-medium capitalize">
                          {r.reason.replace(/_/g, ' ')}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {new Date(r.createdAt).toLocaleString()}
                        </span>
                      </div>

                      {/* Message context — only shown after admin has accessed the conversation */}
                      {r.messageBody ? (
                        <div className="bg-muted rounded-md px-3 py-2 text-sm">
                          <p className="text-xs text-muted-foreground mb-1 capitalize">
                            {r.messageSenderType} message
                            {r.messageCreatedAt && ` · ${new Date(r.messageCreatedAt).toLocaleString()}`}
                          </p>
                          <p className="whitespace-pre-wrap break-words line-clamp-3">{r.messageBody}</p>
                        </div>
                      ) : r.conversationId && !r.callerIsParticipant ? (
                        <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-700 flex items-center gap-2">
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                          Message content is private. Open the conversation to view it.
                        </div>
                      ) : null}

                      {/* Explanation */}
                      {r.explanation && (
                        <p className="text-sm text-muted-foreground italic">"{r.explanation}"</p>
                      )}

                      {/* Reporter + Job context */}
                      <div className="flex items-center gap-4 text-xs text-muted-foreground flex-wrap">
                        {r.reportedByUserId && (
                          <span>Reporter: <code className="font-mono">{r.reportedByUserId}</code></span>
                        )}
                        {r.requestNumber && (
                          <span>Request: <strong>{r.requestNumber}</strong></span>
                        )}
                        {r.reviewedBy && (
                          <span>Reviewed by: {r.reviewedBy}</span>
                        )}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col gap-2 shrink-0">
                      {r.conversationId && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-xs h-7 px-2"
                          onClick={() => navigate(`/admin/conversations/${r.conversationId}`)}
                        >
                          <ExternalLink className="h-3 w-3 mr-1" />
                          {t('admin.chat.viewConversation')}
                        </Button>
                      )}
                      {r.status === 'pending' && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-xs h-7 px-2 text-green-700 border-green-300 hover:bg-green-50"
                            disabled={actionLoading === r.id}
                            onClick={() => handleAction(r.id, 'reviewed')}
                          >
                            {actionLoading === r.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3 w-3 mr-1" />
                            )}
                            {t('admin.chat.markReviewed')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-xs h-7 px-2"
                            disabled={actionLoading === r.id}
                            onClick={() => handleAction(r.id, 'dismissed')}
                          >
                            {actionLoading === r.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <XCircle className="h-3 w-3 mr-1" />
                            )}
                            {t('admin.chat.dismissReport')}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-3">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-sm text-muted-foreground">
              Page {page} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page === totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
