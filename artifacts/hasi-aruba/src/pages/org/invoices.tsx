/**
 * /org/invoices — monthly invoice list for the org portal.
 *
 * API: GET /api/org/invoices?month=&year=&status= → OrgInvoice[]
 *
 * Groups by invoiceType (service type). Supports ?status=unpaid|paid deep-links
 * from the dashboard. Month/year selector with prev/next navigation.
 */
import { useState, useEffect, useCallback } from 'react';
import { Link, useSearch } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, ChevronLeft, ChevronRight, Receipt, CheckCircle2, Clock } from 'lucide-react';
import { format, addMonths, subMonths } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface InvoiceJob {
  assignmentId: string;
  assignmentNumber: string | null;
  propertyName: string | null;
  title: string | null;
  categoryId: string | null;
  amount: number;
}

interface OrgInvoice {
  id: string;
  invoiceNumber: string | null;
  invoiceType: string;
  billingPeriod: string | null;
  invoiceDate: string | null;
  orgStatus: 'paid' | 'unpaid';
  totalAmount: number;
  currency: string;
  paidAt: string | null;
  hasPdf: boolean;
  jobs: InvoiceJob[];
}

const SERVICE_TYPE_LABELS: Record<string, string> = {
  general_maintenance: 'Maintenance',
  air_conditioning: 'AC Service',
};

function serviceLabel(type: string): string {
  return SERVICE_TYPE_LABELS[type] ?? type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function formatAmount(amount: number, currency: string): string {
  return `${currency} ${amount.toFixed(2)}`;
}

function StatusBadge({ status }: { status: 'paid' | 'unpaid' }) {
  if (status === 'paid') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-green-50 text-green-700 border border-green-200">
        <CheckCircle2 className="h-3 w-3" />
        Paid ✓
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-yellow-50 text-yellow-700 border border-yellow-200">
      <Clock className="h-3 w-3" />
      To Be Paid
    </span>
  );
}

