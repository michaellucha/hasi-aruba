/**
 * Hasi Direct quick-log page — /quick/:token
 *
 * One screen for a provider to log a job they have ALREADY finished for one
 * organization, without a portal login. The link token is exchanged for a
 * short-lived, scope-restricted provider session (see api lib/direct-quick-link.ts),
 * then a single submit runs the normal Direct flow: create → start → complete.
 * The job lands in the admin queue as a submitted completion, exactly as if it
 * had been logged step by step in the provider portal.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'wouter';
import { AlertTriangle, Camera, CheckCircle2, ChevronRight, Loader2, Receipt, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { LineItemsEditor, filledLineItems, hasIncompleteLineItems, lineItemsForSubmit, lineItemsTotal } from '@/components/provider/line-items-editor';

interface QuickSession {
  token: string;
  expiresAt: number;
}

interface OpenJob {
  id: string;
  assignmentNumber: string;
  title: string;
  propertyName: string;
  status: string;
  labourPrice: number | null;
  approvedLabourPrice: number | null;
  changesRequestedNotes: string | null;
}

interface ApprovedTotals {
  jobCount: number;
  netTotal: number;
}

interface ApprovedJob {
  assignmentNumber: string | null;
  propertyName: string | null;
  completionDate: string | null;
  netAmount: number;
  period: string;
}

interface QuickContext {
  provider: { displayName: string };
  organization: { id: string; name: string };
  properties: Array<{ id: string; name: string; address: string }>;
  categories: Array<{ id: string; name: string }>;
  openJobs: OpenJob[];
  approved: {
    currentPeriod: string;
    total: ApprovedTotals;
    months: Array<ApprovedTotals & { period: string }>;
    jobs: ApprovedJob[];
  };
}

interface UploadedPhoto {
  id: string;
  previewUrl: string;
  objectPath: string;
  uploadTokenId?: string;
  uploading: boolean;
  error?: string;
  mimeType: string;
}

interface ReceiptUpload {
  uploadTokenId: string;
  previewUrl: string;
  fileName: string;
}

type Stage = 'idle' | 'creating' | 'created' | 'starting' | 'started' | 'completing' | 'done';

const MIN_DESCRIPTION_WORDS = 6;

function todayIso(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function awg(amount: number): string {
  return `AWG ${amount.toFixed(2)}`;
}

function monthLabel(period: string, currentPeriod: string): string {
  const [y, m] = period.split('-').map(Number);
  const sameYear = period.slice(0, 4) === currentPeriod.slice(0, 4);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, sameYear ? { month: 'long' } : { month: 'long', year: 'numeric' });
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function deriveTitle(description: string, propertyName: string): string {
  const firstLine = description.trim().split(/\n/)[0]?.trim() ?? '';
  const base = firstLine.length >= 3 ? firstLine : `Work at ${propertyName}`;
  return base.length > 80 ? `${base.slice(0, 77).trimEnd()}…` : base;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({})) as { error?: string };
  return body.error ?? fallback;
}

export default function QuickLogPage() {
  const params = useParams<{ token: string }>();
  const linkToken = params.token ?? '';
  const storageKey = `hasi_quick_session:${linkToken}`;

  const [session, setSession] = useState<QuickSession | null>(null);
  const [context, setContext] = useState<QuickContext | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Form
  const [propertyId, setPropertyId] = useState('');
  const [propertyFilter, setPropertyFilter] = useState('');
  // A property that is not in the organization's list yet — an admin matches it later.
  const [customProperty, setCustomProperty] = useState<{ name: string; address: string } | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [breakdown, setBreakdown] = useState<{ label: string; amount: number }[]>([]);
  // Optional split of the amount into separate pieces of work (e.g. per AC unit).
  const [workLines, setWorkLines] = useState<{ label: string; amount: number }[]>([]);
  const [completionDate, setCompletionDate] = useState(todayIso());
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [receipt, setReceipt] = useState<ReceiptUpload | null>(null);
  const [receiptUploading, setReceiptUploading] = useState(false);

  // Submission — assignmentId is kept so a failure mid-way can resume at the failed step
  const [stage, setStage] = useState<Stage>('idle');
  // When set, the form finishes this existing job instead of creating a new one.
  const [openJob, setOpenJob] = useState<OpenJob | null>(null);
  const [openJobsOpen, setOpenJobsOpen] = useState(false);
  const [approvedOpen, setApprovedOpen] = useState(false);
  const [assignmentId, setAssignmentId] = useState<string | null>(null);
  const [assignmentNumber, setAssignmentNumber] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const receiptInputRef = useRef<HTMLInputElement>(null);

  const { t } = useI18n();

  const authHeader = (): Record<string, string> => ({ Authorization: `Bearer ${session?.token ?? ''}` });

  // ── Session bootstrap: reuse a cached scoped session or exchange the link token ──
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      if (!linkToken) { setLoadError('This link is incomplete.'); setLoading(false); return; }
      let current: QuickSession | null = null;
      try {
        const cached = sessionStorage.getItem(storageKey);
        if (cached) {
          const parsed = JSON.parse(cached) as QuickSession;
          if (parsed.expiresAt > Date.now() + 60_000) current = parsed;
        }
      } catch { /* ignore storage errors */ }

      if (!current) {
        const res = await fetch('/api/provider/direct/quick/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: linkToken }),
        });
        if (!res.ok) {
          if (!cancelled) { setLoadError(await readError(res, 'This link could not be opened.')); setLoading(false); }
          return;
        }
        const data = await res.json() as { token: string; expiresInSeconds: number };
        current = { token: data.token, expiresAt: Date.now() + data.expiresInSeconds * 1000 };
        try { sessionStorage.setItem(storageKey, JSON.stringify(current)); } catch { /* ignore */ }
      }

      const ctxRes = await fetch('/api/provider/direct/quick/context', { headers: { Authorization: `Bearer ${current.token}` } });
      if (!ctxRes.ok) {
        // A cached session may have been revoked — drop it and try once more from the link.
        try { sessionStorage.removeItem(storageKey); } catch { /* ignore */ }
        if (!cancelled) { setLoadError(await readError(ctxRes, 'This link could not be opened.')); setLoading(false); }
        return;
      }
      const ctx = await ctxRes.json() as QuickContext;
      if (cancelled) return;
      setSession(current);
      setContext(ctx);
      if (ctx.properties.length === 1) setPropertyId(ctx.properties[0].id);
      setLoading(false);
    };
    void boot().catch(() => { if (!cancelled) { setLoadError('This link could not be opened.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [linkToken, storageKey]);

  const selectOpenJob = (job: OpenJob | null) => {
    setOpenJobsOpen(false);
    setSubmitError(null);
    setOpenJob(job);
    if (job) setCustomProperty(null);
    setAssignmentId(job ? job.id : null);
    setAssignmentNumber(job ? job.assignmentNumber : null);
    setStage(job && job.status !== 'accepted' ? 'started' : 'idle');
    if (job) {
      const agreed = job.approvedLabourPrice ?? job.labourPrice;
      if (agreed != null && !amount) setAmount(agreed.toFixed(2));
    }
  };

  // The headline is this month's work; earlier months are listed under it so the
  // figure a provider reads is the one for the month they are working in.
  const thisMonth = context?.approved.months.find(m => m.period === context.approved.currentPeriod)
    ?? { period: context?.approved.currentPeriod ?? '', jobCount: 0, netTotal: 0 };
  const earlierMonths = context?.approved.months.filter(m => m.period !== context.approved.currentPeriod) ?? [];

  const filteredProperties = useMemo(() => {
    if (!context) return [];
    const q = propertyFilter.trim().toLowerCase();
    if (!q) return context.properties;
    return context.properties.filter(p => p.name.toLowerCase().includes(q) || p.address.toLowerCase().includes(q));
  }, [context, propertyFilter]);

  const selectedProperty = context?.properties.find(p => p.id === propertyId) ?? null;
  const customPropertyReady = !!customProperty && customProperty.name.trim().length >= 2 && customProperty.address.trim().length >= 5;
  const propertyChosen = !!openJob || !!selectedProperty || customPropertyReady;

  // ── Photo uploads (public storage endpoint, same as portal completion photos) ──
  const uploadPhoto = async (file: File): Promise<{ objectPath: string; uploadTokenId: string }> => {
    const metaRes = await fetch('/api/storage/uploads/request-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type || 'image/jpeg' }),
    });
    if (!metaRes.ok) throw new Error(await readError(metaRes, 'Failed to get upload URL'));
    const { uploadURL, objectPath, uploadTokenId } = await metaRes.json() as { uploadURL: string; objectPath: string; uploadTokenId: string };
    const putRes = await fetch(uploadURL, { method: 'PUT', headers: { 'Content-Type': file.type || 'image/jpeg' }, body: file });
    if (!putRes.ok) throw new Error('Upload failed');
    return { objectPath, uploadTokenId };
  };

  const handlePhotoFiles = async (files: FileList | null) => {
    if (!files) return;
    const toProcess = Array.from(files).slice(0, 10 - photos.length);
    if (toProcess.length === 0) return;
    const pending: UploadedPhoto[] = toProcess.map(file => ({
      id: Math.random().toString(36).slice(2),
      previewUrl: URL.createObjectURL(file),
      objectPath: '',
      uploading: true,
      mimeType: file.type,
    }));
    let current = [...photos, ...pending];
    setPhotos(current);
    for (let i = 0; i < toProcess.length; i++) {
      const ph = pending[i];
      try {
        const { objectPath, uploadTokenId } = await uploadPhoto(toProcess[i]);
        current = current.map(p => p.id === ph.id ? { ...p, uploading: false, objectPath, uploadTokenId } : p);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Upload failed';
        current = current.map(p => p.id === ph.id ? { ...p, uploading: false, error: message } : p);
      }
      setPhotos([...current]);
    }
  };

  const handleReceiptFile = async (file: File | undefined) => {
    if (!file) return;
    setReceiptUploading(true);
    setSubmitError(null);
    try {
      const metaRes = await fetch('/api/provider/direct/receipts/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type || 'image/jpeg' }),
      });
      if (!metaRes.ok) throw new Error(await readError(metaRes, 'Failed to get upload URL'));
      const { uploadURL, uploadTokenId } = await metaRes.json() as { uploadURL: string; uploadTokenId: string };
      const putRes = await fetch(uploadURL, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      if (!putRes.ok) throw new Error('Receipt upload failed');
      setReceipt({ uploadTokenId, previewUrl: URL.createObjectURL(file), fileName: file.name });
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Receipt upload failed');
    } finally {
      setReceiptUploading(false);
    }
  };

  // ── Validation ──
  const readyPhotos = photos.filter(p => p.objectPath && !p.uploading);
  // With work lines the amount is their sum; the Amount field then just shows it.
  const usingWorkLines = filledLineItems(workLines).length > 0;
  const parsedAmount = usingWorkLines ? lineItemsTotal(filledLineItems(workLines)) : Number(amount);
  const materialsTotal = lineItemsTotal(filledLineItems(breakdown));
  const problems: string[] = [];
  if (!propertyChosen) problems.push(customProperty ? 'Enter the property name and address' : 'Pick the property');
  if (wordCount(description) < MIN_DESCRIPTION_WORDS) problems.push(`Describe what you did (at least ${MIN_DESCRIPTION_WORDS} words)`);
  if (readyPhotos.length === 0) problems.push('Add at least one photo');
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) problems.push('Enter the amount');
  if (!completionDate) problems.push('Pick the date');
  if (hasIncompleteLineItems(workLines) || hasIncompleteLineItems(breakdown)) problems.push(t('direct.lineNeedsBoth'));
  const uploadsBusy = photos.some(p => p.uploading) || receiptUploading;
  const submitting = stage === 'creating' || stage === 'starting' || stage === 'completing';

  // ── Submit: create → start → complete, resuming from the last successful step ──
  const submit = async () => {
    if (!session || !context || !propertyChosen || problems.length > 0) return;
    setSubmitError(null);
    try {
      let id = assignmentId;

      if (!id && !openJob) {
        setStage('creating');
        const res = await fetch('/api/provider/direct/assignments/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeader() },
          body: JSON.stringify({
            organizationId: context.organization.id,
            propertyId: selectedProperty?.id,
            propertyName: selectedProperty?.name ?? customProperty!.name.trim(),
            propertyAddress: selectedProperty ? undefined : customProperty!.address.trim(),
            directCategoryId: categoryId || undefined,
            title: deriveTitle(description, selectedProperty?.name ?? customProperty!.name.trim()),
            description: description.trim(),
            priority: 'normal',
            priceMode: 'custom',
            customPrice: parsedAmount,
            providerNotes: 'Logged after completion via quick link',
          }),
        });
        if (!res.ok) throw new Error(await readError(res, 'Could not create the job'));
        const created = await res.json() as { id: string; assignmentNumber: string };
        id = created.id;
        setAssignmentId(created.id);
        setAssignmentNumber(created.assignmentNumber);
        setStage('created');
      }

      if (stage !== 'started') {
        setStage('starting');
        const res = await fetch(`/api/provider/direct/assignments/${id}/start`, { method: 'POST', headers: authHeader() });
        if (!res.ok) {
          const msg = await readError(res, 'Could not start the job');
          // Already started on a previous attempt — carry on to completion.
          if (!/accepted state/i.test(msg)) throw new Error(msg);
        }
        setStage('started');
      }

      setStage('completing');
      const res = await fetch(`/api/provider/direct/assignments/${id}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({
          finalAmount: parsedAmount,
          completionDate,
          description: description.trim(),
          imageUrls: readyPhotos.map(p => p.objectPath),
          imageUploadTokenIds: readyPhotos.filter(p => p.uploadTokenId).map(p => p.uploadTokenId!),
          receiptUploadTokenId: receipt?.uploadTokenId,
          breakdown: lineItemsForSubmit(breakdown),
          workLines: lineItemsForSubmit(workLines),
        }),
      });
      if (!res.ok) throw new Error(await readError(res, 'Could not submit the completion'));
      setStage('done');
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Something went wrong');
      // Fall back to the last completed stage so the next tap resumes there.
      setStage(prev => prev === 'creating' ? 'idle' : prev === 'starting' ? 'created' : prev === 'completing' ? 'started' : prev);
    }
  };

  const refreshOpenJobs = async () => {
    if (!session) return;
    try {
      const res = await fetch('/api/provider/direct/quick/context', { headers: authHeader() });
      if (!res.ok) return;
      const ctx = await res.json() as QuickContext;
      setContext(ctx);
    } catch { /* the list is a convenience; a stale one is harmless */ }
  };

  const resetForm = () => {
    setOpenJob(null);
    setOpenJobsOpen(false);
    void refreshOpenJobs();
    setPropertyId(context?.properties.length === 1 ? context.properties[0].id : '');
    setPropertyFilter('');
    setCustomProperty(null);
    setCategoryId('');
    setDescription('');
    setAmount('');
    setBreakdown([]);
    setWorkLines([]);
    setCompletionDate(todayIso());
    setPhotos([]);
    setReceipt(null);
    setStage('idle');
    setAssignmentId(null);
    setAssignmentNumber(null);
    setSubmitError(null);
  };

  // ── Render ──
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (loadError || !context) {
    return (
      <div className="min-h-screen bg-background px-4 py-10">
        <PageHead title="Quick log" noIndex />
        <Card className="max-w-md mx-auto border-destructive/40">
          <CardContent className="pt-6 space-y-2">
            <div className="flex items-center gap-2 text-destructive font-semibold">
              <AlertTriangle className="h-5 w-5" /> Link not available
            </div>
            <p className="text-sm text-muted-foreground">{loadError ?? 'This link could not be opened.'}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (stage === 'done') {
    return (
      <div className="min-h-screen bg-background px-4 py-10">
        <PageHead title="Quick log" noIndex />
        <Card className="max-w-md mx-auto border-emerald-200 bg-emerald-50/60">
          <CardContent className="pt-6 space-y-4 text-center">
            <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
            <div>
              <p className="text-lg font-semibold text-emerald-900">Job {assignmentNumber} submitted</p>
              <p className="text-sm text-emerald-800/80 mt-1">
                {openJob?.propertyName ?? selectedProperty?.name ?? customProperty?.name} · AWG {(parsedAmount + materialsTotal).toFixed(2)} total. Hasi will review it and it will show up on your next invoice.
              </p>
            </div>
            <Button onClick={resetForm} className="w-full">Log another job</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-6">
      <PageHead title="Quick log" noIndex />
      <div className="max-w-md mx-auto space-y-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Hasi Direct · {context.organization.name}</p>
          <h1 className="text-xl font-bold">Log a finished job</h1>
          <p className="text-sm text-muted-foreground">Hi {context.provider.displayName}. Fill this in after the work is done.</p>
        </div>

        {/* ── Approved and waiting to be invoiced ── */}
        {context.approved.jobs.length > 0 && (
          <div className="rounded-lg border bg-card">
            <div className="px-3 pt-2.5 pb-2">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {monthLabel(context.approved.currentPeriod, context.approved.currentPeriod)} · {thisMonth.jobCount} approved job{thisMonth.jobCount === 1 ? '' : 's'}
                </p>
                <p className="text-xs text-muted-foreground">not invoiced yet</p>
              </div>
              <p className="text-2xl font-semibold tracking-tight mt-1">{awg(thisMonth.netTotal)}</p>
              <p className="text-xs text-muted-foreground">Your amount after the Hasi fee</p>
              {earlierMonths.length > 0 && (
                <div className="mt-2 pt-2 border-t space-y-0.5">
                  {earlierMonths.map(m => (
                    <p key={m.period} className="text-xs text-muted-foreground flex items-baseline justify-between gap-2">
                      <span>{monthLabel(m.period, context.approved.currentPeriod)} — still not invoiced</span>
                      <span className="tabular-nums">{awg(m.netTotal)}</span>
                    </p>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setApprovedOpen(v => !v)}
              className="w-full flex items-center justify-between gap-2 border-t px-3 py-2 min-h-11 text-left text-xs font-medium text-muted-foreground"
              aria-expanded={approvedOpen}
            >
              {approvedOpen ? 'Hide the jobs' : 'Which jobs?'}
              <ChevronRight className={`h-4 w-4 shrink-0 transition-transform ${approvedOpen ? 'rotate-90' : ''}`} />
            </button>
            {approvedOpen && (
              <div className="border-t">
                {context.approved.months.map(month => (
                  <div key={month.period}>
                    <div className="flex items-baseline justify-between gap-2 bg-muted/50 px-3 py-1.5">
                      <p className="text-xs font-medium">
                        Work finished in {monthLabel(month.period, context.approved.currentPeriod)}
                      </p>
                      <p className="text-xs tabular-nums text-muted-foreground">{awg(month.netTotal)}</p>
                    </div>
                    <div className="divide-y">
                      {context.approved.jobs.filter(job => job.period === month.period).map((job, i) => (
                        <div key={`${job.assignmentNumber ?? 'job'}-${i}`} className="flex items-baseline justify-between gap-3 px-3 py-2">
                          <div className="min-w-0">
                            <p className="text-sm truncate">{job.assignmentNumber} · {job.propertyName}</p>
                            <p className="text-xs text-muted-foreground">{job.completionDate ?? 'no completion date'}</p>
                          </div>
                          <p className="text-sm tabular-nums shrink-0">{awg(job.netAmount)}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="px-3 py-2 text-xs text-muted-foreground border-t">
                  All of this goes on your next invoice.
                </p>
              </div>
            )}
          </div>
        )}

        {/* ── Open jobs: one compact line, expandable ── */}
        {context.openJobs.length > 0 && !openJob && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900">
            <button
              type="button"
              onClick={() => setOpenJobsOpen(v => !v)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left min-h-11"
              aria-expanded={openJobsOpen}
            >
              <span className="text-sm font-medium">
                {context.openJobs.length} job{context.openJobs.length > 1 ? 's' : ''} still to finish
              </span>
              <ChevronRight className={`h-4 w-4 shrink-0 transition-transform ${openJobsOpen ? 'rotate-90' : ''}`} />
            </button>
            {openJobsOpen && (
              <div className="border-t border-amber-200 divide-y divide-amber-200">
                {context.openJobs.map(job => (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => selectOpenJob(job)}
                    className="w-full text-left px-3 py-2.5 min-h-11 hover:bg-amber-100/70 focus:bg-amber-100/70 focus:outline-none"
                  >
                    <p className="text-sm font-medium truncate">{job.assignmentNumber} · {job.propertyName}</p>
                    <p className="text-xs text-amber-900/75 truncate">
                      {job.status === 'changes_requested' || job.status === 'completion_rejected'
                        ? 'Changes requested — resubmit'
                        : job.title}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <Card>
          <CardContent className="pt-5 space-y-5">
            {/* Finishing an existing job */}
            {openJob && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-amber-900 truncate">
                    Finishing {openJob.assignmentNumber} · {openJob.propertyName}
                  </p>
                  {(openJob.status === 'changes_requested' || openJob.status === 'completion_rejected') && openJob.changesRequestedNotes && (
                    <p className="text-xs text-amber-900/75 mt-0.5">{openJob.changesRequestedNotes}</p>
                  )}
                </div>
                {!submitting && (
                  <button
                    type="button"
                    onClick={() => selectOpenJob(null)}
                    className="shrink-0 text-xs font-medium text-amber-900 underline underline-offset-2"
                  >
                    New job instead
                  </button>
                )}
              </div>
            )}

            {/* Property */}
            <div className={`space-y-2 ${openJob ? 'hidden' : ''}`}>
              <Label>Property</Label>
              {selectedProperty ? (
                <div className="flex items-start justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{selectedProperty.name}</p>
                    <p className="text-xs text-muted-foreground truncate">{selectedProperty.address}</p>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setPropertyId('')} disabled={submitting}>Change</Button>
                </div>
              ) : customProperty ? (
                <div className="space-y-2 rounded-md border border-dashed bg-muted/30 px-3 py-3">
                  <Input
                    value={customProperty.name}
                    onChange={e => setCustomProperty({ ...customProperty, name: e.target.value })}
                    disabled={submitting}
                    maxLength={160}
                    placeholder="Property name, e.g. Palm Villa 12"
                  />
                  <Input
                    value={customProperty.address}
                    onChange={e => setCustomProperty({ ...customProperty, address: e.target.value })}
                    disabled={submitting}
                    maxLength={200}
                    placeholder="Address, e.g. Kudawecha 53, Noord"
                  />
                  <p className="text-xs text-muted-foreground">
                    Hasi will check this address and match it to the right property before the job is approved.
                  </p>
                  {!submitting && (
                    <button
                      type="button"
                      onClick={() => setCustomProperty(null)}
                      className="text-xs font-medium underline underline-offset-2"
                    >
                      Pick from the list instead
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {context.properties.length > 6 && (
                    <Input
                      value={propertyFilter}
                      onChange={e => setPropertyFilter(e.target.value)}
                      placeholder="Search property…"
                      autoFocus
                    />
                  )}
                  <div className="max-h-56 overflow-y-auto rounded-md border divide-y">
                    {filteredProperties.length === 0 ? (
                      <p className="px-3 py-3 text-sm text-muted-foreground">No properties match.</p>
                    ) : filteredProperties.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPropertyId(p.id)}
                        className="w-full text-left px-3 py-2 min-h-11 hover:bg-muted/60 focus:bg-muted/60 focus:outline-none"
                      >
                        <p className="text-sm font-medium">{p.name}</p>
                        <p className="text-xs text-muted-foreground">{p.address}</p>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomProperty({ name: propertyFilter.trim(), address: '' })}
                    className="w-full text-left rounded-md border border-dashed px-3 py-2 min-h-11 text-sm hover:bg-muted/40 focus:bg-muted/40 focus:outline-none"
                  >
                    <span className="font-medium">Not in the list — type the address</span>
                    <span className="block text-xs text-muted-foreground">Hasi matches it to the right property before approving</span>
                  </button>
                </div>
              )}
            </div>

            {/* Category (optional) */}
            {context.categories.length > 0 && !openJob && (
              <div className="space-y-2">
                <Label htmlFor="quick-category">Type of work <span className="text-muted-foreground font-normal">(optional)</span></Label>
                <select
                  id="quick-category"
                  value={categoryId}
                  onChange={e => setCategoryId(e.target.value)}
                  disabled={submitting || !!assignmentId}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">Not specified</option>
                  {context.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            )}

            {/* Description */}
            <div className="space-y-2">
              <Label htmlFor="quick-description">What did you do?</Label>
              <Textarea
                id="quick-description"
                value={description}
                onChange={e => setDescription(e.target.value)}
                disabled={submitting}
                rows={4}
                placeholder="e.g. Replaced the kitchen faucet cartridge, checked for leaks under the sink and tightened the drain."
              />
              <p className="text-xs text-muted-foreground">
                Be specific — Lucha reads this. {wordCount(description) < MIN_DESCRIPTION_WORDS && `At least ${MIN_DESCRIPTION_WORDS} words.`}
              </p>
            </div>

            {/* Photos */}
            <div className="space-y-2">
              <Label>Photos of the finished work</Label>
              <div className="grid grid-cols-3 gap-2">
                {photos.map(photo => (
                  <div key={photo.id} className="relative aspect-square rounded-xl overflow-hidden bg-muted border">
                    {photo.mimeType.startsWith('video/') ? (
                      <video src={photo.previewUrl} className="w-full h-full object-cover" muted playsInline />
                    ) : (
                      <img src={photo.previewUrl} alt="" className="w-full h-full object-cover" />
                    )}
                    {photo.uploading && (
                      <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                        <Loader2 className="h-5 w-5 text-white animate-spin" />
                      </div>
                    )}
                    {photo.error && (
                      <div className="absolute inset-0 bg-destructive/80 flex items-center justify-center p-1">
                        <span className="text-[10px] leading-tight text-white text-center line-clamp-4">{photo.error}</span>
                      </div>
                    )}
                    {!submitting && (
                      <button
                        type="button"
                        onClick={() => setPhotos(photos.filter(p => p.id !== photo.id))}
                        className="absolute top-1 right-1 h-6 w-6 rounded-full bg-black/60 text-white flex items-center justify-center"
                        aria-label="Remove photo"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                {photos.length < 10 && (
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    disabled={submitting}
                    className="aspect-square rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 text-muted-foreground hover:bg-muted/40"
                  >
                    <Camera className="h-6 w-6" />
                    <span className="text-xs">Add</span>
                  </button>
                )}
              </div>
              {/* No capture attribute: it would force the camera and hide the gallery,
                  so photos already taken could not be picked. Same accept list as the
                  provider portal's completion upload. */}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*,video/mp4,video/quicktime,video/webm,video/x-m4v"
                multiple
                className="hidden"
                onChange={e => { void handlePhotoFiles(e.target.files); e.target.value = ''; }}
              />
            </div>

            {photos.some(p => p.error) && (
              <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {photos.find(p => p.error)?.error}
                <span className="block mt-0.5 text-destructive/80">Remove the failed photo with the × and add it again.</span>
              </div>
            )}

            {/* Amount + date */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="quick-amount">Amount (AWG)</Label>
                <Input
                  id="quick-amount"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={usingWorkLines ? parsedAmount.toFixed(2) : amount}
                  onChange={e => setAmount(e.target.value)}
                  disabled={submitting}
                  readOnly={usingWorkLines}
                  aria-describedby={usingWorkLines ? 'quick-amount-note' : undefined}
                  className={usingWorkLines ? 'bg-muted' : undefined}
                  placeholder="0.00"
                />
                {usingWorkLines && (
                  <p id="quick-amount-note" className="text-xs text-muted-foreground">{t('direct.amountFromWorkLines')}</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="quick-date">Date done</Label>
                <Input
                  id="quick-date"
                  type="date"
                  value={completionDate}
                  max={todayIso()}
                  onChange={e => setCompletionDate(e.target.value)}
                  disabled={submitting}
                />
              </div>
            </div>

            {/* Work done (optional): split the amount per job, e.g. per AC unit */}
            <LineItemsEditor
              id="quick-work-lines"
              title={t('direct.workLines')}
              hint={t('direct.workLinesHint')}
              items={workLines}
              onChange={setWorkLines}
              addLabel={t('direct.addWorkLine')}
              labelPlaceholder={t('direct.workLinePlaceholder')}
              incompleteMessage={t('direct.lineNeedsBoth')}
              disabled={submitting}
              titleClassName="text-sm"
            />

            {/* Materials (optional): added on top of the amount */}
            <div className="space-y-2">
              <LineItemsEditor
                id="quick-materials"
                title={t('direct.breakdownOptional')}
                hint={t('direct.materialsHint')}
                items={breakdown}
                onChange={setBreakdown}
                addLabel={t('direct.addLineItem')}
                labelPlaceholder={t('direct.lineItemLabel')}
                incompleteMessage={t('direct.lineNeedsBoth')}
                disabled={submitting}
                titleClassName="text-sm"
              />
              {/* Live total row */}
              <div className="flex items-center justify-between border-t pt-2 mt-1">
                <span className="text-xs font-semibold text-foreground">{t('direct.totalAmount')}</span>
                <span className="text-sm font-semibold">AWG {((Number.isFinite(parsedAmount) ? parsedAmount : 0) + materialsTotal).toFixed(2)}</span>
              </div>
            </div>

            {/* Receipt (optional) */}
            <div className="space-y-2">
              <Label>Materials receipt <span className="text-muted-foreground font-normal">(optional)</span></Label>
              {receipt ? (
                <div className="flex items-center gap-3 rounded-md border px-3 py-2">
                  <img src={receipt.previewUrl} alt="" className="h-10 w-10 rounded object-cover bg-muted" />
                  <p className="text-sm truncate flex-1">{receipt.fileName}</p>
                  {!submitting && (
                    <Button size="sm" variant="ghost" onClick={() => setReceipt(null)}>Remove</Button>
                  )}
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={receiptUploading || submitting}
                  onClick={() => receiptInputRef.current?.click()}
                >
                  {receiptUploading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Receipt className="h-4 w-4 mr-2" />}
                  Add receipt photo
                </Button>
              )}
              <input
                ref={receiptInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={e => { void handleReceiptFile(e.target.files?.[0]); e.target.value = ''; }}
              />
            </div>

            {submitError && (
              <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {submitError}
                {assignmentId && !openJob && <span className="block text-xs mt-1 text-destructive/80">Job {assignmentNumber} was created — tap Submit again to finish it.</span>}
              </div>
            )}

            <Button
              className="w-full h-12 text-base"
              onClick={() => void submit()}
              disabled={submitting || uploadsBusy || problems.length > 0}
            >
              {submitting ? (
                <><Loader2 className="h-4 w-4 animate-spin mr-2" />
                  {stage === 'creating' ? 'Creating job…' : stage === 'starting' ? 'Opening job…' : 'Submitting…'}</>
              ) : submitError && assignmentId ? 'Submit again' : 'Submit job'}
            </Button>
            {problems.length > 0 && !submitting && (
              <p className="text-xs text-muted-foreground text-center">{problems[0]}</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
