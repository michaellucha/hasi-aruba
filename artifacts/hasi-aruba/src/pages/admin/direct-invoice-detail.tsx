import { Fragment, useEffect, useState } from 'react';
import { useLocation, useParams } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  ArrowLeft, Building2, User, Download, Loader2,
  Receipt, AlertCircle, CheckCircle, FileText, Thermometer, Wrench, ExternalLink, RefreshCw, ShieldOff,
} from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { useToast } from '@/hooks/use-toast';

// ─── Types ────────────────────────────────────────────────────────────────────

interface JobReceipt {
  id: string;
  assignmentId: string;
  invoiceId: string | null;
  supplier: string | null;
  receiptDate: string | null;
  amountLocal: number | null;
  currency: string | null;
  description: string | null;
  storageKey: string;
  mimeType: string;
  createdAt: string;
}

interface InvoiceJob {
  id: string;
  invoiceId: string;
  eligibleJobId: string;
  assignmentId: string;
  approvedAmount: number;
  assignmentNumber: string | null;
  propertyName: string | null;
  completionDate: string | null;
  receipts?: JobReceipt[];
}

interface ClientOrg {
  id: string;
  name: string;
  financeEmail: string;
  billingAddress: string | null;
  defaultCurrency: string;
}

interface InvoiceDetail {
  id: string;
  invoiceNumber: string | null;
  billingPeriod: string | null;
  periodStartDate: string | null;
  periodEndDate: string | null;
  invoiceDate: string | null;
  status: string;
  invoiceType: string;
  language: string;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  currency: string;
  pdfStorageKey: string | null;
  proofOfWorkPdfStorageKey: string | null;
  finalizationStartedAt: string | null;
  finalizationError: string | null;
  finalizedAt: string | null;
  downloadedAt: string | null;
  markedSentAt: string | null;
  paidAt: string | null;
  paidBy: string | null;
  createdAt: string;
  providerId: string;
  providerName: string | null;
  clientOrg: ClientOrg | null;
  jobs: InvoiceJob[];
}

interface InvoiceCoverageLine {
  eligibleJobId: string;
  assignmentId: string;
  assignmentNumber: string | null;
  propertyName: string | null;
  completionDate: string | null;
  assignmentStatus: string | null;
  reason?: string;
  approvedAmount: number;
  labourAmount: number;
  breakdownMaterialsAmount: number;
  receiptsAmount: number;
  materialsAmount: number;
  totalAmount: number;
}

interface InvoiceCoverageTotals {
  approvedAmount: number;
  labourAmount: number;
  breakdownMaterialsAmount: number;
  receiptsAmount: number;
  materialsAmount: number;
  totalAmount: number;
}

interface InvoiceCoverage {
  invoiceId: string;
  period: { fromDate: string | null; toDate: string | null };
  included: InvoiceCoverageLine[];
  excluded: InvoiceCoverageLine[];
  totals: { included: InvoiceCoverageTotals; excluded: InvoiceCoverageTotals };
}

// ─── Constants ────────────────────────────────────────────────────────────────

const STATUS_STYLES: Record<string, string> = {
  draft:                'bg-gray-100 text-gray-600',
  finalizing:           'bg-gray-100 text-gray-500',
  finalized:            'bg-green-100 text-green-700',
  downloaded:           'bg-blue-100 text-blue-700',
  provider_marked_sent: 'bg-indigo-100 text-indigo-700',
  paid:                 'bg-emerald-100 text-emerald-700',
  corrected:            'bg-amber-100 text-amber-700',
  cancelled:            'bg-gray-100 text-gray-400',
};

const STATUS_LABELS: Record<string, string> = {
  draft:                'Draft',
  finalizing:           'Finalizing',
  finalized:            'Finalized',
  downloaded:           'Downloaded',
  provider_marked_sent: 'Sent by Provider',
  paid:                 'Paid',
  corrected:            'Corrected',
  cancelled:            'Cancelled',
};

const UNPAID_STATUSES = ['draft', 'finalizing', 'finalized', 'downloaded', 'provider_marked_sent'];
const REGENERABLE_STATUSES = ['finalized', 'downloaded', 'provider_marked_sent', 'paid'];
const INVOICE_LOAD_TIMEOUT_MS = 20_000;
const PDF_REGENERATION_TIMEOUT_MS = 90_000;

