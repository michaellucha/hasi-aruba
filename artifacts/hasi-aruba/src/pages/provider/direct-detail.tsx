import { useEffect, useState, useRef, useCallback } from 'react';
import { useLocation, useParams } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { AuthImage } from '@/components/auth-image';
import { MediaItem, isVideoPath } from '@/components/media-item';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { useAutoPushPermission } from '@/hooks/use-auto-push-permission';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  ArrowLeft, Building2, CalendarDays, MapPin, AlertCircle, Lock, Tag,
  CheckCircle2, Clock, AlertTriangle, ChevronDown, ChevronUp, XCircle,
  Plus, Trash2, ImageIcon, FileText, MessageSquare, Flag,
  Loader2, ImagePlus, X as XIcon, MessageCircle, ExternalLink,
} from 'lucide-react';
import { HasiAssistPanel } from '@/components/hasi-assist/HasiAssistPanel';
import { LineItemsEditor, filledLineItems, hasIncompleteLineItems, lineItemsForSubmit, lineItemsTotal } from '@/components/provider/line-items-editor';
import { FeeBreakdown, fetchFeePreview } from '@/components/fee-breakdown';
import type { FeePreviewData } from '@/components/fee-breakdown';
import { useAssignmentConversation } from '@/lib/chat-hooks';
import { ChatHeader, ChatView } from '@/components/chat';
import type { Conversation } from '@/components/chat/types';

type ProgressNoteMedia = { url: string; mediaType: string } | string;
interface ProgressNote {
  id: string;
  text: string;
  imagesJson: ProgressNoteMedia[];
  createdAt: string;
}

interface BreakdownItem { label: string; amount: number }

interface UploadedPhoto {
  id: string;
  previewUrl: string;     // local blob URL for new uploads, raw path for pre-filled
  objectPath: string;     // the path stored in DB (empty while uploading)
  uploading: boolean;
  error?: string;
  uploadTokenId?: string; // server-issued token ID; present only for newly uploaded photos
  mimeType?: string;      // MIME type of the file; used to detect video blob URLs
}

