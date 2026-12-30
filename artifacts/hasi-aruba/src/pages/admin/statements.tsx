import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, Receipt, RefreshCw, CheckCircle, XCircle, Eye, FileDown, Send } from 'lucide-react';
import { Input } from '@/components/ui/input';

interface Statement {
  id: string;
  statementNumber: string;
  providerId: string;
  periodStart: string;
  periodEnd: string;
  totalDueAwg: number;
  status: string;
  paidAt: string | null;
  paidVerifiedBy: string | null;
  notes: string | null;
  createdAt: string;
  providerName?: string | null;
  pdfUrl?: string | null;
  paymentUrl?: string | null;
}
interface StatementItem { id: string; jobNumber: string | null; propertyName: string | null; description: string; amountDue: number; source: string; labourAmount: number | null; materialsAmount: number | null; feeRate: number | null; }

const STATUS_STYLES: Record<string, string> = {
  draft:             'bg-gray-100 text-gray-600 border-gray-200',
  pending_payment:   'bg-blue-50 text-blue-700 border-blue-200',
  issued:            'bg-blue-50 text-blue-700 border-blue-200',
  payment_submitted: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  paid:              'bg-green-50 text-green-700 border-green-200',
  overdue:           'bg-red-50 text-red-700 border-red-200',
  disputed:          'bg-orange-50 text-orange-700 border-orange-200',
  cancelled:         'bg-gray-100 text-gray-400 border-gray-200',
};

const STATUS_LABELS: Record<string, string> = {
  draft:             'Draft',
  pending_payment:   'Pending payment',
  issued:            'Issued',
  payment_submitted: 'Payment Submitted',
  paid:              'Paid',
  overdue:           'Overdue',
  disputed:          'Disputed',
  cancelled:         'Cancelled',
};