function isUnpaidInvoice(status: string): boolean {
  return UNPAID_STATUSES.includes(status);
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("The server is taking too long to respond. Please try again.");
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

// ─── Invoice type badge ───────────────────────────────────────────────────────

function InvoiceTypeBadge({ invoiceType }: { invoiceType: string }) {
  const isAc = invoiceType === 'air_conditioning';
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${
      isAc
        ? 'bg-sky-100 text-sky-700'
        : 'bg-orange-100 text-orange-700'
    }`}>
      {isAc
        ? <Thermometer className="h-3 w-3 shrink-0" />
        : <Wrench className="h-3 w-3 shrink-0" />}
      {isAc ? 'Air Conditioning' : 'General Maintenance'}
    </span>
  );
}

// ─── Regenerate PDFs button ───────────────────────────────────────────────────

function RegeneratePdfsButton({ invoiceId, onDone }: { invoiceId: string; onDone: () => void }) {
  const { token } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);

  const handleClick = async () => {
    if (busy) return;
    setBusy(true);
    setSuccess(false);
    try {
      const res = await fetchWithTimeout(`/api/admin/direct/invoices/${invoiceId}/regenerate-pdf`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }, PDF_REGENERATION_TIMEOUT_MS);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data as { error?: string }).error ?? 'Regeneration failed');
      }
      setSuccess(true);
      onDone();
      setTimeout(() => setSuccess(false), 3000);
    } catch (err) {
      toast({
        title: 'Regeneration failed',
        description: err instanceof Error ? err.message : 'Could not regenerate PDFs.',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="outline" onClick={handleClick} disabled={busy} className="gap-2">
      {busy
        ? <Loader2 className="h-4 w-4 animate-spin" />
        : success
          ? <CheckCircle className="h-4 w-4 text-green-600" />
          : <RefreshCw className="h-4 w-4" />}
      {busy ? 'Regenerating PDFs…' : success ? 'PDFs Regenerated' : 'Regenerate PDFs'}
    </Button>
  );
}

function RevokeInvoiceProofButton({ invoiceId, onDone }: { invoiceId: string; onDone: () => void }) {
  const { token } = useAuth();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const revoke = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/direct/invoices/${invoiceId}/proof-token/revoke`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not revoke the public proof link.');
      toast({ title: 'Complete proof link revoked', description: 'The invoice QR code can no longer open the combined proof page.' });
      onDone();
    } catch (err) {
      toast({ title: 'Could not revoke proof link', description: err instanceof Error ? err.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  if (confirm) {
    return (
      <Button variant="destructive" onClick={revoke} disabled={busy} className="gap-2">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldOff className="h-4 w-4" />}
        {busy ? 'Revoking…' : 'Confirm revoke link'}
      </Button>
    );
  }
  return (
    <Button variant="outline" onClick={() => setConfirm(true)} className="gap-2 text-red-700 border-red-300 hover:bg-red-50">
      <ShieldOff className="h-4 w-4" />
      Revoke Complete Proof Link
    </Button>
  );
}

// ─── PDF download helper ──────────────────────────────────────────────────────

function PdfDownloadButton({
  label,
  endpoint,
  icon: Icon,
}: {
  label: string;
  endpoint: string;
  icon: React.ElementType;
}) {
  const { token } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    if (busy) return;
    setBusy(true);
    // Android/Brave can reject a download that starts only after an async fetch.
    // Reserve a viewer window in the original user gesture, then load the
    // authenticated PDF into it once the API has returned the bytes.
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const mobileWindow = isMobile ? window.open('about:blank', '_blank') : null;
    try {
      const res = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? 'The PDF could not be downloaded.');
      }
      const blob = await res.blob();
      if (blob.size === 0) throw new Error('The PDF was empty. Please regenerate it and try again.');
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      // Use the filename from Content-Disposition if available
      const cd = res.headers.get('Content-Disposition') ?? '';
      const match = cd.match(/filename="([^"]+)"/);
      a.download = match ? match[1] : 'document.pdf';
      // Keep the generated file URL around long enough for mobile browsers to
      // hand it to their download manager. Revoking it immediately can cancel
      // the download in Brave and other Android browsers.
      if (mobileWindow) {
        mobileWindow.location.href = blobUrl;
        mobileWindow.focus();
      } else {
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch (err) {
      mobileWindow?.close();
      toast({
        title: 'Download failed',
        description: err instanceof Error ? err.message : 'Could not download the PDF.',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button variant="outline" onClick={handleClick} disabled={busy} className="gap-2">
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
      {busy ? 'Preparing…' : label}
    </Button>
  );
}

// ─── Mark paid button ─────────────────────────────────────────────────────────

function MarkPaidButton({ invoiceId, onPaid }: { invoiceId: string; onPaid: () => void }) {
  const { token } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/direct/invoices/${invoiceId}/mark-paid`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed');
      toast({ title: 'Invoice marked as paid' });
      onPaid();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  if (!confirm) {
    return (
      <Button
        variant="outline"
        onClick={() => setConfirm(true)}
        className="gap-2 text-emerald-700 border-emerald-300 hover:bg-emerald-50"
      >
        <CheckCircle className="h-4 w-4" />
        Mark as Paid
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-muted-foreground">Confirm payment received?</span>
      <Button
        size="sm"
        onClick={handleConfirm}
        disabled={busy}
        className="gap-1 bg-emerald-600 hover:bg-emerald-700"
      >
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        Confirm
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setConfirm(false)} disabled={busy}>
        Cancel
      </Button>
    </div>
  );
}

// ─── Job Receipts display ─────────────────────────────────────────────────────

function JobReceiptsPanel({
  receipts,
  currency,
  token,
}: {
  receipts: JobReceipt[];
  currency: string;
  token: string | null;
}) {
  const { toast } = useToast();

  const handleView = async (receiptId: string) => {
    try {
      const res = await fetch(`/api/admin/direct/receipts/${receiptId}/download-url`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) { toast({ title: 'Failed to get download link', variant: 'destructive' }); return; }
      const { url } = await res.json() as { url: string };
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      toast({ title: 'Failed to open receipt', variant: 'destructive' });
    }
  };

  if (receipts.length === 0) return null;

  return (
    <div className="mt-2 space-y-1">
      <p className="text-xs font-medium text-muted-foreground">Receipts</p>
      {receipts.map(r => (
        <div key={r.id} className="flex items-center gap-2 text-xs">
          <FileText className="h-3 w-3 text-muted-foreground shrink-0" />
          <span className="font-medium">
            {r.supplier ?? (r.mimeType === 'application/pdf' ? 'PDF Receipt' : 'Receipt')}
          </span>
          {r.receiptDate && <span className="text-muted-foreground">{r.receiptDate}</span>}
          {r.amountLocal != null && (
            <span className="text-muted-foreground">
              {r.currency ?? currency} {r.amountLocal.toFixed(2)}
            </span>
          )}
          {r.description && (
            <span className="text-muted-foreground truncate max-w-[120px]">{r.description}</span>
          )}
          <button
            className="ml-auto flex items-center gap-1 text-primary hover:underline shrink-0"
            onClick={() => handleView(r.id)}
          >
            <ExternalLink className="h-3 w-3" />
            View
          </button>
        </div>
      ))}
    </div>
  );
}

// ─── Finalize Button ──────────────────────────────────────────────────────────

function FinalizeButton({ invoiceId, onDone }: { invoiceId: string; onDone: () => void }) {
  const { token } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/direct/invoices/${invoiceId}/finalize`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data as { error?: string }).error ?? 'Finalization failed');
      }
      toast({
        title: 'Finalization started',
        description: 'The PDFs are being prepared. This page will update automatically when they are ready.',
      });
      onDone();
    } catch (err) {
      onDone();
      toast({
        title: 'Checking invoice status',
        description: err instanceof Error
          ? `${err.message} The invoice has been refreshed to confirm whether finalization started.`
          : 'The invoice has been refreshed to confirm whether finalization started.',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button onClick={handleClick} disabled={busy} className="gap-2 bg-green-600 hover:bg-green-700 text-white">
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
      {busy ? 'Finalizing…' : 'Finalize Invoice'}
    </Button>
  );
}

function CoverageTable({
  rows,
  currency,
  showReason = false,
}: {
  rows: InvoiceCoverageLine[];
  currency: string;
  showReason?: boolean;
}) {
  if (rows.length === 0) {
    return <p className="px-4 py-5 text-sm text-muted-foreground">No jobs in this group.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[700px] text-sm">
        <thead>
          <tr className="border-b bg-muted/30">
            <th className="px-4 py-2 text-left font-medium text-muted-foreground">Assignment</th>
            <th className="px-4 py-2 text-left font-medium text-muted-foreground">Property</th>
            <th className="px-4 py-2 text-left font-medium text-muted-foreground">Service date</th>
            <th className="px-4 py-2 text-right font-medium text-muted-foreground">Labour</th>
            <th className="px-4 py-2 text-right font-medium text-muted-foreground">Materials</th>
            <th className="px-4 py-2 text-right font-medium text-muted-foreground">Receipts</th>
            <th className="px-4 py-2 text-right font-medium text-muted-foreground">Total</th>
            {showReason && <th className="px-4 py-2 text-left font-medium text-muted-foreground">Reason</th>}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(row => (
            <tr key={row.eligibleJobId} className="hover:bg-muted/10">
              <td className="px-4 py-2.5">
                {row.assignmentNumber
                  ? <code className="text-xs bg-muted px-1.5 py-0.5 rounded whitespace-nowrap">{row.assignmentNumber}</code>
                  : <span className="text-muted-foreground">—</span>}
              </td>
              <td className="px-4 py-2.5 max-w-[150px] truncate" title={row.propertyName ?? undefined}>{row.propertyName ?? '—'}</td>
              <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">{row.completionDate ?? '—'}</td>
              <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">{currency} {row.labourAmount.toFixed(2)}</td>
              <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">{currency} {row.breakdownMaterialsAmount.toFixed(2)}</td>
              <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">{currency} {row.receiptsAmount.toFixed(2)}</td>
              <td className="px-4 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap">{currency} {row.totalAmount.toFixed(2)}</td>
              {showReason && <td className="px-4 py-2.5 text-muted-foreground">{row.reason}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AdminDirectInvoiceDetailPage() {
  const [, navigate] = useLocation();
  const params = useParams<{ id: string }>();
  const { token } = useAuth();

  const [data, setData] = useState<InvoiceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<InvoiceCoverage | null>(null);
  const [coverageError, setCoverageError] = useState<string | null>(null);

  const load = async ({ quiet = false }: { quiet?: boolean } = {}) => {
    if (!quiet) setLoading(true);
    setLoadError(null);
    setCoverage(null);
    setCoverageError(null);
    try {
      const [response, coverageResponse] = await Promise.all([
        fetchWithTimeout(`/api/admin/direct/invoices/${params.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        }, INVOICE_LOAD_TIMEOUT_MS),
        fetchWithTimeout(`/api/admin/direct/invoices/${params.id}/coverage`, {
          headers: { Authorization: `Bearer ${token}` },
        }, INVOICE_LOAD_TIMEOUT_MS),
      ]);
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? (response.status === 404
          ? 'Invoice not found.'
          : 'Could not load this invoice.'));
      }
      setData(await response.json() as InvoiceDetail);
      if (coverageResponse.ok) {
        setCoverage(await coverageResponse.json() as InvoiceCoverage);
      } else {
        setCoverageError('The job comparison could not be loaded. The invoice itself is still available.');
      }
    } catch (error) {
      setData(null);
      setLoadError(error instanceof Error ? error.message : 'Could not load this invoice.');
    } finally {
      if (!quiet) setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [params.id, token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (data?.status !== 'finalizing') return;
    const interval = window.setInterval(() => { void load({ quiet: true }); }, 3_000);
    return () => window.clearInterval(interval);
  }, [data?.status, params.id, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const currency = data?.currency ?? 'AWG';

  const isUnpaid = data ? isUnpaidInvoice(data.status) : false;
  const canMarkPaid = data && isUnpaid && !['draft', 'finalizing'].includes(data.status);
  const canRegenerate = data && REGENERABLE_STATUSES.includes(data.status);
  const hasPdf = data?.pdfStorageKey;
  const hasProof = data?.proofOfWorkPdfStorageKey;
  const displayedTotal = coverage?.totals.included.totalAmount ?? data?.totalAmount ?? 0;

  return (
    <AdminLayout>
      <div className="max-w-3xl space-y-5">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-1 text-muted-foreground"
          onClick={() => navigate('/admin/direct/invoices')}
        >
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Direct Invoices
        </Button>

        {loading && <div className="h-64 rounded-xl bg-muted animate-pulse" />}

        {!loading && loadError && (
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3 py-10 text-muted-foreground">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <div className="flex-1">
                <p className="font-medium text-foreground">Could not load invoice</p>
                <p className="text-sm">{loadError}</p>
              </div>
              <Button variant="outline" onClick={() => void load()}>Try again</Button>
            </CardContent>
          </Card>
        )}

        {!loading && data && (
          <>
            {/* ── Header card ── */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between flex-wrap gap-3">
                  <div>
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      {data.invoiceNumber
                        ? <code className="text-sm bg-muted px-2 py-0.5 rounded font-mono">{data.invoiceNumber}</code>
                        : <span className="text-sm text-muted-foreground italic">No invoice number (draft)</span>
                      }
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${STATUS_STYLES[data.status] ?? 'bg-gray-100 text-gray-600'}`}>
                        {STATUS_LABELS[data.status] ?? data.status}
                      </span>
                      {isUnpaid && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          Unpaid
                        </span>
                      )}
                      <InvoiceTypeBadge invoiceType={data.invoiceType ?? 'general_maintenance'} />
                    </div>
                    {data.billingPeriod && (
                      <p className="text-muted-foreground text-sm">Billing period: <span className="font-medium text-foreground">{data.billingPeriod}</span></p>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-bold tabular-nums">{currency} {displayedTotal.toFixed(2)}</div>
                    {data.taxAmount > 0 && (
                      <div className="text-xs text-muted-foreground">
                        Subtotal {currency} {data.subtotal.toFixed(2)} + Tax {currency} {data.taxAmount.toFixed(2)}
                      </div>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-3 text-sm">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <User className="h-4 w-4 shrink-0" />
                  <span className="font-medium text-foreground">{data.providerName ?? data.providerId}</span>
                </div>
                {data.clientOrg && (
                  <div className="flex items-start gap-2 text-muted-foreground">
                    <Building2 className="h-4 w-4 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-medium text-foreground">{data.clientOrg.name}</span>
                      <div className="text-xs">{data.clientOrg.financeEmail}</div>
                      {data.clientOrg.billingAddress && (
                        <div className="text-xs whitespace-pre-line">{data.clientOrg.billingAddress}</div>
                      )}
                    </div>
                  </div>
                )}

                {/* Timeline */}
                <div className="grid grid-cols-2 gap-x-6 gap-y-1 pt-1 text-xs text-muted-foreground border-t">
                  <div><span className="font-medium text-foreground">Created:</span> {new Date(data.createdAt).toLocaleString()}</div>
                  {data.finalizedAt && <div><span className="font-medium text-foreground">Finalized:</span> {new Date(data.finalizedAt).toLocaleString()}</div>}
                  {data.markedSentAt && <div><span className="font-medium text-foreground">Sent:</span> {new Date(data.markedSentAt).toLocaleString()}</div>}
                  {data.paidAt && (
                    <div>
                      <span className="font-medium text-foreground">Paid:</span>{' '}
                      {new Date(data.paidAt).toLocaleString()}
                      {data.paidBy && ` by ${data.paidBy}`}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {isUnpaid && (
              <Card className="border-amber-200 bg-amber-50/50">
                <CardContent className="flex items-center justify-between gap-4 flex-wrap p-4">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-amber-950">Payment still outstanding</p>
                      <p className="text-sm text-amber-900/80 mt-0.5">
                        {data.status === 'finalizing'
                          ? 'PDFs are being prepared. This page checks the finalization status automatically.'
                          : data.status === 'draft'
                            ? 'Finalize this invoice before recording payment.'
                          : 'This invoice has not been marked as paid yet.'}
                      </p>
                    </div>
                  </div>
                  {canMarkPaid && <MarkPaidButton invoiceId={data.id} onPaid={load} />}
                </CardContent>
              </Card>
            )}

            {data.status === 'finalizing' && (
              <Card className="border-blue-200 bg-blue-50/60">
                <CardContent className="flex items-start gap-3 p-4 text-blue-950">
                  <Loader2 className="h-5 w-5 shrink-0 mt-0.5 animate-spin text-blue-700" />
                  <div>
                    <p className="font-semibold">Finalization in progress</p>
                    <p className="mt-0.5 text-sm text-blue-900/80">
                      The invoice and proof PDFs are being prepared. You can keep this page open or return later; it will refresh automatically when complete.
                    </p>
                  </div>
                </CardContent>
              </Card>
            )}

            {data.status === 'draft' && data.finalizationError && (
              <Card className="border-red-200 bg-red-50/60">
                <CardContent className="flex items-start gap-3 p-4 text-red-950">
                  <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-red-700" />
                  <div>
                    <p className="font-semibold">Previous finalization did not complete</p>
                    <p className="mt-0.5 text-sm text-red-900/80">{data.finalizationError}</p>
                    <p className="mt-1 text-xs text-red-900/70">No invoice was finalized, so you can safely retry after reviewing the invoice.</p>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── Reconciliation review ── */}
            {coverage && (
              <Card className="border-primary/20">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Receipt className="h-4 w-4" />
                    Invoice Reconciliation
                  </CardTitle>
                  <p className="text-sm text-muted-foreground">
                    {coverage.period.fromDate && coverage.period.toDate
                      ? <>Inclusive service-date period: <span className="font-medium text-foreground">{coverage.period.fromDate} to {coverage.period.toDate}</span></>
                      : 'No service-date period was stored for this invoice.'}
                  </p>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg bg-muted/50 p-3">
                      <p className="text-xs text-muted-foreground">Approved work</p>
                      <p className="mt-1 font-semibold tabular-nums">{currency} {coverage.totals.included.approvedAmount.toFixed(2)}</p>
                    </div>
                    <div className="rounded-lg bg-muted/50 p-3">
                      <p className="text-xs text-muted-foreground">Labour</p>
                      <p className="mt-1 font-semibold tabular-nums">{currency} {coverage.totals.included.labourAmount.toFixed(2)}</p>
                    </div>
                    <div className="rounded-lg bg-muted/50 p-3">
                      <p className="text-xs text-muted-foreground">Completion materials</p>
                      <p className="mt-1 font-semibold tabular-nums">{currency} {coverage.totals.included.breakdownMaterialsAmount.toFixed(2)}</p>
                    </div>
                    <div className="rounded-lg bg-primary/10 p-3">
                      <p className="text-xs text-muted-foreground">Receipts · Total</p>
                      <p className="mt-1 font-semibold tabular-nums">{currency} {coverage.totals.included.receiptsAmount.toFixed(2)} · {currency} {coverage.totals.included.totalAmount.toFixed(2)}</p>
                    </div>
                  </div>

                  <div className="rounded-lg border">
                    <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
                      <p className="text-sm font-semibold">Included work ({coverage.included.length})</p>
                      <p className="text-sm font-semibold tabular-nums">{currency} {coverage.totals.included.totalAmount.toFixed(2)}</p>
                    </div>
                    <CoverageTable rows={coverage.included} currency={currency} />
                  </div>

                  <div className="rounded-lg border">
                    <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
                      <div>
                        <p className="text-sm font-semibold">Excluded work ({coverage.excluded.length})</p>
                        <p className="text-xs text-muted-foreground">Shown for review only; excluded work is not billed here.</p>
                      </div>
                      <p className="text-sm font-semibold tabular-nums">{currency} {coverage.totals.excluded.totalAmount.toFixed(2)}</p>
                    </div>
                    <CoverageTable rows={coverage.excluded} currency={currency} showReason />
                  </div>
                </CardContent>
              </Card>
            )}

            {coverageError && (
              <Card className="border-amber-200 bg-amber-50/50">
                <CardContent className="flex items-center gap-3 py-4 text-sm text-amber-950">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {coverageError}
                </CardContent>
              </Card>
            )}

            {/* ── Actions ── */}
            <div className="flex flex-wrap items-center gap-3">
              {data.status === 'draft' && (
                <FinalizeButton invoiceId={data.id} onDone={load} />
              )}
              {hasPdf && (
                <PdfDownloadButton
                  label="Download Invoice PDF"
                  endpoint={`/api/admin/direct/invoices/${data.id}/pdf/invoice`}
                  icon={Download}
                />
              )}
              {hasProof && (
                <PdfDownloadButton
                  label="Download Proof of Work"
                  endpoint={`/api/admin/direct/invoices/${data.id}/pdf/proof`}
                  icon={FileText}
                />
              )}
              {hasPdf && canRegenerate && (
                <RegeneratePdfsButton invoiceId={data.id} onDone={load} />
              )}
              {hasProof && !['draft', 'finalizing', 'cancelled'].includes(data.status) && (
                <RevokeInvoiceProofButton invoiceId={data.id} onDone={load} />
              )}
            </div>

            {/* ── Line items ── */}
            {data.jobs.length > 0 && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Receipt className="h-4 w-4" />
                    Line Items ({data.jobs.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[480px] text-sm">
                      <thead>
                        <tr className="border-b bg-muted/30">
                          <th className="px-4 py-2 text-left font-medium text-muted-foreground w-[90px] shrink-0">Assignment</th>
                          <th className="px-4 py-2 text-left font-medium text-muted-foreground">Property</th>
                          <th className="px-4 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">
                            <span className="hidden sm:inline">Completion </span>Date
                          </th>
                          <th className="px-4 py-2 text-right font-medium text-muted-foreground whitespace-nowrap">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {data.jobs.map(job => (
                          <Fragment key={job.id}>
                            <tr className="hover:bg-muted/10">
                              <td className="px-4 py-3 w-[90px] shrink-0">
                                {job.assignmentNumber
                                  ? <code className="text-xs bg-muted px-1.5 py-0.5 rounded whitespace-nowrap">{job.assignmentNumber}</code>
                                  : <span className="text-xs text-muted-foreground">—</span>}
                              </td>
                              <td className="px-4 py-3 text-sm max-w-[120px] truncate" title={job.propertyName ?? undefined}>
                                {job.propertyName ?? '—'}
                              </td>
                              <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">{job.completionDate ?? '—'}</td>
                              <td className="px-4 py-3 text-right font-semibold tabular-nums whitespace-nowrap">
                                {currency} {job.approvedAmount.toFixed(2)}
                              </td>
                            </tr>
                            {job.receipts && job.receipts.length > 0 && (
                              <tr className="bg-muted/5">
                                <td colSpan={4} className="px-4 pb-3">
                                  <JobReceiptsPanel receipts={job.receipts} currency={currency} token={token} />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t bg-muted/30">
                          <td colSpan={3} className="px-4 py-3 text-sm font-semibold text-right">
                            {data.taxAmount > 0 ? <>Subtotal</> : <>Total</>}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums whitespace-nowrap">
                            {currency} {data.subtotal.toFixed(2)}
                          </td>
                        </tr>
                        {data.taxAmount > 0 && (
                          <>
                            <tr>
                              <td colSpan={3} className="px-4 py-2 text-sm text-muted-foreground text-right">Tax</td>
                              <td className="px-4 py-2 text-right text-sm tabular-nums whitespace-nowrap">{currency} {data.taxAmount.toFixed(2)}</td>
                            </tr>
                            <tr className="border-t">
                              <td colSpan={3} className="px-4 py-3 text-sm font-bold text-right">Total</td>
                              <td className="px-4 py-3 text-right font-bold tabular-nums whitespace-nowrap">
                                {currency} {data.totalAmount.toFixed(2)}
                              </td>
                            </tr>
                          </>
                        )}
                      </tfoot>
                    </table>
                  </div>
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </AdminLayout>
  );
}