interface PriceChangeRequest {
  id: string;
  assignmentId: string;
  status: string; // pending | approved | rejected | clarification_requested
  currentLabourPrice: number;
  additionalAmount: number;
  proposedTotal: number;
  reason: string;
  extraWorkDescription: string;
  adminNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

function formatAppointmentTiming(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

interface Receipt {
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

interface DirectAssignmentDetail {
  id: string;
  assignmentNumber: string;
  assignmentType: string;
  status: string;
  propertyName: string;
  title: string;
  description: string;
  categoryId: string | null;
  areaId: string | null;
  categoryName: string | null;
  areaName: string | null;
  priority: string | null;
  labourPrice: number | null;
  requestedCompletionDate: string | null;
  appointmentDatetime: string | null;
  mapLink: string | null;
  locationNote: string | null;
  mediaJson: string;
  clientOrg: { id: string | undefined; name: string | undefined };
  inviteId: string;
  inviteStatus: string;
  invitedAt: string;
  respondedAt: string | null;
  createdAt: string;
  updatedAt: string;
  // Workflow fields
  progressNotes: ProgressNote[];
  completionFinalAmount: number | null;
  completionDate: string | null;
  completionDescription: string | null;
  completionImagesJson: string;
  completionBreakdownJson: string;
  completionWorkLinesJson?: string | null;
  completionReceiptUrl: string | null;
  completionSubmittedAt: string | null;
  changesRequestedNotes: string | null;
  changesRequestedAt: string | null;
  rejectionNotes: string | null;
  rejectionAt: string | null;
  adminApprovedAmount: number | null;
  adminApprovedAt: string | null;
  // Labour price change workflow
  originalLabourPrice: number | null;
  approvedLabourPrice: number | null;
  activePriceChangeRequest: PriceChangeRequest | null;
  // Proof page (available once invoice is finalized)
  proofPageUrl: string | null;
  operations: {
    status: string;
    statusLabel: string;
    occupancy: string;
    serviceWindow: string | null;
    isStale: boolean;
    source: string;
  } | null;
  guestConductProtocolVersion: string | null;
  guestConductAcknowledgedAt: string | null;
  guestInHouseAuthorized: boolean;
}

function statusBadge(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    invited:                  { label: 'Invited',              cls: 'bg-blue-100 text-blue-700' },
    accepted:                 { label: 'Accepted',             cls: 'bg-green-100 text-green-700' },
    declined:                 { label: 'Declined',             cls: 'bg-red-100 text-red-700' },
    locked_out:               { label: 'Locked Out',           cls: 'bg-gray-100 text-gray-500' },
    in_progress:              { label: 'In Progress',          cls: 'bg-yellow-100 text-yellow-700' },
    provider_marked_complete: { label: 'Under Review',         cls: 'bg-purple-100 text-purple-700' },
    changes_requested:        { label: 'Changes Requested',    cls: 'bg-orange-100 text-orange-700' },
    completion_rejected:      { label: 'Rejected',             cls: 'bg-red-100 text-red-700' },
    admin_approved:           { label: 'Approved',             cls: 'bg-emerald-100 text-emerald-700' },
    ready_for_invoice:        { label: 'Invoice Ready',        cls: 'bg-emerald-100 text-emerald-700' },
    invoiced:                 { label: 'Invoiced',             cls: 'bg-gray-100 text-gray-600' },
    cancelled:                { label: 'Cancelled',            cls: 'bg-red-100 text-red-700' },
  };
  const s = map[status] ?? { label: status, cls: 'bg-gray-100 text-gray-600' };
  return (
    <span className={`inline-flex items-center text-xs font-medium px-2.5 py-0.5 rounded-full ${s.cls}`}>
      {s.label}
    </span>
  );
}

// ── Completion photo upload grid ─────────────────────────────────────────────
function CompletionPhotoGrid({
  photos,
  onChange,
}: {
  photos: UploadedPhoto[];
  onChange: (p: UploadedPhoto[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const uploadFile = async (file: File): Promise<{ objectPath: string; uploadTokenId: string }> => {
    const metaRes = await fetch('/api/storage/uploads/request-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type || 'image/jpeg' }),
    });
    if (!metaRes.ok) {
      const err = await metaRes.json().catch(() => ({}));
      throw new Error((err as { error?: string }).error ?? 'Failed to get upload URL');
    }
    const { uploadURL, objectPath, uploadTokenId } = await metaRes.json() as { uploadURL: string; objectPath: string; uploadTokenId: string };
    const putRes = await fetch(uploadURL, {
      method: 'PUT',
      headers: { 'Content-Type': file.type || 'image/jpeg' },
      body: file,
    });
    if (!putRes.ok) throw new Error('Upload failed');
    return { objectPath, uploadTokenId };
  };

  const handleFiles = async (files: FileList) => {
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
    onChange(current);

    for (let i = 0; i < toProcess.length; i++) {
      const ph = pending[i];
      try {
        const { objectPath, uploadTokenId } = await uploadFile(toProcess[i]);
        current = current.map(p => p.id === ph.id ? { ...p, uploading: false, objectPath, uploadTokenId } : p);
      } catch {
        current = current.map(p => p.id === ph.id ? { ...p, uploading: false, error: 'Upload failed — tap to retry' } : p);
      }
      onChange([...current]);
    }
  };

  const remove = (id: string) => {
    onChange(photos.filter(p => p.id !== id));
  };

  const retry = async (photo: UploadedPhoto, index: number) => {
    // Re-open file picker — user re-selects; simplest retry UX on mobile
    remove(photo.id);
    void index;
    inputRef.current?.click();
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        {photos.map((photo, idx) => (
          <div key={photo.id} className="relative aspect-square rounded-xl overflow-hidden bg-muted border-2 border-muted">
            {photo.mimeType?.startsWith('video/') ? (
              <video
                src={photo.previewUrl}
                className="w-full h-full object-cover"
                muted
                playsInline
              />
            ) : (
              <img
                src={photo.previewUrl}
                alt=""
                className="w-full h-full object-cover"
                onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
              />
            )}
            {photo.uploading && (
              <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                <Loader2 className="h-5 w-5 text-white animate-spin" />
              </div>
            )}
            {photo.error && (
              <button
                type="button"
                onClick={() => retry(photo, idx)}
                className="absolute inset-0 bg-destructive/80 flex flex-col items-center justify-center gap-1 p-2"
              >
                <AlertCircle className="h-5 w-5 text-white" />
                <span className="text-[10px] text-white text-center leading-tight">Tap to retry</span>
              </button>
            )}
            {!photo.uploading && !photo.error && (
              <button
                type="button"
                onClick={() => remove(photo.id)}
                className="absolute top-1 right-1 w-6 h-6 bg-black/70 rounded-full flex items-center justify-center hover:bg-black active:scale-95 touch-manipulation"
              >
                <XIcon className="h-3.5 w-3.5 text-white" />
              </button>
            )}
          </div>
        ))}

        {photos.length < 10 && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="aspect-square rounded-xl border-2 border-dashed border-muted-foreground/30 hover:border-secondary/50 hover:bg-muted/50 active:scale-95 flex flex-col items-center justify-center gap-1.5 transition-all touch-manipulation"
          >
            <ImagePlus className="h-6 w-6 text-muted-foreground" />
            <span className="text-xs font-medium text-muted-foreground">Add Media</span>
          </button>
        )}
      </div>

      {/* accept="image/*" opens camera or gallery on mobile; video types added for video uploads */}
      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/mp4,video/quicktime,video/webm,video/x-m4v"
        multiple
        className="hidden"
        onChange={e => { if (e.target.files) { handleFiles(e.target.files); e.target.value = ''; } }}
      />

      <p className="text-xs text-muted-foreground">
        Tap a tile to open your camera, photo library, or video library. At least 1 photo or video required.
      </p>
    </div>
  );
}
function decodeJwtSub(token: string | null): string {
  if (!token) return '';
  try { return JSON.parse(atob(token.split('.')[1]))?.sub ?? ''; } catch { return ''; }
}

export default function ProviderDirectDetailPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const params = useParams<{ id: string }>();
  const { toast } = useToast();
  const { token } = useAuth();

  const [data, setData] = useState<DirectAssignmentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'details' | 'messages'>('details');
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
  const { trigger: triggerPushPermission } = useAutoPushPermission();
  const { data: conversationDiscovery } = useAssignmentConversation(params.id, authHeaders);

  // Build conversation metadata for display
  const conversation: Conversation | null = (conversationDiscovery && data)
    ? {
        id: conversationDiscovery.conversationId,
        conversationStatus: conversationDiscovery.conversationStatus,
        jobTitle: data.title ?? null,
        jobNumber: data.assignmentNumber ?? null,
        jobStatus: data.status ?? null,
        otherParticipant: {
          name: data.clientOrg?.name ?? 'Organization',
          role: 'customer' as const,
          title: 'Customer',
        },
        unreadCount: 0,
        providerLogoUrl: conversationDiscovery.providerLogoUrl ?? null,
      }
    : null;

  // Accept / decline
  const [declineReason, setDeclineReason] = useState('');
  const [showDeclineForm, setShowDeclineForm] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Progress note
  const [showProgressForm, setShowProgressForm] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressBusy, setProgressBusy] = useState(false);

  // Completion form
  const [showCompletionForm, setShowCompletionForm] = useState(false);
  const [completionAmount, setCompletionAmount] = useState('');
  const [completionDate, setCompletionDate] = useState('');
  const [completionDesc, setCompletionDesc] = useState('');
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [breakdown, setBreakdown] = useState<BreakdownItem[]>([]);
  // Optional split of the labour amount into separate pieces of work (e.g. per AC unit).
  const [workLines, setWorkLines] = useState<BreakdownItem[]>([]);
  const [completionBusy, setCompletionBusy] = useState(false);

  // Clarification / Problem
  const [showClarification, setShowClarification] = useState(false);
  const [showProblem, setShowProblem] = useState(false);
  const [clarificationMsg, setClarificationMsg] = useState('');
  const [problemMsg, setProblemMsg] = useState('');
  const [msgBusy, setMsgBusy] = useState(false);

  // Fee preview (shown in the header before accept)
  const [feePreview, setFeePreview] = useState<FeePreviewData | null>(null);
  const [feePreviewLoading, setFeePreviewLoading] = useState(false);

  // Labour price change request form
  const [showPriceChangeForm, setShowPriceChangeForm] = useState(false);
  const [priceChangeAdditional, setPriceChangeAdditional] = useState('');
  const [priceChangeReason, setPriceChangeReason] = useState('');
  const [priceChangeExtraWork, setPriceChangeExtraWork] = useState('');
  const [priceChangeBusy, setPriceChangeBusy] = useState(false);

  // Receipts
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [receiptsLocked, setReceiptsLocked] = useState(false);
  const [receiptUploading, setReceiptUploading] = useState(false);
  const [receiptParsing, setReceiptParsing] = useState(false);
  const [receiptUploadForm, setReceiptUploadForm] = useState<{
    tokenId: string;
    localPreviewUrl: string | null;
    mimeType: string;
    fileName: string;
    supplier: string;
    receiptDate: string;
    amountLocal: string;
    currency: string;
    description: string;
  } | null>(null);
  const receiptFileInputRef = useRef<HTMLInputElement>(null);

  const authHeader = () => ({ Authorization: `Bearer ${token}` });

  // Fetch fee preview whenever the labour price is known.
  useEffect(() => {
    if (!data) return;
    const labourAmount = data.approvedLabourPrice ?? data.labourPrice;
    if (!labourAmount || labourAmount <= 0) return;
    const controller = new AbortController();
    setFeePreviewLoading(true);
    fetchFeePreview(labourAmount, 'direct', controller.signal, token)
      .then(d => { if (d) setFeePreview(d); })
      .catch(() => {})
      .finally(() => setFeePreviewLoading(false));
    return () => controller.abort();
  }, [data?.id, data?.labourPrice, data?.approvedLabourPrice, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = () => {
    setLoading(true);
    fetch(`/api/provider/direct/assignments/${params.id}`, { headers: authHeader() })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then((d: DirectAssignmentDetail) => {
        setData(d);
        // Pre-fill completion form if changes_requested or completion_rejected (resubmit with previous values)
        if (d.status === 'changes_requested' || d.status === 'completion_rejected') {
          if (d.completionFinalAmount) setCompletionAmount(String(d.completionFinalAmount));
          if (d.completionDate) setCompletionDate(d.completionDate);
          if (d.completionDescription) setCompletionDesc(d.completionDescription);
          try {
            const raw: unknown[] = JSON.parse(d.completionImagesJson);
            const paths = raw.flatMap(entry => {
              if (typeof entry === 'string') return [entry];
              if (entry && typeof (entry as Record<string, unknown>).url === 'string') return [(entry as Record<string, unknown>).url as string];
              return [];
            });
            if (paths.length > 0) setPhotos(paths.map(path => ({
              id: Math.random().toString(36).slice(2),
              previewUrl: path,
              objectPath: path,
              uploading: false,
            })));
          } catch { /**/ }
          try {
            const bk: BreakdownItem[] = JSON.parse(d.completionBreakdownJson);
            if (bk.length > 0) setBreakdown(bk);
          } catch { /**/ }
          try {
            const wl: BreakdownItem[] = JSON.parse(d.completionWorkLinesJson ?? '[]');
            if (wl.length > 0) setWorkLines(wl);
          } catch { /**/ }
          setShowCompletionForm(true);
        }
        setLoading(false);
      })
      .catch(() => { setError(t('direct.loadError')); setLoading(false); });
  };

  useEffect(() => { load(); }, [params.id]);

  const SHOW_RECEIPTS_STATUSES = ['accepted', 'in_progress', 'changes_requested', 'completion_rejected', 'provider_marked_complete', 'admin_approved', 'ready_for_invoice', 'invoiced'];
  const RECEIPTS_LOCKED_STATUSES = ['admin_approved', 'ready_for_invoice', 'invoiced'];

  const loadReceipts = useCallback(async (assignmentId: string) => {
    if (!token) return;
    try {
      const res = await fetch(`/api/provider/direct/jobs/${assignmentId}/receipts`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const d = await res.json();
        setReceipts(d.receipts ?? []);
        setReceiptsLocked(d.locked ?? false);
      }
    } catch { /* non-fatal */ }
  }, [token]);

  useEffect(() => {
    if (data && SHOW_RECEIPTS_STATUSES.includes(data.status)) {
      loadReceipts(data.id);
    }
  }, [data?.id, data?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleReceiptFileSelect = async (file: File) => {
    setReceiptUploading(true);
    try {
      const metaRes = await fetch('/api/provider/direct/receipts/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type || 'application/octet-stream' }),
      });
      if (!metaRes.ok) {
        const err = await metaRes.json().catch(() => ({})) as { error?: string };
        toast({ title: 'Upload failed', description: err.error ?? 'Failed to get upload URL', variant: 'destructive' });
        return;
      }
      const { uploadURL, uploadTokenId } = await metaRes.json() as { uploadURL: string; uploadTokenId: string };
      const putRes = await fetch(uploadURL, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      if (!putRes.ok) { toast({ title: 'Upload failed', variant: 'destructive' }); return; }
      const initialForm = {
        tokenId: uploadTokenId,
        localPreviewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        mimeType: file.type,
        fileName: file.name,
        supplier: '',
        receiptDate: '',
        amountLocal: '',
        currency: 'AWG',
        description: '',
      };
      setReceiptUploadForm(initialForm);

      // Fire-and-forget AI parse for image receipts — pre-fills form fields, provider reviews before saving
      if (file.type.startsWith('image/')) {
        setReceiptParsing(true);
        fetch('/api/provider/direct/receipts/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeader() },
          body: JSON.stringify({ uploadTokenId }),
        })
          .then(r => r.ok ? r.json() : null)
          .then((parsed: { supplier: string | null; amountLocal: number | null; currency: string | null; receiptDate: string | null; description: string | null } | null) => {
            if (!parsed) return;
            setReceiptUploadForm(f => f ? {
              ...f,
              supplier: parsed.supplier ?? f.supplier,
              amountLocal: parsed.amountLocal != null ? String(parsed.amountLocal) : f.amountLocal,
              currency: parsed.currency ?? f.currency,
              receiptDate: parsed.receiptDate ?? f.receiptDate,
              description: parsed.description ?? f.description,
            } : f);
          })
          .catch(() => { /* non-fatal — form stays with empty fields */ })
          .finally(() => setReceiptParsing(false));
      }
    } catch {
      toast({ title: 'Upload failed', variant: 'destructive' });
    } finally {
      setReceiptUploading(false);
    }
  };

  const handleReceiptSubmit = async () => {
    if (!receiptUploadForm || !data) return;
    setReceiptUploading(true);
    try {
      const res = await fetch(`/api/provider/direct/jobs/${data.id}/receipts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({
          uploadTokenId: receiptUploadForm.tokenId,
          supplier: receiptUploadForm.supplier.trim() || undefined,
          receiptDate: receiptUploadForm.receiptDate.trim() || undefined,
          amountLocal: receiptUploadForm.amountLocal ? parseFloat(receiptUploadForm.amountLocal) : undefined,
          currency: receiptUploadForm.currency.trim() || undefined,
          description: receiptUploadForm.description.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        toast({ title: 'Failed to save receipt', description: err.error ?? 'Unknown error', variant: 'destructive' });
        return;
      }
      setReceiptUploadForm(null);
      await loadReceipts(data.id);
      toast({ title: 'Receipt added' });
    } catch {
      toast({ title: 'Failed to save receipt', variant: 'destructive' });
    } finally {
      setReceiptUploading(false);
    }
  };

  const handleReceiptDelete = async (receiptId: string) => {
    if (!data) return;
    try {
      const res = await fetch(`/api/provider/direct/receipts/${receiptId}`, {
        method: 'DELETE',
        headers: authHeader(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        toast({ title: 'Cannot delete receipt', description: err.error ?? 'Unknown error', variant: 'destructive' });
        return;
      }
      await loadReceipts(data.id);
    } catch {
      toast({ title: 'Failed to delete receipt', variant: 'destructive' });
    }
  };

  const handleReceiptView = async (receiptId: string) => {
    try {
      const res = await fetch(`/api/provider/direct/receipts/${receiptId}/download-url`, { headers: authHeader() });
      if (!res.ok) { toast({ title: 'Failed to get download link', variant: 'destructive' }); return; }
      const { url } = await res.json() as { url: string };
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      toast({ title: 'Failed to open receipt', variant: 'destructive' });
    }
  };

  const doAction = async (path: string, body?: Record<string, unknown>) => {
    setActionBusy(true);
    try {
      const r = await fetch(`/api/provider/direct/assignments/${params.id}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw new Error(err.error ?? 'Action failed');
      }
      load();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Something went wrong', variant: 'destructive' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleAccept = () => doAction('accept');
  const handleDecline = () => {
    doAction('decline', declineReason.trim() ? { reason: declineReason } : {}).then(() => {
      setShowDeclineForm(false);
      setDeclineReason('');
    });
  };
  const handleStart = () => doAction('start');
  const handleConductAcknowledgment = () => doAction('conduct-acknowledgment');

  const handleProgressSubmit = async () => {
    if (!progressText.trim()) return;
    setProgressBusy(true);
    try {
      const r = await fetch(`/api/provider/direct/assignments/${params.id}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ text: progressText.trim() }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Failed');
      setProgressText('');
      setShowProgressForm(false);
      load();
      toast({ title: 'Progress note added' });
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setProgressBusy(false);
    }
  };

  // With work lines the labour amount is their sum; the amount field then just shows it.
  const usingWorkLines = filledLineItems(workLines).length > 0;
  const effectiveCompletionAmount = usingWorkLines ? lineItemsTotal(filledLineItems(workLines)).toFixed(2) : completionAmount;

  const handleCompletionSubmit = async () => {
    const validPhotos = photos.filter(p => p.objectPath && !p.uploading).map(p => p.objectPath);
    if (hasIncompleteLineItems(workLines) || hasIncompleteLineItems(breakdown)) {
      toast({ title: t('direct.lineNeedsBoth'), variant: 'destructive' }); return;
    }
    if (!effectiveCompletionAmount || !completionDate || !completionDesc.trim()) {
      toast({ title: 'Please fill in all required fields', variant: 'destructive' }); return;
    }
    if (validPhotos.length === 0) {
      toast({ title: 'At least one completion photo is required', variant: 'destructive' }); return;
    }
    setCompletionBusy(true);
    try {
      const r = await fetch(`/api/provider/direct/assignments/${params.id}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({
          finalAmount: parseFloat(effectiveCompletionAmount),
          completionDate,
          description: completionDesc.trim(),
          imageUrls: validPhotos,
          // For newly uploaded completion photos: send their server-issued token IDs so the
          // server can validate ownership and claim them atomically.
          imageUploadTokenIds: photos
            .filter(p => p.uploadTokenId && p.objectPath && !p.uploading)
            .map(p => p.uploadTokenId!),
          breakdown: lineItemsForSubmit(breakdown),
          workLines: lineItemsForSubmit(workLines),
        }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Failed');
      setShowCompletionForm(false);
      load();
      toast({ title: 'Completion submitted for review' });
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Submission failed', variant: 'destructive' });
    } finally {
      setCompletionBusy(false);
    }
  };

  const openCompletionForm = () => {
    if (!completionAmount && data) {
      const agreedLabour = data.approvedLabourPrice ?? data.labourPrice;
      if (agreedLabour != null) setCompletionAmount(agreedLabour.toFixed(2));
    }
    setShowCompletionForm(true);
  };

  const handlePriceChangeSubmit = async () => {
    const additional = parseFloat(priceChangeAdditional);
    if (!Number.isFinite(additional) || additional <= 0) {
      toast({ title: 'Invalid amount', description: 'Please enter a positive additional amount.', variant: 'destructive' }); return;
    }
    if (!priceChangeReason.trim()) {
      toast({ title: 'Reason required', variant: 'destructive' }); return;
    }
    if (!priceChangeExtraWork.trim()) {
      toast({ title: 'Extra work description required', variant: 'destructive' }); return;
    }
    setPriceChangeBusy(true);
    try {
      const r = await fetch(`/api/provider/direct/assignments/${params.id}/price-change-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({
          additionalAmount: additional,
          reason: priceChangeReason.trim(),
          extraWorkDescription: priceChangeExtraWork.trim(),
        }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Failed');
      setPriceChangeAdditional('');
      setPriceChangeReason('');
      setPriceChangeExtraWork('');
      setShowPriceChangeForm(false);
      load();
      toast({ title: 'Price change request submitted', description: 'The Hasi team will review your request.' });
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed to submit', variant: 'destructive' });
    } finally {
      setPriceChangeBusy(false);
    }
  };

  const handleSendMessage = async (type: 'clarification' | 'problem') => {
    const msg = type === 'clarification' ? clarificationMsg : problemMsg;
    if (!msg.trim()) return;
    setMsgBusy(true);
    try {
      const r = await fetch(`/api/provider/direct/assignments/${params.id}/${type}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ message: msg.trim() }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Failed');
      if (type === 'clarification') { setClarificationMsg(''); setShowClarification(false); }
      else { setProblemMsg(''); setShowProblem(false); }
      toast({ title: 'Message sent to Hasi team' });
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setMsgBusy(false);
    }
  };

  let media: Array<{ url: string; mediaType: string }> = [];
  try { media = data ? JSON.parse(data.mediaJson) : []; } catch { media = []; }

  const canActAsProvider = data?.inviteStatus === 'accepted';
  const showWorkActions = canActAsProvider && ['in_progress', 'changes_requested', 'completion_rejected'].includes(data?.status ?? '');

  // Full-screen messages view
  if (activeTab === 'messages' && conversation) {
    return (
      <ProviderLayout>
        <div className="fixed top-[calc(3.5rem+env(safe-area-inset-top,0px))] lg:top-0 left-0 lg:left-72 right-0 bottom-0 z-10 flex flex-col bg-background">
          <ChatHeader
            conversation={conversation}
            showBack
            onBack={() => setActiveTab('details')}
            authHeaders={authHeaders}
            senderRole="provider"
          />
          <div className="flex-1 relative overflow-hidden">
            <ChatView
              conversationId={conversationDiscovery!.conversationId}
              conversation={conversation!}
              currentSenderType="provider"
              authHeaders={authHeaders}
              conversationType="direct"
            />
          </div>
        </div>
      </ProviderLayout>
    );
  }

  return (
    <ProviderLayout>
      <div className="max-w-3xl">
        <Button variant="ghost" size="sm" className="mb-4 -ml-1 text-muted-foreground" onClick={() => navigate('/provider/direct')}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          {t('direct.backToList')}
        </Button>

        {loading && <div className="h-64 rounded-xl bg-muted animate-pulse" />}

        {error && (
          <Card>
            <CardContent className="flex items-center gap-3 py-10 text-muted-foreground">
              <AlertCircle className="h-5 w-5 shrink-0" />{error}
            </CardContent>
          </Card>
        )}

        {!loading && !error && data && ['locked_out', 'declined'].includes(data.inviteStatus) && (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center gap-3 py-10 text-muted-foreground text-center">
              <Lock className="h-6 w-6 shrink-0" />
              <div>
                <p className="font-medium text-sm text-foreground">
                  {data.inviteStatus === 'locked_out'
                    ? 'Another provider has already accepted this assignment'
                    : 'You declined this assignment'}
                </p>
                <p className="text-xs mt-1 max-w-xs">
                  {data.inviteStatus === 'locked_out'
                    ? 'This opportunity is no longer available to you.'
                    : data.assignmentNumber}
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        {!loading && !error && data && !['locked_out', 'declined'].includes(data.inviteStatus) && (
          <div className="space-y-5">

            {/* ── Tab navigation (when conversation exists) ── */}
            {conversation && (
              <div className="flex gap-0 border rounded-xl overflow-hidden bg-muted/40">
                <button
                  onClick={() => setActiveTab('details')}
                  className={`flex-1 py-2.5 text-sm font-medium transition-colors ${
                    activeTab === 'details'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t('chat.tab.details')}
                </button>
                <button
                  onClick={() => { setActiveTab('messages'); void triggerPushPermission(); }}
                  className={`flex-1 py-2.5 text-sm font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    activeTab === 'messages'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  {t('chat.tab.messages')}
                  {(conversation.unreadCount ?? 0) > 0 && (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-secondary text-[10px] font-bold text-secondary-foreground">
                      {conversation.unreadCount}
                    </span>
                  )}
                </button>
              </div>
            )}

            {/* ── Header ── */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs font-mono text-muted-foreground">{data.assignmentNumber}</span>
                      {statusBadge(data.status)}
                    </div>
                    <h1 className="text-lg font-semibold">{data.title}</h1>
                  </div>
                  {conversationDiscovery?.conversationId && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5 shrink-0"
                      onClick={() => navigate(`/provider/messages/${conversationDiscovery.conversationId}`)}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      Message HASI
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {data.clientOrg?.name && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Building2 className="h-4 w-4 text-secondary shrink-0" />
                    <span>{data.clientOrg.name}</span>
                  </div>
                )}
                {(data.categoryName || data.areaName) && (
                  <div className="flex items-center flex-wrap gap-x-4 gap-y-2 text-muted-foreground">
                    {data.categoryName && (
                      <span className="flex items-center gap-2">
                        <Tag className="h-4 w-4 text-secondary shrink-0" />
                        {data.categoryName}
                      </span>
                    )}
                    {data.areaName && (
                      <span className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-secondary shrink-0" />
                        {data.areaName}
                      </span>
                    )}
                  </div>
                )}
                <div className="flex items-start gap-2 text-muted-foreground">
                  <MapPin className="h-4 w-4 text-secondary shrink-0 mt-0.5" />
                  <span>{data.propertyName}</span>
                </div>
                {data.priority && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <AlertCircle className="h-4 w-4 text-secondary shrink-0" />
                    <span className="capitalize">{data.priority} priority</span>
                  </div>
                )}
                {data.requestedCompletionDate && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <CalendarDays className="h-4 w-4 text-secondary shrink-0" />
                    <span className="font-medium text-foreground">{t('direct.dueBy')}: {data.requestedCompletionDate}</span>
                  </div>
                )}
                {data.appointmentDatetime && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <CalendarDays className="h-4 w-4 text-secondary shrink-0" />
                    <span>{formatAppointmentTiming(data.appointmentDatetime)}</span>
                  </div>
                )}
                {data.approvedLabourPrice != null ? (
                  <div className="space-y-0.5">
                    <div className="text-muted-foreground text-xs">
                      <span>Original: AWG {(data.originalLabourPrice ?? data.labourPrice ?? 0).toFixed(2)}</span>
                    </div>
                    <div className="text-muted-foreground text-xs">
                      <span>Additional: +AWG {(data.approvedLabourPrice - (data.originalLabourPrice ?? data.labourPrice ?? 0)).toFixed(2)}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-foreground">AWG {data.approvedLabourPrice.toFixed(2)}</span>
                      {' '}<span className="text-xs text-muted-foreground">{t('direct.labourPrice')} (approved)</span>
                    </div>
                  </div>
                ) : data.labourPrice != null && (
                  <div className="text-muted-foreground">
                    <span className="font-medium text-foreground">AWG {data.labourPrice.toFixed(2)}</span>
                    {' '}<span className="text-xs">{t('direct.labourPrice')}</span>
                  </div>
                )}
                {/* Fee breakdown — locked, shown before the accept button */}
                {(data.labourPrice != null || data.approvedLabourPrice != null) && (
                  <FeeBreakdown
                    laborAmount={feePreview?.laborAmount ?? null}
                    hasiFee={feePreview?.hasiFee ?? null}
                    providerReceives={feePreview?.providerReceives ?? null}
                    locked
                    loading={feePreviewLoading && !feePreview}
                    foundingDiscount={feePreview?.foundingDiscount}
                    isFoundingProvider={feePreview?.isFoundingProvider}
                    variant="direct"
                    materialsAmount={receipts.reduce((s, r) => s + (r.amountLocal ?? 0), 0) || null}
                    tierLabel={feePreview?.tierLabel}
                    foundingJobsRemaining={feePreview?.foundingJobsRemaining}
                  />
                )}
              </CardContent>
            </Card>

            {/* ── Description ── */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">{t('direct.description')}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm whitespace-pre-wrap">{data.description}</p>
              </CardContent>
            </Card>

            {/* ── ACTION: Invited → Accept / Decline ── */}
            {data.inviteStatus === 'invited' && (
              <Card className="border-blue-200 bg-blue-50/50">
                <CardContent className="pt-5 space-y-3">
                  <p className="text-sm font-medium text-blue-800">
                    You have been invited to this assignment. Please accept or decline.
                  </p>
                  <div className="flex gap-3 flex-wrap">
                    <Button onClick={handleAccept} disabled={actionBusy} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                      <CheckCircle2 className="h-4 w-4 mr-1.5" />
                      {t('direct.accept')}
                    </Button>
                    <Button variant="outline" onClick={() => setShowDeclineForm(v => !v)} disabled={actionBusy}>
                      {t('direct.decline')}
                    </Button>
                  </div>
                  {showDeclineForm && (
                    <div className="space-y-2 pt-1">
                      <Label className="text-xs">{t('direct.declineReason')}</Label>
                      <Textarea
                        value={declineReason}
                        onChange={e => setDeclineReason(e.target.value)}
                        placeholder="Optional reason…"
                        rows={2}
                        className="text-sm"
                      />
                      <Button size="sm" variant="destructive" onClick={handleDecline} disabled={actionBusy}>
                        {t('direct.confirmDecline')}
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {data.operations && data.operations.source === 'hostfully' && (
              <Card className={data.operations.occupancy === 'occupied' ? 'border-purple-200 bg-purple-50/60' : 'border-blue-100 bg-blue-50/40'}>
                <CardContent className="pt-5 space-y-2">
                  <div className="flex items-start gap-2">
                    <Building2 className="h-4 w-4 mt-0.5 shrink-0 text-purple-700" />
                    <div>
                      <p className="text-sm font-semibold">{data.operations.statusLabel}</p>
                      {data.operations.serviceWindow && (
                        <p className="text-xs text-muted-foreground mt-1">{data.operations.serviceWindow}</p>
                      )}
                      {data.operations.isStale && (
                        <p className="text-xs text-amber-700 mt-1">Reservation context is from the last successful sync.</p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── ACTION: Accepted → Start Work ── */}
            {data.inviteStatus === 'accepted' && data.status === 'accepted' && (
              <Card className="border-green-200 bg-green-50/50">
                <CardContent className="pt-5 space-y-3">
                  <p className="text-sm font-medium text-green-800">
                    Assignment accepted. Ready to start work?
                  </p>
                  {data.operations?.occupancy === 'occupied' && (
                    <div className="rounded-lg border border-purple-200 bg-white p-3 space-y-2 text-xs">
                      <p className="font-semibold text-purple-900">Guest-In-House Professional Conduct</p>
                      <ul className="list-disc pl-4 space-y-1 text-purple-900/80">
                        <li>Confirm access timing before entering and protect guest privacy.</li>
                        <li>Keep noise, tools, and work areas controlled.</li>
                        <li>Do not photograph guests or personal belongings.</li>
                        <li>Report access or safety concerns in Hasi before continuing.</li>
                      </ul>
                      <p className="font-medium text-amber-700">
                        A guest is currently staying at this property. You can still start and complete the work — please coordinate access with the organizer and follow the rules above.
                      </p>
                      {data.guestInHouseAuthorized ? (
                        <p className="text-purple-900/80">The organizer has authorized work while the guest is present.</p>
                      ) : (
                        <p className="text-purple-900/80">The organizer has not yet confirmed guest-present entry — check with them before entering.</p>
                      )}
                      {!data.guestConductAcknowledgedAt ? (
                        <Button size="sm" variant="outline" onClick={handleConductAcknowledgment} disabled={actionBusy}>
                          I understand and will follow these rules
                        </Button>
                      ) : (
                        <p className="font-medium text-emerald-700">Rules acknowledged.</p>
                      )}
                    </div>
                  )}
                  <Button
                    onClick={handleStart}
                    disabled={actionBusy}
                    className="bg-green-700 hover:bg-green-800 text-white"
                  >
                    <Clock className="h-4 w-4 mr-1.5" />
                    {t('direct.startWork')}
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* ── CHANGES REQUESTED alert ── */}
            {data.status === 'changes_requested' && data.changesRequestedNotes && (
              <Card className="border-orange-300 bg-orange-50">
                <CardContent className="pt-5">
                  <div className="flex gap-2">
                    <AlertTriangle className="h-5 w-5 text-orange-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold text-sm text-orange-800">{t('direct.changesRequested')}</p>
                      <p className="text-sm text-orange-700 whitespace-pre-wrap">{data.changesRequestedNotes}</p>
                      {data.changesRequestedAt && (
                        <p className="text-xs text-orange-500">{new Date(data.changesRequestedAt).toLocaleString()}</p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── COMPLETION REJECTED ── */}
            {data.status === 'completion_rejected' && (
              <Card className="border-red-300 bg-red-50">
                <CardContent className="pt-5">
                  <div className="flex gap-2">
                    <XCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold text-sm text-red-800">Completion Rejected</p>
                      {data.rejectionNotes && (
                        <p className="text-sm text-red-700 whitespace-pre-wrap">{data.rejectionNotes}</p>
                      )}
                      {data.rejectionAt && (
                        <p className="text-xs text-red-500">{new Date(data.rejectionAt).toLocaleString()}</p>
                      )}
                      <p className="text-xs text-red-600 mt-1">Please address the issues above and resubmit your completion below.</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── SUBMITTED FOR REVIEW ── */}
            {data.status === 'provider_marked_complete' && (
              <Card className="border-purple-200 bg-purple-50/50">
                <CardContent className="pt-5">
                  <div className="flex gap-2">
                    <Clock className="h-5 w-5 text-purple-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-sm text-purple-800">{t('direct.workInReview')}</p>
                      <p className="text-sm text-purple-600 mt-0.5">{t('direct.workInReviewHint')}</p>
                      {data.completionSubmittedAt && (
                        <p className="text-xs text-purple-400 mt-1">{t('direct.submittedAt')} {new Date(data.completionSubmittedAt).toLocaleString()}</p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── APPROVED ── */}
            {['admin_approved', 'ready_for_invoice', 'invoiced'].includes(data.status) && (
              <Card className="border-emerald-300 bg-emerald-50/50">
                <CardContent className="pt-5">
                  <div className="flex gap-2">
                    <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-sm text-emerald-800">{t('direct.workApproved')}</p>
                      {data.adminApprovedAmount != null && (
                        <p className="text-sm text-emerald-600 mt-0.5">
                          {t('direct.approvedAmount')}: <strong>AWG {data.adminApprovedAmount.toFixed(2)}</strong>
                        </p>
                      )}
                      {data.status === 'ready_for_invoice' && (
                        <p className="text-xs text-emerald-500 mt-1">{t('direct.readyForInvoice')}</p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── Locked out or declined ── */}
            {data.inviteStatus === 'locked_out' && (
              <Card className="border-dashed">
                <CardContent className="flex items-center gap-3 py-5 text-muted-foreground">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span className="text-sm">Another provider accepted this opportunity first.</span>
                </CardContent>
              </Card>
            )}

            {/* ── Map Link + Location note ── */}
            {(data.mapLink || data.locationNote) ? (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-secondary" />
                    {t('direct.mapLink')}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {data.mapLink && (
                    <a
                      href={data.mapLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-secondary underline underline-offset-2 break-all hover:opacity-80"
                    >
                      {data.mapLink}
                    </a>
                  )}
                  {data.locationNote && (
                    <p className="text-sm text-muted-foreground">{data.locationNote}</p>
                  )}
                </CardContent>
              </Card>
            ) : data.inviteStatus === 'invited' && (
              <Card className="border-dashed">
                <CardContent className="flex items-center gap-3 py-5 text-muted-foreground">
                  <Lock className="h-4 w-4 shrink-0" />
                  <span className="text-sm">{t('direct.accessLocked')}</span>
                </CardContent>
              </Card>
            )}

            {/* ── Media ── */}
            {media.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">{t('direct.media')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {media.map((m, i) => (
                      m.mediaType === 'photo' || m.mediaType === 'video'
                        ? <MediaItem key={i} src={m.url.replace(/^\/objects\//, '')} alt="" className="w-full aspect-square object-cover rounded-lg border" mimeType={m.mediaType === 'video' ? 'video/mp4' : undefined} fallback={<div className="w-full aspect-square rounded-lg border bg-muted flex items-center justify-center text-xs text-muted-foreground">Media</div>} />
                        : (
                          <a key={i} href={m.url} target="_blank" rel="noreferrer"
                            className="flex items-center gap-2 text-xs text-secondary underline p-3 border rounded-lg hover:bg-muted">
                            <FileText className="h-4 w-4" />
                            {t('direct.document')} {i + 1}
                          </a>
                        )
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── Progress Notes ── */}
            {canActAsProvider && (data.progressNotes?.length > 0 || showWorkActions) && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center justify-between">
                    <span>{t('direct.progressNotes')}</span>
                    {showWorkActions && (
                      <Button size="sm" variant="outline" onClick={() => setShowProgressForm(v => !v)}>
                        {showProgressForm ? <ChevronUp className="h-3.5 w-3.5 mr-1" /> : <Plus className="h-3.5 w-3.5 mr-1" />}
                        {t('direct.addProgressNote')}
                      </Button>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {showProgressForm && (
                    <div className="border rounded-lg p-3 space-y-2 bg-muted/30">
                      <Textarea
                        value={progressText}
                        onChange={e => setProgressText(e.target.value)}
                        placeholder={t('direct.progressNoteText')}
                        rows={3}
                        className="text-sm"
                      />
                      <HasiAssistPanel
                        endpoint="progress-update"
                        featureFlag="assistProviderEnabled"
                        buttonLabel="Improve progress update / Mejorar actualización de progreso"
                        notesPlaceholder="Describe what you've completed so far… / Describe lo que has completado hasta ahora…"
                        onApprove={text => setProgressText(text)}
                        relatedRecordId={data.id}
                        extractText={draft => (draft as { update: string }).update ?? ''}
                        showTranslate
                      />
                      <div className="flex gap-2">
                        <Button size="sm" onClick={handleProgressSubmit} disabled={progressBusy || !progressText.trim()}>
                          {t('direct.submitNote')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => { setShowProgressForm(false); setProgressText(''); }}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                  {data.progressNotes?.length > 0 && (
                    <div className="space-y-2">
                      {[...data.progressNotes].reverse().map(note => (
                        <div key={note.id} className="text-sm border rounded-lg p-3">
                          <p className="whitespace-pre-wrap">{note.text}</p>
                          {note.imagesJson?.length > 0 && (
                            <div className="mt-2 flex gap-2 flex-wrap">
                              {note.imagesJson.map((entry, i) => {
                              const url = typeof entry === 'string' ? entry : entry.url;
                              const mt = typeof entry === 'string' ? undefined : entry.mediaType;
                              return (
                                <MediaItem key={i} src={url.replace(/^\/objects\//, '')} mimeType={mt === 'video' ? 'video/mp4' : undefined} alt="" className="h-20 w-20 object-cover rounded border" fallback={<div className="h-20 w-20 rounded border bg-muted" />} />
                              );
                            })}
                            </div>
                          )}
                          <p className="text-xs text-muted-foreground mt-1.5">{new Date(note.createdAt).toLocaleString()}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  {data.progressNotes?.length === 0 && !showProgressForm && (
                    <p className="text-sm text-muted-foreground">{t('direct.noProgressNotes')}</p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Labour Price Change Request ── */}
            {canActAsProvider && ['in_progress', 'changes_requested'].includes(data.status) && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center justify-between">
                    <span>Labour Price Change</span>
                    {/* Show request button only when no pending request and job is in an editable state */}
                    {showWorkActions && !data.activePriceChangeRequest && !showPriceChangeForm && (
                      <Button size="sm" variant="outline" onClick={() => setShowPriceChangeForm(true)}>
                        <Plus className="h-3.5 w-3.5 mr-1" />
                        Request Increase
                      </Button>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Current price change request status */}
                  {data.activePriceChangeRequest && (
                    <div className={`rounded-lg border p-3 text-sm space-y-2 ${
                      data.activePriceChangeRequest.status === 'pending' ? 'border-amber-300 bg-amber-50' :
                      data.activePriceChangeRequest.status === 'approved' ? 'border-emerald-300 bg-emerald-50' :
                      data.activePriceChangeRequest.status === 'rejected' ? 'border-red-200 bg-red-50' :
                      'border-blue-200 bg-blue-50'
                    }`}>
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <span className="font-medium">
                          {data.activePriceChangeRequest.status === 'pending' && '⏳ Pending review'}
                          {data.activePriceChangeRequest.status === 'approved' && '✅ Approved'}
                          {data.activePriceChangeRequest.status === 'rejected' && '❌ Declined'}
                          {data.activePriceChangeRequest.status === 'clarification_requested' && '💬 Clarification needed'}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {new Date(data.activePriceChangeRequest.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="space-y-1 text-xs text-muted-foreground">
                        <div className="flex gap-2">
                          <span className="w-28 shrink-0">Current price:</span>
                          <span>AWG {data.activePriceChangeRequest.currentLabourPrice.toFixed(2)}</span>
                        </div>
                        <div className="flex gap-2">
                          <span className="w-28 shrink-0">Additional:</span>
                          <span>+AWG {data.activePriceChangeRequest.additionalAmount.toFixed(2)}</span>
                        </div>
                        <div className="flex gap-2 font-medium text-foreground">
                          <span className="w-28 shrink-0">Proposed total:</span>
                          <span>AWG {data.activePriceChangeRequest.proposedTotal.toFixed(2)}</span>
                        </div>
                      </div>
                      {data.activePriceChangeRequest.reason && (
                        <div className="text-xs">
                          <span className="font-medium">Reason: </span>
                          {data.activePriceChangeRequest.reason}
                        </div>
                      )}
                      {data.activePriceChangeRequest.adminNotes && (
                        <div className="text-xs bg-white rounded border p-2 mt-1">
                          <span className="font-medium">Hasi team note: </span>
                          {data.activePriceChangeRequest.adminNotes}
                        </div>
                      )}
                      {/* After clarification or rejection, allow submitting a new request */}
                      {showWorkActions && ['rejected', 'clarification_requested'].includes(data.activePriceChangeRequest.status) && !showPriceChangeForm && (
                        <Button size="sm" variant="outline" className="mt-1"
                          onClick={() => setShowPriceChangeForm(true)}>
                          Submit revised request
                        </Button>
                      )}
                    </div>
                  )}
                  {!data.activePriceChangeRequest && !showPriceChangeForm && (
                    <p className="text-xs text-muted-foreground">
                      If additional work was discovered or materials cost more than expected, you can request a labour price increase.
                    </p>
                  )}
                  {/* Price change request form */}
                  {showPriceChangeForm && (
                    <div className="border rounded-lg p-3 space-y-3 bg-muted/20">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label className="text-xs font-medium">Current labour price</Label>
                          <Input
                            type="text"
                            readOnly
                            value={`AWG ${(data.approvedLabourPrice ?? data.labourPrice ?? 0).toFixed(2)}`}
                            className="text-sm bg-muted/50"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs font-medium">Additional amount <span className="text-red-500">*</span></Label>
                          <Input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={priceChangeAdditional}
                            onChange={e => setPriceChangeAdditional(e.target.value)}
                            placeholder="0.00"
                            className="text-sm"
                          />
                        </div>
                      </div>
                      {priceChangeAdditional && parseFloat(priceChangeAdditional) > 0 && (
                        <div className="text-xs text-muted-foreground">
                          Proposed total: <strong>AWG {((data.approvedLabourPrice ?? data.labourPrice ?? 0) + parseFloat(priceChangeAdditional)).toFixed(2)}</strong>
                        </div>
                      )}
                      <div className="space-y-1">
                        <Label className="text-xs font-medium">Reason for increase <span className="text-red-500">*</span></Label>
                        <Input
                          value={priceChangeReason}
                          onChange={e => setPriceChangeReason(e.target.value)}
                          placeholder="e.g. Hidden damage discovered, material costs increased…"
                          className="text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs font-medium">Extra work description <span className="text-red-500">*</span></Label>
                        <Textarea
                          value={priceChangeExtraWork}
                          onChange={e => setPriceChangeExtraWork(e.target.value)}
                          placeholder="Describe the additional work or costs in detail…"
                          rows={3}
                          className="text-sm"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={handlePriceChangeSubmit}
                          disabled={priceChangeBusy || !priceChangeAdditional || !priceChangeReason.trim() || !priceChangeExtraWork.trim()}
                        >
                          {priceChangeBusy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : null}
                          Submit Request
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => {
                          setShowPriceChangeForm(false);
                          setPriceChangeAdditional('');
                          setPriceChangeReason('');
                          setPriceChangeExtraWork('');
                        }}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Completion Form ── */}
            {showWorkActions && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center justify-between">
                    <span>{t('direct.submitCompletion')}</span>
                    <Button size="sm" variant="ghost" onClick={() => showCompletionForm ? setShowCompletionForm(false) : openCompletionForm()}>
                      {showCompletionForm ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </Button>
                  </CardTitle>
                </CardHeader>
                {showCompletionForm && (
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-xs">Labour amount before Hasi fee <span className="text-red-500">*</span></Label>
                        <Input
                          type="number" min="0" step="0.01"
                          value={effectiveCompletionAmount}
                          onChange={e => setCompletionAmount(e.target.value)}
                          readOnly={usingWorkLines}
                          className={usingWorkLines ? 'bg-muted' : undefined}
                          placeholder="0.00"
                        />
                        <p className="text-xs text-muted-foreground">{usingWorkLines ? t('direct.amountFromWorkLines') : 'Submit the agreed labour amount. Your Hasi fee and payout are shown above.'}</p>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">{t('direct.completionDate')} <span className="text-red-500">*</span></Label>
                        <Input
                          type="date"
                          value={completionDate}
                          onChange={e => setCompletionDate(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs">{t('direct.completionDescription')} <span className="text-red-500">*</span></Label>
                      <Textarea
                        value={completionDesc}
                        onChange={e => setCompletionDesc(e.target.value)}
                        placeholder={t('direct.completionDescHint')}
                        rows={4}
                        className="text-sm"
                      />
                      <HasiAssistPanel
                        endpoint="completion-description"
                        featureFlag="assistCompletionEnabled"
                        buttonLabel="Organize completion report / Organizar informe de finalización"
                        notesPlaceholder="Describe the work you completed… / Describe el trabajo que completaste…"
                        onApprove={text => setCompletionDesc(text)}
                        relatedRecordId={data.id}
                        extractText={draft => (draft as { description: string }).description ?? ''}
                        requireCompletionConfirmation
                        showTranslate
                      />
                      <p className="text-xs text-muted-foreground">{t('direct.completionDescWarning')}</p>
                    </div>

                    <div className="space-y-2">
                      <Label className="text-xs flex items-center gap-1.5">
                        <ImageIcon className="h-3.5 w-3.5" />
                        {t('direct.completionPhotos')} <span className="text-red-500">*</span>
                      </Label>
                      <CompletionPhotoGrid photos={photos} onChange={setPhotos} />
                    </div>

                    <LineItemsEditor
                      id="completion-work-lines"
                      title={t('direct.workLines')}
                      hint={t('direct.workLinesHint')}
                      items={workLines}
                      onChange={setWorkLines}
                      addLabel={t('direct.addWorkLine')}
                      labelPlaceholder={t('direct.workLinePlaceholder')}
                      incompleteMessage={t('direct.lineNeedsBoth')}
                    />

                    <div className="space-y-2">
                      <LineItemsEditor
                        id="completion-materials"
                        title={t('direct.breakdownOptional')}
                        hint={t('direct.materialsHint')}
                        items={breakdown}
                        onChange={setBreakdown}
                        addLabel={t('direct.addLineItem')}
                        labelPlaceholder={t('direct.lineItemLabel')}
                        incompleteMessage={t('direct.lineNeedsBoth')}
                      />
                      {/* Live total row */}
                      {(() => {
                        const labor = parseFloat(effectiveCompletionAmount) || 0;
                        const total = labor + lineItemsTotal(filledLineItems(breakdown));
                        return (
                          <div className="flex items-center justify-between border-t pt-2 mt-1">
                            <span className="text-xs font-semibold text-foreground">{t('direct.totalAmount')}</span>
                            <span className="text-sm font-semibold">AWG {total.toFixed(2)}</span>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="flex gap-3 pt-1">
                      <Button onClick={handleCompletionSubmit} disabled={completionBusy}>
                        {completionBusy ? t('direct.submittingCompletion') : t('direct.submitCompletion')}
                      </Button>
                      <Button variant="ghost" onClick={() => setShowCompletionForm(false)}>Cancel</Button>
                    </div>
                  </CardContent>
                )}
                {!showCompletionForm && (
                  <CardContent className="pt-0 pb-4">
                    <Button size="sm" variant="outline" className="w-full" onClick={openCompletionForm}>
                      <CheckCircle2 className="h-4 w-4 mr-1.5" />
                      {t('direct.openCompletionForm')}
                    </Button>
                  </CardContent>
                )}
              </Card>
            )}

            {/* ── Completion submitted details ── */}
            {['provider_marked_complete', 'admin_approved', 'ready_for_invoice', 'invoiced'].includes(data.status) && data.completionFinalAmount && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">{t('direct.submittedCompletion')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <div className="flex gap-2">
                    <span className="text-muted-foreground w-32 shrink-0">Submitted labour:</span>
                    <span className="font-medium">AWG {data.completionFinalAmount.toFixed(2)}</span>
                  </div>
                  {/* Work lines: how the labour amount is split */}
                  {(() => {
                    let wl: BreakdownItem[] = [];
                    try { wl = JSON.parse(data.completionWorkLinesJson ?? '[]'); } catch { /**/ }
                    if (wl.length === 0) return null;
                    return (
                      <div className="space-y-1">
                        <p className="text-muted-foreground">{t('direct.workLinesShort')}:</p>
                        <table className="w-full text-sm">
                          <tbody>
                            {wl.map((item, i) => (
                              <tr key={i} className="border-b last:border-0">
                                <td className="py-1">{item.label}</td>
                                <td className="py-1 text-right font-medium">AWG {item.amount.toFixed(2)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                  {/* Materials breakdown + Total */}
                  {(() => {
                    let bk: BreakdownItem[] = [];
                    try { bk = JSON.parse(data.completionBreakdownJson); } catch { /**/ }
                    if (bk.length === 0) {
                      // No materials — show total = labor
                      return (
                        <div className="flex gap-2 border-t pt-2">
                          <span className="text-muted-foreground w-32 shrink-0 font-semibold">{t('direct.totalAmount')}:</span>
                          <span className="font-semibold">AWG {data.completionFinalAmount!.toFixed(2)}</span>
                        </div>
                      );
                    }
                    const materialsSum = bk.reduce((s, b) => s + b.amount, 0);
                    const total = data.completionFinalAmount! + materialsSum;
                    return (
                      <div className="space-y-2">
                        <p className="text-muted-foreground">{t('direct.breakdownOptional')}:</p>
                        <table className="w-full text-sm">
                          <tbody>
                            {bk.map((item, i) => (
                              <tr key={i} className="border-b last:border-0">
                                <td className="py-1">{item.label}</td>
                                <td className="py-1 text-right font-medium">AWG {item.amount.toFixed(2)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <div className="flex gap-2 border-t pt-2">
                          <span className="text-muted-foreground w-32 shrink-0 font-semibold">{t('direct.totalAmount')}:</span>
                          <span className="font-semibold">AWG {total.toFixed(2)}</span>
                        </div>
                      </div>
                    );
                  })()}
                  {data.completionDate && (
                    <div className="flex gap-2">
                      <span className="text-muted-foreground w-32 shrink-0">{t('direct.completionDate')}:</span>
                      <span>{data.completionDate}</span>
                    </div>
                  )}
                  {data.completionDescription && (
                    <div>
                      <p className="text-muted-foreground mb-1">{t('direct.completionDescription')}:</p>
                      <p className="whitespace-pre-wrap">{data.completionDescription}</p>
                    </div>
                  )}
                  {(() => {
                    let items: Array<{ url: string; mediaType: string }> = [];
                    try {
                      const raw: unknown[] = JSON.parse(data.completionImagesJson);
                      items = raw.flatMap(entry => {
                        if (typeof entry === 'string') return [{ url: entry, mediaType: 'photo' }];
                        if (entry && typeof (entry as Record<string, unknown>).url === 'string') {
                          const e = entry as Record<string, unknown>;
                          return [{ url: e.url as string, mediaType: (e.mediaType as string | undefined) ?? 'photo' }];
                        }
                        return [];
                      });
                    } catch { /**/ }
                    return items.length > 0 && (
                      <div>
                        <p className="text-muted-foreground mb-2">{t('direct.completionPhotos')}:</p>
                        <div className="grid grid-cols-3 gap-2">
                          {items.map((item, i) => (
                            <MediaItem
                              key={i}
                              src={item.url.replace(/^\/objects\//, '')}
                              mimeType={item.mediaType === 'video' ? 'video/mp4' : undefined}
                              alt=""
                              className="w-full aspect-square object-cover rounded border"
                              fallback={<div className="w-full aspect-square rounded border bg-muted flex items-center justify-center text-xs text-muted-foreground">Media</div>}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </CardContent>
              </Card>
            )}

            {/* ── Proof page link ── */}
            {data.proofPageUrl && (
              <Card>
                <CardContent className="p-4">
                  <a
                    href={data.proofPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between w-full rounded-xl px-4 py-3.5 text-sm font-semibold transition-colors"
                    style={{ background: '#f0fdfc', border: '1.5px solid #10A6A6', color: '#0a7272' }}
                  >
                    <span className="flex items-center gap-2.5">
                      <ExternalLink className="h-4 w-4 shrink-0" />
                      View Completion Proof
                    </span>
                    <span className="text-xs font-normal opacity-70">Before &amp; after photos →</span>
                  </a>
                </CardContent>
              </Card>
            )}

            {/* ── Material Receipts ── */}
            {canActAsProvider && SHOW_RECEIPTS_STATUSES.includes(data.status) && (
              <Card>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <FileText className="h-4 w-4 text-muted-foreground" />
                      Material Receipts
                      {receiptsLocked && <Lock className="h-3 w-3 text-muted-foreground ml-1" />}
                    </CardTitle>
                    {!receiptsLocked && !receiptUploadForm && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={receiptUploading}
                        onClick={() => receiptFileInputRef.current?.click()}
                        className="h-7 text-xs"
                      >
                        {receiptUploading
                          ? <Loader2 className="h-3 w-3 animate-spin mr-1.5" />
                          : <Plus className="h-3 w-3 mr-1.5" />}
                        Add Receipt
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 pt-0">
                  {/* Hidden file input — accepts images and PDFs */}
                  <input
                    ref={receiptFileInputRef}
                    type="file"
                    accept="image/*,application/pdf"
                    className="hidden"
                    onChange={e => {
                      const file = e.target.files?.[0];
                      if (file) { handleReceiptFileSelect(file); e.target.value = ''; }
                    }}
                  />

                  {/* Upload form — appears after file is selected and uploaded */}
                  {receiptUploadForm && (
                    <div className="border rounded-lg p-3 space-y-3 bg-muted/20">
                      <div className="flex items-start gap-3">
                        {receiptUploadForm.localPreviewUrl ? (
                          <img
                            src={receiptUploadForm.localPreviewUrl}
                            alt="Receipt preview"
                            className="w-16 h-20 object-cover rounded border shrink-0"
                          />
                        ) : (
                          <div className="w-16 h-20 rounded border bg-muted flex items-center justify-center shrink-0">
                            <FileText className="h-6 w-6 text-muted-foreground" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium truncate">{receiptUploadForm.fileName}</p>
                          {receiptParsing ? (
                            <p className="text-xs text-muted-foreground flex items-center gap-1">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Reading receipt…
                            </p>
                          ) : (
                            <p className="text-xs text-muted-foreground">Review and adjust details below</p>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Supplier</Label>
                          <Input
                            value={receiptUploadForm.supplier}
                            onChange={e => setReceiptUploadForm(f => f ? { ...f, supplier: e.target.value } : f)}
                            placeholder="e.g. Home Depot"
                            className="text-sm h-8"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Date</Label>
                          <Input
                            type="date"
                            value={receiptUploadForm.receiptDate}
                            onChange={e => setReceiptUploadForm(f => f ? { ...f, receiptDate: e.target.value } : f)}
                            className="text-sm h-8"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Amount</Label>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={receiptUploadForm.amountLocal}
                            onChange={e => setReceiptUploadForm(f => f ? { ...f, amountLocal: e.target.value } : f)}
                            placeholder="0.00"
                            className="text-sm h-8"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Currency</Label>
                          <Input
                            value={receiptUploadForm.currency}
                            onChange={e => setReceiptUploadForm(f => f ? { ...f, currency: e.target.value } : f)}
                            placeholder="AWG"
                            className="text-sm h-8"
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Description (optional)</Label>
                        <Input
                          value={receiptUploadForm.description}
                          onChange={e => setReceiptUploadForm(f => f ? { ...f, description: e.target.value } : f)}
                          placeholder="What was purchased?"
                          className="text-sm h-8"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" onClick={handleReceiptSubmit} disabled={receiptUploading}>
                          {receiptUploading && <Loader2 className="h-3 w-3 animate-spin mr-1.5" />}
                          Save Receipt
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setReceiptUploadForm(null)} disabled={receiptUploading}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Empty state */}
                  {receipts.length === 0 && !receiptUploadForm && (
                    <p className="text-xs text-muted-foreground text-center py-3">
                      {RECEIPTS_LOCKED_STATUSES.includes(data.status)
                        ? 'No receipts were uploaded for this job.'
                        : 'No receipts yet — add one if you purchased materials.'}
                    </p>
                  )}

                  {/* Receipt list */}
                  {receipts.map(r => (
                    <div key={r.id} className="flex items-center gap-3 border rounded-lg px-3 py-2">
                      <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">
                          {r.supplier || (r.mimeType === 'application/pdf' ? 'PDF Receipt' : 'Receipt')}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">
                          {[
                            r.receiptDate,
                            r.amountLocal != null ? `${r.currency ?? 'AWG'} ${r.amountLocal.toFixed(2)}` : null,
                            r.description,
                          ].filter(Boolean).join(' · ') || new Date(r.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          size="sm" variant="ghost"
                          className="h-7 w-7 p-0"
                          onClick={() => handleReceiptView(r.id)}
                          title="View receipt"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Button>
                        {!receiptsLocked && (
                          <Button
                            size="sm" variant="ghost"
                            className="h-7 w-7 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                            onClick={() => handleReceiptDelete(r.id)}
                            title="Delete receipt"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}

                  {receiptsLocked && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1 mt-1">
                      <Lock className="h-3 w-3 shrink-0" />
                      Receipts are locked after the job is approved for invoicing.
                    </p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Clarification / Problem ── */}
            {canActAsProvider && !['cancelled', 'invoiced'].includes(data.status) && (
              <div className="flex gap-3 flex-wrap">
                <Button size="sm" variant="outline" onClick={() => { setShowClarification(v => !v); setShowProblem(false); }}>
                  <MessageSquare className="h-3.5 w-3.5 mr-1.5" />
                  {t('direct.requestClarification')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setShowProblem(v => !v); setShowClarification(false); }}>
                  <Flag className="h-3.5 w-3.5 mr-1.5" />
                  {t('direct.reportProblem')}
                </Button>
              </div>
            )}
            {showClarification && (
              <Card className="border-dashed">
                <CardContent className="pt-4 space-y-2">
                  <Label className="text-xs">{t('direct.clarificationMessage')}</Label>
                  <Textarea value={clarificationMsg} onChange={e => setClarificationMsg(e.target.value)} placeholder="Your question…" rows={3} className="text-sm" />
                  <HasiAssistPanel
                    endpoint="provider-response"
                    featureFlag="assistProviderEnabled"
                    buttonLabel="Improve my question / Mejorar mi pregunta"
                    notesPlaceholder="What do you need clarified? / ¿Qué necesitas aclarar?"
                    onApprove={text => setClarificationMsg(text)}
                    relatedRecordId={data.id}
                    extractText={draft => (draft as { body: string }).body ?? ''}
                    showTranslate
                  />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => handleSendMessage('clarification')} disabled={msgBusy || !clarificationMsg.trim()}>{t('direct.sendMessage')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setShowClarification(false); setClarificationMsg(''); }}>Cancel</Button>
                  </div>
                </CardContent>
              </Card>
            )}
            {showProblem && (
              <Card className="border-dashed">
                <CardContent className="pt-4 space-y-2">
                  <Label className="text-xs">{t('direct.problemMessage')}</Label>
                  <Textarea value={problemMsg} onChange={e => setProblemMsg(e.target.value)} placeholder="Describe the problem…" rows={3} className="text-sm" />
                  <HasiAssistPanel
                    endpoint="delay-update"
                    featureFlag="assistProviderEnabled"
                    buttonLabel="Explain a delay / Explicar un retraso"
                    notesPlaceholder="Describe what happened, the cause of the delay, and your revised timeline… / Describe lo que ocurrió, la causa del retraso y tu nuevo cronograma…"
                    onApprove={text => setProblemMsg(text)}
                    relatedRecordId={data.id}
                    extractText={draft => (draft as { message: string }).message ?? ''}
                    showTranslate
                  />
                  <div className="flex gap-2">
                    <Button size="sm" variant="destructive" onClick={() => handleSendMessage('problem')} disabled={msgBusy || !problemMsg.trim()}>{t('direct.sendMessage')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setShowProblem(false); setProblemMsg(''); }}>Cancel</Button>
                  </div>
                </CardContent>
              </Card>
            )}

            <p className="text-xs text-muted-foreground">
              {t('direct.invitedAt')} {new Date(data.invitedAt).toLocaleString()}
            </p>
          </div>
        )}
      </div>
    </ProviderLayout>
  );
}