const FILTER_TABS = [
  { key: '', label: 'All' },
  { key: 'draft', label: 'Drafts' },
  { key: 'pending_payment', label: 'Pending payment' },
  { key: 'issued', label: 'Issued' },
  { key: 'payment_submitted', label: 'Payment Submitted' },
  { key: 'paid', label: 'Paid' },
  { key: 'overdue', label: 'Overdue' },
];

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${STATUS_STYLES[status] ?? 'bg-gray-100 text-gray-600 border-gray-200'}`}>
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

const PAGE_SIZE = 20;

export default function AdminStatementsPage() {
  const { token } = useAuth();
  const [filter, setFilter] = useState('');
  const [statements, setStatements] = useState<Statement[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  // Generate
  const [generating, setGenerating] = useState(false);
  const [generateResult, setGenerateResult] = useState<{ generated: number } | null>(null);
  const [generateError, setGenerateError] = useState('');

  // Mark paid confirm
  const [payTarget, setPayTarget] = useState<Statement | null>(null);
  const [payLoading, setPayLoading] = useState(false);
  const [payError, setPayError] = useState('');

  // Void (cancel) accidentally-generated statement
  const [voidTarget, setVoidTarget] = useState<Statement | null>(null);
  const [voidLoading, setVoidLoading] = useState(false);
  const [voidError, setVoidError] = useState('');
  const [detail, setDetail] = useState<{ statement: Statement; items: StatementItem[] } | null>(null);
  const [issueTarget, setIssueTarget] = useState<Statement | null>(null);
  const [paymentUrl, setPaymentUrl] = useState('');
  const [issueError, setIssueError] = useState('');
  const [issueLoading, setIssueLoading] = useState(false);

  const fetchStatements = useCallback(async (p = page, f = filter) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(p), limit: String(PAGE_SIZE) });
      if (f) params.set('status', f);
      const res = await fetch(`/api/admin/statements?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setStatements(data.statements ?? []);
        setTotal(data.total ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [token, page, filter]);

  useEffect(() => {
    setPage(1);
    fetchStatements(1, filter);
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchStatements(page, filter);
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  const generateStatements = async () => {
    setGenerating(true);
    setGenerateResult(null);
    setGenerateError('');
    try {
      const res = await fetch('/api/admin/statements/generate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        // No month filter: include released historical fees as settlement backlog.
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const data = await res.json();
        setGenerateResult({ generated: data.generated });
        fetchStatements(1, filter);
      } else {
        const err = await res.json();
        setGenerateError(err.error ?? 'Generation failed');
      }
    } finally {
      setGenerating(false);
    }
  };

  const openDetail = async (statement: Statement) => {
    const res = await fetch(`/api/admin/statements/${statement.id}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) setDetail(await res.json());
  };
  const excludeItem = async (itemId: string) => {
    if (!detail) return;
    const res = await fetch(`/api/admin/statements/${detail.statement.id}/items/${itemId}/exclude`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) { await openDetail(detail.statement); fetchStatements(); }
  };
  const issueStatement = async () => {
    if (!issueTarget) return;
    setIssueLoading(true); setIssueError('');
    const res = await fetch(`/api/admin/statements/${issueTarget.id}/issue`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ paymentUrl }) });
    if (res.ok) { setIssueTarget(null); setPaymentUrl(''); fetchStatements(); }
    else { const body = await res.json().catch(() => ({})); setIssueError(body.error ?? 'Could not release statement'); }
    setIssueLoading(false);
  };
  const downloadPdf = async (id: string) => {
    const res = await fetch(`/api/admin/statements/${id}/pdf`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) { const { url } = await res.json(); window.open(url, '_blank', 'noopener,noreferrer'); }
  };
  const resendPaymentRequest = async (id: string) => {
    const res = await fetch(`/api/admin/statements/${id}/send-payment-request`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) { setGenerateResult({ generated: 0 }); fetchStatements(); }
    else { const body = await res.json().catch(() => ({})); setGenerateError(body.error ?? 'Could not resend the payment request'); }
  };

  const markPaid = async () => {
    if (!payTarget) return;
    setPayLoading(true);
    setPayError('');
    try {
      const res = await fetch(`/api/admin/statements/${payTarget.id}/paid`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setStatements(prev => prev.map(s =>
          s.id === payTarget.id ? { ...s, status: 'paid', paidAt: new Date().toISOString() } : s
        ));
        setPayTarget(null);
      } else {
        // A server crash answers with HTML, not JSON: still show a message.
        const err = await res.json().catch(() => ({}));
        setPayError(err.error ?? 'Could not mark this statement as paid. Please try again.');
      }
    } catch {
      setPayError('Could not reach the server. Please check your connection and try again.');
    } finally {
      setPayLoading(false);
    }
  };

  const voidStatement = async () => {
    if (!voidTarget) return;
    setVoidLoading(true);
    setVoidError('');
    try {
      const res = await fetch(`/api/admin/statements/${voidTarget.id}/void`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setStatements(prev =>
          prev.map(s => s.id === voidTarget.id ? { ...s, status: 'cancelled' } : s)
        );
        setVoidTarget(null);
        // Refresh to sync unbilledCount in billing summary
        fetchStatements(page, filter);
      } else {
        const err = await res.json();
        setVoidError(err.error ?? 'Failed to void statement');
      }
    } finally {
      setVoidLoading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl font-bold">Statements</h1>
            <p className="text-muted-foreground text-sm mt-1">{total} total statements</p>
          </div>
          <Button onClick={generateStatements} disabled={generating} variant="outline">
            {generating
              ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              : <RefreshCw className="h-4 w-4 mr-2" />}
            Generate Statements
          </Button>
        </div>

        {/* Generate result / error */}
        {generateResult && (
          <div className="rounded-lg bg-green-50 border border-green-200 px-4 py-3 text-sm text-green-700 flex items-center gap-2">
            <CheckCircle className="h-4 w-4 shrink-0" />
            {generateResult.generated === 0
              ? 'No new statements to generate — all fees are already billed.'
              : `Generated ${generateResult.generated} new statement${generateResult.generated !== 1 ? 's' : ''}.`}
          </div>
        )}
        {generateError && (
          <div className="rounded-lg bg-destructive/10 border border-destructive/20 px-4 py-3 text-sm text-destructive">
            {generateError}
          </div>
        )}

        {/* Filter tabs */}
        <div className="flex gap-1 border-b flex-wrap">
          {FILTER_TABS.map(tab => (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                filter === tab.key
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Table */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : statements.length === 0 ? (
          <div className="text-center py-16">
            <Receipt className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No statements found</p>
            {!filter && <p className="text-sm text-muted-foreground mt-1">Click "Generate Statements" to create statements for the current billing period.</p>}
          </div>
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Statement #</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Provider</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Period</th>
                    <th className="px-4 py-3 text-right font-medium text-muted-foreground">Amount</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-4 py-3 text-right font-medium text-muted-foreground">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {statements.map(s => (
                    <tr key={s.id} className="hover:bg-muted/20 transition-colors">
                      <td className="px-4 py-3">
                        <code className="text-xs bg-muted px-1.5 py-0.5 rounded">{s.statementNumber}</code>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground font-mono text-xs">
                        {s.providerName ?? s.providerId.slice(0, 12)}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-xs">
                        {s.periodStart} – {s.periodEnd}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold">
                        AWG {s.totalDueAwg.toFixed(2)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={s.status} />
                        {s.paidAt && (
                          <div className="text-xs text-muted-foreground mt-0.5">
                            {new Date(s.paidAt).toLocaleDateString()}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button size="sm" variant="ghost" onClick={() => openDetail(s)} title="Review statement"><Eye className="h-4 w-4" /></Button>
                          {s.pdfUrl && <Button size="sm" variant="ghost" onClick={() => downloadPdf(s.id)} title="Download PDF"><FileDown className="h-4 w-4" /></Button>}
                          {s.status === 'draft' && (
                            <Button size="sm" variant="outline" onClick={() => { setIssueTarget(s); setPaymentUrl(s.paymentUrl ?? ''); setIssueError(''); }} className="gap-1.5 text-blue-700 border-blue-300">
                              <Send className="h-3.5 w-3.5" /> Request payment
                            </Button>
                          )}
                          {(s.status === 'pending_payment' || s.status === 'issued' || s.status === 'payment_submitted' || s.status === 'overdue') && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => { setPayTarget(s); setPayError(''); }}
                              className="gap-1.5 text-green-700 border-green-300 hover:bg-green-50"
                            >
                              <CheckCircle className="h-3.5 w-3.5" />
                              Mark Paid
                            </Button>
                          )}
                          {s.status === 'pending_payment' && (
                            <Button size="sm" variant="outline" onClick={() => resendPaymentRequest(s.id)} className="gap-1.5">
                              <Send className="h-3.5 w-3.5" /> Resend
                            </Button>
                          )}
                          {s.status === 'draft' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => { setVoidTarget(s); setVoidError(''); }}
                              className="gap-1.5 text-destructive border-destructive/30 hover:bg-destructive/5"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Void
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between text-sm">
            <Button variant="outline" size="sm" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1 || loading}>
              Previous
            </Button>
            <span className="text-muted-foreground">Page {page} of {totalPages}</span>
            <Button variant="outline" size="sm" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages || loading}>
              Next
            </Button>
          </div>
        )}
      </div>

      {/* Void statement confirm dialog */}
      <Dialog open={!!voidTarget} onOpenChange={open => { if (!open) setVoidTarget(null); }}>
        <DialogContent className="max-w-sm">
          {voidTarget && (
            <>
              <DialogHeader>
                <DialogTitle>Void this statement?</DialogTitle>
                <DialogDescription>
                  Statement <strong>{voidTarget.statementNumber}</strong> — AWG {voidTarget.totalDueAwg.toFixed(2)} will be cancelled and its fee entries reset to unbilled so they can be included in the next Generate Statements run.
                </DialogDescription>
              </DialogHeader>
              {voidError && <p className="text-sm text-destructive">{voidError}</p>}
              <div className="flex gap-2 mt-2">
                <Button onClick={voidStatement} disabled={voidLoading} variant="destructive" className="gap-2">
                  {voidLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                  <XCircle className="h-4 w-4" />
                  Void Statement
                </Button>
                <Button variant="ghost" onClick={() => setVoidTarget(null)} disabled={voidLoading}>Cancel</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!detail} onOpenChange={open => { if (!open) setDetail(null); }}>
        <DialogContent className="max-w-3xl">
          {detail && <>
            <DialogHeader><DialogTitle>{detail.statement.statementNumber} review</DialogTitle><DialogDescription>Fee entries are frozen as a review draft until payment is requested.</DialogDescription></DialogHeader>
            <div className="max-h-[55vh] overflow-auto divide-y border rounded-md">
              {detail.items.map(item => <div key={item.id} className="p-3 flex items-start justify-between gap-3 text-sm">
                <div><p className="font-medium">{item.jobNumber ?? 'Service fee'} {item.propertyName ? `· ${item.propertyName}` : ''}</p><p className="text-muted-foreground">{item.description} · Labour AWG {Number(item.labourAmount ?? 0).toFixed(2)} · Materials AWG {Number(item.materialsAmount ?? 0).toFixed(2)} {item.feeRate != null ? `· ${item.feeRate}% labour fee` : ''}</p></div>
                <div className="text-right shrink-0"><p className="font-semibold">AWG {Number(item.amountDue).toFixed(2)}</p>{detail.statement.status === 'draft' && <Button variant="ghost" size="sm" onClick={() => excludeItem(item.id)} className="text-destructive">Exclude</Button>}</div>
              </div>)}
            </div>
          </>}
        </DialogContent>
      </Dialog>

      <Dialog open={!!issueTarget} onOpenChange={open => { if (!open) setIssueTarget(null); }}>
        <DialogContent className="max-w-sm">{issueTarget && <>
          <DialogHeader><DialogTitle>Request payment</DialogTitle><DialogDescription>Releasing this statement sends the provider a secure, read-only statement link and marks its fees billed.</DialogDescription></DialogHeader>
          <Input value={paymentUrl} onChange={e => setPaymentUrl(e.target.value)} placeholder="https://payment-link.example" type="url" />
          {issueError && <p className="text-sm text-destructive">{issueError}</p>}
          <div className="flex gap-2"><Button onClick={issueStatement} disabled={issueLoading || !paymentUrl}>{issueLoading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}Send payment request</Button><Button variant="ghost" onClick={() => setIssueTarget(null)}>Cancel</Button></div>
        </>}</DialogContent>
      </Dialog>

      {/* Mark Paid confirm dialog */}
      <Dialog open={!!payTarget} onOpenChange={open => { if (!open) setPayTarget(null); }}>
        <DialogContent className="max-w-sm">
          {payTarget && (
            <>
              <DialogHeader>
                <DialogTitle>Mark statement as paid?</DialogTitle>
                <DialogDescription>
                  Statement <strong>{payTarget.statementNumber}</strong> — AWG {payTarget.totalDueAwg.toFixed(2)}.
                  This action cannot be undone.
                </DialogDescription>
              </DialogHeader>
              {payError && <p className="text-sm text-destructive">{payError}</p>}
              <div className="flex gap-2 mt-2">
                <Button onClick={markPaid} disabled={payLoading} className="gap-2 bg-green-600 hover:bg-green-700">
                  {payLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                  <CheckCircle className="h-4 w-4" />
                  Confirm Paid
                </Button>
                <Button variant="ghost" onClick={() => setPayTarget(null)} disabled={payLoading}>Cancel</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
