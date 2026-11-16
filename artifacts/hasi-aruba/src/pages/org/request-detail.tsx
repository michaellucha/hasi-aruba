/**
 * /org/requests/:id — Request detail page.
 * Shows org-safe fields, status timeline, media, and embedded conversation.
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useParams } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Loader2, ArrowLeft, Clock, AlertCircle, RefreshCcw,
  MessageSquare, Send, CheckCircle2, MapPin, Calendar,
  User, FileText, Image as ImageIcon, ExternalLink,
  Wrench, Building2,
  Banknote
} from 'lucide-react';
import { format, formatDistanceToNow } from 'date-fns';
import { calendarDate } from '@/lib/utils';
import {
  normalizeOrgMedia,
  orgMediaProxyPath,
  type OrgMediaAttachment,
} from '@/lib/org-media';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgAssignment {
  id: string;
  assignmentNumber: string;
  title: string;
  description: string | null;
  status: string;
  propertyName: string | null;
  priority: string | null;
  createdAt: string;
  requestedCompletionDate: string | null;
  appointmentDatetime: string | null;
  mapLink: string | null;
  locationNote: string | null;
  numAcUnits: number | null;
  acDetails: string | null;
  categoryName?: string;
  agreedAmount?: number;
  assignedProvider?: { name: string } | null;
  /** Flat JSON string from DB, normalized below */
  mediaJson: unknown;
  progressNotesJson: string | { text: string; createdAt: string }[] | null;
  /** Completion fields returned by toOrgSafeAssignment */
  completionDescription: string | null;
  completionDate: string | null;
  completionImagesJson: string | null;
  completionSubmittedAt: string | null;
  conversationId: string | null;
  categoryId: string | null;
  proofPageUrl: string | null;
  operations: {
    status: string;
    statusLabel: string;
    occupancy: string;
    serviceWindow: string | null;
    isStale: boolean;
    source: string;
  } | null;
  guestInHouseAuthorized: boolean;
  /** Price after the work: what the organization pays (labour + materials, as invoiced). Never Hasi's fee. */
  priceToConfirm: {
    labour: number;
    materials: number;
    total: number;
    currency: string;
    confirmedAt: string | null;
    confirmedBy: string | null;
    canConfirm: boolean;
  } | null;
  /** Material receipts the provider sent (shown once the work is sent). */
  receipts?: { id: string; amount: number; label: string | null; isImage: boolean; createdAt: string }[];
}

/** Shape from serializeMessage — no senderName field */
interface OrgMessage {
  id: string;
  senderType: string;
  senderUserId: string | null;
  body: string | null;
  createdAt: string;
  messageType: string;
  removedAt: string | null;
}

const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-50 text-gray-600 border-gray-200',
  invited: 'bg-blue-50 text-blue-700 border-blue-200',
  accepted: 'bg-purple-50 text-purple-700 border-purple-200',
  inspection_scheduled: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  inspection_done: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  quoted: 'bg-orange-50 text-orange-800 border-orange-200',
  quote_accepted: 'bg-teal-50 text-teal-700 border-teal-200',
  quote_declined: 'bg-red-50 text-red-700 border-red-200',
  in_progress: 'bg-blue-50 text-blue-700 border-blue-200',
  provider_marked_complete: 'bg-teal-50 text-teal-700 border-teal-200',
  changes_requested: 'bg-orange-50 text-orange-700 border-orange-200',
  admin_approved: 'bg-green-50 text-green-700 border-green-200',
  ready_for_invoice: 'bg-green-50 text-green-700 border-green-200',
  invoiced: 'bg-green-50 text-green-700 border-green-200',
  completed: 'bg-gray-50 text-gray-500 border-gray-200',
  cancelled: 'bg-red-50 text-red-500 border-red-200',
};

