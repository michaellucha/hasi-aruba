import { useEffect, useRef, useState } from 'react';
import { ProviderLayout } from '@/components/provider-layout';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Sheet, SheetContent, SheetHeader, SheetTitle,
} from '@/components/ui/sheet';
import {
  FileText, Download, ArrowLeft, CheckCircle2, AlertCircle,
  Clock, ChevronRight, Copy, Check, Building2, Receipt,
  Send, DollarSign, Info, RefreshCw, Wrench, Wind, Eye,
  Plus, ChevronDown, ChevronUp, Lock, Trash2,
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
  invoiceType: 'general' | 'ac';
  assignmentType: string | null;
}

type InvoiceStatus =
  | 'draft' | 'finalizing' | 'finalized'
  | 'downloaded' | 'provider_marked_sent' | 'paid'
  | 'corrected' | 'cancelled';

interface DirectInvoice {
  id: string;
  invoiceNumber: string | null;
  billingPeriod: string | null;
  clientOrgId: string;
  status: InvoiceStatus;
  invoiceDate: string | null;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  currency: string;
  invoiceType: string | null; // 'general_maintenance' | 'air_conditioning'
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

const MONTH_NAMES = [
  'January','February','March','April','May','June',
  'July','August','September','October','November','December',
];

function currentPeriod() {
  const now = new Date();
  return { month: now.getMonth() + 1, year: now.getFullYear() };
}

function activePeriodStr(month: number, year: number) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

// ─── Status Badge ─────────────────────────────────────────────────────────────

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

// ─── Filter Bar ───────────────────────────────────────────────────────────────

interface FilterBarProps {
  orgs: Array<{ id: string; name: string }>;
  properties: string[];
  filterOrg: string;
  filterMonth: number;
  filterYear: number;
  filterProperty: string;
  filterStatus: string;
  onChangeOrg: (v: string) => void;
  onChangeMonth: (v: number) => void;
  onChangeYear: (v: number) => void;
  onChangeProperty: (v: string) => void;
  onChangeStatus: (v: string) => void;
  t: (k: string) => string;
}

function FilterBar({
  orgs, properties,
  filterOrg, filterMonth, filterYear, filterProperty, filterStatus,
  onChangeOrg, onChangeMonth, onChangeYear, onChangeProperty, onChangeStatus,
  t,
}: FilterBarProps) {
  const now = new Date();
  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

  return (
    <div className="bg-muted/30 rounded-xl border p-4 space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {/* Organization */}
        <div className="space-y-1 col-span-2 sm:col-span-1">
          <Label className="text-xs">{t('direct.invoice.filterOrg')}</Label>
          <Select value={filterOrg || '__all'} onValueChange={v => onChangeOrg(v === '__all' ? '' : v)}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder={t('direct.invoice.filterAllOrgs')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">{t('direct.invoice.filterAllOrgs')}</SelectItem>
              {orgs.map(o => (
                <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Month */}
        <div className="space-y-1">
          <Label className="text-xs">{t('direct.invoice.filterMonth')}</Label>
          <Select value={String(filterMonth)} onValueChange={v => onChangeMonth(Number(v))}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MONTH_NAMES.map((m, i) => (
                <SelectItem key={i + 1} value={String(i + 1)}>{m}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Year */}
        <div className="space-y-1">
          <Label className="text-xs">{t('direct.invoice.filterYear')}</Label>
          <Select value={String(filterYear)} onValueChange={v => onChangeYear(Number(v))}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.map(y => (
                <SelectItem key={y} value={String(y)}>{y}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Property */}
        <div className="space-y-1 col-span-2 sm:col-span-1">
          <Label className="text-xs">{t('direct.invoice.filterProperty')}</Label>
          <Select value={filterProperty || '__all'} onValueChange={v => onChangeProperty(v === '__all' ? '' : v)}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder={t('direct.invoice.filterAllProperties')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">{t('direct.invoice.filterAllProperties')}</SelectItem>
              {properties.map(p => (
                <SelectItem key={p} value={p}>{p}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Status */}
        <div className="space-y-1">
          <Label className="text-xs">{t('direct.invoice.filterStatus')}</Label>
          <Select value={filterStatus} onValueChange={onChangeStatus}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('direct.invoice.filterAll')}</SelectItem>
              <SelectItem value="draft">{t('direct.invoice.statusDraft')}</SelectItem>
              <SelectItem value="finalized">{t('direct.invoice.statusFinalized')}</SelectItem>
              <SelectItem value="provider_marked_sent">{t('direct.invoice.statusMarkedSent')}</SelectItem>
              <SelectItem value="paid">{t('direct.invoice.statusPaid')}</SelectItem>
              <SelectItem value="cancelled">{t('direct.invoice.statusCancelled')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}

// ─── Job Preview Panel ────────────────────────────────────────────────────────

interface JobPreviewPanelProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Jobs to display. For a draft invoice, these are invoice jobs. For "pre-generate", eligible jobs. */
  jobs: Array<{
    id: string; // eligible job id (when draft: the eligible job linked to this invoice job)
    invoiceJobId?: string; // present when draft invoice exists
    assignmentNumber: string | null;
    propertyName: string | null;
    approvedAmount: number;
    billingPeriod?: string;
  }>;
  currency: string;
  isDraft: boolean; // show Remove button only when draft invoice exists
  onRemoveJob?: (eligibleJobId: string, invoiceJobId: string) => Promise<void>;
  t: (k: string) => string;
}

function JobPreviewPanel({
  open, onClose, title, jobs, currency, isDraft, onRemoveJob, t,
}: JobPreviewPanelProps) {
  const [removing, setRemoving] = useState<string | null>(null);

  async function handleRemove(eligibleJobId: string, invoiceJobId: string) {
    if (!onRemoveJob) return;
    setRemoving(eligibleJobId);
    try {
      await onRemoveJob(eligibleJobId, invoiceJobId);
    } finally {
      setRemoving(null);
    }
  }

  const total = jobs.reduce((s, j) => s + j.approvedAmount, 0);

  return (
    <Sheet open={open} onOpenChange={v => { if (!v) onClose(); }}>
      <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Eye className="h-4 w-4" />
            {title}
          </SheetTitle>
        </SheetHeader>

        <div className="mt-4 space-y-3">
          {jobs.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">
              <Receipt className="h-6 w-6 mx-auto mb-2 opacity-40" />
              <p className="text-sm">{t('direct.invoice.noJobsForClient')}</p>
            </div>
          ) : (
            <>
              <div className="divide-y border rounded-lg">
                {jobs.map(job => (
                  <div key={job.id} className="px-3 py-3 flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{job.propertyName ?? t('direct.invoice.unknownProperty')}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {job.assignmentNumber ?? ''}
                        {job.billingPeriod && <> · {job.billingPeriod}</>}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm font-semibold">{formatAmount(job.approvedAmount, currency)}</span>
                      {isDraft && onRemoveJob && job.invoiceJobId && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                          disabled={removing === job.id}
                          onClick={() => handleRemove(job.id, job.invoiceJobId!)}
                          title={t('direct.invoice.removeJob')}
                        >
                          {removing === job.id
                            ? <Clock className="h-3 w-3 animate-spin" />
                            : <Trash2 className="h-3 w-3" />
                          }
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between px-1 py-2 border-t">
                <span className="text-sm text-muted-foreground">
                  {jobs.length} {jobs.length === 1 ? t('direct.invoice.job') : t('direct.invoice.jobs')}
                </span>
                <span className="font-semibold text-sm">{formatAmount(total, currency)}</span>
              </div>

              {isDraft && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
                  <AlertCircle className="h-3 w-3 mt-0.5 shrink-0" />
                  {t('direct.invoice.correctionWarning')}
                </div>
              )}
            </>
          )}
        </div>

        <div className="mt-6">
          <Button variant="outline" className="w-full" onClick={onClose}>
            {t('direct.invoice.back')}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ─── Invoice Type Card ────────────────────────────────────────────────────────

interface InvoiceTypeCardProps {
  invoiceType: 'general' | 'ac';
  eligibleJobs: EligibleJob[];
  invoice: DirectInvoice | null;
  period: string; // YYYY-MM
  orgId: string; // clientOrgId (first eligible job or invoice org)
  token: string;
  onRefresh: () => void;
  onViewDetail: (id: string) => void;
  t: (k: string) => string;
}

function InvoiceTypeCard({
  invoiceType, eligibleJobs, invoice, period, orgId, token, onRefresh, onViewDetail, t,
}: InvoiceTypeCardProps) {
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [showDateForm, setShowDateForm] = useState(false);
  const [reInvoicedJobCount, setReInvoicedJobCount] = useState(0);
  // Older approved work this invoice caught up on — completed before the start date
  // and never picked up by a previous invoice.
  const [earlierJobsIncluded, setEarlierJobsIncluded] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [invoiceJobs, setInvoiceJobs] = useState<Array<{
    id: string;
    invoiceJobId?: string;
    assignmentNumber: string | null;
    propertyName: string | null;
    approvedAmount: number;
    billingPeriod?: string;
  }>>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);

  // Date range — defaults to the full billing period month
  const [fromDate, setFromDate] = useState(() => `${period}-01`);
  const [toDate, setToDate] = useState(() => {
    const [y, m] = period.split('-').map(Number);
    return new Date(y, m, 0).toISOString().slice(0, 10);
  });

  // Where the next invoice may start: the day after the period already invoiced.
  const [periodBoundary, setPeriodBoundary] = useState<{
    hardMinFromDate: string | null;
    suggestedFromDate: string | null;
    lastBilledJobDate: string | null;
    lastInvoice: { invoiceNumber: string | null; status: string; periodEndDate: string | null } | null;
  } | null>(null);

  // Reset date range when the user switches the billing period filter
  useEffect(() => {
    const [y, m] = period.split('-').map(Number);
    setFromDate(`${period}-01`);
    setToDate(new Date(y, m, 0).toISOString().slice(0, 10));
    setShowDateForm(false);
    setGenError(null);
  }, [period]);

  // The previous invoice decides where this one starts — never re-bill a covered period.
  const boundaryOrgId = orgId || eligibleJobs[0]?.clientOrgId;
  useEffect(() => {
    if (!boundaryOrgId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/provider/direct/invoices/next-period?clientOrgId=${encodeURIComponent(boundaryOrgId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const data = await res.json() as NonNullable<typeof periodBoundary>;
        if (cancelled) return;
        setPeriodBoundary(data);
        // Start the day after the last invoiced period, so days between the two
        // invoices are never skipped. Only when that day falls on or before the end
        // of the period being viewed — an older period keeps its own range.
        const [py, pm] = period.split('-').map(Number);
        const periodEnd = new Date(py, pm, 0).toISOString().slice(0, 10);
        if (data.suggestedFromDate && data.suggestedFromDate <= periodEnd) {
          setFromDate(data.suggestedFromDate);
        }
      } catch { /* the form still works without a suggestion */ }
    })();
    return () => { cancelled = true; };
  }, [boundaryOrgId, period, token]);

  const ah = () => ({ Authorization: `Bearer ${token}` });
  const currency = eligibleJobs[0]?.approvedAmount !== undefined ? 'AWG'
    : invoice?.currency ?? 'AWG';

  const isGeneral = invoiceType === 'general';
  const typeLabel = isGeneral ? t('direct.invoice.typeGeneral') : t('direct.invoice.typeAC');
  const TypeIcon = isGeneral ? Wrench : Wind;
  const iconColor = isGeneral ? 'text-orange-500' : 'text-cyan-500';
  const borderColor = isGeneral ? 'border-orange-200' : 'border-cyan-200';
  const bgColor = isGeneral ? 'bg-orange-50' : 'bg-cyan-50';

  // Finalized or later statuses — show locked view
  const POST_DRAFT = ['finalized', 'downloaded', 'provider_marked_sent', 'paid', 'corrected'];
  const isPostDraft = invoice ? POST_DRAFT.includes(invoice.status) : false;
  const isLocked = isPostDraft;

  // Has any content to show (eligible jobs or an existing invoice)
  const hasContent = eligibleJobs.length > 0 || invoice !== null;

  // Draft total from eligible jobs (before generate) or invoice total
  const draftTotal = invoice
    ? invoice.totalAmount
    : eligibleJobs.reduce((s, j) => s + j.approvedAmount, 0);

  async function handleGenerate() {
    if (!fromDate || !toDate) return;
    setGenerating(true);
    setGenError(null);
    setReInvoicedJobCount(0);
    setEarlierJobsIncluded(0);
    try {
      // The backend now consolidates all open invoices automatically —
      // no need to manually delete the existing draft first.
      const res = await fetch('/api/provider/direct/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({
          clientOrgId: orgId || eligibleJobs[0]?.clientOrgId,
          fromDate,
          toDate,
          billingPeriod: period,
          invoiceDate: new Date().toISOString().slice(0, 10),
          // Only an invoice the provider is looking at and chose to regenerate may be
          // replaced. Without this the server leaves already-issued invoices alone.
          replaceInvoiceId: invoice && invoice.status !== 'draft' ? invoice.id : undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setGenError((err as any).error ?? t('direct.invoice.createError'));
        return;
      }
      const data = await res.json().catch(() => ({}));
      if ((data as any).reInvoicedJobCount > 0) {
        setReInvoicedJobCount((data as any).reInvoicedJobCount);
      }
      if ((data as any).earlierJobsIncluded > 0) {
        setEarlierJobsIncluded((data as any).earlierJobsIncluded);
      }
      setShowDateForm(false);
      onRefresh();
    } catch {
      setGenError(t('direct.invoice.createError'));
    } finally {
      setGenerating(false);
    }
  }

  async function openPreview() {
    setPreviewOpen(true);
    if (invoice) {
      // Load invoice jobs from API
      setLoadingJobs(true);
      try {
        const res = await fetch(`/api/provider/direct/invoices/${invoice.id}`, { headers: ah() });
        if (res.ok) {
          const data = await res.json();
          setInvoiceJobs((data.jobs ?? []).map((j: any) => ({
            id: j.eligibleJobId,       // eligible job id used for PATCH remove
            invoiceJobId: j.id,        // junction row id — keep for rendering keys only
            assignmentNumber: j.assignmentNumber,
            propertyName: j.propertyName,
            approvedAmount: j.approvedAmount,
          })));
        }
      } finally {
        setLoadingJobs(false);
      }
    } else {
      // Show eligible jobs
      setInvoiceJobs(eligibleJobs.map(j => ({
        id: j.id,
        assignmentNumber: j.assignmentNumber,
        propertyName: j.propertyName,
        approvedAmount: j.approvedAmount,
        billingPeriod: j.billingPeriod,
      })));
    }
  }

  async function handleRemoveJob(eligibleJobId: string) {
    if (!invoice) return;
    // Reload invoice jobs, filter out this one, PATCH with remaining eligibleJobIds
    const res = await fetch(`/api/provider/direct/invoices/${invoice.id}`, { headers: ah() });
    if (!res.ok) return;
    const data = await res.json();
    const remaining = (data.jobs ?? [])
      .filter((j: any) => j.eligibleJobId !== eligibleJobId)
      .map((j: any) => j.eligibleJobId);  // PATCH expects eligible job IDs, not junction row IDs
    await fetch(`/api/provider/direct/invoices/${invoice.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...ah() },
      body: JSON.stringify({ eligibleJobIds: remaining }),
    });
    // Refresh the preview jobs list
    const refreshed = await fetch(`/api/provider/direct/invoices/${invoice.id}`, { headers: ah() });
    if (refreshed.ok) {
      const d = await refreshed.json();
      setInvoiceJobs((d.jobs ?? []).map((j: any) => ({
        id: j.eligibleJobId,    // eligible job id used for PATCH remove
        invoiceJobId: j.id,     // junction row id for rendering keys
        assignmentNumber: j.assignmentNumber,
        propertyName: j.propertyName,
        approvedAmount: j.approvedAmount,
      })));
    }
    onRefresh();
  }

  // Empty state: no jobs and no invoice for this type
  if (!hasContent) {
    return (
      <Card className="opacity-60">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <TypeIcon className={`h-4 w-4 ${iconColor}`} />
            {typeLabel}
          </CardTitle>
        </CardHeader>
        <CardContent className="py-6 text-center">
          <p className="text-sm text-muted-foreground">
            {t('direct.invoice.noEligibleJobsCard')}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Card className={`${isLocked ? `${borderColor} ${bgColor}` : ''} relative`}>
        {isLocked && (
          <div className="absolute top-3 right-3">
            <Lock className="h-3.5 w-3.5 text-muted-foreground opacity-60" />
          </div>
        )}
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm flex items-center gap-2">
              <TypeIcon className={`h-4 w-4 ${iconColor}`} />
              {typeLabel}
            </CardTitle>
            {invoice && <StatusBadge status={invoice.status} t={t} />}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Stats row */}
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs text-muted-foreground mb-0.5">{t('direct.invoice.filterMonth')} / {t('direct.invoice.filterYear')}</p>
              <p className="font-medium">{period}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-0.5">{t('direct.invoice.draftTotal')}</p>
              <p className="font-semibold">{formatAmount(draftTotal, currency)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-0.5">{t('direct.invoice.eligible')}</p>
              <p className="font-medium">
                {invoice ? (invoice.jobCount ?? '–') : eligibleJobs.length}{' '}
                {t('direct.invoice.jobs')}
              </p>
            </div>
            {invoice?.invoiceNumber && (
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">#</p>
                <p className="font-medium text-xs">{invoice.invoiceNumber}</p>
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {/* Preview */}
              {(eligibleJobs.length > 0 || invoice) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={openPreview}
                  disabled={loadingJobs}
                >
                  <Eye className="h-3.5 w-3.5 mr-1.5" />
                  {t('direct.invoice.preview')}
                </Button>
              )}

              {/* Generate — opens date range form; replaces draft or consolidates open invoices */}
              {(!invoice || !['paid', 'cancelled', 'corrected'].includes(invoice.status)) && !showDateForm && (
                <Button
                  size="sm"
                  variant={invoice ? 'outline' : 'default'}
                  onClick={() => setShowDateForm(true)}
                >
                  {invoice
                    ? <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                    : <Plus className="h-3.5 w-3.5 mr-1.5" />}
                  {invoice?.status === 'draft' ? 'Change dates' : invoice ? 'Regenerate' : t('direct.invoice.generateInvoice')}
                </Button>
              )}

              {/* View detail — when invoice exists */}
              {invoice && (
                <Button
                  variant={isPostDraft ? 'outline' : 'default'}
                  size="sm"
                  onClick={() => onViewDetail(invoice.id)}
                >
                  <ChevronRight className="h-3.5 w-3.5 mr-1.5" />
                  {t('direct.invoice.viewDetail')}
                </Button>
              )}
            </div>

            {/* Inline date range form — replaces draft or consolidates open invoices */}
            {(!invoice || !['paid', 'cancelled', 'corrected'].includes(invoice.status)) && showDateForm && (
              <div className="space-y-3 p-3 rounded-lg border bg-muted/30">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">{t('direct.invoice.fromDate')}</Label>
                    <Input
                      type="date"
                      value={fromDate}
                      min={periodBoundary?.hardMinFromDate ?? undefined}
                      onChange={e => setFromDate(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">{t('direct.invoice.toDate')}</Label>
                    <Input
                      type="date"
                      value={toDate}
                      min={fromDate || undefined}
                      onChange={e => setToDate(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">{t('direct.invoice.dateRangeHint')}</p>
                {periodBoundary?.lastBilledJobDate && (
                  <p className="text-xs text-muted-foreground">
                    Last job invoiced: {periodBoundary.lastBilledJobDate}
                    {periodBoundary.suggestedFromDate && <> — this invoice starts {periodBoundary.suggestedFromDate}.</>}
                  </p>
                )}
                {!periodBoundary?.lastBilledJobDate && periodBoundary?.lastInvoice?.periodEndDate && (
                  <p className="text-xs text-muted-foreground">
                    {periodBoundary.lastInvoice.invoiceNumber ?? 'The previous invoice'} was generated for the period up to{' '}
                    {periodBoundary.lastInvoice.periodEndDate}
                    {periodBoundary.suggestedFromDate && <> — this one starts {periodBoundary.suggestedFromDate}.</>}
                  </p>
                )}
                {invoice && invoice.status !== 'draft' && (
                  <div className="flex items-start gap-2 text-xs text-amber-800 rounded-lg bg-amber-50 border border-amber-200 p-2">
                    <AlertCircle className="h-3 w-3 shrink-0 mt-0.5" />
                    This invoice will be cancelled and all its jobs consolidated into a new draft.
                  </div>
                )}
                {genError && (
                  <div className="flex items-center gap-2 text-xs text-destructive">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    {genError}
                  </div>
                )}
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={handleGenerate}
                    disabled={generating || !fromDate || !toDate}
                  >
                    {generating
                      ? t('direct.invoice.generating')
                      : invoice?.status === 'draft'
                        ? 'Replace draft'
                        : invoice
                          ? 'Regenerate invoice'
                          : t('direct.invoice.generateInvoice')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => { setShowDateForm(false); setGenError(null); }}
                  >
                    {t('direct.invoice.cancel')}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Re-invoice warning — shown when newly generated draft includes previously paid jobs */}
          {reInvoicedJobCount > 0 && (
            <div className="flex items-start gap-2 text-sm text-amber-800 rounded-lg bg-amber-50 border border-amber-200 p-3 mt-1">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
              <span>
                <strong>{reInvoicedJobCount} {reInvoicedJobCount === 1 ? 'job' : 'jobs'}</strong> in this range{' '}
                {reInvoicedJobCount === 1 ? 'was' : 'were'} previously invoiced and paid — confirm you intend to re-invoice {reInvoicedJobCount === 1 ? 'it' : 'them'}.
              </span>
            </div>
          )}

          {/* Older approved work picked up by this invoice */}
          {earlierJobsIncluded > 0 && (
            <div className="flex items-start gap-2 text-sm text-blue-900 rounded-lg bg-blue-50 border border-blue-200 p-3 mt-1">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-blue-600" />
              <span>
                Includes <strong>{earlierJobsIncluded} approved {earlierJobsIncluded === 1 ? 'job' : 'jobs'}</strong> finished before this
                period that had never been invoiced.
              </span>
            </div>
          )}

          {/* Locked hint */}
          {isLocked && (
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Lock className="h-3 w-3" />
              {t('direct.invoice.cardLocked')}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Preview Panel */}
      <JobPreviewPanel
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={typeLabel}
        jobs={invoiceJobs}
        currency={currency}
        isDraft={invoice?.status === 'draft'}
        onRemoveJob={
          invoice?.status === 'draft'
            ? async (eligibleJobId) => { await handleRemoveJob(eligibleJobId); }
            : undefined
        }
        t={t}
      />
    </>
  );
}

// ─── Send Both Button ─────────────────────────────────────────────────────────

const SENDABLE_STATUSES = ['finalized', 'downloaded', 'provider_marked_sent'];

function SendBothButton({
  generalInvoice, acInvoice, token, onDone, t,
}: {
  generalInvoice: DirectInvoice | null;
  acInvoice: DirectInvoice | null;
  token: string;
  onDone: () => void;
  t: (k: string) => string;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const canSend = generalInvoice && acInvoice
    && SENDABLE_STATUSES.includes(generalInvoice.status)
    && SENDABLE_STATUSES.includes(acInvoice.status);

  if (!canSend) return null;

  async function handleSendBoth() {
    if (!generalInvoice || !acInvoice) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/provider/direct/invoices/send-both', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          generalInvoiceId: generalInvoice.id,
          acInvoiceId: acInvoice.id,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setError((err as any).error ?? t('direct.invoice.sendBothError'));
        return;
      }
      setDone(true);
      onDone();
    } catch {
      setError(t('direct.invoice.sendBothError'));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 p-4 rounded-xl border border-indigo-200 bg-indigo-50">
        <Send className="h-5 w-5 text-indigo-600 shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-indigo-800">{t('direct.invoice.sendBoth')}</p>
          <p className="text-xs text-indigo-600 mt-0.5">{t('direct.invoice.sendBothHint')}</p>
        </div>
        <Button
          className="shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white"
          size="sm"
          onClick={handleSendBoth}
          disabled={sending || done}
        >
          {done
            ? <><CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />{t('direct.invoice.sendBothDone')}</>
            : sending
              ? t('direct.invoice.sendingBoth')
              : <><Send className="h-3.5 w-3.5 mr-1.5" />{t('direct.invoice.sendBoth')}</>
          }
        </Button>
      </div>
      {error && (
        <div className="flex items-center gap-2 text-sm text-destructive p-3 rounded-lg bg-destructive/5 border border-destructive/20">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}
    </div>
  );
}

// ─── Invoice List (history) ───────────────────────────────────────────────────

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
                      {inv.invoiceType && (
                        <span className="text-xs text-muted-foreground capitalize">
                          {inv.invoiceType === 'general_maintenance' ? t('direct.invoice.typeGeneral') : t('direct.invoice.typeAC')}
                        </span>
                      )}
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

  // Build org list from eligible jobs for the org picker
  const orgMap = new Map<string, string>();
  for (const job of eligibleJobs) {
    if (!orgMap.has(job.clientOrgId)) orgMap.set(job.clientOrgId, job.clientOrgName ?? job.clientOrgId);
  }
  const orgs = Array.from(orgMap.entries()).map(([id, name]) => ({ id, name }));

  const today = new Date().toISOString().slice(0, 10);
  const firstOfMonth = today.slice(0, 7) + '-01';

  const [selectedOrgId, setSelectedOrgId] = useState<string>(orgs[0]?.id ?? '');
  const [fromDate, setFromDate] = useState(firstOfMonth);
  const [toDate, setToDate] = useState(today);
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    if (!selectedOrgId || !fromDate || !toDate) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/provider/direct/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          clientOrgId: selectedOrgId,
          fromDate,
          toDate,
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

      {orgs.length > 1 && (
        <Card>
          <CardHeader><CardTitle className="text-base">{t('direct.invoice.selectClient')}</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {orgs.map(org => (
              <button
                key={org.id}
                onClick={() => setSelectedOrgId(org.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm transition-colors ${
                  selectedOrgId === org.id
                    ? 'border-primary bg-primary/5 text-primary font-medium'
                    : 'border-border hover:border-primary/40'
                }`}
              >
                <Building2 className="h-4 w-4" />
                {org.name}
              </button>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">{t('direct.invoice.dateRange')}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label htmlFor="fromDate">{t('direct.invoice.fromDate')}</Label>
              <Input id="fromDate" type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="toDate">{t('direct.invoice.toDate')}</Label>
              <Input id="toDate" type="date" value={toDate} onChange={e => setToDate(e.target.value)} />
            </div>
          </div>
          <p className="text-sm text-muted-foreground">{t('direct.invoice.dateRangeHint')}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{t('direct.invoice.invoiceDetails')}</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <Label htmlFor="builderInvoiceDate">{t('direct.invoice.invoiceDate')}</Label>
            <Input id="builderInvoiceDate" type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="flex items-center gap-2 text-sm text-destructive p-3 rounded-lg bg-destructive/5 border border-destructive/20">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="flex gap-3">
        <Button variant="outline" onClick={onCancel} disabled={saving}>{t('direct.invoice.cancel')}</Button>
        <Button onClick={handleCreate} disabled={!selectedOrgId || !fromDate || !toDate || saving}>
          {saving ? t('direct.invoice.creating') : t('direct.invoice.createDraft')}
        </Button>
      </div>
    </div>
  );
}

// ─── Invoice Detail ───────────────────────────────────────────────────────────

interface InvoiceDetailData {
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
  const [inv, setInv] = useState<InvoiceDetailData | null>(null);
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
  }, [invoiceId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleFinalize() {
    setFinalizing(true);
    setError(null);
    try {
      const res = await fetch(`/api/provider/direct/invoices/${invoiceId}/finalize`, { method: 'POST', headers: ah() });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? t('direct.invoice.finalizeError')); return; }
      setClientFinanceEmail(data.clientFinanceEmail ?? null);
      const refreshed = await fetch(`/api/provider/direct/invoices/${invoiceId}`, { headers: ah() });
      setInv(await refreshed.json());
    } catch { setError(t('direct.invoice.finalizeError')); }
    finally { setFinalizing(false); }
  }

  async function handleDelete() {
    if (!confirm(t('direct.invoice.confirmDelete'))) return;
    setDeleting(true);
    try {
      await fetch(`/api/provider/direct/invoices/${invoiceId}`, { method: 'DELETE', headers: ah() });
      onDeleted();
    } catch { setDeleting(false); }
  }

  async function downloadPdf(type: 'invoice' | 'proof') {
    const setter = type === 'invoice' ? setDownloadingInvoice : setDownloadingProof;
    setter(true);
    try {
      const res = await fetch(`/api/provider/direct/invoices/${invoiceId}/pdf/${type}`, { headers: ah() });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      // Use the filename from Content-Disposition if available, otherwise fall back
      const cd = res.headers.get('Content-Disposition') ?? '';
      const match = cd.match(/filename="([^"]+)"/);
      a.download = match ? match[1] : `${type}-${invoiceId}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
      if (type === 'invoice' && inv?.status === 'finalized') {
        const refreshed = await fetch(`/api/provider/direct/invoices/${invoiceId}`, { headers: ah() });
        if (refreshed.ok) setInv(await refreshed.json());
      }
    } catch { setError(t('direct.invoice.downloadError')); }
    finally { setter(false); }
  }

  async function handleMarkSent() {
    setMarkingSent(true);
    setError(null);
    try {
      const res = await fetch(`/api/provider/direct/invoices/${invoiceId}/mark-sent`, { method: 'POST', headers: ah() });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? t('direct.invoice.markAsSentError'));
        return;
      }
      const refreshed = await fetch(`/api/provider/direct/invoices/${invoiceId}`, { headers: ah() });
      if (refreshed.ok) setInv(await refreshed.json());
    } catch { setError(t('direct.invoice.markAsSentError')); }
    finally { setMarkingSent(false); }
  }

  async function handleRegeneratePdf() {
    setRegenerating(true);
    setError(null);
    setRegenerateSuccess(false);
    try {
      const res = await fetch(`/api/provider/direct/invoices/${invoiceId}/regenerate-pdf`, { method: 'POST', headers: ah() });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? t('direct.invoice.regeneratePdfError'));
        return;
      }
      const refreshed = await fetch(`/api/provider/direct/invoices/${invoiceId}`, { headers: ah() });
      if (refreshed.ok) setInv(await refreshed.json());
      setRegenerateSuccess(true);
    } catch { setError(t('direct.invoice.regeneratePdfError')); }
    finally { setRegenerating(false); }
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

      {isPostFinalized && (
        <Card className="border-green-200 bg-green-50">
          <CardContent className="py-5 space-y-4">
            <div>
              <p className="font-semibold text-green-800">{t('direct.invoice.finalizedTitle')}</p>
              <p className="text-sm text-green-700 mt-0.5">{t('direct.invoice.finalizedHint')}</p>
            </div>
            {hasMonthlySchedule && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200">
                <Info className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                <p className="text-xs text-amber-800">
                  Invoices must be submitted no later than the {cutoffDay}th. Payment may be processed by the 10th of the following month.
                </p>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              {inv.pdfStorageKey && (
                <Button variant="outline" size="sm" onClick={() => downloadPdf('invoice')} disabled={downloadingInvoice} className="border-green-300 bg-white text-green-800 hover:bg-green-100">
                  <Download className="h-4 w-4 mr-2" />
                  {downloadingInvoice ? t('direct.invoice.downloading') : t('direct.invoice.downloadInvoice')}
                </Button>
              )}
              {inv.proofOfWorkPdfStorageKey && (
                <Button variant="outline" size="sm" onClick={() => downloadPdf('proof')} disabled={downloadingProof} className="border-green-300 bg-white text-green-800 hover:bg-green-100">
                  <Download className="h-4 w-4 mr-2" />
                  {downloadingProof ? t('direct.invoice.downloading') : t('direct.invoice.downloadProof')}
                </Button>
              )}
              {canMarkSent && (
                <Button size="sm" onClick={handleMarkSent} disabled={markingSent} className="bg-indigo-600 hover:bg-indigo-700 text-white">
                  <Send className="h-4 w-4 mr-2" />
                  {markingSent ? t('direct.invoice.markingAsSent') : t('direct.invoice.markAsSent')}
                </Button>
              )}
              {canRegeneratePdf && (
                <Button variant="outline" size="sm" onClick={handleRegeneratePdf} disabled={regenerating} className="border-amber-300 bg-white text-amber-800 hover:bg-amber-50" title={t('direct.invoice.regeneratePdfHint')}>
                  <RefreshCw className={`h-4 w-4 mr-2 ${regenerating ? 'animate-spin' : ''}`} />
                  {regenerating ? t('direct.invoice.regeneratingPdf') : t('direct.invoice.regeneratePdf')}
                </Button>
              )}
            </div>
            {regenerateSuccess && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
                <CheckCircle2 className="h-4 w-4 text-amber-600 shrink-0" />
                {t('direct.invoice.regeneratePdfDone')}
              </div>
            )}
            {isMarkedSent && inv.markedSentAt && (
              <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200">
                <p className="text-xs font-medium text-indigo-700 uppercase tracking-wide">{t('direct.invoice.providerReported')}</p>
                <p className="text-xs text-indigo-600 mt-0.5">{t('direct.invoice.markedSentAt')} {new Date(inv.markedSentAt).toLocaleDateString()}</p>
              </div>
            )}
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
                <p className="text-xs font-medium text-green-700 uppercase tracking-wide mb-1">{t('direct.invoice.sendTo')}</p>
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

      <Card>
        <CardHeader><CardTitle className="text-base">{t('direct.invoice.summary')}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            {inv.clientOrg && (
              <><span className="text-muted-foreground">{t('direct.invoice.client')}</span><span className="font-medium">{inv.clientOrg.name}</span></>
            )}
            {inv.billingPeriod && (
              <><span className="text-muted-foreground">{t('direct.invoice.billingPeriod')}</span><span>{inv.billingPeriod}</span></>
            )}
            {inv.invoiceDate && (
              <><span className="text-muted-foreground">{t('direct.invoice.invoiceDate')}</span><span>{inv.invoiceDate}</span></>
            )}
            <span className="text-muted-foreground">{t('direct.invoice.subtotal')}</span>
            <span>{formatAmount(inv.subtotal, inv.currency)}</span>
            {inv.taxAmount > 0 && (
              <><span className="text-muted-foreground">{t('direct.invoice.tax')}</span><span>{formatAmount(inv.taxAmount, inv.currency)}</span></>
            )}
            <span className="text-muted-foreground font-medium">{t('direct.invoice.total')}</span>
            <span className="font-semibold">{formatAmount(inv.totalAmount, inv.currency)}</span>
          </div>
        </CardContent>
      </Card>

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
                    <span className="text-sm font-semibold ml-4 shrink-0">{formatAmount(job.approvedAmount, inv.currency)}</span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {error && (
        <div className="flex items-center gap-2 text-sm text-destructive p-3 rounded-lg bg-destructive/5 border border-destructive/20">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {inv.status === 'draft' && (
        <>
          <div className="flex gap-3 flex-wrap">
            <Button onClick={handleFinalize} disabled={finalizing || inv.jobs.length === 0}>
              {finalizing ? t('direct.invoice.finalizing') : t('direct.invoice.finalize')}
            </Button>
            <Button variant="outline" onClick={handleDelete} disabled={deleting} className="text-destructive border-destructive/30 hover:bg-destructive/5">
              {deleting ? t('direct.invoice.deleting') : t('direct.invoice.deleteDraft')}
            </Button>
          </div>
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
            <p className="font-medium">{t('direct.invoice.templateWarningTitle')}</p>
            <p className="mt-0.5 text-amber-700">{t('direct.invoice.templateWarningHint')}</p>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

type PageView = 'cards' | 'legacy-list' | 'legacy-builder' | 'detail';

export default function ProviderDirectInvoicesPage() {
  const { t } = useI18n();
  const { token } = useAuth();
  const now = currentPeriod();

  // Filter state
  const [filterOrg, setFilterOrg] = useState('');
  const [filterMonth, setFilterMonth] = useState(now.month);
  const [filterYear, setFilterYear] = useState(now.year);
  const [filterProperty, setFilterProperty] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');

  // Data state
  const [invoices, setInvoices] = useState<DirectInvoice[]>([]);
  const [eligibleJobs, setEligibleJobs] = useState<EligibleJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Navigation state
  const [view, setView] = useState<PageView>('cards');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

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

  // Derived: unique orgs and properties from all data
  const allOrgs: Array<{ id: string; name: string }> = [];
  const orgSeen = new Set<string>();
  for (const j of eligibleJobs) {
    if (!orgSeen.has(j.clientOrgId)) {
      orgSeen.add(j.clientOrgId);
      allOrgs.push({ id: j.clientOrgId, name: j.clientOrgName ?? j.clientOrgId });
    }
  }
  for (const inv of invoices) {
    if (!orgSeen.has(inv.clientOrgId)) {
      orgSeen.add(inv.clientOrgId);
      allOrgs.push({ id: inv.clientOrgId, name: inv.clientOrgId });
    }
  }

  const allProperties = Array.from(new Set(
    eligibleJobs.map(j => j.propertyName).filter((p): p is string => p !== null)
  ));

  // Active billing period
  const period = activePeriodStr(filterMonth, filterYear);

  // All orgs that have any data (eligible jobs or invoices) for the selected period
  const orgsWithPeriodData = (() => {
    const seen = new Set<string>();
    const result: Array<{ id: string; name: string }> = [];
    for (const j of eligibleJobs) {
      if (j.billingPeriod === period && !seen.has(j.clientOrgId)) {
        seen.add(j.clientOrgId);
        result.push({ id: j.clientOrgId, name: j.clientOrgName ?? j.clientOrgId });
      }
    }
    for (const inv of invoices) {
      if (inv.billingPeriod === period && !seen.has(inv.clientOrgId)) {
        seen.add(inv.clientOrgId);
        const known = allOrgs.find(o => o.id === inv.clientOrgId);
        result.push({ id: inv.clientOrgId, name: known?.name ?? inv.clientOrgId });
      }
    }
    return result;
  })();

  // Resolve the single org to display cards for:
  // - explicit filter selection wins
  // - auto-scope when only one org has data for this period
  // - otherwise undefined → show org-picker prompt
  const resolvedOrgId: string | null = filterOrg
    || (orgsWithPeriodData.length === 1 ? orgsWithPeriodData[0].id : null);

  const needsOrgSelection = !resolvedOrgId && orgsWithPeriodData.length > 1;

  // Eligible jobs for this period scoped to the resolved org
  const periodEligible = eligibleJobs.filter(j => {
    if (j.billingPeriod !== period) return false;
    if (resolvedOrgId && j.clientOrgId !== resolvedOrgId) return false;
    if (filterProperty && j.propertyName !== filterProperty) return false;
    return true;
  });

  // Invoices for this period scoped to the resolved org — intentionally ignores filterStatus
  // so the card always shows the real invoice for this period regardless of the status filter.
  const periodInvoices = invoices.filter(inv => {
    if (inv.billingPeriod !== period) return false;
    if (resolvedOrgId && inv.clientOrgId !== resolvedOrgId) return false;
    return true;
  });

  // Single invoice for the period (AC and maintenance are now combined)
  const periodInvoice = periodInvoices[0] ?? null;

  const activeOrgId = resolvedOrgId ?? '';

  if (loading) {
    return (
      <ProviderLayout>
        <div className="max-w-3xl mx-auto py-16 text-center text-muted-foreground">
          <Clock className="h-6 w-6 mx-auto mb-3 animate-spin opacity-40" />
          <p>{t('direct.invoice.loading')}</p>
        </div>
      </ProviderLayout>
    );
  }

  // Legacy builder view
  if (view === 'legacy-builder') {
    return (
      <ProviderLayout>
        <div className="max-w-2xl mx-auto py-6 px-4">
          <InvoiceBuilder
            eligibleJobs={eligibleJobs}
            onCreated={id => { setSelectedInvoiceId(id); setView('detail'); loadData(); }}
            onCancel={() => setView('legacy-list')}
          />
        </div>
      </ProviderLayout>
    );
  }

  // Legacy list view
  if (view === 'legacy-list') {
    return (
      <ProviderLayout>
        <div className="max-w-2xl mx-auto py-6 px-4 space-y-6">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="sm" onClick={() => setView('cards')}>
              <ArrowLeft className="h-4 w-4 mr-1" />{t('direct.invoice.back')}
            </Button>
          </div>
          <InvoiceList
            invoices={invoices}
            hasEligibleJobs={eligibleJobs.length > 0}
            onSelect={id => { setSelectedInvoiceId(id); setView('detail'); }}
            onNew={() => setView('legacy-builder')}
          />
        </div>
      </ProviderLayout>
    );
  }

  // Detail view
  if (view === 'detail' && selectedInvoiceId) {
    return (
      <ProviderLayout>
        <div className="max-w-2xl mx-auto py-6 px-4">
          <InvoiceDetail
            invoiceId={selectedInvoiceId}
            onBack={() => { setView('cards'); loadData(); }}
            onDeleted={() => { setView('cards'); loadData(); }}
          />
        </div>
      </ProviderLayout>
    );
  }

  // Two-card view (default)
  return (
    <ProviderLayout>
      <div className="max-w-3xl mx-auto py-6 px-4 space-y-6">
        {/* Page header */}
        <div>
          <h1 className="text-2xl font-bold">{t('direct.invoice.monthlyTitle')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('direct.invoice.monthlySubtitle')}</p>
        </div>

        {/* Filter bar */}
        <FilterBar
          orgs={allOrgs}
          properties={allProperties}
          filterOrg={filterOrg}
          filterMonth={filterMonth}
          filterYear={filterYear}
          filterProperty={filterProperty}
          filterStatus={filterStatus}
          onChangeOrg={setFilterOrg}
          onChangeMonth={setFilterMonth}
          onChangeYear={setFilterYear}
          onChangeProperty={setFilterProperty}
          onChangeStatus={setFilterStatus}
          t={t}
        />

        {/* Multi-org picker: shown when no org filter is set and >1 orgs have data for this period */}
        {needsOrgSelection ? (
          <div className="rounded-lg border bg-muted/30 p-6 space-y-4">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Building2 className="h-4 w-4 text-muted-foreground" />
              <span>{t('direct.invoice.selectOrgPrompt')}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {orgsWithPeriodData.map(org => (
                <button
                  key={org.id}
                  onClick={() => setFilterOrg(org.id)}
                  className="flex items-center gap-3 rounded-md border bg-background px-4 py-3 text-sm font-medium hover:bg-accent hover:text-accent-foreground transition-colors text-left"
                >
                  <Building2 className="h-4 w-4 text-muted-foreground shrink-0" />
                  {org.name}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t('direct.invoice.selectOrgHint')}</p>
          </div>
        ) : (
          <>
            {/* Single invoice card — AC and maintenance are now combined */}
            <InvoiceTypeCard
              invoiceType="general"
              eligibleJobs={periodEligible}
              invoice={periodInvoice}
              period={period}
              orgId={activeOrgId}
              token={token ?? ''}
              onRefresh={loadData}
              onViewDetail={id => { setSelectedInvoiceId(id); setView('detail'); }}
              t={t}
            />
          </>
        )}

        {error && (
          <div className="flex items-center gap-2 text-sm text-destructive p-3 rounded-lg bg-destructive/5 border border-destructive/20">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        {/* Invoice history toggle */}
        <div>
          <button
            onClick={() => setShowHistory(v => !v)}
            className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            {showHistory ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            {showHistory ? t('direct.invoice.hideHistory') : t('direct.invoice.viewHistory')}
          </button>

          {showHistory && (
            <div className="mt-4">
              <InvoiceList
                invoices={invoices}
                hasEligibleJobs={eligibleJobs.length > 0}
                onSelect={id => { setSelectedInvoiceId(id); setView('detail'); }}
                onNew={() => setView('legacy-builder')}
              />
            </div>
          )}
        </div>
      </div>
    </ProviderLayout>
  );
}
