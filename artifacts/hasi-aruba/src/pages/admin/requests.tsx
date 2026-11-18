import { useState, useCallback, useEffect } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuth } from '@/contexts/auth-context';
import { useToast } from '@/hooks/use-toast';
import {
  Loader2, FileText, ChevronRight, AlertCircle,
  Clock, CheckCircle2, Image as ImageIcon, X, Star,
  Send, Users, MessageSquare, Settings2, FileCheck, Play,
} from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface MediaItem {
  url: string;
  mediaType: string;
  createdAt: string;
}

interface StatusHistoryEntry {
  id: string;
  status: string;
  notes: string | null;
  changedBy: string | null;
  createdAt: string;
}

interface InviteEntry {
  id: string;
  providerId: string;
  providerName: string | null;
  status: string;
  sentAt: string | null;
  expiresAt: string | null;
}

interface MatchSuggestion {
  id: string;
  displayName: string;
  averageRating: number | null;
  completedJobs: number;
  areasServed: string[];
  isFoundingProvider: boolean;
  isPreferred: boolean;
  exactMatch: boolean;
}

interface RequestSummary {
  id: string;
  requestNumber: string;
  status: string;
  fullName: string;
  email: string;
  whatsapp: string;
  categoryId: string;
  categoryName: string | null;
  areaId: string;
  areaName: string | null;
  title: string;
  description: string;
  preferredDate: string | null;
  isFlexibleDate: boolean;
  isUrgent: boolean;
  budgetAwg: number | null;
  hasAccess: boolean;
  inspectionAccepted: boolean;
  preferredLanguage: string | null;
  numAcUnits: number | null;
  acDetails: string | null;
  createdAt: string;
}

interface LineItem {
  type: string;
  description: string;
  qty: number;
  unitPrice: number;
  amountAwg: number;
}

interface ResponseEntry {
  id: string;
  providerId: string;
  providerName: string | null;
  responseType: 'quote' | 'inspection' | 'clarification' | 'decline';
  status: 'submitted' | 'approved' | 'selected' | 'not_selected' | 'withdrawn';
  // Quote fields
  quoteTitle: string | null;
  lineItemsJson: string | null;
  totalClientPrice: number | null;
  whatsIncluded: string | null;
  whatsExcluded: string | null;
  warrantyInfo: string | null;
  earliestAvailability: string | null;
  estimatedDuration: string | null;
  paymentTerms: string | null;
  depositRequired: number | null;
  quoteExpiresAt: string | null;
  providerNotes: string | null;
  // Inspection fields
  inspectionType: string | null;
  inspectionFee: number | null;
  inspectionNotes: string | null;
  // Clarification
  clarificationMessage: string | null;
  // Decline
  declineReason: string | null;
  createdAt: string;
}

interface OpportunityProviderEntry {
  providerId: string;
  providerName: string | null;
  grantedAt: string;
  responseType: 'quote' | 'inspection' | 'clarification' | 'declined' | null;
}

interface RequestDetail extends RequestSummary {
  invites: InviteEntry[];
  responses: ResponseEntry[];
  statusHistory: StatusHistoryEntry[];
  media: MediaItem[];
  comparisonToken: string | null;
  earlyAccessExpiresAt: string | null;
  autoReleasePaused: boolean;
  earlyAccessReleased: boolean;
  opportunityActivity: OpportunityProviderEntry[];
  job?: {
    id: string; status: string; finalPrice: number | null; providerId: string;
    lastCompletionAnswer: { outcome: string | null; issueDescription: string | null; at: string } | null;
  } | null;
}

// ─── Status config ─────────────────────────────────────────────────────────

