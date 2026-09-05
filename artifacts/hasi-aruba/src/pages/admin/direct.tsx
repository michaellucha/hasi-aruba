import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { Handshake, Plus, Search, Building2, ChevronRight, AlertCircle, Sparkles, MessageSquare, Home, ImageIcon, Video, X, Loader2 } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';
import {
  sanitizeText,
  findPropertyMatch,
  type SanitizeResult,
} from '@/hooks/use-hasi-assist-sanitize';
import {
  HasiAssistButton,
  SanitizedPreviewModal,
  DraftApprovalPanel,
  HasiAssistNotice,
  HasiAssistError,
  type DraftFields,
} from '@/components/hasi-assist';
import type {
  HasiAssistSanitizePreview,
  HasiAssistJobDraftResult,
} from '@workspace/api-client-react';
import {
  hasiAssistJobDraft,
  hasiAssistRecordApproval,
  getHasiAssistSettings,
} from '@workspace/api-client-react';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isValidUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

interface ClientOrg { id: string; name: string; isActive: boolean; }
interface Provider { id: string; displayName: string; hasDirectApproved: boolean; }

interface UploadedFile {
  file: File;
  objectPath: string;
  uploadTokenId: string;
  previewUrl?: string;
  mediaType: 'photo' | 'video';
  uploading: boolean;
  error?: string;
}

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'];
const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'];
const MAX_FILE_SIZE_MB = 100;

interface AssignmentSummary {
  id: string; assignmentNumber: string; assignmentType: string; status: string;
  propertyName: string; title: string; priority: string | null;
  labourPrice: number | null; clientOrg: { name: string } | null;
  assignedProvider: { displayName: string } | null;
  submittedByOrgUserId: string | null;
  createdAt: string;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft', invited: 'Invited', accepted: 'Accepted', declined: 'Declined',
  in_progress: 'In Progress', provider_marked_complete: 'Submitted',
  changes_requested: 'Changes Requested', completion_rejected: 'Rejected',
  admin_approved: 'Approved', ready_for_invoice: 'Invoice Ready',
  invoiced: 'Invoiced', cancelled: 'Cancelled',
};
const STATUS_VARIANTS: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  draft: 'secondary', invited: 'outline', accepted: 'default',
  declined: 'destructive', in_progress: 'default', admin_approved: 'default',
  ready_for_invoice: 'default', invoiced: 'secondary', cancelled: 'destructive',
};

// ─── Assist step type ─────────────────────────────────────────────────────────
type AssistStep = 'idle' | 'modal' | 'loading' | 'drafting' | 'error' | 'done';

// ─── Component ────────────────────────────────────────────────────────────────

