import { useState, useEffect, useCallback } from 'react';
import { useLocation } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/auth-context';
import { useToast } from '@/hooks/use-toast';
import {
  Loader2, Receipt, ChevronRight, Building2, User, Thermometer, Wrench, Plus, AlertCircle,
} from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface AdminDirectInvoice {
  id: string;
  invoiceNumber: string | null;
  billingPeriod: string | null;
  invoiceDate: string | null;
  status: string;
  invoiceType: string;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  currency: string;
  finalizedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  providerId: string;
  clientOrgId: string;
  providerName: string | null;
  clientOrgName: string | null;
}

interface Provider {
  id: string;
  displayName: string;
}

interface ClientOrg {
  id: string;
  name: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const STATUS_STYLES: Record<string, string> = {
  draft:                'bg-gray-100 text-gray-600 border-gray-200',
  finalizing:           'bg-gray-100 text-gray-500 border-gray-200',
  finalized:            'bg-green-50 text-green-700 border-green-200',
  downloaded:           'bg-blue-50 text-blue-700 border-blue-200',
  provider_marked_sent: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  paid:                 'bg-emerald-50 text-emerald-700 border-emerald-200',
  corrected:            'bg-amber-50 text-amber-700 border-amber-200',
  cancelled:            'bg-gray-100 text-gray-400 border-gray-200',
};

const STATUS_LABELS: Record<string, string> = {
  draft:                'Draft',
  finalizing:           'Finalizing',
  finalized:            'Finalized',
  downloaded:           'Downloaded',
  provider_marked_sent: 'Sent',
  paid:                 'Paid',
  corrected:            'Corrected',
  cancelled:            'Cancelled',
};

const STATUS_FILTER_TABS = [
  { key: '', label: 'All' },
  { key: 'unpaid', label: 'Unpaid' },
  { key: 'draft', label: 'Draft' },
  { key: 'finalized', label: 'Finalized' },
  { key: 'downloaded', label: 'Downloaded' },
  { key: 'provider_marked_sent', label: 'Sent' },
  { key: 'paid', label: 'Paid' },
];

const UNPAID_STATUSES = ['draft', 'finalizing', 'finalized', 'downloaded', 'provider_marked_sent'];

function isUnpaidInvoice(status: string): boolean {
  return UNPAID_STATUSES.includes(status);
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${STATUS_STYLES[status] ?? 'bg-gray-100 text-gray-600 border-gray-200'}`}>
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

function InvoiceTypeBadge({ invoiceType }: { invoiceType: string }) {
  const isAc = invoiceType === 'air_conditioning';
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${
      isAc
        ? 'bg-sky-50 text-sky-700 border-sky-200'
        : 'bg-orange-50 text-orange-700 border-orange-200'
    }`}>
      {isAc
        ? <Thermometer className="h-3 w-3 shrink-0" />
        : <Wrench className="h-3 w-3 shrink-0" />}
      {isAc ? 'Air Conditioning' : 'General Maintenance'}
    </span>
  );
}

async function fetchAdminList<T>(url: string, token: string, label: string): Promise<T[]> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await response.json().catch(() => null) as unknown;
  if (!response.ok) {
    const message = payload && typeof payload === 'object' && 'error' in payload
      ? String((payload as { error?: unknown }).error)
      : `${label} request failed (${response.status})`;
    throw new Error(message);
  }
  if (!Array.isArray(payload)) {
    throw new Error(`${label} returned an unexpected response`);
  }
  return payload as T[];
}

// ─── Generate Invoice Modal ───────────────────────────────────────────────────

