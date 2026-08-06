import { useState, useEffect, useCallback } from 'react';
import { useLocation, Link } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, TrendingUp, AlertCircle, ChevronRight, Receipt } from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface BillingRow {
  providerId: string;
  providerName: string | null;
  accrued: number;
  invoiced: number;
  paid: number;
  unbilledCount: number;
}

interface BillingSummary {
  month: string;
  rows: BillingRow[];
  totals: { accrued: number; invoiced: number; paid: number };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function fmt(n: number) {
  return `AWG ${n.toFixed(2)}`;
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AdminBillingSummaryPage() {
  const [, navigate] = useLocation();
  const { token } = useAuth();

  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState<BillingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchSummary = useCallback(async (m: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/billing-summary?month=${m}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setData(await res.json());
      } else {
        setError('Failed to load billing summary.');
      }
    } catch {
      setError('Network error loading billing summary.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchSummary(month);
  }, [fetchSummary, month]);

  const handleMonthChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.value) setMonth(e.target.value);
  };

  const rows = data?.rows ?? [];
  const totals = data?.totals;

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between flex-wrap gap-4">
          <div>
            <h1 className="font-display text-3xl font-bold">Billing</h1>
            <p className="text-muted-foreground text-sm mt-1">
              Provider fee accrual and statement status by month
            </p>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {/* View all invoices link */}
            <Link href="/admin/statements">
              <Button variant="outline" className="gap-2 h-9">
                <Receipt className="h-4 w-4" />
                View all invoices
                <ChevronRight className="h-4 w-4" />
              </Button>
            </Link>
            {/* Month picker */}
            <div className="flex items-center gap-2">
              <label htmlFor="month-picker" className="text-sm font-medium text-muted-foreground whitespace-nowrap">
                Period
              </label>
              <input
                id="month-picker"
                type="month"
                value={month}
                onChange={handleMonthChange}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              />
            </div>
          </div>
        </div>

        {/* Summary bar */}
        {totals && !loading && (
          <div className="grid grid-cols-3 gap-4">
            {[
              { label: 'Total Accrued', value: fmt(totals.accrued), color: 'text-foreground' },
              { label: 'Outstanding', value: fmt(totals.invoiced), color: 'text-amber-600' },
              { label: 'Paid This Month', value: fmt(totals.paid), color: 'text-emerald-700' },
            ].map(({ label, value, color }) => (
              <Card key={label}>
                <CardContent className="py-4 px-5">
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">{label}</p>
                  <p className={`text-xl font-bold tabular-nums mt-1 ${color}`}>{value}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Content */}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <div className="flex items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-5 py-4 text-destructive text-sm">
            <AlertCircle className="h-5 w-5 shrink-0" />
            {error}
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-20">
            <TrendingUp className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No billing activity for {month}</p>
            <p className="text-sm text-muted-foreground mt-1">No fee entries or statements found for this period.</p>
          </div>
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Provider</th>
                    <th className="px-4 py-3 text-right font-medium text-muted-foreground">Accrued</th>
                    <th className="px-4 py-3 text-right font-medium text-muted-foreground">Outstanding</th>
                    <th className="px-4 py-3 text-right font-medium text-muted-foreground">Paid</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map(row => (
                    <tr
                      key={row.providerId}
                      className="hover:bg-muted/20 transition-colors cursor-pointer"
                      onClick={() =>
                        navigate(`/admin/statements?providerId=${row.providerId}`)
                      }
                    >
                      <td className="px-4 py-3 font-medium">
                        {row.providerName ?? (
                          <span className="text-muted-foreground font-mono text-xs">{row.providerId.slice(0, 12)}…</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {fmt(row.accrued)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {row.invoiced > 0
                          ? <span className="text-amber-600 font-medium">{fmt(row.invoiced)}</span>
                          : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {row.paid > 0
                          ? <span className="text-emerald-700 font-medium">{fmt(row.paid)}</span>
                          : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-4 py-3">
                        {row.unbilledCount > 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
                            {row.unbilledCount} unbilled
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-50 text-green-700 border border-green-200">
                            All billed
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </td>
                    </tr>
                  ))}
                </tbody>
                {/* Totals footer */}
                {totals && (
                  <tfoot>
                    <tr className="border-t bg-muted/30 font-semibold">
                      <td className="px-4 py-3 text-muted-foreground">
                        Total — {rows.length} provider{rows.length !== 1 ? 's' : ''}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{fmt(totals.accrued)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-amber-600">{fmt(totals.invoiced)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-emerald-700">{fmt(totals.paid)}</td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </Card>
        )}
      </div>
    </AdminLayout>
  );
}