export default function OrgInvoicesPage() {
  const { token } = useOrgAuth();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const initialStatus = params.get('status') ?? '';

  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [statusFilter, setStatusFilter] = useState<'' | 'unpaid' | 'paid'>(
    (initialStatus === 'unpaid' || initialStatus === 'paid') ? initialStatus as 'unpaid' | 'paid' : '',
  );
  const [invoices, setInvoices] = useState<OrgInvoice[]>([]);
  const [loading, setLoading] = useState(true);

  const month = currentDate.getMonth() + 1;
  const year = currentDate.getFullYear();

  const authHeaders = { Authorization: `Bearer ${token}` };

  const fetchInvoices = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        month: String(month),
        year: String(year),
      });
      if (statusFilter) qs.set('status', statusFilter);
      const res = await fetch(`${API}/api/org/invoices?${qs}`, { headers: authHeaders });
      if (!res.ok) { setInvoices([]); return; }
      const data = await res.json() as OrgInvoice[];
      setInvoices(Array.isArray(data) ? data : []);
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, month, year, statusFilter]);

  useEffect(() => { void fetchInvoices(); }, [fetchInvoices]);

  // Group by invoiceType
  const groups = invoices.reduce<Record<string, OrgInvoice[]>>((acc, inv) => {
    const key = inv.invoiceType ?? 'general_maintenance';
    if (!acc[key]) acc[key] = [];
    acc[key].push(inv);
    return acc;
  }, {});

  const STATUS_TABS = [
    { label: 'All', value: '' },
    { label: 'To Be Paid', value: 'unpaid' },
    { label: 'Paid', value: 'paid' },
  ] as const;

  return (
    <OrgLayout title="Invoices">
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200/80">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#062B4F]">Invoices & Billing</h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              Monthly consolidated statements and itemized job charges.
            </p>
          </div>
        </div>

        {/* Month/year selector */}
        <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-slate-200 shadow-2xs">
          <Button
            variant="outline"
            size="sm"
            className="h-8.5 px-2.5 text-xs font-semibold gap-1"
            onClick={() => setCurrentDate(d => subMonths(d, 1))}
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" /> Previous Month
          </Button>
          <span className="font-display font-bold text-sm sm:text-base text-[#062B4F]">
            {format(currentDate, 'MMMM yyyy')}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="h-8.5 px-2.5 text-xs font-semibold gap-1"
            onClick={() => setCurrentDate(d => addMonths(d, 1))}
            aria-label="Next month"
          >
            Next Month <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        {/* Status filter tabs */}
        <div className="flex gap-1 mb-5 overflow-x-auto pb-1">
          {STATUS_TABS.map(t => (
            <button
              key={t.value}
              onClick={() => setStatusFilter(t.value)}
              className={`shrink-0 px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                statusFilter === t.value ? 'text-white' : 'bg-muted text-muted-foreground hover:text-foreground'
              }`}
              style={statusFilter === t.value ? { background: '#10A6A6' } : {}}
            >
              {t.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
          </div>
        ) : invoices.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="py-14 text-center">
              <Receipt className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
              <p className="font-medium mb-1">No invoices for {format(currentDate, 'MMMM yyyy')}</p>
              <p className="text-sm text-muted-foreground">
                {statusFilter ? 'Try removing the status filter' : 'Invoices will appear here once they are issued'}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {Object.entries(groups).map(([type, groupInvoices]) => {
              const subtotal = groupInvoices.reduce((s, i) => s + (i.totalAmount ?? 0), 0);
              const currency = groupInvoices[0]?.currency ?? 'AWG';
              return (
                <section key={type}>
                  {/* Group header */}
                  <div className="flex items-center justify-between mb-2">
                    <h2 className="text-sm font-semibold" style={{ color: '#062B4F' }}>
                      {serviceLabel(type)} · {format(currentDate, 'MMMM yyyy')}
                    </h2>
                    <span className="text-xs text-muted-foreground font-medium">
                      {formatAmount(subtotal, currency)}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {groupInvoices.map(inv => (
                      <Link key={inv.id} href={`/org/invoices/${inv.id}`}>
                        <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                          <CardContent className="p-4">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                {/* Invoice number + jobs */}
                                <div className="flex items-center gap-2 flex-wrap mb-1">
                                  {inv.invoiceNumber && (
                                    <span className="font-mono text-xs font-semibold text-muted-foreground">
                                      {inv.invoiceNumber}
                                    </span>
                                  )}
                                  {inv.invoiceDate && (
                                    <span className="text-xs text-muted-foreground">
                                      · {inv.invoiceDate}
                                    </span>
                                  )}
                                </div>
                                {/* Job lines */}
                                {inv.jobs.slice(0, 3).map((j, idx) => (
                                  <div key={idx} className="text-xs text-muted-foreground truncate">
                                    {j.assignmentNumber && (
                                      <span className="font-mono font-medium">{j.assignmentNumber} </span>
                                    )}
                                    {j.propertyName ?? j.title ?? 'Job'}
                                  </div>
                                ))}
                                {inv.jobs.length > 3 && (
                                  <div className="text-xs text-muted-foreground">
                                    +{inv.jobs.length - 3} more job{inv.jobs.length - 3 !== 1 ? 's' : ''}
                                  </div>
                                )}
                              </div>
                              <div className="flex flex-col items-end gap-2 shrink-0">
                                <span className="font-semibold text-sm" style={{ color: '#062B4F' }}>
                                  {formatAmount(inv.totalAmount ?? 0, inv.currency)}
                                </span>
                                <StatusBadge status={inv.orgStatus} />
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      </Link>
                    ))}
                  </div>

                  {/* Group subtotal row */}
                  <div className="flex justify-between items-center pt-2 px-1 text-xs text-muted-foreground border-t mt-2">
                    <span>{serviceLabel(type)} subtotal</span>
                    <span className="font-semibold">{formatAmount(subtotal, currency)}</span>
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </OrgLayout>
  );
}