const STATUS_META: Record<string, { label: string; color: string }> = {
  received:            { label: 'New',                  color: 'bg-blue-100 text-blue-800 border-blue-200' },
  under_review:        { label: 'Under Review',         color: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  needs_clarification: { label: 'Needs Clarification',  color: 'bg-orange-100 text-orange-800 border-orange-200' },
  providers_contacted: { label: 'Providers Contacted',  color: 'bg-purple-100 text-purple-800 border-purple-200' },
  responses_received:  { label: 'Responses In',         color: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
  options_available:   { label: 'Options Sent',         color: 'bg-teal-100 text-teal-800 border-teal-200' },
  provider_selected:   { label: 'Provider Selected',    color: 'bg-green-100 text-green-800 border-green-200' },
  job_in_progress:     { label: 'In Progress',          color: 'bg-cyan-100 text-cyan-800 border-cyan-200' },
  completed:           { label: 'Completed',            color: 'bg-green-100 text-green-800 border-green-200' },
  cancelled:           { label: 'Cancelled',            color: 'bg-red-100 text-red-800 border-red-200' },
};

const ALL_STATUSES = Object.keys(STATUS_META);

const FILTER_TABS = [
  { key: '', label: 'All' },
  { key: 'received', label: 'New' },
  { key: 'under_review', label: 'In Review' },
  { key: 'providers_contacted', label: 'Contacted' },
  { key: 'responses_received', label: 'Responses In' },
  { key: 'options_available', label: 'Options Sent' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

function StatusBadge({ status }: { status: string }) {
  const meta = STATUS_META[status] ?? { label: status, color: 'bg-gray-100 text-gray-700 border-gray-200' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${meta.color}`}>
      {meta.label}
    </span>
  );
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

// ─── Authenticated image/video components ──────────────────────────────────

const _VIDEO_EXTS_REQ = new Set(['mp4', 'mov', 'webm', 'm4v', 'qt']);
function _isVideoPath(p: string): boolean {
  const ext = p.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  return _VIDEO_EXTS_REQ.has(ext);
}

function AuthenticatedImage({
  objectPath,
  token,
  className,
  mediaType,
}: {
  objectPath: string;
  token: string;
  className?: string;
  mediaType?: string;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let revoked = false;
    const encoded = objectPath.replace(/^\/objects\//, '');
    fetch(`/api/storage/objects/${encoded}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => { if (!r.ok) throw new Error('Failed'); return r.blob(); })
      .then(blob => { if (!revoked) setBlobUrl(URL.createObjectURL(blob)); })
      .catch(() => { if (!revoked) setError(true); });
    return () => {
      revoked = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectPath, token]);

  if (error) return (
    <div className="flex items-center justify-center h-64 text-white">
      <AlertCircle className="h-8 w-8 mr-2" /> Failed to load media
    </div>
  );
  if (!blobUrl) return (
    <div className="flex items-center justify-center h-64">
      <Loader2 className="h-8 w-8 animate-spin text-white" />
    </div>
  );
  // Use persisted mediaType first (reliable for UUID paths); fall back to extension check for legacy
  if (mediaType === 'video' || _isVideoPath(objectPath)) {
    return <video src={blobUrl} controls playsInline className={className} />;
  }
  return <img src={blobUrl} alt="Request photo" className={className} />;
}

function AuthenticatedThumbnail({
  objectPath, token, onClick, mediaType,
}: { objectPath: string; token: string; onClick: () => void; mediaType?: string }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  // Use persisted mediaType first; fall back to extension for legacy data
  const isVideo = mediaType === 'video' || _isVideoPath(objectPath);

  useEffect(() => {
    let revoked = false;
    const encoded = objectPath.replace(/^\/objects\//, '');
    fetch(`/api/storage/objects/${encoded}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => { if (!r.ok) throw new Error(); return r.blob(); })
      .then(blob => { if (!revoked) setBlobUrl(URL.createObjectURL(blob)); })
      .catch(() => { if (!revoked) setError(true); });
    return () => {
      revoked = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectPath, token]);

  return (
    <button onClick={onClick}
      className="aspect-square rounded-lg overflow-hidden border bg-muted hover:opacity-90 transition-opacity focus:outline-none focus:ring-2 focus:ring-primary">
      {error ? (
        <div className="w-full h-full flex items-center justify-center">
          <ImageIcon className="h-6 w-6 text-muted-foreground" />
        </div>
      ) : !blobUrl ? (
        <div className="w-full h-full flex items-center justify-center">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      ) : isVideo ? (
        <div className="relative w-full h-full">
          <video src={blobUrl} className="w-full h-full object-cover" muted playsInline />
          <div className="absolute inset-0 flex items-center justify-center bg-black/20">
            <div className="bg-black/60 rounded-full p-1.5">
              <Play className="h-4 w-4 text-white fill-white" />
            </div>
          </div>
        </div>
      ) : (
        <img src={blobUrl} alt="Request photo" className="w-full h-full object-cover" />
      )}
    </button>
  );
}

// ─── Status Timeline ────────────────────────────────────────────────────────

function StatusTimeline({ history }: { history: StatusHistoryEntry[] }) {
  if (!history || history.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3 flex items-center gap-1.5">
        <Clock className="h-3.5 w-3.5" /> Status History
      </p>
      <ol className="relative border-l border-border ml-2 space-y-3">
        {[...history].reverse().map((h, i) => {
          const meta = STATUS_META[h.status] ?? { label: h.status };
          return (
            <li key={h.id} className="pl-4">
              <div className={`absolute -left-1.5 mt-1 h-3 w-3 rounded-full border-2 border-background ${i === 0 ? 'bg-primary' : 'bg-muted-foreground/40'}`} />
              <div className="flex items-start gap-2 flex-wrap">
                <span className="text-xs font-medium">{meta.label}</span>
                <span className="text-xs text-muted-foreground">{new Date(h.createdAt).toLocaleString()}</span>
              </div>
              {h.notes && (
                <p className="text-xs text-muted-foreground mt-0.5 italic">"{h.notes}"</p>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ─── Suggestion row ──────────────────────────────────────────────────────────

// ─── Opportunity Activity Panel ───────────────────────────────────────────────

function OpportunityActivityPanel({
  detail, token, onAction,
}: {
  detail: RequestDetail;
  token: string;
  onAction: () => void;
}) {
  const [acting, setActing] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  // Refresh countdown every 30s
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  if (!detail.earlyAccessExpiresAt && (!detail.opportunityActivity || detail.opportunityActivity.length === 0)) return null;

  const expiresAt = detail.earlyAccessExpiresAt ? new Date(detail.earlyAccessExpiresAt) : null;
  const msLeft = expiresAt ? expiresAt.getTime() - now : -1;
  const minutesLeft = Math.max(0, Math.ceil(msLeft / 60000));
  const windowActive = !detail.earlyAccessReleased && msLeft > 0;
  const windowExpired = !detail.earlyAccessReleased && msLeft <= 0;

  const callAdmin = async (endpoint: string, key: string) => {
    setActing(key);
    await fetch(`/api/admin/requests/${detail.id}/${endpoint}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    setActing(null);
    onAction();
  };

  const RESPONSE_LABELS: Record<string, { label: string; color: string }> = {
    quote: { label: 'Quoted', color: 'text-green-700 bg-green-50 border-green-200' },
    inspection: { label: 'Inspection req.', color: 'text-blue-700 bg-blue-50 border-blue-200' },
    clarification: { label: 'Needs info', color: 'text-yellow-700 bg-yellow-50 border-yellow-200' },
    decline: { label: 'Declined', color: 'text-red-600 bg-red-50 border-red-200' },
    declined: { label: 'Declined', color: 'text-red-600 bg-red-50 border-red-200' },
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
          <Star className="h-3.5 w-3.5 text-amber-500" /> Preferred Provider Early Access
        </p>
        <div className="flex items-center gap-2">
          {detail.earlyAccessReleased ? (
            <span className="text-xs text-muted-foreground">Released to all providers</span>
          ) : windowActive ? (
            <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">
              {detail.autoReleasePaused ? '⏸ Paused' : `${minutesLeft}m remaining`}
            </span>
          ) : windowExpired ? (
            <span className="text-xs text-muted-foreground">Window expired</span>
          ) : null}
        </div>
      </div>

      {/* Preferred providers list */}
      {detail.opportunityActivity && detail.opportunityActivity.length > 0 ? (
        <div className="space-y-1.5">
          {detail.opportunityActivity.map(p => {
            const resp = p.responseType ? RESPONSE_LABELS[p.responseType] : null;
            return (
              <div key={p.providerId} className="flex items-center justify-between gap-3 text-sm px-3 py-2 rounded-md bg-amber-50/50 border border-amber-100">
                <span className="font-medium truncate">{p.providerName ?? 'Unknown'}</span>
                {resp ? (
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${resp.color}`}>{resp.label}</span>
                ) : (
                  <span className="text-[11px] text-muted-foreground italic">Awaiting</span>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No preferred providers matched this request.</p>
      )}

      {/* Admin controls */}
      {!detail.earlyAccessReleased && (
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            onClick={() => callAdmin('release', 'release')}
            disabled={!!acting}
            className="text-xs font-medium px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 flex items-center gap-1"
          >
            {acting === 'release' && <Loader2 className="h-3 w-3 animate-spin" />}
            Release Now
          </button>
          {detail.autoReleasePaused ? (
            <button
              onClick={() => callAdmin('unpause-release', 'unpause')}
              disabled={!!acting}
              className="text-xs font-medium px-3 py-1.5 rounded-md border hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1"
            >
              {acting === 'unpause' && <Loader2 className="h-3 w-3 animate-spin" />}
              Resume Auto-release
            </button>
          ) : (
            <button
              onClick={() => callAdmin('pause-release', 'pause')}
              disabled={!!acting}
              className="text-xs font-medium px-3 py-1.5 rounded-md border hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1"
            >
              {acting === 'pause' && <Loader2 className="h-3 w-3 animate-spin" />}
              Pause Auto-release
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SuggestionRow({
  s,
  invited,
  checked,
  toggle,
}: {
  s: MatchSuggestion;
  invited: boolean;
  checked: boolean;
  toggle: (id: string) => void;
}) {
  return (
    <label
      className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${
        invited
          ? 'opacity-50 cursor-not-allowed bg-muted/40'
          : checked
          ? 'border-primary bg-primary/5'
          : 'hover:border-primary/40'
      }`}
    >
      <input
        type="checkbox"
        className="mt-0.5"
        checked={checked}
        disabled={invited}
        onChange={() => !invited && toggle(s.id)}
      />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-medium text-sm">{s.displayName}</span>
          {s.isFoundingProvider && (
            <span className="text-[10px] bg-amber-100 text-amber-700 border border-amber-200 px-1.5 py-0.5 rounded-full font-medium">
              Founding
            </span>
          )}
          {invited && (
            <span className="text-[10px] bg-green-100 text-green-700 border border-green-200 px-1.5 py-0.5 rounded-full font-medium">
              Already invited
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground">
          {s.averageRating !== null && (
            <span className="flex items-center gap-0.5">
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
              {s.averageRating}
            </span>
          )}
          <span>{s.completedJobs} jobs done</span>
        </div>
        {s.areasServed.length > 0 && (
          <p className="text-xs text-muted-foreground mt-0.5 truncate">
            {s.areasServed.join(', ')}
          </p>
        )}
      </div>
    </label>
  );
}

// ─── Provider Matching Panel ─────────────────────────────────────────────────

function ProviderMatchingPanel({
  requestId,
  token,
  onInvitesSent,
  existingInvites,
}: {
  requestId: string;
  token: string;
  onInvitesSent: () => void;
  existingInvites: InviteEntry[];
}) {
  const { toast } = useToast();
  const [suggestions, setSuggestions] = useState<MatchSuggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/admin/requests/${requestId}/match-suggestions`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => r.ok ? r.json() : [])
      .then(setSuggestions)
      .catch(() => setSuggestions([]))
      .finally(() => setLoading(false));
  }, [requestId, token]);

  const alreadyInvited = new Set(existingInvites.map(i => i.providerId));

  const toggle = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const sendInvites = async () => {
    if (selected.size === 0) return;
    setSending(true);
    try {
      const res = await fetch(`/api/admin/requests/${requestId}/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ providerIds: [...selected] }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      const results: Array<{ providerId: string; status: string; emailSent?: boolean; emailError?: string }> = data.results ?? [];
      const sent = results.filter(r => r.status === 'invited' && r.emailSent).length;
      const emailFailed = results.filter(r => r.status === 'invited' && !r.emailSent);
      if (emailFailed.length > 0) {
        toast({
          title: `Invites created — ${emailFailed.length} email${emailFailed.length > 1 ? 's' : ''} failed to deliver`,
          description: 'Use "Resend Email" in the invited providers list to retry.',
          variant: 'destructive',
        });
      } else {
        toast({ title: `Invites sent to ${sent} provider${sent !== 1 ? 's' : ''}` });
      }
      setSelected(new Set());
      onInvitesSent();
    } catch {
      toast({ title: 'Failed to send invites', variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
        <Users className="h-3.5 w-3.5" /> Suggested Providers
      </p>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
          <Loader2 className="h-4 w-4 animate-spin" /> Finding matches…
        </div>
      ) : suggestions.length === 0 ? (
        <p className="text-sm text-muted-foreground py-2">
          No active providers found for this service category yet.
        </p>
      ) : (
        <div className="space-y-4">
          {/* Exact matches: category + area */}
          {suggestions.filter(s => s.exactMatch).length > 0 && (
            <div className="space-y-2">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Exact match — category &amp; area</p>
              {suggestions.filter(s => s.exactMatch).map(s => <SuggestionRow key={s.id} s={s} invited={alreadyInvited.has(s.id)} checked={selected.has(s.id)} toggle={toggle} />)}
            </div>
          )}
          {/* Category-only matches */}
          {suggestions.filter(s => !s.exactMatch).length > 0 && (
            <div className="space-y-2">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                {suggestions.filter(s => s.exactMatch).length === 0
                  ? 'Covers this category — different area'
                  : 'Also covers this category — different area'}
              </p>
              {suggestions.filter(s => !s.exactMatch).map(s => <SuggestionRow key={s.id} s={s} invited={alreadyInvited.has(s.id)} checked={selected.has(s.id)} toggle={toggle} />)}
            </div>
          )}
        </div>
      )}

      {selected.size > 0 && (
        <Button onClick={sendInvites} disabled={sending} className="w-full gap-2">
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {sending ? 'Sending…' : `Send Invite${selected.size > 1 ? 's' : ''} to ${selected.size} Provider${selected.size > 1 ? 's' : ''}`}
        </Button>
      )}
    </div>
  );
}

// ─── Invited providers list ──────────────────────────────────────────────────

function InvitedProviders({
  invites,
  requestId,
  token,
  onResent,
}: {
  invites: InviteEntry[];
  requestId: string;
  token: string;
  onResent: () => void;
}) {
  const { toast } = useToast();
  const [resending, setResending] = useState<string | null>(null);

  if (!invites || invites.length === 0) return null;

  const resendEmail = async (inviteId: string, providerName: string | null) => {
    setResending(inviteId);
    try {
      const res = await fetch(`/api/admin/requests/${requestId}/invites/${inviteId}/resend`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? 'Failed');
      }
      toast({ title: `Invite email resent to ${providerName ?? 'provider'}` });
      onResent();
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : 'Failed to resend', variant: 'destructive' });
    } finally {
      setResending(null);
    }
  };

  return (
    <div>
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 flex items-center gap-1.5">
        <CheckCircle2 className="h-3.5 w-3.5" /> Invited Providers
      </p>
      <div className="space-y-1.5">
        {invites.map(inv => (
          <div key={inv.id} className="flex items-center justify-between gap-2 text-sm p-2 rounded-md bg-muted/40 border">
            <span className="font-medium truncate">{inv.providerName ?? inv.providerId}</span>
            <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
              <span className={`text-xs px-1.5 py-0.5 rounded-full border font-medium ${
                inv.status === 'pending' ? 'bg-yellow-50 text-yellow-700 border-yellow-200' :
                inv.status === 'responded' ? 'bg-green-50 text-green-700 border-green-200' :
                inv.status === 'expired' ? 'bg-red-50 text-red-700 border-red-200' :
                'bg-gray-100 text-gray-600 border-gray-200'
              }`}>{inv.status}</span>
              {inv.sentAt && <span className="text-xs text-muted-foreground">{timeAgo(inv.sentAt)}</span>}
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-xs px-2 gap-1"
                disabled={resending === inv.id}
                onClick={() => resendEmail(inv.id, inv.providerName)}
              >
                {resending === inv.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                Resend
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Provider Responses Panel ────────────────────────────────────────────────

const RESPONSE_TYPE_META: Record<string, { label: string; color: string }> = {
  quote:         { label: 'Quote',               color: 'bg-green-100 text-green-800 border-green-200' },
  inspection:    { label: 'Inspection Required', color: 'bg-amber-100 text-amber-800 border-amber-200' },
  clarification: { label: 'Needs Clarification', color: 'bg-orange-100 text-orange-800 border-orange-200' },
  decline:       { label: 'Declined',            color: 'bg-red-100 text-red-800 border-red-200' },
};

function ResponsesPanel({
  request,
  token,
  onPublished,
}: {
  request: RequestDetail;
  token: string;
  onPublished: () => void;
}) {
  const { toast } = useToast();
  const responses = request.responses ?? [];
  const [included, setIncluded] = useState<Set<string>>(() => {
    // Pre-check already-approved responses
    return new Set(responses.filter(r => r.status === 'approved' || r.status === 'selected').map(r => r.id));
  });
  const [publishing, setPublishing] = useState(false);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (responses.length === 0) {
    const pendingInvites = (request.invites ?? []).filter(i => i.status === 'pending').length;
    return (
      <div className="text-sm text-muted-foreground py-3">
        <MessageSquare className="h-8 w-8 mx-auto mb-2 opacity-40" />
        <p className="text-center">Waiting for provider responses.</p>
        {pendingInvites > 0 && (
          <p className="text-center text-xs mt-1">{pendingInvites} invite{pendingInvites !== 1 ? 's' : ''} pending.</p>
        )}
      </div>
    );
  }

  const quoteIds = responses.filter(r => r.responseType === 'quote').map(r => r.id);
  const checkedQuoteCount = quoteIds.filter(id => included.has(id)).length;

  // After provider selection, publishing is locked — show read-only view
  const POST_SELECTION_STATUSES = ['provider_selected', 'inspection_scheduled', 'work_in_progress', 'completion_pending', 'completed', 'issue_reported', 'cancelled'];
  const isLocked = POST_SELECTION_STATUSES.includes(request.status);

  // Provider quotes are published automatically on submission; reflect that
  // instead of asking the admin to send what the customer already has.
  const autoPublishedUrl =
    request.comparisonToken &&
    ['options_available', 'looking_for_more_providers'].includes(request.status) &&
    responses.some(r => r.status === 'approved')
      ? `${window.location.origin}/comparison/${request.comparisonToken}`
      : null;
  const shownUrl = publishedUrl ?? autoPublishedUrl;

  const toggle = (id: string) => {
    setIncluded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const publish = async () => {
    if (checkedQuoteCount === 0) return;
    setPublishing(true);
    try {
      const res = await fetch(`/api/admin/requests/${request.id}/comparison`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ responseIds: [...included] }),
      });
      if (!res.ok) throw new Error('Failed to publish');
      const data = await res.json();
      setPublishedUrl(data.comparisonUrl);
      toast({ title: 'Comparison page sent to customer' });
      onPublished();
    } catch {
      toast({ title: 'Failed to publish', variant: 'destructive' });
    } finally {
      setPublishing(false);
    }
  };

  const copyUrl = () => {
    if (!shownUrl) return;
    navigator.clipboard.writeText(shownUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
        <MessageSquare className="h-3.5 w-3.5" /> Provider Responses ({responses.length})
      </p>

      <div className="space-y-3">
        {responses.map(resp => {
          const meta = RESPONSE_TYPE_META[resp.responseType] ?? { label: resp.responseType, color: 'bg-gray-100 text-gray-700 border-gray-200' };
          const isQuote = resp.responseType === 'quote';
          const canInclude = isQuote;
          const isIncluded = included.has(resp.id);

          let lineItems: Array<{ type: string; description: string; qty: number; unitPrice: number; amountAwg: number }> = [];
          if (resp.lineItemsJson) {
            try { lineItems = JSON.parse(resp.lineItemsJson); } catch { /* ignore */ }
          }

          return (
            <div key={resp.id} className={`border rounded-lg overflow-hidden ${isIncluded && isQuote ? 'border-primary/40 bg-primary/5' : ''}`}>
              {/* Response header */}
              <div className="flex items-center gap-2 px-3 py-2 border-b bg-muted/30 flex-wrap">
                {canInclude && (
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={isIncluded}
                    onChange={() => toggle(resp.id)}
                    title="Include in customer comparison"
                  />
                )}
                <span className="font-medium text-sm flex-1 min-w-0 truncate">
                  {resp.providerName ?? resp.providerId}
                </span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium ${meta.color}`}>
                  {meta.label}
                </span>
                {resp.status === 'approved' && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full border font-medium bg-teal-100 text-teal-800 border-teal-200">
                    Included
                  </span>
                )}
                {resp.status === 'selected' && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full border font-medium bg-green-100 text-green-800 border-green-200">
                    Selected ✓
                  </span>
                )}
              </div>

              {/* Response body */}
              <div className="px-3 py-2.5 space-y-2 text-sm">
                {/* Quote details */}
                {isQuote && (
                  <>
                    {resp.quoteTitle && (
                      <p className="font-semibold">{resp.quoteTitle}</p>
                    )}
                    {resp.totalClientPrice != null && (
                      <p className="font-display text-xl font-bold">AWG {resp.totalClientPrice.toFixed(2)}</p>
                    )}
                    {lineItems.length > 0 && (
                      <div className="text-xs space-y-0.5">
                        {lineItems.map((li, i) => (
                          <div key={i} className="flex justify-between gap-2">
                            <span className={`text-muted-foreground ${li.type === 'discount' ? 'text-green-700' : ''}`}>
                              {li.description}{li.qty !== 1 && ` ×${li.qty}`}
                            </span>
                            <span className={`font-mono ${li.type === 'discount' ? 'text-green-700' : ''}`}>
                              {li.amountAwg < 0 ? '−' : ''}AWG {Math.abs(li.amountAwg).toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {resp.earliestAvailability && (
                      <p className="text-xs text-muted-foreground">Available: {resp.earliestAvailability}</p>
                    )}
                    {resp.whatsIncluded && (
                      <p className="text-xs text-muted-foreground">Includes: {resp.whatsIncluded}</p>
                    )}
                    {resp.providerNotes && (
                      <p className="text-xs text-muted-foreground italic">"{resp.providerNotes}"</p>
                    )}
                  </>
                )}

                {/* Inspection details */}
                {resp.responseType === 'inspection' && (
                  <>
                    {resp.inspectionType && (
                      <p><span className="text-muted-foreground">Type:</span> {resp.inspectionType}</p>
                    )}
                    {resp.inspectionFee != null && (
                      <p><span className="text-muted-foreground">Fee:</span> AWG {resp.inspectionFee.toFixed(2)}</p>
                    )}
                    {resp.inspectionNotes && (
                      <p className="text-xs text-muted-foreground">{resp.inspectionNotes}</p>
                    )}
                  </>
                )}

                {/* Clarification details */}
                {resp.responseType === 'clarification' && resp.clarificationMessage && (
                  <p className="text-muted-foreground italic">"{resp.clarificationMessage}"</p>
                )}

                {/* Decline details */}
                {resp.responseType === 'decline' && resp.declineReason && (
                  <p className="text-xs text-muted-foreground">Reason: {resp.declineReason}</p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Locked state: provider already selected */}
      {isLocked && (
        <div className="text-xs text-muted-foreground p-2 bg-muted/40 rounded border flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-secondary shrink-0" />
          Provider selected — comparison is locked.
        </div>
      )}

      {/* Send to customer */}
      {!shownUrl && !isLocked && (
        <div className="space-y-1.5">
          {checkedQuoteCount === 0 && (
            <p className="text-xs text-muted-foreground">Check at least one quote to send to the customer.</p>
          )}
          <Button
            onClick={publish}
            disabled={publishing || checkedQuoteCount === 0}
            className="w-full gap-2"
            size="sm"
          >
            {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {publishing ? 'Sending…' : `Send ${checkedQuoteCount} Quote${checkedQuoteCount !== 1 ? 's' : ''} to Customer`}
          </Button>
        </div>
      )}

      {/* Published URL */}
      {shownUrl && !isLocked && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-secondary flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {publishedUrl ? 'Sent to customer!' : 'Sent to customer automatically'}
          </p>
          <div className="flex gap-1.5">
            <input
              readOnly
              value={shownUrl}
              className="flex-1 text-xs px-2 py-1.5 border rounded bg-muted truncate font-mono"
            />
            <Button size="sm" variant="outline" onClick={copyUrl} className="text-xs shrink-0">
              {copied ? 'Copied!' : 'Copy'}
            </Button>
          </div>
          <Button
            onClick={publish}
            disabled={publishing || checkedQuoteCount === 0}
            variant="outline"
            className="w-full gap-1.5 text-xs"
            size="sm"
          >
            {publishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Resend with updated selection
          </Button>
        </div>
      )}
    </div>
  );
}

// ─── Notes & Status Update ───────────────────────────────────────────────────

function NotesAndStatus({
  request,
  token,
  onUpdated,
}: {
  request: RequestDetail;
  token: string;
  onUpdated: () => void;
}) {
  const { toast } = useToast();
  const [notes, setNotes] = useState('');
  const [newStatus, setNewStatus] = useState(request.status);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!notes.trim() && newStatus === request.status) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/requests/${request.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status: newStatus, notes: notes.trim() || undefined }),
      });
      if (!res.ok) throw new Error();
      toast({ title: 'Request updated' });
      setNotes('');
      onUpdated();
    } catch {
      toast({ title: 'Failed to save', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
        <Settings2 className="h-3.5 w-3.5" /> Manage Request
      </p>
      <div className="space-y-2">
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Status</label>
          <Select value={newStatus} onValueChange={setNewStatus}>
            <SelectTrigger className="h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ALL_STATUSES.map(s => (
                <SelectItem key={s} value={s}>{STATUS_META[s]?.label ?? s}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <label className="text-xs text-muted-foreground mb-1 block">Internal note (optional)</label>
          <Textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Add a note about this status change…"
            className="resize-none text-sm min-h-[80px]"
          />
        </div>
        <Button onClick={save} disabled={saving || (!notes.trim() && newStatus === request.status)} size="sm" className="gap-1.5">
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageSquare className="h-3.5 w-3.5" />}
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}

// ─── Resolve a reported issue (autonomy round, A8) ──────────────────────────
// Two outcomes, neither changes an amount, a fee or an invoice. Completing with the fee or cancelling stay
// the existing manual paths.

function ResolveIssuePanel({ request, token, onResolved }: { request: RequestDetail; token: string; onResolved: () => void }) {
  const { toast } = useToast();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<null | 'back_to_provider' | 'confirm_again'>(null);
  const issue = request.job?.lastCompletionAnswer?.outcome === 'issue' ? request.job.lastCompletionAnswer.issueDescription : null;

  const resolve = async (action: 'back_to_provider' | 'confirm_again') => {
    if (!request.job) return;
    setBusy(action);
    try {
      const res = await fetch(`/api/admin/jobs/${request.job.id}/resolve-issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, note: note.trim() || undefined }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'Failed');
      toast({ title: action === 'back_to_provider' ? 'Sent back to the provider' : 'Customer asked to confirm again' });
      setNote('');
      onResolved();
    } catch (e) {
      toast({ title: 'Could not resolve the issue', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-orange-200 bg-orange-50 p-3">
      <p className="text-xs font-semibold text-orange-900 uppercase tracking-wide flex items-center gap-1.5">
        <AlertCircle className="h-3.5 w-3.5" /> Customer reported an issue
      </p>
      {issue && <p className="text-sm text-orange-950 whitespace-pre-line break-words">"{issue}"</p>}
      <p className="text-xs text-orange-900/80">
        The provider was asked to answer in the job chat. Choose how to go on; no amount or Hasi fee changes.
      </p>
      <div>
        <label htmlFor="resolve-note" className="text-xs text-muted-foreground mb-1 block">Note for the record (optional)</label>
        <Textarea id="resolve-note" value={note} onChange={e => setNote(e.target.value)} placeholder="What was agreed…" className="resize-none text-sm min-h-[64px] bg-white" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="gap-1.5 bg-white min-h-11 sm:min-h-9" disabled={busy !== null} onClick={() => resolve('back_to_provider')}>
          {busy === 'back_to_provider' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          Send back to the provider
        </Button>
        <Button size="sm" className="gap-1.5 min-h-11 sm:min-h-9" disabled={busy !== null} onClick={() => resolve('confirm_again')}>
          {busy === 'confirm_again' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          Ask the customer to confirm again
        </Button>
      </div>
    </div>
  );
}

// ─── Detail section label ───────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-muted-foreground mb-0.5">{children}</p>;
}

function FieldRow({ label, value }: { label: string; value?: string | number | null | boolean }) {
  if (value === null || value === undefined || value === '') return null;
  const display = typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);
  return (
    <div>
      <SectionLabel>{label}</SectionLabel>
      <p className="text-sm font-medium">{display}</p>
    </div>
  );
}

// ─── Full detail panel ───────────────────────────────────────────────────────

function RequestDetailPanel({
  detail,
  token,
  onClose,
  onRefresh,
}: {
  detail: RequestDetail | null;
  token: string;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; mediaType: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [liveDetail, setLiveDetail] = useState<RequestDetail | null>(detail);

  useEffect(() => { setLiveDetail(detail); }, [detail]);

  const refresh = useCallback(async () => {
    if (!liveDetail) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/requests/${liveDetail.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const fresh = await res.json();
        setLiveDetail(fresh);
        onRefresh();
      }
    } finally {
      setLoading(false);
    }
  }, [liveDetail, token, onRefresh]);

  const d = liveDetail;

  const showMatchPanel = d && (d.status === 'received' || d.status === 'under_review');

  return (
    <>
      <Sheet open={!!detail} onOpenChange={open => !open && onClose()}>
        <SheetContent className="w-full sm:max-w-2xl overflow-y-auto flex flex-col gap-0 p-0">
          {/* Header */}
          <SheetHeader className="px-6 pt-6 pb-4 border-b">
            <SheetTitle className="flex items-center gap-2 flex-wrap">
              {d && <span className="font-mono text-sm text-muted-foreground font-normal">{d.requestNumber}</span>}
              {d && <StatusBadge status={d.status} />}
              {d?.isUrgent && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-100 text-red-700 border border-red-200">
                  <AlertCircle className="h-3 w-3" /> Urgent
                </span>
              )}
              <span className="font-semibold text-base ml-0.5">{d?.title}</span>
            </SheetTitle>
          </SheetHeader>

          {!d ? (
            <div className="flex items-center justify-center flex-1 py-16">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {loading && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" /> Refreshing…
                </div>
              )}

              {/* ── Customer info ─────────────────────────────────────────── */}
              <section className="space-y-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Customer</p>
                <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                  <FieldRow label="Name" value={d.fullName} />
                  <FieldRow label="Email" value={d.email} />
                  <FieldRow label="WhatsApp" value={d.whatsapp} />
                  <FieldRow label="Language" value={d.preferredLanguage ?? undefined} />
                  <div className="col-span-2">
                    <SectionLabel>Submitted</SectionLabel>
                    <p className="text-sm">{new Date(d.createdAt).toLocaleString()} <span className="text-muted-foreground text-xs">({timeAgo(d.createdAt)})</span></p>
                  </div>
                </div>
              </section>

              <div className="border-t" />

              {/* ── Request info ──────────────────────────────────────────── */}
              <section className="space-y-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Request Details</p>
                <div className="grid grid-cols-2 gap-x-6 gap-y-3">
                  <FieldRow label="Category" value={d.categoryName ?? d.categoryId} />
                  <FieldRow label="Area" value={d.areaName ?? d.areaId} />
                  <FieldRow label="Budget" value={d.budgetAwg ? `AWG ${d.budgetAwg}` : 'Not specified'} />
                  <FieldRow label="Preferred Date" value={d.preferredDate ? `${d.preferredDate}${d.isFlexibleDate ? ' (flexible)' : ''}` : 'Flexible'} />
                  <FieldRow label="Inspection Accepted" value={d.inspectionAccepted} />
                  <FieldRow label="Has Site Access" value={d.hasAccess} />
                  {d.numAcUnits != null && (
                    <FieldRow label="AC Units" value={String(d.numAcUnits)} />
                  )}
                  {d.acDetails && (
                    <FieldRow label="AC Brand/Model" value={d.acDetails} />
                  )}
                </div>
                <div>
                  <SectionLabel>Description</SectionLabel>
                  <p className="text-sm whitespace-pre-wrap leading-relaxed">{d.description}</p>
                </div>
              </section>

              {/* ── Photos ───────────────────────────────────────────────── */}
              {d.media && d.media.length > 0 && (
                <>
                  <div className="border-t" />
                  <section>
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
                      Photos ({d.media.length})
                    </p>
                    <div className="grid grid-cols-4 gap-2">
                      {d.media.map(item => (
                        <AuthenticatedThumbnail
                          key={item.url}
                          objectPath={item.url}
                          token={token}
                          mediaType={item.mediaType}
                          onClick={() => setLightboxUrl({ url: item.url, mediaType: item.mediaType })}
                        />
                      ))}
                    </div>
                  </section>
                </>
              )}

              {/* ── Opportunity Activity ──────────────────────────────────── */}
              {(d.earlyAccessExpiresAt || (d.opportunityActivity && d.opportunityActivity.length > 0)) && (
                <>
                  <div className="border-t" />
                  <section>
                    <OpportunityActivityPanel
                      detail={d}
                      token={token}
                      onAction={refresh}
                    />
                  </section>
                </>
              )}

              {/* ── Provider Matching ─────────────────────────────────────── */}
              {showMatchPanel && (
                <>
                  <div className="border-t" />
                  <section>
                    <ProviderMatchingPanel
                      requestId={d.id}
                      token={token}
                      onInvitesSent={refresh}
                      existingInvites={d.invites ?? []}
                    />
                  </section>
                </>
              )}

              {/* ── Invited Providers ─────────────────────────────────────── */}
              {d.invites && d.invites.length > 0 && (
                <>
                  <div className="border-t" />
                  <section>
                    <InvitedProviders
                      invites={d.invites}
                      requestId={d.id}
                      token={token}
                      onResent={refresh}
                    />
                  </section>
                </>
              )}

              {/* ── Provider Responses ────────────────────────────────────── */}
              {d.responses && d.responses.length > 0 && (
                <>
                  <div className="border-t" />
                  <section>
                    <ResponsesPanel request={d} token={token} onPublished={refresh} />
                  </section>
                </>
              )}

              {/* Responses section header when providers contacted but no responses yet */}
              {(!d.responses || d.responses.length === 0) &&
                ['providers_contacted', 'responses_received', 'options_available', 'provider_selected'].includes(d.status) && (
                <>
                  <div className="border-t" />
                  <section>
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2 flex items-center gap-1.5">
                      <FileCheck className="h-3.5 w-3.5" /> Provider Responses
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Waiting for provider responses. {(d.invites ?? []).filter(i => i.status === 'pending').length} invite(s) pending.
                    </p>
                  </section>
                </>
              )}

              <div className="border-t" />

              {/* ── Reported issue (job in dispute): resolve without changing any amount ── */}
              {d.job?.status === 'dispute' && (
                <>
                  <section>
                    <ResolveIssuePanel request={d} token={token} onResolved={refresh} />
                  </section>
                  <div className="border-t" />
                </>
              )}

              {/* ── Notes & Status Update ─────────────────────────────────── */}
              <section>
                <NotesAndStatus request={d} token={token} onUpdated={refresh} />
              </section>

              <div className="border-t" />

              {/* ── Status Timeline ───────────────────────────────────────── */}
              {d.statusHistory && d.statusHistory.length > 0 && (
                <section>
                  <StatusTimeline history={d.statusHistory} />
                </section>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Lightbox */}
      {lightboxUrl && (
        <Dialog open onOpenChange={() => setLightboxUrl(null)}>
          <DialogContent className="max-w-3xl p-0 overflow-hidden bg-black/95 border-0">
            <button
              onClick={() => setLightboxUrl(null)}
              className="absolute top-3 right-3 z-10 bg-white/10 hover:bg-white/20 rounded-full p-1.5 text-white transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
            <AuthenticatedImage
              objectPath={lightboxUrl.url}
              token={token}
              mediaType={lightboxUrl.mediaType}
              className="max-h-[85vh] w-full object-contain"
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────

export default function AdminRequestsPage() {
  const { token } = useAuth();
  // Initialise filter from the URL ?status= query param (used by dashboard metric links)
  const [filter, setFilter] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const s = params.get('status') ?? '';
    return ALL_STATUSES.includes(s) ? s : '';
  });
  const [requests, setRequests] = useState<RequestSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState<RequestDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const PAGE_SIZE = 25;

  const fetchRequests = useCallback(async (pg: number = 1, statusFilter: string = filter) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(pg), limit: String(PAGE_SIZE) });
      if (statusFilter) qs.set('status', statusFilter);
      const res = await fetch(`/api/admin/requests?${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        const list: RequestSummary[] = data.requests ?? [];
        setRequests(prev => pg === 1 ? list : [...prev, ...list]);
        setTotal(data.total ?? 0);
        setHasMore(list.length === PAGE_SIZE);
        setPage(pg);
      }
    } finally {
      setLoading(false);
    }
  }, [filter, token]);

  useEffect(() => {
    setPage(1);
    fetchRequests(1, filter);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const openDetail = async (r: RequestSummary) => {
    setSelected(r as RequestDetail);
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/admin/requests/${r.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) setSelected(await res.json());
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshList = useCallback(() => {
    fetchRequests(1, filter);
  }, [fetchRequests, filter]);

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <div>
            <h1 className="font-display text-3xl font-bold">Requests</h1>
            <p className="text-muted-foreground text-sm mt-0.5">{total} total</p>
          </div>
        </div>

        {/* Filter tabs */}
        <div className="flex gap-0 border-b overflow-x-auto scrollbar-none">
          {FILTER_TABS.map(tab => (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
                filter === tab.key
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* List */}
        {loading && requests.length === 0 ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : requests.length === 0 ? (
          <div className="text-center py-16">
            <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No requests found</p>
            <p className="text-sm text-muted-foreground mt-1">
              {filter ? 'Try a different status filter.' : 'Customer requests will appear here.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {requests.map(r => (
              <button key={r.id} onClick={() => openDetail(r)} className="w-full text-left group">
                <Card className="hover:shadow-md transition-all hover:border-primary/30 cursor-pointer">
                  <CardContent className="py-3.5 px-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                          <span className="text-xs font-mono text-muted-foreground">{r.requestNumber}</span>
                          {r.isUrgent && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-100 text-red-700 border border-red-200">
                              <AlertCircle className="h-3 w-3" /> Urgent
                            </span>
                          )}
                          <StatusBadge status={r.status} />
                        </div>
                        <p className="font-medium text-sm truncate">{r.title}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {r.fullName}
                          {(r.categoryName || r.areaName) && (
                            <span className="text-muted-foreground/70">
                              {' · '}
                              {[r.categoryName, r.areaName].filter(Boolean).join(' · ')}
                            </span>
                          )}
                          {' · '}{timeAgo(r.createdAt)}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 group-hover:text-primary transition-colors" />
                    </div>
                  </CardContent>
                </Card>
              </button>
            ))}

            {/* Load more */}
            {hasMore && (
              <div className="pt-2">
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={loading}
                  onClick={() => fetchRequests(page + 1)}
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  Load more
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Detail drawer */}
      <RequestDetailPanel
        detail={detailLoading ? (selected ? { ...selected, statusHistory: [], invites: [], responses: [], media: [] } as RequestDetail : null) : selected}
        token={token ?? ''}
        onClose={() => setSelected(null)}
        onRefresh={refreshList}
      />
    </AdminLayout>
  );
}
