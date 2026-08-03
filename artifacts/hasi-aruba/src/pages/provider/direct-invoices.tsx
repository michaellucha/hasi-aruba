import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  FileText, Download, ArrowLeft, CheckCircle2, AlertCircle,
  Clock, ChevronRight, Copy, Check, Building2, Receipt,
  Send, DollarSign, Info, RefreshCw,
} from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface EligibleJob {
  id: string;
  assignmentId: string;
  clientOrgId: string;
  approvedAmount: number;
  billingPeriod: string;
  eligibleAt: string;
  invoicedAt: string | null;
  invoiceId: string | null;
  assignmentNumber: string | null;
  propertyName: string | null;
  clientOrgName: string | null;
}

type InvoiceStatus =
  | 'draft' | 'finalizing' | 'finalized'
  | 'downloaded' | 'provider_marked_sent' | 'paid'
  | 'corrected' | 'cancelled';

interface DirectInvoice {
  id: string;
  invoiceNumber: string | null;
  billingPeriod: string | null;
  status: InvoiceStatus;
  invoiceDate: string | null;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  currency: string;
  finalizedAt: string | null;
  downloadedAt: string | null;
  markedSentAt: string | null;
  createdAt: string;
  jobCount?: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatAmount(amount: number, currency: string) {
  return `${currency} ${amount.toFixed(2)}`;
}

function StatusBadge({ status, t }: { status: InvoiceStatus; t: (k: string) => string }) {
  switch (status) {
    case 'draft':
      return <Badge variant="secondary">{t('direct.invoice.statusDraft')}</Badge>;
    case 'finalizing':
      return <Badge variant="secondary" className="animate-pulse">{t('direct.invoice.statusDraft')}</Badge>;
    case 'finalized':
      return (
        <Badge className="bg-green-100 text-green-800 hover:bg-green-100">
          <CheckCircle2 className="h-3 w-3 mr-1" />{t('direct.invoice.statusFinalized')}
        </Badge>
      );
    case 'downloaded':
      return (
        <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100">
          <Download className="h-3 w-3 mr-1" />{t('direct.invoice.statusDownloaded')}
        </Badge>
      );
    case 'provider_marked_sent':
      return (
        <Badge className="bg-indigo-100 text-indigo-800 hover:bg-indigo-100">
          <Send className="h-3 w-3 mr-1" />{t('direct.invoice.statusMarkedSent')}
        </Badge>
      );
    case 'paid':
      return (
        <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
          <DollarSign className="h-3 w-3 mr-1" />{t('direct.invoice.statusPaid')}
        </Badge>
      );
    case 'corrected':
      return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">{t('direct.invoice.statusCorrected')}</Badge>;
    case 'cancelled':
      return <Badge variant="destructive">{t('direct.invoice.statusCancelled')}</Badge>;
    default:
      return <Badge variant="secondary">{status}</Badge>;
  }
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  function handleCopy() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }
  return (
    <button
      onClick={handleCopy}
      className="ml-2 p-1 rounded hover:bg-muted transition-colors"
      title="Copy to clipboard"
    >
      {copied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4 text-muted-foreground" />}
    </button>
  );
}

// ─── Invoice List ─────────────────────────────────────────────────────────────

function InvoiceList({
  invoices,
  onSelect,
  onNew,
  hasEligibleJobs,
}: {
  invoices: DirectInvoice[];
  onSelect: (id: string) => void;
  onNew: () => void;
  hasEligibleJobs: boolean;
}) {
  const { t } = useI18n();
  const ACTIVE_STATUSES: InvoiceStatus[] = ['finalized', 'downloaded', 'provider_marked_sent', 'paid', 'corrected'];
  const drafts = invoices.filter(i => i.status === 'draft');
  const active = invoices.filter(i => (ACTIVE_STATUSES as string[]).includes(i.status));
  const cancelled = invoices.filter(i => i.status === 'cancelled');

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold">{t('direct.invoice.title')}</h2>
          <p className="text-sm text-muted-foreground mt-0.5">{t('direct.invoice.subtitle')}</p>
        </div>
        {hasEligibleJobs && (
          <Button onClick={onNew}>
            <FileText className="h-4 w-4 mr-2" />
            {t('direct.invoice.newInvoice')}
          </Button>
        )}
      </div>

      {invoices.length === 0 && !hasEligibleJobs && (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            <Receipt className="h-8 w-8 mx-auto mb-3 opacity-40" />
            <p className="font-medium">{t('direct.invoice.noInvoices')}</p>
            <p className="text-sm mt-1">{t('direct.invoice.noInvoicesHint')}</p>
          </CardContent>
        </Card>
      )}

      {invoices.length === 0 && hasEligibleJobs && (
        <Card className="border-blue-200 bg-blue-50">
          <CardContent className="py-6 text-center">
            <p className="font-medium text-blue-800">{t('direct.invoice.eligibleReady')}</p>
            <p className="text-sm text-blue-600 mt-1">{t('direct.invoice.eligibleReadyHint')}</p>
            <Button className="mt-4" onClick={onNew}>
              <FileText className="h-4 w-4 mr-2" />
              {t('direct.invoice.newInvoice')}
            </Button>
          </CardContent>
        </Card>
      )}

      {drafts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-muted-foreground uppercase tracking-wide">
            {t('direct.invoice.drafts')}
          </h3>
          {drafts.map(inv => (
            <Card key={inv.id} className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => onSelect(inv.id)}>
              <CardContent className="py-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={inv.status} t={t} />
                      {inv.billingPeriod && <span className="text-sm text-muted-foreground">{inv.billingPeriod}</span>}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {inv.jobCount} {inv.jobCount === 1 ? t('direct.invoice.job') : t('direct.invoice.jobs')}
                      {' · '}{formatAmount(inv.totalAmount, inv.currency)}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {active.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-muted-foreground uppercase tracking-wide">
            {t('direct.invoice.finalized')}
          </h3>
          {active.map(inv => (
            <Card key={inv.id} className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => onSelect(inv.id)}>
              <CardContent className="py-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={inv.status} t={t} />
                      {inv.invoiceNumber && <span className="text-sm font-medium">{inv.invoiceNumber}</span>}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {inv.billingPeriod ?? inv.invoiceDate ?? ''}
                      {' · '}{inv.jobCount} {inv.jobCount === 1 ? t('direct.invoice.job') : t('direct.invoice.jobs')}
                      {' · '}<span className="font-medium">{formatAmount(inv.totalAmount, inv.currency)}</span>
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {cancelled.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-muted-foreground uppercase tracking-wide">
            {t('direct.invoice.statusCancelled')}
          </h3>
          {cancelled.map(inv => (
            <Card key={inv.id} className="cursor-pointer hover:shadow-md transition-shadow opacity-60" onClick={() => onSelect(inv.id)}>
              <CardContent className="py-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={inv.status} t={t} />
                      {inv.invoiceNumber && <span className="text-sm font-medium">{inv.invoiceNumber}</span>}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {inv.billingPeriod ?? inv.invoiceDate ?? ''}
                      {' · '}{formatAmount(inv.totalAmount, inv.currency)}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Invoice Builder ──────────────────────────────────────────────────────────

function InvoiceBuilder({
  eligibleJobs,
  onCreated,
  onCancel,
}: {
  eligibleJobs: EligibleJob[];
  onCreated: (invoiceId: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const { token } = useAuth();

  // Group jobs by client org
  const orgMap = new Map<string, { name: string; orgId: string; jobs: EligibleJob[] }>();
  for (const job of eligibleJobs) {
    const key = job.clientOrgId;
    if (!orgMap.has(key)) {
      orgMap.set(key, { name: job.clientOrgName ?? key, orgId: key, jobs: [] });
    }
    orgMap.get(key)!.jobs.push(job);
  }
  const orgs = Array.from(orgMap.values());

  const [selectedOrgId, setSelectedOrgId] = useState<string>(orgs[0]?.orgId ?? '');
  const [selectedJobIds, setSelectedJobIds] = useState<Set<string>>(new Set());
  const [billingPeriod, setBillingPeriod] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentOrgJobs = orgMap.get(selectedOrgId)?.jobs ?? [];
  const selectedJobs = currentOrgJobs.filter(j => selectedJobIds.has(j.id));
  const subtotal = selectedJobs.reduce((s, j) => s + j.approvedAmount, 0);
  const currency = currentOrgJobs[0]?.approvedAmount !== undefined ? 'AWG' : 'AWG';

  function toggleJob(id: string) {
    setSelectedJobIds(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }

  function selectAll() {
    setSelectedJobIds(new Set(currentOrgJobs.map(j => j.id)));
  }

  function clearAll() {
    setSelectedJobIds(new Set());
  }

  async function handleCreate() {
    if (selectedJobIds.size === 0) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/provider/direct/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          clientOrgId: selectedOrgId,
          eligibleJobIds: Array.from(selectedJobIds),
          billingPeriod: billingPeriod || undefined,
          invoiceDate: invoiceDate || undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setError((err as any).error ?? t('direct.invoice.createError'));
        return;
      }
      const inv = await res.json();
      onCreated(inv.id);
    } catch {
      setError(t('direct.invoice.createError'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          <ArrowLeft className="h-4 w-4 mr-1" />{t('direct.invoice.back')}
        </Button>
        <h2 className="text-xl font-semibold">{t('direct.invoice.newInvoice')}</h2>
      </div>

      {/* Client org selector */}
      {orgs.length > 1 && (
        <Card>
          <CardHeader><CardTitle className="text-base">{t('direct.invoice.selectClient')}</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {orgs.map(org => (
              <button
                key={org.orgId}
                onClick={() => { setSelectedOrgId(org.orgId); setSelectedJobIds(new Set()); }}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm transition-colors ${
                  selectedOrgId === org.orgId
                    ? 'border-primary bg-primary/5 text-primary font-medium'
                    : 'border-border hover:border-primary/40'
                }`}
              >
                <Building2 className="h-4 w-4" />
                {org.name}
                <span className="ml-1 text-xs text-muted-foreground">({org.jobs.length})</span>
              </button>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Job selection */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">{t('direct.invoice.selectJobs')}</CardTitle>
            <div className="flex gap-2">
              <button onClick={selectAll} className="text-xs text-primary hover:underline">{t('direct.invoice.selectAll')}</button>
              <span className="text-xs text-muted-foreground">·</span>
              <button onClick={clearAll} className="text-xs text-muted-foreground hover:underline">{t('direct.invoice.clearAll')}</button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {currentOrgJobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('direct.invoice.noJobsForClient')}</p>
          ) : (
            <div className="space-y-2">
              {currentOrgJobs.map(job => (
                <label
                  key={job.id}
                  className="flex items-start gap-3 p-3 rounded-lg border hover:bg-muted/40 cursor-pointer transition-colors"
                >
                  <Checkbox
                    checked={selectedJobIds.has(job.id)}
                    onCheckedChange={() => toggleJob(job.id)}
                    className="mt-0.5"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-sm">{job.propertyName ?? t('direct.invoice.unknownProperty')}</span>
                      <span className="text-sm font-semibold ml-4">{formatAmount(job.approvedAmount, currency)}</span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {job.assignmentNumber ?? ''}
                      {job.billingPeriod && <> · {job.billingPeriod}</>}
                    </p>
                  </div>
                </label>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Invoice details */}
      <Card>
        <CardHeader><CardTitle className="text-base">{t('direct.invoice.invoiceDetails')}</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <Label htmlFor="billingPeriod">{t('direct.invoice.billingPeriod')}</Label>
            <Input
              id="billingPeriod"
              placeholder="e.g. 2026-07"
              value={billingPeriod}
              onChange={e => setBillingPeriod(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="invoiceDate">{t('direct.invoice.invoiceDate')}</Label>
            <Input
              id="invoiceDate"
              type="date"
              value={invoiceDate}
              onChange={e => setInvoiceDate(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      {/* Running total */}
      {selectedJobIds.size > 0 && (
        <div className="flex items-center justify-between p-4 rounded-lg bg-muted/50 border">
          <span className="text-sm text-muted-foreground">
            {selectedJobIds.size} {selectedJobIds.size === 1 ? t('direct.invoice.job') : t('direct.invoice.jobs')} {t('direct.invoice.selected')}
          </span>
          <span className="font-semibold">{formatAmount(subtotal, currency)}</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 text-sm text-destructive p-3 rounded-lg bg-destructive/5 border border-destructive/20">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          {error}
        </div>
      )}

      <div className="flex gap-3">
        <Button variant="outline" onClick={onCancel} disabled={saving}>{t('direct.invoice.cancel')}</Button>
        <Button
          onClick={handleCreate}
          disabled={selectedJobIds.size === 0 || saving}
        >
          {saving ? t('direct.invoice.creating') : t('direct.invoice.createDraft')}
        </Button>
      </div>
    </div>
  );
}

// ─── Invoice Detail ───────────────────────────────────────────────────────────

interface InvoiceDetail {
  id: string;
  invoiceNumber: string | null;
  billingPeriod: string | null;
  status: InvoiceStatus;
  invoiceDate: string | null;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  currency: string;
  finalizedAt: string | null;
  downloadedAt: string | null;
  markedSentAt: string | null;
  markedSentBy: string | null;
  paidAt: string | null;
  paidBy: string | null;
  pdfStorageKey: string | null;
  proofOfWorkPdfStorageKey: string | null;
  clientOrg: {
    name: string;
    financeEmail: string;
    billingAddress?: string | null;
    invoiceSchedule?: string | null;
    invoiceCutoffDay?: number | null;
  } | null;
  jobs: Array<{
    id: string;
    assignmentId: string;
    approvedAmount: number;
    assignmentNumber: string | null;
    propertyName: string | null;
    completionDate: string | null;
    completionDescription: string | null;
  }>;
}

function InvoiceDetail({
  invoiceId,
  onBack,
  onDeleted,
}: {
  invoiceId: string;
  onBack: () => void;
  onDeleted: () => void;
}) {
  const { t } = useI18n();
  const { token } = useAuth();
  const ah = () => ({ Authorization: `Bearer ${token}` });
  const [inv, setInv] = useState<InvoiceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [finalizing, setFinalizing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [markingSent, setMarkingSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloadingInvoice, setDownloadingInvoice] = useState(false);
  const [downloadingProof, setDownloadingProof] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regenerateSuccess, setRegenerateSuccess] = useState(false);
  const [clientFinanceEmail, setClientFinanceEmail] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/provider/direct/invoices/${invoiceId}`, { headers: ah() })
      .then(r => r.json())
      .then(data => { setInv(data); setLoading(false); })
      .catch(() => setLoading(false));
  }, [invoiceId]);

  async function handleFinalize() {
    setFinalizing(true);
    setError(null);
    try {
      const res = await fetch(`/api/provider/direct/invoices/${invoiceId}/finalize`, {
        method: 'POST', headers: ah(),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? t('direct.invoice.finalizeError'));
        return;
      }
      setClientFinanceEmail(data.clientFinanceEmail ?? null);
      // Reload the invoice
      const refreshed = await fetch(`/api/provider/direct/invoices/${invoiceId}`, { headers: ah() });
      setInv(await refreshed.json());
    } catch {
      setError(t('direct.invoice.finalizeError'));
    } finally {
      setFinalizing(false);
    }
  }

  async function handleDelete() {
    if (!confirm(t('direct.invoice.confirmDelete'))) return;
    setDeleting(true);
    try {
      await fetch(`/api/provider/direct/invoices/${invoiceId}`, { method: 'DELETE', headers: ah() });
      onDeleted();
    } catch {
      setDeleting(false);
    }
  }

  async function downloadPdf(type: 'invoice' | 'proof') {
    const setter = type === 'invoice' ? setDownloadingInvoice : setDownloadingProof;
    setter(true);
    try {
      const res = await fetch(`/api/provider/direct/invoices/${invoiceId}/pdf/${type}`, { headers: ah() });
      const { url } = await res.json();
      window.open(url, '_blank');
      // Reload invoice so status badge updates to 'downloaded' if server advanced it
      if (type === 'invoice' && inv?.status === 'finalized') {
        const refreshed = await fetch(`/api/provider/direct/invoices/${invoiceId}`, { headers: ah() });
        if (refreshed.ok) setInv(await refreshed.json());
      }
    } catch {
      setError(t('direct.invoice.downloadError'));
    } finally {
      setter(false);
    }
  }

  async function handleMarkSent() {
    setMarkingSent(true);
    setError(null);
    try {
      const res = await fetch(`/api/provider/direct/invoices/${invoiceId}/mark-sent`, {
        method: 'POST', headers: ah(),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? t('direct.invoice.markAsSentError'));
        return;
      }
      const refreshed = await fetch(`/api/provider/direct/invoices/${invoiceId}`, { headers: ah() });
      if (refreshed.ok) setInv(await refreshed.json());
    } catch {
      setError(t('direct.invoice.markAsSentError'));
    } finally {
      setMarkingSent(false);
    }
  }

  async function handleRegeneratePdf() {
    setRegenerating(true);
    setError(null);
    setRegenerateSuccess(false);
    try {
      const res = await fetch(`/api/provider/direct/invoices/${invoiceId}/regenerate-pdf`, {
        method: 'POST', headers: ah(),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? t('direct.invoice.regeneratePdfError'));
        return;
      }
      // Reload so download buttons reflect new PDF keys
      const refreshed = await fetch(`/api/provider/direct/invoices/${invoiceId}`, { headers: ah() });
      if (refreshed.ok) setInv(await refreshed.json());
      setRegenerateSuccess(true);
    } catch {
      setError(t('direct.invoice.regeneratePdfError'));
    } finally {
      setRegenerating(false);
    }
  }

  if (loading) {
    return (
      <div className="py-16 text-center text-muted-foreground">
        <Clock className="h-6 w-6 mx-auto mb-3 animate-spin opacity-40" />
        <p>{t('direct.invoice.loading')}</p>
      </div>
    );
  }

  if (!inv) {
    return (
      <div className="py-16 text-center text-muted-foreground">
        <AlertCircle className="h-6 w-6 mx-auto mb-3 opacity-40" />
        <p>{t('direct.invoice.loadError')}</p>
      </div>
    );
  }

  const POST_FINALIZED_STATUSES: InvoiceStatus[] = ['finalized', 'downloaded', 'provider_marked_sent', 'paid', 'corrected'];
  const isPostFinalized = (POST_FINALIZED_STATUSES as string[]).includes(inv.status);
  const REGENERABLE_STATUSES: InvoiceStatus[] = ['finalized', 'downloaded', 'provider_marked_sent'];
  const canRegeneratePdf = (REGENERABLE_STATUSES as string[]).includes(inv.status);
  const canMarkSent = inv.status === 'downloaded' || inv.status === 'finalized';
  const isMarkedSent = inv.status === 'provider_marked_sent';
  const isPaid = inv.status === 'paid';
  const financeEmail = clientFinanceEmail ?? inv.clientOrg?.financeEmail ?? '';
  const cutoffDay = inv.clientOrg?.invoiceCutoffDay ?? 25;
  const hasMonthlySchedule = inv.clientOrg?.invoiceSchedule === 'monthly';

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 mr-1" />{t('direct.invoice.back')}
        </Button>
        <div className="flex items-center gap-2">
          <StatusBadge status={inv.status} t={t} />
          {inv.invoiceNumber && <span className="font-semibold">{inv.invoiceNumber}</span>}
        </div>
      </div>

      {/* Post-finalized: downloads + mark-sent + send instruction */}
      {isPostFinalized && (
        <Card className="border-green-200 bg-green-50">
          <CardContent className="py-5 space-y-4">
            <div>
              <p className="font-semibold text-green-800">{t('direct.invoice.finalizedTitle')}</p>
              <p className="text-sm text-green-700 mt-0.5">{t('direct.invoice.finalizedHint')}</p>
            </div>

            {/* Cutoff note for monthly-schedule orgs */}
            {hasMonthlySchedule && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200">
                <Info className="h-4 w-4 text-amber-600 mt-0.5 flex-shrink-0" />
                <p className="text-xs text-amber-800">
                  Invoices must be submitted no later than the {cutoffDay}th. Payment may be processed by the 10th of the following month.
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              {inv.pdfStorageKey && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => downloadPdf('invoice')}
                  disabled={downloadingInvoice}
                  className="border-green-300 bg-white text-green-800 hover:bg-green-100"
                >
                  <Download className="h-4 w-4 mr-2" />
                  {downloadingInvoice ? t('direct.invoice.downloading') : t('direct.invoice.downloadInvoice')}
                </Button>
              )}
              {inv.proofOfWorkPdfStorageKey && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => downloadPdf('proof')}
                  disabled={downloadingProof}
                  className="border-green-300 bg-white text-green-800 hover:bg-green-100"
                >
                  <Download className="h-4 w-4 mr-2" />
                  {downloadingProof ? t('direct.invoice.downloading') : t('direct.invoice.downloadProof')}
                </Button>
              )}

              {/* Mark as sent button — shown once the invoice has been downloaded */}
              {canMarkSent && (
                <Button
                  size="sm"
                  onClick={handleMarkSent}
                  disabled={markingSent}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white"
                >
                  <Send className="h-4 w-4 mr-2" />
                  {markingSent ? t('direct.invoice.markingAsSent') : t('direct.invoice.markAsSent')}
                </Button>
              )}

              {/* Regenerate PDF — available for issued invoices not yet paid */}
              {canRegeneratePdf && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRegeneratePdf}
                  disabled={regenerating}
                  className="border-amber-300 bg-white text-amber-800 hover:bg-amber-50"
                  title={t('direct.invoice.regeneratePdfHint')}
                >
                  <RefreshCw className={`h-4 w-4 mr-2 ${regenerating ? 'animate-spin' : ''}`} />
                  {regenerating ? t('direct.invoice.regeneratingPdf') : t('direct.invoice.regeneratePdf')}
                </Button>
              )}
            </div>

            {/* Regenerate success banner */}
            {regenerateSuccess && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
                <CheckCircle2 className="h-4 w-4 text-amber-600 flex-shrink-0" />
                {t('direct.invoice.regeneratePdfDone')}
              </div>
            )}

            {/* Provider-reported sent label */}
            {isMarkedSent && inv.markedSentAt && (
              <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200">
                <p className="text-xs font-medium text-indigo-700 uppercase tracking-wide">
                  {t('direct.invoice.providerReported')}
                </p>
                <p className="text-xs text-indigo-600 mt-0.5">
                  {t('direct.invoice.markedSentAt')} {new Date(inv.markedSentAt).toLocaleDateString()}
                </p>
              </div>
            )}

            {/* Paid label */}
            {isPaid && inv.paidAt && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                <DollarSign className="h-4 w-4 text-emerald-600" />
                <div>
                  <p className="text-xs font-medium text-emerald-800">{t('direct.invoice.statusPaid')}</p>
                  <p className="text-xs text-emerald-600">{new Date(inv.paidAt).toLocaleDateString()}</p>
                </div>
              </div>
            )}

            {financeEmail && (
              <div className="p-3 rounded-lg bg-white border border-green-200">
                <p className="text-xs font-medium text-green-700 uppercase tracking-wide mb-1">
                  {t('direct.invoice.sendTo')}
                </p>
                <div className="flex items-center">
                  <span className="text-sm font-medium text-green-800">{financeEmail}</span>
                  <CopyButton text={financeEmail} />
                </div>
                <p className="text-xs text-green-600 mt-1">{t('direct.invoice.sendHint')}</p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Invoice summary */}
      <Card>
        <CardHeader><CardTitle className="text-base">{t('direct.invoice.summary')}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            {inv.clientOrg && (
              <>
                <span className="text-muted-foreground">{t('direct.invoice.client')}</span>
                <span className="font-medium">{inv.clientOrg.name}</span>
              </>
            )}
            {inv.billingPeriod && (
              <>
                <span className="text-muted-foreground">{t('direct.invoice.billingPeriod')}</span>
                <span>{inv.billingPeriod}</span>
              </>
            )}
            {inv.invoiceDate && (
              <>
                <span className="text-muted-foreground">{t('direct.invoice.invoiceDate')}</span>
                <span>{inv.invoiceDate}</span>
              </>
            )}
            <span className="text-muted-foreground">{t('direct.invoice.subtotal')}</span>
            <span>{formatAmount(inv.subtotal, inv.currency)}</span>
            {inv.taxAmount > 0 && (
              <>
                <span className="text-muted-foreground">{t('direct.invoice.tax')}</span>
                <span>{formatAmount(inv.taxAmount, inv.currency)}</span>
              </>
            )}
            <span className="text-muted-foreground font-medium">{t('direct.invoice.total')}</span>
            <span className="font-semibold">{formatAmount(inv.totalAmount, inv.currency)}</span>
          </div>
        </CardContent>
      </Card>

      {/* Jobs */}
      {inv.jobs.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">{t('direct.invoice.includedJobs')}</CardTitle></CardHeader>
          <CardContent>
            <div className="divide-y">
              {inv.jobs.map((job) => (
                <div key={job.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-medium text-sm">{job.propertyName ?? t('direct.invoice.unknownProperty')}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {job.assignmentNumber ?? ''}
                        {job.completionDate && <> · {job.completionDate}</>}
                      </p>
                      {job.completionDescription && (
                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{job.completionDescription}</p>
                      )}
                    </div>
                    <span className="text-sm font-semibold ml-4 shrink-0">
                      {formatAmount(job.approvedAmount, inv.currency)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {error && (
        <div className="flex items-center gap-2 text-sm text-destructive p-3 rounded-lg bg-destructive/5 border border-destructive/20">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          {error}
        </div>
      )}

      {/* Actions for draft */}
      {inv.status === 'draft' && (
        <div className="flex gap-3 flex-wrap">
          <Button onClick={handleFinalize} disabled={finalizing || inv.jobs.length === 0}>
            {finalizing ? t('direct.invoice.finalizing') : t('direct.invoice.finalize')}
          </Button>
          <Button variant="outline" onClick={handleDelete} disabled={deleting} className="text-destructive border-destructive/30 hover:bg-destructive/5">
            {deleting ? t('direct.invoice.deleting') : t('direct.invoice.deleteDraft')}
          </Button>
        </div>
      )}

      {/* Incomplete template warning for drafts */}
      {inv.status === 'draft' && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
          <p className="font-medium">{t('direct.invoice.templateWarningTitle')}</p>
          <p className="mt-0.5 text-amber-700">{t('direct.invoice.templateWarningHint')}</p>
        </div>
      )}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

type PageView = 'list' | 'builder' | 'detail';

export default function ProviderDirectInvoicesPage() {
  const { t } = useI18n();
  const { token } = useAuth();
  const [view, setView] = useState<PageView>('list');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<DirectInvoice[]>([]);
  const [eligibleJobs, setEligibleJobs] = useState<EligibleJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadData() {
    if (!token) return;
    try {
      const authH = { Authorization: `Bearer ${token}` };
      const [invRes, jobsRes] = await Promise.all([
        fetch('/api/provider/direct/invoices', { headers: authH }),
        fetch('/api/provider/direct/eligible-jobs', { headers: authH }),
      ]);
      if (!invRes.ok || !jobsRes.ok) throw new Error('load failed');
      const [invData, jobsData] = await Promise.all([invRes.json(), jobsRes.json()]);
      setInvoices(invData);
      setEligibleJobs(jobsData);
    } catch {
      setError(t('direct.invoice.loadError'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { if (token) loadData(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) {
    return (
      <ProviderLayout>
        <div className="max-w-2xl mx-auto py-16 text-center text-muted-foreground">
          <Clock className="h-6 w-6 mx-auto mb-3 animate-spin opacity-40" />
          <p>{t('direct.invoice.loading')}</p>
        </div>
      </ProviderLayout>
    );
  }

  return (
    <ProviderLayout>
      <div className="max-w-2xl mx-auto py-6 px-4">
        {view === 'list' && (
          <InvoiceList
            invoices={invoices}
            hasEligibleJobs={eligibleJobs.length > 0}
            onSelect={id => { setSelectedInvoiceId(id); setView('detail'); }}
            onNew={() => setView('builder')}
          />
        )}

        {view === 'builder' && (
          <InvoiceBuilder
            eligibleJobs={eligibleJobs}
            onCreated={id => {
              setSelectedInvoiceId(id);
              setView('detail');
              loadData();
            }}
            onCancel={() => setView('list')}
          />
        )}

        {view === 'detail' && selectedInvoiceId && (
          <InvoiceDetail
            invoiceId={selectedInvoiceId}
            onBack={() => { setView('list'); loadData(); }}
            onDeleted={() => { setView('list'); loadData(); }}
          />
        )}

        {error && view === 'list' && (
          <div className="mt-4 flex items-center gap-2 text-sm text-destructive p-3 rounded-lg bg-destructive/5 border border-destructive/20">
            <AlertCircle className="h-4 w-4 flex-shrink-0" />
            {error}
          </div>
        )}
      </div>
    </ProviderLayout>
  );
}