function statusLabel(s: string) {
  const map: Record<string, string> = {
    draft: 'Sent to Hasi', invited: 'Provider Invited', accepted: 'Provider Accepted',
    inspection_scheduled: 'Inspection Scheduled', inspection_done: 'Inspection Done',
    quoted: 'Quote Sent', quote_accepted: 'Quote Accepted', quote_declined: 'Quote Declined',
    in_progress: 'In Progress', provider_marked_complete: 'Work Complete — Awaiting Review',
    changes_requested: 'Changes Requested', admin_approved: 'Approved',
    ready_for_invoice: 'Ready to Invoice', invoiced: 'Invoiced',
    completed: 'Completed', cancelled: 'Cancelled',
  };
  return map[s] ?? s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

const STATUS_TIMELINE = [
  { key: 'submitted', label: 'Submitted', statuses: ['draft', 'invited', 'accepted', 'inspection_scheduled', 'inspection_done', 'quoted', 'quote_accepted', 'quote_declined', 'in_progress', 'provider_marked_complete', 'changes_requested', 'admin_approved', 'ready_for_invoice', 'invoiced', 'completed', 'cancelled'] },
  { key: 'in_progress', label: 'In progress', statuses: ['in_progress', 'provider_marked_complete', 'changes_requested', 'admin_approved', 'ready_for_invoice', 'invoiced', 'completed'] },
  { key: 'completed', label: 'Completed', statuses: ['admin_approved', 'ready_for_invoice', 'invoiced', 'completed'] },
];

/** Photo thumbnails (opened full size on tap), for progress updates and the finished work. */
function OrgPhotoStrip({ media, token }: { media: OrgMediaAttachment[]; token: string | null }) {
  if (media.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 mt-2">
      {media.map((attachment, index) => (
        <OrgAttachmentLink key={`${attachment.url}:${index}`} attachment={attachment} token={token} thumb />
      ))}
    </div>
  );
}

/** One material receipt: its photo (opened full size on tap) or a link to the file, with its amount. */
function OrgReceipt({ receipt, token }: { receipt: NonNullable<OrgAssignment['receipts']>[number]; token: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch(`${API}/api/org/receipts/${receipt.id}/download-url`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then((body: { url?: string }) => { if (!cancelled) { if (body.url) setUrl(body.url); else setFailed(true); } })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [receipt.id, token]);
  const name = receipt.label ?? 'Receipt';
  return (
    <div className="flex items-center gap-3">
      {failed ? (
        <span className="h-20 w-20 shrink-0 rounded-lg border bg-muted flex items-center justify-center p-1 text-center text-[11px] text-muted-foreground">
          This receipt can't be shown right now
        </span>
      ) : (
        <a
          href={url ?? undefined}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open receipt: ${name}`}
          aria-disabled={!url}
          className={`h-20 w-20 shrink-0 rounded-lg border bg-muted overflow-hidden flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${url ? 'hover:opacity-90 transition-opacity' : 'pointer-events-none'}`}
        >
          {!url ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            : receipt.isImage ? <img src={url} alt={`Receipt: ${name}`} className="h-full w-full object-cover" />
            : <FileText className="h-6 w-6 text-muted-foreground" />}
        </a>
      )}
      <div className="min-w-0 text-sm">
        <p className="font-medium truncate">{name}</p>
        <p className="font-mono text-muted-foreground">AWG {receipt.amount.toFixed(2)}</p>
      </div>
    </div>
  );
}

function OrgAttachmentLink({
  attachment,
  token,
  thumb = false,
}: {
  attachment: OrgMediaAttachment;
  token: string | null;
  thumb?: boolean;
}) {
  const proxyPath = orgMediaProxyPath(attachment.url);
  const [blobUrl, setBlobUrl] = useState<string | null>(
    proxyPath === null ? attachment.url : null,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (proxyPath === null || !token) return;
    let cancelled = false;
    let createdUrl: string | null = null;
    setFailed(false);
    fetch(`${API}/api/storage/objects/${proxyPath}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((response) => {
        if (!response.ok) throw new Error('Attachment unavailable');
        return response.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [proxyPath, token]);

  if (failed) {
    return (
      <span className="flex items-center gap-2 text-xs bg-muted rounded-lg px-3 py-2 border text-muted-foreground">
        <FileText className="h-3.5 w-3.5" />
        {thumb ? "This photo can't be shown right now" : 'Attachment unavailable'}
      </span>
    );
  }

  if (thumb && attachment.mediaType === 'photo') {
    return (
      <a
        href={blobUrl ?? undefined}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open ${attachment.name}`}
        aria-disabled={!blobUrl}
        className={`h-20 w-20 rounded-lg border bg-muted overflow-hidden flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${blobUrl ? 'hover:opacity-90 transition-opacity' : 'pointer-events-none'}`}
      >
        {blobUrl
          ? <img src={blobUrl} alt={attachment.name} className="h-full w-full object-cover" />
          : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </a>
    );
  }

  return (
    <a
      href={blobUrl ?? undefined}
      target="_blank"
      rel="noreferrer"
      aria-disabled={!blobUrl}
      className={`flex items-center gap-2 text-xs bg-muted rounded-lg px-3 py-2 border shadow-sm ${
        blobUrl ? 'hover:bg-muted/80 transition-colors' : 'pointer-events-none text-muted-foreground'
      }`}
    >
      {blobUrl ? (
        attachment.mediaType === 'photo'
          ? <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />
          : <FileText className="h-3.5 w-3.5 text-muted-foreground" />
      ) : (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
      )}
      <span className="truncate max-w-[160px] font-medium">{attachment.name}</span>
    </a>
  );
}

export default function OrgRequestDetailPage() {
  const { token, logout, orgRole } = useOrgAuth();
  const params = useParams<{ id: string }>();
  const id = params.id;

  const [assignment, setAssignment] = useState<OrgAssignment | null>(null);
  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorType, setErrorType] = useState<'404' | 'network' | null>(null);
  const [authorizingGuestWork, setAuthorizingGuestWork] = useState(false);
  const msgEndRef = useRef<HTMLDivElement>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const fetchAssignment = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setErrorType(null);
    try {
      const res = await fetch(`${API}/api/org/assignments/${id}`, { headers: authHeaders });
      if (res.status === 401 || res.status === 403) {
        logout();
        return;
      }
      if (res.status === 404) {
        setErrorType('404');
        return;
      }
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json() as Partial<OrgAssignment>;
      if (!data.id || !data.status || !data.title) throw new Error('Invalid request response');
      setAssignment(data as OrgAssignment);
    } catch {
      setErrorType('network');
    } finally {
      setLoading(false);
    }
  }, [id, token, logout]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchMessages = useCallback(async () => {
    if (!assignment?.conversationId) return;
    try {
      const res = await fetch(`${API}/api/org/conversations/${assignment.conversationId}/messages?limit=100`, { headers: authHeaders });
      if (!res.ok) return;
      const data = await res.json() as OrgMessage[];
      setMessages(Array.isArray(data) ? data : []);
    } catch {
      // Background fetch error, silently ignore
    }
  }, [assignment?.conversationId, token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void fetchAssignment(); }, [fetchAssignment]);

  useEffect(() => {
    if (!assignment?.conversationId) return;
    void fetchMessages();
    intervalRef.current = setInterval(() => void fetchMessages(), 15_000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [fetchMessages]);

  useEffect(() => { msgEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const sendMessage = async () => {
    if (!messageText.trim() || !assignment?.conversationId) return;
    setSending(true);
    try {
      await fetch(`${API}/api/org/conversations/${assignment.conversationId}/messages`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: messageText.trim() }),
      });
      setMessageText('');
      await fetchMessages();
    } finally {
      setSending(false);
    }
  };

  const [confirmingPrice, setConfirmingPrice] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);
  const confirmPrice = async () => {
    if (!assignment) return;
    setConfirmingPrice(true);
    setPriceError(null);
    try {
      const response = await fetch(`${API}/api/org/assignments/${assignment.id}/confirm-price`, { method: 'POST', headers: authHeaders });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'The price could not be confirmed. Please try again.');
      await fetchAssignment();
    } catch (error) {
      setPriceError(error instanceof Error ? error.message : 'The price could not be confirmed. Please try again.');
    } finally {
      setConfirmingPrice(false);
    }
  };
  const askAboutPrice = () => {
    if (!assignment) return;
    setMessageText(`About the price for ${assignment.assignmentNumber}: `);
    const input = document.getElementById('org-message-input') as HTMLInputElement | null;
    input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input?.focus();
  };

  const authorizeGuestWork = async () => {
    if (!assignment) return;
    setAuthorizingGuestWork(true);
    try {
      const response = await fetch(`${API}/api/org/assignments/${assignment.id}/authorize-guest-work`, {
        method: 'POST',
        headers: authHeaders,
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Authorization failed');
      await fetchAssignment();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Authorization failed');
    } finally {
      setAuthorizingGuestWork(false);
    }
  };

  if (loading) {
    return (
      <OrgLayout title="Request">
        <div className="flex justify-center py-24">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
        </div>
      </OrgLayout>
    );
  }

  if (errorType) {
    return (
      <OrgLayout title="Request">
        <div className="flex flex-col items-center justify-center py-24 gap-4 text-center px-4">
          <AlertCircle className="h-10 w-10 text-muted-foreground/40" />
          <div>
            <p className="font-medium text-foreground">
              {errorType === '404' ? 'Request not found' : 'Failed to load request'}
            </p>
            <p className="text-sm text-muted-foreground mt-1">
              {errorType === '404'
                ? "This request may have been removed or doesn't belong to your organization."
                : "Please check your connection and try again."}
            </p>
          </div>
          {errorType === 'network' ? (
             <Button variant="outline" onClick={() => void fetchAssignment()} className="gap-2">
               <RefreshCcw className="h-4 w-4" /> Retry
             </Button>
          ) : (
            <Link href="/org/requests">
              <Button variant="outline">Back to requests</Button>
            </Link>
          )}
        </div>
      </OrgLayout>
    );
  }

  if (!assignment) {
    return (
      <OrgLayout title="Request">
        <div className="flex flex-col items-center justify-center py-24 gap-4 text-center px-4">
          <AlertCircle className="h-10 w-10 text-muted-foreground/40" />
          <p className="font-medium text-foreground">Request data is unavailable</p>
          <Button variant="outline" onClick={() => void fetchAssignment()} className="gap-2">
            <RefreshCcw className="h-4 w-4" /> Retry
          </Button>
        </div>
      </OrgLayout>
    );
  }

  // The furthest step reached (step 1 lists every status, so the first match would always be step 1).
  const currentStepIdx = STATUS_TIMELINE.reduce((reached, s, idx) => (s.statuses.includes(assignment.status) ? idx : reached), -1);
  const isCancelled = assignment.status === 'cancelled';
  const isCompleted = ['admin_approved', 'ready_for_invoice', 'invoiced', 'completed'].includes(assignment.status);

  const mediaFiles = normalizeOrgMedia(assignment.mediaJson);
  // Photos of the finished work: shown from the moment the provider sends the job for review.
  const completionMedia = ['provider_marked_complete', 'changes_requested', 'admin_approved', 'ready_for_invoice', 'invoiced', 'completed'].includes(assignment.status)
    ? normalizeOrgMedia(assignment.completionImagesJson)
    : [];

  const progressNotes: { text: string; createdAt: string; imagesJson?: unknown }[] = (() => {
    try {
      if (!assignment.progressNotesJson) return [];
      if (Array.isArray(assignment.progressNotesJson)) return assignment.progressNotesJson as { text: string; createdAt: string }[];
      return JSON.parse(assignment.progressNotesJson as string) as { text: string; createdAt: string }[];
    } catch { return []; }
  })();

  return (
    <OrgLayout title={`Request ${assignment.assignmentNumber ?? ''}`} maxWidth="max-w-4xl">
      <div className="space-y-6">
        {/* Back + header */}
        <div>
          <Link href="/org/requests" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 mb-3">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to all requests
          </Link>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap mb-1">
                {assignment.assignmentNumber && (
                  <span className="font-mono text-[11px] font-bold text-muted-foreground bg-muted px-2 py-0.5 rounded">
                    {assignment.assignmentNumber}
                  </span>
                )}
                {assignment.propertyName && (
                  <span className="text-[13px] font-medium text-muted-foreground">· {assignment.propertyName}</span>
                )}
              </div>
              <h1 className="font-display text-xl sm:text-2xl font-bold text-foreground">
                {assignment.title}
              </h1>
            </div>
            <span className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-bold uppercase tracking-wider border shrink-0 ${STATUS_COLORS[assignment.status] ?? 'bg-gray-50 text-gray-600 border-gray-200'}`}>
              {statusLabel(assignment.status)}
            </span>
          </div>
        </div>

        {assignment.operations && assignment.operations.source === 'hostfully' && (
          <Card className={assignment.operations.occupancy === 'occupied' ? 'border-purple-200 bg-purple-50/60' : 'border-blue-100 bg-blue-50/40'}>
            <CardContent className="p-4 space-y-3">
              <div className="flex items-start gap-2">
                <Building2 className="h-4 w-4 mt-0.5 shrink-0 text-purple-700" />
                <div>
                  <p className="text-sm font-semibold">{assignment.operations.statusLabel}</p>
                  {assignment.operations.serviceWindow && (
                    <p className="text-xs text-muted-foreground mt-1">{assignment.operations.serviceWindow}</p>
                  )}
                  {assignment.operations.isStale && (
                    <p className="text-xs text-amber-700 mt-1">Using reservation context from the last successful Hostfully sync.</p>
                  )}
                </div>
              </div>
              {assignment.operations.occupancy === 'occupied' && assignment.status === 'accepted' && orgRole === 'manager' && (
                assignment.guestInHouseAuthorized ? (
                  <p className="text-xs font-medium text-emerald-700">Guest-present work is authorized for this assignment.</p>
                ) : (
                  <div className="rounded-md border border-purple-200 bg-white p-3 space-y-2">
                    <p className="text-xs text-purple-900">
                      A guest is in the property. Confirm that the provider may enter and perform this work before they start.
                    </p>
                    <Button size="sm" onClick={() => void authorizeGuestWork()} disabled={authorizingGuestWork}>
                      {authorizingGuestWork && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                      Authorize guest-present work
                    </Button>
                  </div>
                )
              )}
            </CardContent>
          </Card>
        )}

        {/* Status timeline */}
        {!isCancelled && (
          <Card className="bg-muted/10 border-transparent shadow-none">
            <CardContent className="p-4">
              <div className="flex items-center gap-0">
                {STATUS_TIMELINE.map((step, idx) => {
                  const done = idx <= currentStepIdx;
                  const isLast = idx === STATUS_TIMELINE.length - 1;
                  return (
                    <div key={step.key} className="flex items-center flex-1">
                      <div className="flex flex-col items-center">
                        <div
                          className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-colors ${
                            done ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground bg-background'
                          }`}
                        >
                          {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <span>{idx + 1}</span>}
                        </div>
                        <span className={`text-[10px] font-medium mt-1.5 text-center ${done ? 'text-primary' : 'text-muted-foreground'}`}>
                          {step.label}
                        </span>
                      </div>
                      {!isLast && (
                        <div className={`flex-1 h-[2px] mb-5 mx-2 rounded-full ${idx < currentStepIdx ? 'bg-primary' : 'bg-border'}`} />
                      )}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Details Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm flex items-center gap-2">
                <FileText className="h-4 w-4 text-primary" /> Info
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-1">Submitted</div>
                  <div className="font-medium text-foreground">{format(new Date(assignment.createdAt), 'MMM d, yyyy')}</div>
                </div>
                {assignment.priority && (
                  <div>
                    <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-1">Priority</div>
                    <div className="font-medium text-foreground capitalize">{assignment.priority}</div>
                  </div>
                )}
                {assignment.requestedCompletionDate && (
                  <div>
                    <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-1">Requested by</div>
                    <div className="font-medium text-foreground">{format(calendarDate(assignment.requestedCompletionDate), 'MMM d, yyyy')}</div>
                  </div>
                )}
                {assignment.categoryName && (
                  <div>
                    <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-1">Category</div>
                    <div className="font-medium text-foreground">{assignment.categoryName}</div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm flex items-center gap-2">
                <Wrench className="h-4 w-4 text-primary" /> Service & Provider
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="space-y-3">
                {assignment.appointmentDatetime && (
                  <div className="flex gap-3 items-start">
                    <Calendar className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                    <div>
                      <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-0.5">Appointment</div>
                      <div className="font-medium text-foreground">{format(new Date(assignment.appointmentDatetime), 'MMM d, yyyy h:mm a')}</div>
                    </div>
                  </div>
                )}

                {assignment.agreedAmount !== undefined && assignment.agreedAmount !== null && (
                  <div className="flex gap-3 items-start">
                    <Banknote className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                    <div>
                      <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-0.5">Agreed Amount</div>
                      <div className="font-medium text-foreground font-mono">AWG {assignment.agreedAmount.toFixed(2)}</div>
                    </div>
                  </div>
                )}

                {assignment.assignedProvider && (
                  <div className="flex gap-3 items-start pt-1">
                    <div className="h-8 w-8 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
                      <User className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-0.5">Assigned Provider</div>
                      <div className="font-medium text-foreground">{assignment.assignedProvider.name}</div>
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Description & Location */}
        <Card>
          <CardContent className="p-4 space-y-4 text-sm">
            {assignment.description && (
              <div>
                <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-2">Description</div>
                <div className="text-sm bg-muted/30 rounded-lg p-3 whitespace-pre-wrap leading-relaxed">{assignment.description}</div>
              </div>
            )}

            {(assignment.mapLink || assignment.locationNote) && (
              <div className="pt-2">
                <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider mb-2">Location</div>
                <div className="flex items-start gap-2 bg-muted/30 rounded-lg p-3">
                  <MapPin className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                  <div>
                    {assignment.mapLink && (
                      <a href={assignment.mapLink} target="_blank" rel="noreferrer" className="text-sm font-medium text-primary hover:underline block mb-1">
                        View on Map
                      </a>
                    )}
                    {assignment.locationNote && (
                      <p className="text-sm text-foreground">{assignment.locationNote}</p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Progress notes from provider */}
        {progressNotes.length > 0 && (
          <Card>
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm">Progress Updates</CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              {progressNotes.map((note, i) => (
                <div key={i} className="flex gap-3">
                  <div className="h-2 w-2 rounded-full mt-1.5 shrink-0 bg-primary" />
                  <div>
                    <p className="text-sm text-foreground">{note.text}</p>
                    <OrgPhotoStrip media={normalizeOrgMedia(note.imagesJson)} token={token} />
                    <p className="text-xs text-muted-foreground mt-1">
                      {formatDistanceToNow(new Date(note.createdAt), { addSuffix: true })}
                    </p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Completion info + proof link */}
        {isCompleted && (assignment.completionDescription || assignment.completionDate || assignment.proofPageUrl) && (
          <Card className="border-green-200 bg-green-50/50">
            <CardContent className="p-4 space-y-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-sm text-green-800">Work Completed</div>
                  {assignment.completionDate && (
                    <p className="text-[11px] font-medium text-green-700 mt-0.5 uppercase tracking-wider">
                      {format(calendarDate(assignment.completionDate), 'MMM d, yyyy')}
                    </p>
                  )}
                  {assignment.completionDescription && (
                    <p className="text-sm text-green-900 mt-2 bg-white/50 p-3 rounded-md">{assignment.completionDescription}</p>
                  )}
                </div>
              </div>
              {assignment.proofPageUrl && (
                <a
                  href={assignment.proofPageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between w-full rounded-lg px-4 py-3 text-sm font-semibold transition-colors bg-white border border-green-200 text-green-700 hover:bg-green-50"
                >
                  <span className="flex items-center gap-2">
                    <ExternalLink className="h-4 w-4 shrink-0" />
                    View Completion Proof
                  </span>
                  <span className="text-xs font-medium opacity-70">Before &amp; after photos →</span>
                </a>
              )}
            </CardContent>
          </Card>
        )}

        {/* Price after the work: a manager confirms it before Hasi approves and invoices the job */}
        {assignment.priceToConfirm && (
          <Card className={assignment.priceToConfirm.confirmedAt ? '' : 'border-amber-200 bg-amber-50/50'}>
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm flex items-center gap-2">
                <Banknote className="h-4 w-4 text-primary" /> Price for this job
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-3 text-sm">
              <dl className="space-y-1.5">
                <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Work</dt><dd className="font-mono">AWG {assignment.priceToConfirm.labour.toFixed(2)}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Materials</dt><dd className="font-mono">AWG {assignment.priceToConfirm.materials.toFixed(2)}</dd></div>
                <div className="flex justify-between gap-4 border-t pt-1.5 font-semibold"><dt>Total</dt><dd className="font-mono">AWG {assignment.priceToConfirm.total.toFixed(2)}</dd></div>
              </dl>
              {assignment.priceToConfirm.confirmedAt ? (
                <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Confirmed{assignment.priceToConfirm.confirmedBy ? ` by ${assignment.priceToConfirm.confirmedBy}` : ''} on {format(new Date(assignment.priceToConfirm.confirmedAt), 'MMM d, yyyy')}
                </p>
              ) : assignment.priceToConfirm.canConfirm ? (
                orgRole === 'manager' ? (
                  <div className="space-y-2">
                    <p className="text-xs text-amber-900">The provider set this price after the work. Hasi approves the job and sends the invoice after you confirm it.</p>
                    <div className="flex flex-wrap gap-2">
                      <Button className="min-h-11" onClick={() => void confirmPrice()} disabled={confirmingPrice}>
                        {confirmingPrice && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                        Confirm price
                      </Button>
                      {assignment.conversationId && (
                        <Button variant="outline" className="min-h-11" onClick={askAboutPrice}>
                          <MessageSquare className="h-4 w-4 mr-1.5" /> Ask about the price
                        </Button>
                      )}
                    </div>
                    {priceError && <p role="alert" className="text-xs text-destructive">{priceError}</p>}
                  </div>
                ) : (
                  <p className="text-xs text-amber-900">A manager from your team confirms this price. Hasi approves the job after that.</p>
                )
              ) : null}
            </CardContent>
          </Card>
        )}

        {/* Photos of the finished work (also while it waits for review) */}
        {completionMedia.length > 0 && (
          <Card>
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm">Photos of the finished work</CardTitle>
            </CardHeader>
            <CardContent className="pt-2">
              <OrgPhotoStrip media={completionMedia} token={token} />
            </CardContent>
          </Card>
        )}

        {/* Material receipts, separate from the photos of the work */}
        {(assignment.receipts?.length ?? 0) > 0 && (
          <Card>
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm flex items-center gap-2">
                <FileText className="h-4 w-4 text-primary" /> Receipts for materials
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {assignment.receipts!.map((receipt) => <OrgReceipt key={receipt.id} receipt={receipt} token={token} />)}
            </CardContent>
          </Card>
        )}

        {/* Attachments */}
        {mediaFiles.length > 0 && (
          <Card>
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm">Attachments</CardTitle>
            </CardHeader>
            <CardContent className="pt-4 flex flex-wrap gap-2">
              {mediaFiles.map((attachment, index) => (
                <OrgAttachmentLink
                  key={`${attachment.url}:${index}`}
                  attachment={attachment}
                  token={token}
                />
              ))}
            </CardContent>
          </Card>
        )}

        {/* Embedded conversation */}
        {assignment.conversationId && (
          <Card>
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-primary" />
                Messages
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {/* Message list */}
              <div className="max-h-[400px] overflow-y-auto px-4 py-4 space-y-4 bg-muted/10">
                {messages.length === 0 ? (
                  <div className="text-center py-8 text-sm text-muted-foreground">
                    No messages yet. Start the conversation below.
                  </div>
                ) : (
                  messages.map(msg => {
                    if (msg.messageType === 'system_event') {
                      return (
                        <div key={msg.id} className="flex justify-center my-4">
                          <div className="inline-flex items-center gap-2 text-[11px] font-medium text-muted-foreground bg-muted rounded-full px-3 py-1 shadow-sm">
                            <span>{msg.body}</span>
                          </div>
                        </div>
                      );
                    }
                    const isOrg = msg.senderType === 'org_user';
                    return (
                      <div key={msg.id} className={`flex flex-col ${isOrg ? 'items-end' : 'items-start'}`}>
                        <div className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-2.5 text-sm shadow-sm ${
                          isOrg
                            ? 'bg-primary text-primary-foreground rounded-br-sm'
                            : 'bg-white border text-foreground rounded-bl-sm'
                        }`}>
                          {msg.body}
                        </div>
                        <div className="flex items-center gap-1.5 mt-1.5 text-[10px] text-muted-foreground font-medium px-1">
                          {!isOrg && (
                            <span className="text-foreground">HASI Ops</span>
                          )}
                          {!isOrg && <span>•</span>}
                          <span>{formatDistanceToNow(new Date(msg.createdAt), { addSuffix: true })}</span>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={msgEndRef} />
              </div>

              {/* Message input */}
              <div className="border-t px-4 py-3 flex gap-2 bg-white rounded-b-lg">
                <Input
                  id="org-message-input"
                  value={messageText}
                  onChange={e => setMessageText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendMessage(); } }}
                  placeholder="Type a message..."
                  className="flex-1 h-10 shadow-sm"
                  disabled={sending}
                />
                <Button
                  size="icon"
                  disabled={sending || !messageText.trim()}
                  onClick={() => void sendMessage()}
                  className="h-10 w-10 shrink-0 shadow-sm"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </OrgLayout>
  );
}