function GenerateInvoiceModal({
  open,
  onClose,
  providers,
  providersLoading,
  providersError,
  onRetryProviders,
  invoices,
  token,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  providers: Provider[];
  providersLoading: boolean;
  providersError: string | null;
  onRetryProviders: () => void;
  invoices: AdminDirectInvoice[];
  token: string | null;
  onCreated: (invoiceId: string, skippedPaidJobCount: number) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const firstOfMonth = today.slice(0, 7) + '-01';
  const { toast } = useToast();

  const [selectedProviderId, setSelectedProviderId] = useState('');
  const [clientOrgs, setClientOrgs] = useState<ClientOrg[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [fromDate, setFromDate] = useState(firstOfMonth);
  const [toDate, setToDate] = useState(today);
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clientOrgsLoading, setClientOrgsLoading] = useState(false);
  const [clientOrgsError, setClientOrgsError] = useState<string | null>(null);

  // Reset form when opened
  useEffect(() => {
    if (open) {
      setSelectedProviderId('');
      setClientOrgs([]);
      setSelectedOrgId('');
       setClientOrgsError(null);
      setFromDate(firstOfMonth);
      setToDate(today);
      setInvoiceDate(today);
      setError(null);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load client orgs once per dialog open (all orgs — admin picks freely).
  const loadClientOrgs = useCallback(async () => {
    if (!token) {
      setClientOrgs([]);
      setClientOrgsError('Your admin session is still loading. Please close and reopen this dialog.');
      return;
    }
    setClientOrgsLoading(true);
    setClientOrgsError(null);
    try {
      setClientOrgs(await fetchAdminList<ClientOrg>(
        '/api/admin/direct/client-orgs',
        token,
        'Client organisations',
      ));
    } catch (loadError) {
      setClientOrgs([]);
      setClientOrgsError(loadError instanceof Error ? loadError.message : 'Could not load client organisations');
    } finally {
      setClientOrgsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (open) void loadClientOrgs();
  }, [open, loadClientOrgs]);

  const handleSubmit = async () => {
    if (!selectedProviderId || !selectedOrgId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/direct/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          providerId: selectedProviderId,
          clientOrgId: selectedOrgId,
          fromDate,
          toDate,
          invoiceDate: invoiceDate || undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError((data as { error?: string }).error ?? 'Failed to create invoice');
        return;
      }
       const inv = await res.json() as { id: string; skippedPaidJobCount?: number };
       const skippedPaidJobCount = inv.skippedPaidJobCount ?? 0;
       if (skippedPaidJobCount > 0) {
         toast({
           title: 'Paid jobs skipped automatically',
           description: `${skippedPaidJobCount} job${skippedPaidJobCount === 1 ? '' : 's'} already paid and left out of this invoice.`,
         });
       }
       onCreated(inv.id, skippedPaidJobCount);
    } catch {
      setError('Network error — please try again');
    } finally {
      setSaving(false);
    }
  };

  // Detect any open invoices for this provider+org so we can warn before consolidating.
  // "Open" = anything not yet paid or cancelled.
  const OPEN_STATUSES = ['draft', 'finalizing', 'finalized', 'downloaded', 'provider_marked_sent'];
  const openInvoices = selectedProviderId && selectedOrgId
    ? invoices.filter(inv => inv.providerId === selectedProviderId && inv.clientOrgId === selectedOrgId && OPEN_STATUSES.includes(inv.status))
    : [];
  const hasNonDraftOpen = openInvoices.some(inv => inv.status !== 'draft');

  const canSubmit = !!selectedProviderId && !!selectedOrgId && !saving;

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Generate Invoice</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Provider */}
          <div className="space-y-1.5">
            <Label>Provider</Label>
             <Select
               value={selectedProviderId}
               onValueChange={setSelectedProviderId}
               disabled={providersLoading || !!providersError || providers.length === 0}
             >
              <SelectTrigger>
                <SelectValue placeholder="Select a provider…" />
              </SelectTrigger>
              <SelectContent>
                 {providersLoading && (
                   <SelectItem value="__providers_loading" disabled>Loading providers…</SelectItem>
                 )}
                 {!providersLoading && !providersError && providers.length === 0 && (
                   <SelectItem value="__providers_empty" disabled>No approved Direct providers found</SelectItem>
                 )}
                 {providers.map(p => (
                  <SelectItem key={p.id} value={p.id}>{p.displayName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
             {providersError && (
               <p className="text-xs text-destructive">
                 {providersError}{' '}
                 <button type="button" className="font-medium underline" onClick={onRetryProviders}>
                   Try again
                 </button>
               </p>
             )}
          </div>

          {/* Client org */}
          <div className="space-y-1.5">
            <Label>Client Organisation</Label>
             <Select
               value={selectedOrgId}
               onValueChange={setSelectedOrgId}
               disabled={clientOrgsLoading || !!clientOrgsError || clientOrgs.length === 0}
             >
              <SelectTrigger>
                <SelectValue placeholder="Select a client org…" />
              </SelectTrigger>
              <SelectContent>
                 {clientOrgsLoading && (
                   <SelectItem value="__client_orgs_loading" disabled>Loading client organisations…</SelectItem>
                 )}
                 {!clientOrgsLoading && !clientOrgsError && clientOrgs.length === 0 && (
                   <SelectItem value="__client_orgs_empty" disabled>No client organisations found</SelectItem>
                 )}
                 {clientOrgs.map(o => (
                  <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
             {clientOrgsError && (
               <p className="text-xs text-destructive">
                 {clientOrgsError}{' '}
                 <button type="button" className="font-medium underline" onClick={() => void loadClientOrgs()}>
                   Try again
                 </button>
               </p>
             )}
          </div>

          {/* Date range */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="gen-from">Billing period from <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Input id="gen-from" type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gen-to">Billing period to <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Input id="gen-to" type="date" value={toDate} onChange={e => setToDate(e.target.value)} />
            </div>
          </div>

          {/* Invoice date */}
          <div className="space-y-1.5">
            <Label htmlFor="gen-inv-date">Invoice date</Label>
            <Input id="gen-inv-date" type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} />
          </div>
          <p className="text-xs text-muted-foreground">
            Jobs already included on a paid invoice are excluded automatically.
          </p>

          {openInvoices.length > 0 && !error && (
            <div className="flex items-start gap-2 text-sm text-amber-800 rounded-lg bg-amber-50 border border-amber-200 p-3">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              {hasNonDraftOpen
                ? `${openInvoices.length} open invoice${openInvoices.length !== 1 ? 's' : ''} exist for this provider and organisation — generating will consolidate all of them into a new draft.`
                : 'A draft invoice already exists for this provider and organisation. Generating will replace it.'
              }
            </div>
          )}
          {error && (
            <div className="flex items-start gap-2 text-sm text-destructive rounded-lg bg-destructive/5 border border-destructive/20 p-3">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              {error}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            Generate Invoice
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AdminDirectInvoicesPage() {
  const [, navigate] = useLocation();
  const { token } = useAuth();

  const [invoices, setInvoices] = useState<AdminDirectInvoice[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [providersError, setProvidersError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState(() => (
    new URLSearchParams(window.location.search).get('status') ?? ''
  ));
  const [providerFilter, setProviderFilter] = useState('');
  const [showGenerate, setShowGenerate] = useState(false);

  const fetchInvoices = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/direct/invoices', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setInvoices(await res.json());
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  const loadProviders = useCallback(async () => {
    if (!token) {
      setProviders([]);
      setProvidersError('Your admin session is still loading. Please refresh this page.');
      setProvidersLoading(false);
      return;
    }
    setProvidersLoading(true);
    setProvidersError(null);
    try {
      setProviders(await fetchAdminList<Provider>(
        '/api/admin/direct/providers?approved=true',
        token,
        'Providers',
      ));
    } catch (loadError) {
      setProviders([]);
      setProvidersError(loadError instanceof Error ? loadError.message : 'Could not load providers');
    } finally {
      setProvidersLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void fetchInvoices();
    void loadProviders();
  }, [fetchInvoices, loadProviders]);

  // Client-side filter (all data is loaded at once)
  const filtered = invoices.filter(inv => {
    if (statusFilter === 'unpaid' && !isUnpaidInvoice(inv.status)) return false;
    if (statusFilter && statusFilter !== 'unpaid' && inv.status !== statusFilter) return false;
    if (providerFilter && inv.providerId !== providerFilter) return false;
    return true;
  });
  const unpaidCount = invoices.filter(inv => isUnpaidInvoice(inv.status)).length;

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl font-bold">Direct Invoices</h1>
            <p className="text-muted-foreground text-sm mt-1">
              {filtered.length} invoice{filtered.length !== 1 ? 's' : ''}
              {(statusFilter || providerFilter) ? ' matching filters' : ' total'}
            </p>
          </div>
          <Button onClick={() => setShowGenerate(true)} className="gap-2">
            <Plus className="h-4 w-4" />
            Generate Invoice
          </Button>
        </div>

        <GenerateInvoiceModal
          open={showGenerate}
          onClose={() => setShowGenerate(false)}
          providers={providers}
          providersLoading={providersLoading}
          providersError={providersError}
          onRetryProviders={() => void loadProviders()}
          invoices={invoices}
          token={token}
          onCreated={(invoiceId) => {
            setShowGenerate(false);
            fetchInvoices();
            navigate(`/admin/direct/invoices/${invoiceId}`);
          }}
        />

        {/* Filters row */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Provider filter */}
          <select
            value={providerFilter}
            onChange={e => setProviderFilter(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm min-w-[180px]"
          >
            <option value="">All Providers</option>
            {providers.map(p => (
              <option key={p.id} value={p.id}>{p.displayName}</option>
            ))}
          </select>
        </div>

        {/* Status tabs */}
        <div className="flex gap-1 border-b flex-wrap">
          {STATUS_FILTER_TABS.map(tab => (
            <button
              key={tab.key}
              onClick={() => setStatusFilter(tab.key)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                statusFilter === tab.key
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
              {tab.key === 'unpaid' && unpaidCount > 0 && (
                <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">
                  {unpaidCount}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Table */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16">
            <Receipt className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No invoices found</p>
            {(statusFilter || providerFilter) && (
              <button
                onClick={() => { setStatusFilter(''); setProviderFilter(''); }}
                className="mt-2 text-sm text-primary hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Invoice #</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Provider</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Client Org</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Type</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Period</th>
                    <th className="px-4 py-3 text-right font-medium text-muted-foreground">Total</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Date</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filtered.map(inv => (
                    <tr
                      key={inv.id}
                      className="hover:bg-muted/20 transition-colors cursor-pointer"
                      onClick={() => navigate(`/admin/direct/invoices/${inv.id}`)}
                    >
                      <td className="px-4 py-3">
                        {inv.invoiceNumber
                          ? <code className="text-xs bg-muted px-1.5 py-0.5 rounded">{inv.invoiceNumber}</code>
                          : <span className="text-xs text-muted-foreground italic">Draft</span>
                        }
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 text-sm">
                          <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                          <span>{inv.providerName ?? '—'}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                          <Building2 className="h-3.5 w-3.5 shrink-0" />
                          <span>{inv.clientOrgName ?? '—'}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <InvoiceTypeBadge invoiceType={inv.invoiceType ?? 'general_maintenance'} />
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-sm">
                        {inv.billingPeriod ?? inv.invoiceDate ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">
                        {inv.currency} {inv.totalAmount.toFixed(2)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isUnpaidInvoice(inv.status) && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border bg-amber-50 text-amber-800 border-amber-200">
                              Unpaid
                            </span>
                          )}
                          <StatusBadge status={inv.status} />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-xs">
                        {inv.finalizedAt
                          ? new Date(inv.finalizedAt).toLocaleDateString()
                          : new Date(inv.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </AdminLayout>
  );
}