export default function AdminDirectPage() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { token } = useAuth();

  const [assignments, setAssignments] = useState<AssignmentSummary[]>([]);
  const [clientOrgs, setClientOrgs] = useState<ClientOrg[]>([]);
  const [approvedProviders, setApprovedProviders] = useState<Provider[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [directWaPending, setDirectWaPending] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterOrg, setFilterOrg] = useState('all');
  const [showCreateDialog, setShowCreateDialog] = useState(false);

  // Create form state — uses mapLink + locationNote (renamed from accessInstructions in Task #128)
  const [form, setForm] = useState({
    clientOrgId: '', assignmentType: 'direct', propertyName: '', title: '',
    description: '', priority: 'normal', labourPrice: '',
    requestedCompletionDate: '', appointmentDatetime: '',
    mapLink: '', locationNote: '', adminNotes: '', providerIds: [] as string[],
    sendToAll: false,
    categoryId: '',
    numAcUnits: '',
    acDetails: '',
    luchaPropertyId: '',
    hostfullyReviewId: '',
  });
  const [luchaProperties, setLuchaProperties] = useState<{ id: string; name: string; address: string; mapLink: string | null; accessInstructions: string | null }[]>([]);
  const [saving, setSaving] = useState(false);

  // ── Media upload state ─────────────────────────────────────────────────────
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  // ── Hasi Assist state ──────────────────────────────────────────────────────
  const [assistEnabled, setAssistEnabled] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [assistStep, setAssistStep] = useState<AssistStep>('idle');
  const [sanitizeResult, setSanitizeResult] = useState<SanitizeResult | null>(null);
  const [serverPreview, setServerPreview] = useState<HasiAssistSanitizePreview | null>(null);
  const [serverPreviewLoading, setServerPreviewLoading] = useState(false);
  const [draftResult, setDraftResult] = useState<HasiAssistJobDraftResult | null>(null);
  const [confirmedMapLink, setConfirmedMapLink] = useState<string | null>(null);
  const [assistError, setAssistError] = useState<{ statusCode?: number } | null>(null);
  const [suggestedProperty, setSuggestedProperty] = useState<string | null>(null);
  const [propertyConfirmed, setPropertyConfirmed] = useState(false);
  const [approvedEventId, setApprovedEventId] = useState<string | null>(null);

  const authHeaders = { Authorization: `Bearer ${token}` };

  // ── Media upload helpers ───────────────────────────────────────────────────
  const uploadFile = async (file: File): Promise<void> => {
    const mimeBase = file.type.split(';')[0].trim().toLowerCase();
    const isPhoto = ALLOWED_IMAGE_TYPES.includes(mimeBase);
    const isVideo = ALLOWED_VIDEO_TYPES.includes(mimeBase);
    if (!isPhoto && !isVideo) {
      setMediaError(`"${file.name}" is not an accepted file type (JPEG, PNG, WebP, GIF, HEIC, MP4, MOV, WebM).`);
      return;
    }
    if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      setMediaError(`"${file.name}" exceeds the ${MAX_FILE_SIZE_MB} MB limit.`);
      return;
    }
    const localId = `${Date.now()}-${Math.random()}`;
    const previewUrl = isPhoto ? URL.createObjectURL(file) : undefined;
    setUploadedFiles(prev => [...prev, { file, objectPath: '', uploadTokenId: localId, previewUrl, mediaType: isPhoto ? 'photo' : 'video', uploading: true }]);
    try {
      const tokenRes = await fetch(`/api/storage/uploads/request-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: file.name, size: file.size, contentType: mimeBase }),
      });
      if (!tokenRes.ok) {
        const err = await tokenRes.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error ?? 'Failed to get upload URL');
      }
      const { uploadURL, objectPath, uploadTokenId } = await tokenRes.json() as { uploadURL: string; objectPath: string; uploadTokenId: string };
      const uploadRes = await fetch(uploadURL, { method: 'PUT', headers: { 'Content-Type': mimeBase }, body: file });
      if (!uploadRes.ok) {
        throw new Error(`Upload failed (${uploadRes.status}). Please remove the file and try again.`);
      }
      setUploadedFiles(prev => prev.map(f => f.uploadTokenId === localId ? { ...f, objectPath, uploadTokenId, uploading: false } : f));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setUploadedFiles(prev => prev.map(f => f.uploadTokenId === localId ? { ...f, uploading: false, error: msg } : f));
    }
  };

  const handleFileSelect = (files: FileList | null) => {
    if (!files) return;
    setMediaError(null);
    Array.from(files).forEach(uploadFile);
  };

  const removeFile = (tokenId: string) => {
    setUploadedFiles(prev => {
      const removed = prev.find(f => f.uploadTokenId === tokenId);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return prev.filter(f => f.uploadTokenId !== tokenId);
    });
  };

  // ── Data loading ───────────────────────────────────────────────────────────
  const loadData = () => {
    setLoading(true);
    Promise.all([
      fetch('/api/admin/direct/assignments', { headers: authHeaders }).then(r => r.json()),
      fetch('/api/admin/direct/client-orgs', { headers: authHeaders }).then(r => r.json()),
      fetch('/api/admin/direct/providers?approved=true', { headers: authHeaders }).then(r => r.json()),
      getHasiAssistSettings().catch(() => null),
      fetch('/api/admin/direct/whatsapp-queue', { headers: authHeaders }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch('/api/categories', { headers: authHeaders }).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch('/api/admin/properties/lucha', { headers: authHeaders }).then(r => r.ok ? r.json() : []).catch(() => []),
    ]).then(([a, o, p, settings, waQueue, cats, luchaPropList]) => {
      setAssignments(Array.isArray(a) ? a : []);
      setClientOrgs(Array.isArray(o) ? o : []);
      setApprovedProviders(Array.isArray(p) ? p : []);
      setCategories(Array.isArray(cats) ? cats : []);
      setLuchaProperties(Array.isArray(luchaPropList) ? luchaPropList : []);
      setDirectWaPending(Array.isArray(waQueue) ? waQueue.length : 0);
      if (settings) {
        setAssistEnabled(!!(settings.assistEnabled && settings.assistJobEnabled));
      }
      setLoading(false);
    }).catch(() => setLoading(false));
  };

  useEffect(() => { if (token) loadData(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const rawDraft = sessionStorage.getItem('hasi:review-request-draft');
    if (!rawDraft) return;
    sessionStorage.removeItem('hasi:review-request-draft');
    let draft: {
      reviewId?: string;
      propertyId?: string;
      propertyName?: string;
      suggestedCategoryId?: string | null;
    };
    try {
      draft = JSON.parse(rawDraft) as typeof draft;
    } catch {
      return;
    }
    if (!draft.reviewId || !draft.propertyId) return;
    const reviewId = draft.reviewId;
    const propertyId = draft.propertyId;
    const propertyName = draft.propertyName ?? 'Property';
    setForm(current => ({
      ...current,
      propertyName,
      title: `Guest review maintenance — ${propertyName}`,
      description: 'Maintenance issue identified from an authorized guest review. Please inspect the property and document the issue.',
      categoryId: draft.suggestedCategoryId ?? '',
      luchaPropertyId: propertyId,
      hostfullyReviewId: reviewId,
    }));
    setShowCreateDialog(true);
  }, []);

  // ── Filtered assignment list ───────────────────────────────────────────────
  const filtered = assignments.filter(a => {
    const matchSearch = !search || a.title.toLowerCase().includes(search.toLowerCase()) ||
      a.propertyName.toLowerCase().includes(search.toLowerCase()) ||
      a.assignmentNumber.toLowerCase().includes(search.toLowerCase());
    const matchStatus = filterStatus === 'all' || a.status === filterStatus;
    const matchOrg = filterOrg === 'all' || a.clientOrg?.name === filterOrg;
    return matchSearch && matchStatus && matchOrg;
  });

  // ── Create dialog reset ────────────────────────────────────────────────────
  const resetCreateDialog = () => {
    setForm({
      clientOrgId: '', assignmentType: 'direct', propertyName: '', title: '',
      description: '', priority: 'normal', labourPrice: '',
      requestedCompletionDate: '', appointmentDatetime: '',
      mapLink: '', locationNote: '', adminNotes: '', providerIds: [], sendToAll: false,
      categoryId: '', numAcUnits: '', acDetails: '', luchaPropertyId: '',
      hostfullyReviewId: '',
    });
    uploadedFiles.forEach(f => { if (f.previewUrl) URL.revokeObjectURL(f.previewUrl); });
    setUploadedFiles([]);
    setMediaError(null);
    resetAssist();
    setShowCreateDialog(false);
  };

  // ── Hasi Assist helpers ────────────────────────────────────────────────────
  function resetAssist() {
    setPasteText('');
    setAssistStep('idle');
    setSanitizeResult(null);
    setServerPreview(null);
    setServerPreviewLoading(false);
    setDraftResult(null);
    setConfirmedMapLink(null);
    setAssistError(null);
    setSuggestedProperty(null);
    setPropertyConfirmed(false);
    setApprovedEventId(null);
  }

  /** Called when user clicks "Organize with Hasi Assist". */
  async function handleOrganize() {
    if (!pasteText.trim()) {
      toast({
        title: 'No text to organize',
        description: 'Paste the maintenance information first.',
        variant: 'destructive',
      });
      return;
    }

    // Local extraction — immediate UX preview while server request is in-flight
    const local = sanitizeText(pasteText);
    setSanitizeResult(local);

    // Property name suggestion from existing assignments
    const propertyNames = Array.from(
      new Set(assignments.map((a) => a.propertyName).filter(Boolean)),
    );
    const suggestion = findPropertyMatch(pasteText, propertyNames);
    setSuggestedProperty(suggestion);
    setPropertyConfirmed(false);

    // Open modal immediately with local preview, then fetch server's authoritative preview
    setAssistStep('modal');
    setServerPreview(null);
    setServerPreviewLoading(true);

    try {
      const result = await hasiAssistJobDraft({ text: pasteText });
      // Server returns HasiAssistSanitizePreview (requiresConfirmation:true) on the first call.
      // The sanitizedText is HMAC-bound into previewToken — we must use it exactly as-is.
      if ('requiresConfirmation' in result && result.requiresConfirmation) {
        setServerPreview(result as HasiAssistSanitizePreview);
      } else {
        // Unexpected shape — treat as failure so we never proceed without a valid token.
        throw new Error('Unexpected response shape from server preview');
      }
    } catch (err: unknown) {
      // Server preview failed — close the modal and show the error state.
      // We must NOT allow the user to confirm with only client-side redaction: the
      // sanitizedText must be HMAC-bound by the server before we can proceed.
      const statusCode = (err as { status?: number })?.status;
      setServerPreviewLoading(false);
      setAssistStep('error');
      setAssistError({ statusCode });
      return;
    }
    setServerPreviewLoading(false);
  }

  /** Called from SanitizedPreviewModal when user confirms and clicks "Continue". */
  async function handleContinueWithAssist() {
    // Safety gate: both fields must be present — they are HMAC-bound together.
    // This should never be reachable in normal flow because the modal is only shown
    // after a successful server preview, but guards against any future code path change.
    if (!serverPreview?.sanitizedText || !serverPreview?.previewToken) {
      setAssistError({});
      setAssistStep('error');
      return;
    }

    setAssistStep('loading');

    // Use the server's exact sanitizedText + previewToken — the token is an HMAC of
    // that exact string; passing anything else would cause PREVIEW_TOKEN_INVALID.
    const { sanitizedText, previewToken } = serverPreview;

    try {
      const result = await hasiAssistJobDraft({
        text: pasteText,
        sanitizedText,
        previewToken,
        confirmed: true,
      });

      if ('draft' in result) {
        setDraftResult(result as HasiAssistJobDraftResult);
        setAssistStep('drafting');
      } else {
        setAssistError({});
        setAssistStep('error');
      }
    } catch (err: unknown) {
      const statusCode = (err as { status?: number })?.status;
      setAssistError({ statusCode });
      setAssistStep('error');
    }
  }

  /** Called when user approves the draft and clicks "Approve and use". */
  async function handleApprove(fields: DraftFields) {
    // Populate form fields — do NOT submit
    setForm((f) => ({
      ...f,
      // Populate property name from AI draft if the field is still empty
      propertyName: fields.propertyName?.trim() ? (f.propertyName || fields.propertyName.trim()) : f.propertyName,
      title: fields.title,
      description: fields.description,
      adminNotes: fields.keyTasks.length
        ? fields.keyTasks.map((t, i) => `${i + 1}. ${t}`).join('\n')
        : f.adminNotes,
      // Write confirmed map link into the mapLink field only if it's a valid URL
      mapLink: (confirmedMapLink && isValidUrl(confirmedMapLink)) ? confirmedMapLink : f.mapLink,
    }));

    setAssistStep('done');

    // Record approval in background — use the server's sanitized text (authoritative)
    if (draftResult?.eventId) {
      const finalText =
        serverPreview?.sanitizedText ??
        sanitizeResult?.sanitizedText ??
        pasteText;
      hasiAssistRecordApproval({
        eventId: draftResult.eventId,
        finalApprovedText: finalText,
      }).catch(() => {
        // Non-critical — silently ignore
      });
      setApprovedEventId(draftResult.eventId);
    }

    toast({
      title: 'Draft applied',
      description: 'Review the populated fields and save when ready.',
    });
  }

  // ── Create assignment ──────────────────────────────────────────────────────
  const handleCreate = async () => {
    if (!form.clientOrgId || !form.propertyName || !form.title || !form.description) {
      toast({
        title: 'Missing fields',
        description: 'Client org, property, title and description are required.',
        variant: 'destructive',
      });
      return;
    }
    if (form.categoryId === 'cat-003') {
      const n = Number(form.numAcUnits);
      if (!form.numAcUnits || !Number.isInteger(n) || n < 1) {
        toast({
          title: 'Number of AC units required',
          description: 'Enter the number of air conditioning units (must be a whole number of 1 or more) for this assignment.',
          variant: 'destructive',
        });
        return;
      }
    }
    if (form.mapLink && !isValidUrl(form.mapLink)) {
      toast({
        title: 'Invalid Map Link',
        description: 'Map Link must be a valid URL starting with https:// (e.g. https://maps.google.com/…). Clear it or fix it before saving.',
        variant: 'destructive',
      });
      return;
    }
    if (uploadedFiles.some(f => f.uploading)) {
      toast({ title: 'Uploads in progress', description: 'Please wait for all uploads to finish.', variant: 'destructive' });
      return;
    }
    const uploadTokenIds = uploadedFiles
      .filter(f => !f.uploading && !f.error && f.uploadTokenId && f.objectPath)
      .map(f => f.uploadTokenId);
    setSaving(true);
    try {
      const res = await fetch('/api/admin/direct/assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          ...form,
          labourPrice: form.labourPrice ? parseFloat(form.labourPrice) : null,
          providerIds: form.sendToAll ? [] : form.providerIds,
          sendToAll: form.sendToAll,
          categoryId: form.categoryId || null,
          numAcUnits: form.categoryId === 'cat-003' && form.numAcUnits ? Number(form.numAcUnits) : null,
          acDetails: form.categoryId === 'cat-003' && form.acDetails ? form.acDetails : null,
          luchaPropertyId: form.luchaPropertyId || null,
          uploadTokenIds: uploadTokenIds.length > 0 ? uploadTokenIds : undefined,
        }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null) as { error?: string } | null;
        throw new Error(payload?.error ?? `Failed to create assignment (${res.status})`);
      }
      const created = await res.json();
      toast({ title: 'Assignment created', description: `${created.assignmentNumber} — ${created.title}` });
      resetCreateDialog();
      loadData();
    } catch (error) {
      toast({
        title: 'Could not create assignment',
        description: error instanceof Error ? error.message : 'Failed to create assignment.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  // ── Derived values for the Hasi Assist modal ───────────────────────────────
  // Always prefer the server's authoritative sanitized text; fall back to local
  // preview while the server request is still in-flight.
  const modalSanitizedText =
    serverPreview?.sanitizedText ?? sanitizeResult?.sanitizedText ?? '';
  // Redacted types from the server response (authoritative) or local extraction.
  const modalRedactedTypes: string[] =
    serverPreview?.redactedTypes ?? sanitizeResult?.protectedFields.map((f: { type: string }) => f.type) ?? [];
  // Protected fields list is always derived from local extraction (for display only).
  const modalProtectedFields = sanitizeResult?.protectedFields ?? [];
  const modalMapLinks = sanitizeResult?.mapLinks ?? [];

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary/10">
              <Handshake className="h-5 w-5 text-secondary" />
            </div>
            <div>
              <h1 className="text-xl font-display font-bold text-foreground">Hasi Direct</h1>
              <p className="text-sm text-muted-foreground">Private client assignments</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate('/admin/direct-whatsapp-queue')} className="relative">
              <MessageSquare className="h-4 w-4 sm:mr-1.5" />
              <span className="hidden sm:inline">Direct WhatsApp Queue</span>
              {directWaPending > 0 && (
                <span className="ml-1 sm:ml-1.5 inline-flex items-center justify-center rounded-full bg-amber-500 text-white text-xs font-bold min-w-[18px] h-[18px] px-1 leading-none">
                  {directWaPending}
                </span>
              )}
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate('/admin/direct/client-orgs')}>
              <Building2 className="h-4 w-4 sm:mr-1.5" />
              <span className="hidden sm:inline">Organizations</span>
            </Button>
            <Button size="sm" onClick={() => setShowCreateDialog(true)}>
              <Plus className="h-4 w-4 mr-1.5" />
              New Assignment
            </Button>
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {(['draft','invited','accepted','in_progress'] as const).map(s => (
            <Card key={s} className="cursor-pointer hover:border-secondary/40 transition-colors"
              onClick={() => setFilterStatus(s === filterStatus ? 'all' : s)}>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground capitalize mb-1">{STATUS_LABELS[s]}</p>
                <p className="text-2xl font-bold">{assignments.filter(a => a.status === s).length}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Filters */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-48">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input placeholder="Search assignments…" className="pl-9" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="w-40"><SelectValue placeholder="All statuses" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {Object.entries(STATUS_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filterOrg} onValueChange={setFilterOrg}>
            <SelectTrigger className="w-44"><SelectValue placeholder="All orgs" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All client orgs</SelectItem>
              {clientOrgs.map(o => <SelectItem key={o.id} value={o.name}>{o.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {/* Table */}
        {loading ? (
          <div className="space-y-2">
            {[1,2,3,4].map(i => <div key={i} className="h-16 rounded-lg bg-muted animate-pulse" />)}
          </div>
        ) : filtered.length === 0 ? (
          <Card>
            <CardContent className="flex items-center gap-3 py-12 text-muted-foreground">
              <AlertCircle className="h-5 w-5 shrink-0" />
              {assignments.length === 0 ? 'No assignments yet. Create your first one.' : 'No assignments match the current filters.'}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {filtered.map(a => (
              <Card key={a.id} className="cursor-pointer hover:border-secondary/40 transition-colors"
                onClick={() => navigate(`/admin/direct/assignments/${a.id}`)}>
                <CardContent className="p-4 flex items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap mb-0.5">
                      <span className="text-xs font-mono text-muted-foreground">{a.assignmentNumber}</span>
                      <Badge variant={STATUS_VARIANTS[a.status] ?? 'secondary'}>{STATUS_LABELS[a.status] ?? a.status}</Badge>
                      {a.assignmentType === 'private_opportunity' && (
                        <Badge variant="outline" className="text-xs">Multi-bid</Badge>
                      )}
                      {a.submittedByOrgUserId && (
                        <Badge variant="outline" className="text-xs bg-violet-50 text-violet-700 border-violet-200">Org submission</Badge>
                      )}
                      {a.priority && a.priority !== 'normal' && (
                        <Badge variant={a.priority === 'urgent' || a.priority === 'high' ? 'destructive' : 'outline'} className="capitalize text-xs">{a.priority}</Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="font-medium text-sm">{a.propertyName} — {a.title}</span>
                      {a.clientOrg && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                          <Building2 className="h-3 w-3" />
                          Property Ops · {a.clientOrg.name}
                        </span>
                      )}
                      {a.assignedProvider && <span className="text-xs text-muted-foreground">→ {a.assignedProvider.displayName}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {a.labourPrice != null && (
                      <span className="text-sm font-medium text-muted-foreground">AWG {a.labourPrice.toLocaleString()}</span>
                    )}
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* ── Create Assignment Dialog ─────────────────────────────────────────── */}
      <Dialog open={showCreateDialog} onOpenChange={(open) => { if (!open) resetCreateDialog(); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Hasi Direct Assignment</DialogTitle>
          </DialogHeader>

          <div className="space-y-5 py-2">

            {/* ── Hasi Assist paste area ──────────────────────────────────── */}
            {assistEnabled && (
              <div className="rounded-xl border border-[var(--hasi-turquoise)]/30 bg-[var(--hasi-light-aqua)]/30 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[var(--hasi-turquoise)] shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-[var(--hasi-navy)]">
                      Paste the maintenance information
                    </p>
                    <p className="text-xs text-muted-foreground italic">
                      Pega la información de mantenimiento aquí
                    </p>
                  </div>
                </div>

                {assistStep !== 'done' && (
                  <>
                    <textarea
                      className="w-full rounded-md border border-[var(--hasi-turquoise)]/30 bg-background px-3 py-2 text-sm min-h-[100px] resize-y focus:outline-none focus:ring-2 focus:ring-[var(--hasi-turquoise)] placeholder:text-muted-foreground/60"
                      placeholder={
                        'Paste raw maintenance notes, WhatsApp messages, or emails here…\n' +
                        'Pega notas de mantenimiento, mensajes de WhatsApp o correos aquí…'
                      }
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                    />

                    <div className="flex items-center justify-between gap-3">
                      <p className="text-[11px] text-muted-foreground">
                        Private information will be removed before sending to AI.{' '}
                        <span className="italic">Información privada será eliminada antes de enviar a la IA.</span>
                      </p>
                      <HasiAssistButton
                        onClick={handleOrganize}
                        loading={assistStep === 'loading'}
                        disabled={!pasteText.trim() || assistStep === 'loading'}
                        size="sm"
                      />
                    </div>
                  </>
                )}

                {/* Loading state */}
                {assistStep === 'loading' && (
                  <div className="flex items-center gap-3 rounded-lg bg-[var(--hasi-light-aqua)] border border-[var(--hasi-turquoise)]/20 px-4 py-3">
                    <div className="h-5 w-5 rounded-full border-2 border-[var(--hasi-light-aqua)] border-t-[var(--hasi-turquoise)] animate-spin shrink-0" />
                    <div>
                      <p className="text-xs font-medium text-[var(--hasi-navy)]">
                        Hasi Assist is generating a draft…
                      </p>
                      <p className="text-[11px] text-muted-foreground italic">
                        Hasi Assist está generando un borrador…
                      </p>
                    </div>
                  </div>
                )}

                {/* Error state */}
                {assistStep === 'error' && (
                  <HasiAssistError
                    statusCode={assistError?.statusCode}
                    onRetry={handleOrganize}
                    onDismiss={() => { setAssistStep('idle'); setAssistError(null); }}
                  />
                )}

                {/* Draft approval panel */}
                {assistStep === 'drafting' && draftResult && draftResult.draft && (
                  <DraftApprovalPanel
                    draft={{
                      title: draftResult.draft.title ?? '',
                      description: draftResult.draft.description ?? '',
                      keyTasks: draftResult.draft.keyTasks ?? [],
                    }}
                    sanitizedText={draftResult.sanitizedText ?? ''}
                    onApprove={handleApprove}
                    onTryAgain={handleOrganize}
                    onDiscard={() => setAssistStep('idle')}
                  />
                )}

                {/* Done notice */}
                {assistStep === 'done' && (
                  <div className="space-y-2">
                    <HasiAssistNotice />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-xs text-muted-foreground h-7"
                      onClick={resetAssist}
                    >
                      Use Hasi Assist again / Usar Hasi Assist de nuevo
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* ── Standard form fields ────────────────────────────────────── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <Label>Client Organization *</Label>
                <Select value={form.clientOrgId} onValueChange={v => setForm(f => ({ ...f, clientOrgId: v }))}>
                  <SelectTrigger className="mt-1"><SelectValue placeholder="Select client org" /></SelectTrigger>
                  <SelectContent>
                    {clientOrgs.filter(o => o.isActive).map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              {/* Lucha Property Picker */}
              <div className="sm:col-span-2">
                <Label className="flex items-center gap-1.5">
                  <Home className="h-3.5 w-3.5 text-secondary" />
                  Lucha Property <span className="text-muted-foreground font-normal">(optional)</span>
                </Label>
                <Select
                  value={form.luchaPropertyId || '__none__'}
                  onValueChange={v => {
                    if (v === '__none__') {
                      setForm(f => ({ ...f, luchaPropertyId: '' }));
                    } else {
                      const prop = luchaProperties.find(p => p.id === v);
                      setForm(f => ({
                        ...f,
                        luchaPropertyId: v,
                        // Auto-populate propertyName if empty
                        propertyName: f.propertyName || (prop?.name ?? ''),
                        // Auto-populate mapLink if empty and property has one
                        mapLink: f.mapLink || (prop?.mapLink ?? ''),
                        // Auto-populate locationNote if empty and property has accessInstructions
                        locationNote: f.locationNote || (prop?.accessInstructions ?? ''),
                      }));
                    }
                  }}
                >
                  <SelectTrigger className="mt-1"><SelectValue placeholder="Link to a Lucha property…" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— No property linked —</SelectItem>
                    {luchaProperties.map(p => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} — {p.address}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {form.luchaPropertyId && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Linked to Lucha property directory. Map link and location note auto-filled from property record (you can override below).
                  </p>
                )}
              </div>

              <div>
                <Label>Assignment Type *</Label>
                <Select
                  value={form.sendToAll ? 'send_to_all' : form.assignmentType}
                  onValueChange={v => {
                    if (v === 'send_to_all') {
                      setForm(f => ({ ...f, assignmentType: 'private_opportunity', sendToAll: true, providerIds: [] }));
                    } else {
                      setForm(f => ({ ...f, assignmentType: v, sendToAll: false, providerIds: [] }));
                    }
                  }}
                >
                  <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="direct">Direct (single provider)</SelectItem>
                    <SelectItem value="private_opportunity">Private Opportunity (multi-bid)</SelectItem>
                    <SelectItem value="send_to_all">Send to All (first come, first served)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Priority</Label>
                <Select value={form.priority} onValueChange={v => setForm(f => ({ ...f, priority: v }))}>
                  <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="urgent">Urgent</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Property Name *</Label>
                <Input
                  className="mt-1"
                  placeholder="e.g. Eagle Beach Resort"
                  value={form.propertyName}
                  onChange={e => setForm(f => ({ ...f, propertyName: e.target.value }))}
                />
              </div>

              <div>
                <Label>Labour Price (AWG)</Label>
                <Input
                  className="mt-1"
                  type="number"
                  min={0}
                  placeholder="0.00"
                  value={form.labourPrice}
                  onChange={e => setForm(f => ({ ...f, labourPrice: e.target.value }))}
                />
              </div>

              <div className="sm:col-span-2">
                <Label>Job Title *</Label>
                <Input
                  className="mt-1"
                  placeholder="Brief title of the work"
                  value={form.title}
                  onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                />
                {assistStep === 'done' && (
                  <p className="text-[11px] text-[var(--hasi-turquoise)] mt-0.5 flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> Suggested by Hasi Assist
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <Label>Description *</Label>
                <textarea
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[100px] resize-y focus:outline-none focus:ring-2 focus:ring-ring"
                  placeholder="Describe the work in detail…"
                  value={form.description}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                />
                {assistStep === 'done' && (
                  <p className="text-[11px] text-[var(--hasi-turquoise)] mt-0.5 flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> Suggested by Hasi Assist
                  </p>
                )}
              </div>

              {/* Category — drives AC fields */}
              <div>
                <Label>Category</Label>
                <select
                  className="mt-1 w-full h-9 rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                  value={form.categoryId}
                  onChange={e => setForm(f => ({ ...f, categoryId: e.target.value, numAcUnits: '', acDetails: '' }))}
                >
                  <option value="">— Select category —</option>
                  {categories.map((c: { id: string; name: string }) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>

              {/* AC-specific fields */}
              {form.categoryId === 'cat-003' && (
                <>
                  <div>
                    <Label>Number of AC units <span className="text-destructive">*</span></Label>
                    <Input
                      className="mt-1"
                      type="number"
                      min={1}
                      placeholder="1"
                      value={form.numAcUnits}
                      onChange={e => setForm(f => ({ ...f, numAcUnits: e.target.value }))}
                    />
                  </div>
                  <div>
                    <Label>AC Brand / model <span className="text-muted-foreground font-normal">(optional)</span></Label>
                    <Input
                      className="mt-1"
                      placeholder="e.g. LG, Midea, Carrier"
                      value={form.acDetails}
                      onChange={e => setForm(f => ({ ...f, acDetails: e.target.value }))}
                    />
                  </div>
                </>
              )}

              <div>
                <Label>Due Date</Label>
                <Input className="mt-1" type="date" value={form.requestedCompletionDate} onChange={e => setForm(f => ({ ...f, requestedCompletionDate: e.target.value }))} />
              </div>

              <div>
                <Label>Appointment Date & Time</Label>
                <Input className="mt-1" type="datetime-local" value={form.appointmentDatetime} onChange={e => setForm(f => ({ ...f, appointmentDatetime: e.target.value }))} />
              </div>

              {/* Map Link + Location Note (Task #128) */}
              <div className="sm:col-span-2">
                <Label>Map Link</Label>
                <Input
                  className="mt-1"
                  placeholder="https://maps.google.com/…"
                  value={form.mapLink}
                  onChange={e => setForm(f => ({ ...f, mapLink: e.target.value }))}
                />
                {assistStep === 'done' && confirmedMapLink && (
                  <p className="text-[11px] text-[var(--hasi-turquoise)] mt-0.5 flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> Map link confirmed from Hasi Assist
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <Label>Location note <span className="text-muted-foreground font-normal">(optional)</span></Label>
                <Input
                  className="mt-1"
                  placeholder="Unit 3, second floor…"
                  maxLength={150}
                  value={form.locationNote}
                  onChange={e => setForm(f => ({ ...f, locationNote: e.target.value }))}
                />
                <p className="text-xs text-muted-foreground mt-1">Plain text only, max 150 characters. Do not include access codes — share those via WhatsApp.</p>
              </div>

              <div className="sm:col-span-2">
                <Label>Internal Admin Notes {assistStep === 'done' ? '/ Technician Instructions' : ''}</Label>
                <textarea
                  className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[72px] resize-y focus:outline-none focus:ring-2 focus:ring-ring"
                  placeholder="Not visible to providers or clients…"
                  value={form.adminNotes}
                  onChange={e => setForm(f => ({ ...f, adminNotes: e.target.value }))}
                />
                {assistStep === 'done' && draftResult?.draft?.keyTasks?.length ? (
                  <p className="text-[11px] text-[var(--hasi-turquoise)] mt-0.5 flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> Technician instructions from Hasi Assist
                  </p>
                ) : null}
              </div>

              {/* ── Media upload ──────────────────────────────────────── */}
              <div className="sm:col-span-2 space-y-3">
                <Label>Photos &amp; Videos <span className="text-muted-foreground font-normal">(optional — visible to the assigned provider)</span></Label>

                {/* Hidden file inputs */}
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/jpg,image/png,image/webp,image/gif,image/heic,image/heif"
                  multiple
                  className="hidden"
                  onChange={e => handleFileSelect(e.target.files)}
                />
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm,video/x-m4v"
                  multiple
                  className="hidden"
                  onChange={e => handleFileSelect(e.target.files)}
                />

                <div className="flex gap-2 flex-wrap">
                  <Button type="button" variant="outline" size="sm" onClick={() => photoInputRef.current?.click()}>
                    <ImageIcon className="h-4 w-4 mr-1.5" />Add photos
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => videoInputRef.current?.click()}>
                    <Video className="h-4 w-4 mr-1.5" />Add videos
                  </Button>
                </div>

                {mediaError && (
                  <div className="flex items-start gap-2 text-sm text-destructive">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    {mediaError}
                  </div>
                )}

                {uploadedFiles.length > 0 && (
                  <div className="space-y-2">
                    {/* Photo thumbnails */}
                    {uploadedFiles.filter(f => f.mediaType === 'photo').length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {uploadedFiles.filter(f => f.mediaType === 'photo').map(f => (
                          <div key={f.uploadTokenId} className="relative group w-16 h-16 rounded-lg overflow-hidden border bg-muted">
                            {f.previewUrl ? (
                              <img src={f.previewUrl} alt={f.file.name} className="w-full h-full object-cover" />
                            ) : (
                              <div className="flex items-center justify-center w-full h-full">
                                <ImageIcon className="h-6 w-6 text-muted-foreground" />
                              </div>
                            )}
                            {f.uploading && (
                              <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                                <Loader2 className="h-4 w-4 text-white animate-spin" />
                              </div>
                            )}
                            {f.error && (
                              <div className="absolute inset-0 bg-destructive/80 flex items-center justify-center p-1">
                                <AlertCircle className="h-4 w-4 text-white" />
                              </div>
                            )}
                            {!f.uploading && (
                              <button
                                type="button"
                                className="absolute top-0.5 right-0.5 bg-black/60 rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                                onClick={() => removeFile(f.uploadTokenId)}
                              >
                                <X className="h-3 w-3 text-white" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {/* Video list */}
                    {uploadedFiles.filter(f => f.mediaType === 'video').map(f => (
                      <div key={f.uploadTokenId} className="flex items-center gap-2 text-sm p-2 rounded-lg border bg-muted/40">
                        <Video className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="flex-1 truncate min-w-0">{f.file.name}</span>
                        <span className="text-xs text-muted-foreground shrink-0">{(f.file.size / 1024 / 1024).toFixed(1)} MB</span>
                        {f.uploading ? (
                          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground shrink-0" />
                        ) : f.error ? (
                          <span title={f.error}><AlertCircle className="h-4 w-4 text-destructive shrink-0" /></span>
                        ) : (
                          <button type="button" onClick={() => removeFile(f.uploadTokenId)} className="text-muted-foreground hover:text-foreground shrink-0">
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">JPEG, PNG, WebP, GIF, HEIC, MP4, MOV, WebM — max {MAX_FILE_SIZE_MB} MB each.</p>
              </div>

              {/* Provider selection */}
              <div className="sm:col-span-2">
                {form.sendToAll ? (
                  <div className="rounded-md border border-secondary/30 bg-secondary/5 px-4 py-3 text-sm text-secondary">
                    <p className="font-medium">All {approvedProviders.length} approved Hasi Direct provider{approvedProviders.length !== 1 ? 's' : ''} will be invited.</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Whoever accepts first claims the assignment. Others will see it is no longer available.</p>
                  </div>
                ) : (
                  <>
                    <Label>
                      {form.assignmentType === 'direct' ? 'Assign Provider' : 'Invite Providers (multi-bid)'}
                    </Label>
                    {approvedProviders.length === 0 ? (
                      <p className="text-xs text-muted-foreground mt-1">No Hasi Direct–approved providers found. Approve providers from the Providers page first.</p>
                    ) : form.assignmentType === 'direct' ? (
                      <Select
                        value={form.providerIds[0] ?? ''}
                        onValueChange={v => setForm(f => ({ ...f, providerIds: v ? [v] : [] }))}
                      >
                        <SelectTrigger className="mt-1"><SelectValue placeholder="Leave blank to save as draft" /></SelectTrigger>
                        <SelectContent>
                          {approvedProviders.map(p => <SelectItem key={p.id} value={p.id}>{p.displayName}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    ) : (
                      <div className="mt-1 border rounded-md p-3 max-h-48 overflow-y-auto space-y-1">
                        {approvedProviders.map(p => (
                          <label key={p.id} className="flex items-center gap-2 cursor-pointer hover:bg-muted px-2 py-1 rounded">
                            <input
                              type="checkbox"
                              className="rounded"
                              checked={form.providerIds.includes(p.id)}
                              onChange={e => setForm(f => ({
                                ...f,
                                providerIds: e.target.checked
                                  ? [...f.providerIds, p.id]
                                  : f.providerIds.filter(id => id !== p.id),
                              }))}
                            />
                            <span className="text-sm">{p.displayName}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={resetCreateDialog}>Cancel</Button>
            <Button onClick={handleCreate} disabled={saving}>
              {saving ? 'Creating…' : form.providerIds.length > 0 ? 'Create & Invite' : 'Save as Draft'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Sanitized Preview Modal ──────────────────────────────────────────── */}
      <SanitizedPreviewModal
        open={assistStep === 'modal'}
        onClose={() => { setAssistStep('idle'); }}
        sanitizedText={modalSanitizedText}
        redactedTypes={modalRedactedTypes}
        protectedFields={modalProtectedFields}
        mapLinks={modalMapLinks}
        confirmedMapLink={confirmedMapLink}
        onConfirmMapLink={setConfirmedMapLink}
        suggestedProperty={suggestedProperty}
        onConfirmProperty={(name) => {
          setForm((f) => ({ ...f, propertyName: name }));
          setPropertyConfirmed(true);
          setSuggestedProperty(null);
        }}
        onDismissProperty={() => setSuggestedProperty(null)}
        propertyConfirmed={propertyConfirmed}
        serverLoading={serverPreviewLoading}
        onContinue={handleContinueWithAssist}
        disabled={assistStep === 'loading'}
      />
    </AdminLayout>
  );
}
