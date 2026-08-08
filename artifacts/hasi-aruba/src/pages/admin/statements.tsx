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
import { Loader2, Receipt, RefreshCw, CheckCircle, XCircle } from 'lucide-react';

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
}

const STATUS_STYLES: Record<string, string> = {
  draft:             'bg-gray-100 text-gray-600 border-gray-200',
  issued:            'bg-blue-50 text-blue-700 border-blue-200',
  payment_submitted: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  paid:              'bg-green-50 text-green-700 border-green-200',
  overdue:           'bg-red-50 text-red-700 border-red-200',
  disputed:          'bg-orange-50 text-orange-700 border-orange-200',
  cancelled:         'bg-gray-100 text-gray-400 border-gray-200',
};

const STATUS_LABELS: Record<string, string> = {
  draft:             'Draft',
  issued:            'Issued',
  payment_submitted: 'Payment Submitted',
  paid:              'Paid',
  overdue:           'Overdue',
  disputed:          'Disputed',
  cancelled:         'Cancelled',
};

const FILTER_TABS = [
  { key: '', label: 'All' },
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
        headers: { Authorization: `Bearer ${token}` },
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
        const err = await res.json();
        setPayError(err.error ?? 'Failed to mark paid');
      }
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
                        {s.providerId.slice(0, 12)}…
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
                          {(s.status === 'issued' || s.status === 'payment_submitted' || s.status === 'overdue') && (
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
                          {(s.status === 'draft' || s.status === 'issued') && (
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
