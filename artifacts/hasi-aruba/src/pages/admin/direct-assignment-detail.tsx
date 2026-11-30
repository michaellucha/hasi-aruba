import { useLocation, useParams } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { AuthImage } from '@/components/auth-image';
import { MediaItem } from '@/components/media-item';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import {
  ArrowLeft, Building2, CalendarDays, User, AlertCircle, Clock,
  CheckCircle2, AlertTriangle, XCircle, ImageIcon, FileText, Star,
  X, UserPlus, Download, Pencil, Lock, ImagePlus, Loader2, Plus, Trash2,
  MessageCircle, Home, ExternalLink, ShieldOff, Video, Undo2, Flag,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/auth-context';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useAssignmentConversation } from '@/lib/chat-hooks';
import { ChatHeader, ChatView } from '@/components/chat';
import type { Conversation } from '@/components/chat/types';
import { MERGED_CATEGORIES } from '@/lib/service-categories';

interface Invite {
  id: string; providerId: string; status: string; invitedAt: string; respondedAt: string | null;
  provider: { id: string; displayName: string; logoUrl: string | null } | null;
}
interface AuditEntry { id: string; actor: string; actorRole: string; action: string; description: string; createdAt: string; }
interface PriceChangeRequest {
  id: string;
  status: string; // pending | approved | rejected | clarification_requested
  currentLabourPrice: number;
  additionalAmount: number;
  proposedTotal: number;
  reason: string;
  extraWorkDescription: string;
  adminNotes: string | null;
  createdAt: string;
}

interface AdminUploadedPhoto {
  id: string;
  previewUrl: string;   // local blob URL for newly uploaded; empty string for pre-existing
  objectPath: string;   // storage path sent to the API
  uploading: boolean;
  isExisting?: boolean; // true for photos pre-populated from existing completionImagesJson
  error?: string;
  mimeType?: string;    // MIME type of the file; used to detect video blob URLs
  uploadTokenId?: string; // server-issued token ID; present only for newly uploaded photos
}

interface BreakdownItem { label: string; amount: number; }

interface AdminReceipt {
  id: string;
  assignmentId: string;
  invoiceId: string | null;
  invoiceStatus: string | null;
  amountEditable: boolean;
  amountEditLockReason: string | null;
  supplier: string | null;
  receiptDate: string | null;
  amountLocal: number | null;
  currency: string | null;
  description: string | null;
  storageKey: string;
  mimeType: string;
  createdAt: string;
}

interface ProofToken {
  id: string;
  token: string;
  revokedAt: string | null;
  revokedBy: string | null;
  createdAt: string;
  proofPageUrl: string;
}

interface LineDispute {
  id: string; lineId: string; invoiceId: string; invoiceNumber: string | null; reason: string; by: string; createdAt: string;
  resolvedAt: string | null; resolvedBy: string | null;
}

interface Detail {
  id: string; assignmentNumber: string; assignmentType: string; status: string;
  propertyName: string; title: string; description: string;
  categoryId: string | null; directCategoryId: string | null; areaId: string | null;
  /** Name of categoryId, also when that category is inactive (a job kept on a merged category). */
  legacyCategoryName?: string | null;
  numAcUnits: number | null; acDetails: string | null;
  priority: string | null; labourPrice: number | null;
  assignedProviderId: string | null;
  requestedCompletionDate: string | null; appointmentDatetime: string | null;
  mapLink: string | null; locationNote: string | null; adminNotes: string | null; mediaJson: string;
  luchaPropertyId: string | null;
  luchaProperty: { id: string; name: string; address: string; mapLink: string | null; accessInstructions: string | null } | null;
  clientOrg: { id: string; name: string; defaultCurrency?: string } | null;
  assignedProvider: { id: string; displayName: string; logoUrl: string | null } | null;
  invites: Invite[];
  auditTrail: AuditEntry[];
  createdBy: string; createdAt: string; updatedAt: string;
  // Completion fields
  completionFinalAmount: number | null;
  completionDate: string | null;
  completionDescription: string | null;
  completionImagesJson: string;
  completionBreakdownJson: string;
  completionWorkLinesJson?: string | null;
  completionSubmittedAt: string | null;
  changesRequestedNotes: string | null;
  changesRequestedAt: string | null;
  rejectionNotes: string | null;
  rejectionAt: string | null;
  adminApprovedAmount: number | null;
  adminApprovedAmountReason: string | null;
  adminApprovedAt: string | null;
  adminApprovedBy: string | null;
  progressNotesJson: string;
  // Labour price change workflow
  originalLabourPrice: number | null;
  approvedLabourPrice: number | null;
  activePriceChangeRequest: PriceChangeRequest | null;
  // Video proof token (set after invoice finalization)
  proofToken: ProofToken | null;
  // Whether a direct_eligible_jobs record exists for this assignment
  hasEligibleJob: boolean;
  /** Price after the work: the organization's manager confirms the provider's price before approval. */
  orgPrice?: {
    needed: boolean;
    confirmation: { at: string; by: string } | null;
    toConfirm: { labour: number; materials: number; total: number } | null;
  };
  /** Lucha questioned the charge (charge flag): approval is blocked while it is set. */
  chargeFlag?: { reason: string | null; flaggedAt: string; flaggedBy: string | null } | null;
  /** Lucha's disputes on this job's invoice line, open first. */
  lineDisputes?: LineDispute[];
  directFeePreview: {
    clientPrice: number;
    hasiFee: number;
    providerEarnings: number;
    foundingDiscount: number;
    amountDueToHasi: number;
    tierLabel: string;
  } | null;
}

/** Downloads a protected storage object with the admin auth token. */
function AuthDownloadLink({ url, label }: { url: string; label: string }) {
  const { token } = useAuth();
  const [busy, setBusy] = useState(false);
  const handleClick = async () => {
    if (busy || !token) return;
    setBusy(true);
    try {
      const path = url.replace(/^\/objects\//, '');
      const res = await fetch(`/api/storage/objects/${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed');
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = label;
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch {
      /* silently ignore */
    } finally {
      setBusy(false);
    }
  };
  return (
    <button onClick={handleClick} disabled={busy}
      className="flex items-center gap-2 text-xs text-secondary underline p-3 border rounded-lg hover:bg-muted w-full">
      <Download className="h-4 w-4" />
      {busy ? 'Downloading…' : label}
    </button>
  );
}
const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft', invited: 'Invited', accepted: 'Accepted', declined: 'Declined',
  in_progress: 'In Progress', provider_marked_complete: 'Submitted for Review',
  changes_requested: 'Changes Requested', completion_rejected: 'Rejected',
  admin_approved: 'Approved', ready_for_invoice: 'Invoice Ready',
  invoiced: 'Invoiced', cancelled: 'Cancelled',
};
const INVITE_LABELS: Record<string, string> = {
  invited: 'Invited', accepted: 'Accepted', declined: 'Declined', locked_out: 'Locked Out',
};
const INVITE_COLOURS: Record<string, string> = {
  invited: 'bg-blue-50 text-blue-700 border-blue-200',
  accepted: 'bg-green-50 text-green-700 border-green-200',
  declined: 'bg-red-50 text-red-700 border-red-200',
  locked_out: 'bg-gray-50 text-gray-500 border-gray-200',
};

interface AccessAuditGrant {
  id: string;
  jobId: string;
  propertyName: string;
  sharedByAdminId: string;
  assignedProviderName: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedByAdminId: string | null;
  createdAt: string;
  viewCount: number;
  lastViewedAt: string | null;
}

function MissingEligibleJobBanner({ assignmentId, onFixed }: { assignmentId: string; onFixed: () => void }) {
  const { token } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const handleFix = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/direct/assignments/${assignmentId}/create-eligible-job`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({ title: 'Repair failed', description: (body as { error?: string }).error ?? 'Unknown error', variant: 'destructive' });
        return;
      }
      toast({ title: 'Invoice record created', description: 'This job will now appear on the next invoice.' });
      onFixed();
    } catch {
      toast({ title: 'Repair failed', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
      <div className="flex-1">
        <p className="font-medium">Missing invoice record</p>
        <p className="text-amber-800 mt-0.5">This job was approved but has no eligible-job record — it won't appear on an invoice until this is fixed.</p>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="shrink-0 border-amber-400 text-amber-900 hover:bg-amber-100"
        disabled={busy}
        onClick={handleFix}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : null}
        Fix it
      </Button>
    </div>
  );
}

function AccessAuditSection({ assignmentId, authHeaders }: { assignmentId: string; authHeaders?: Record<string, string> }) {
  const [grants, setGrants] = useState<AccessAuditGrant[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/admin/properties/lucha/access-audit?jobId=${assignmentId}`, { headers: authHeaders })
      .then(r => r.json())
      .then(d => { if (!cancelled) { setGrants(Array.isArray(d) ? d : []); setLoading(false); } })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [assignmentId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Property Access Audit</CardTitle>
        <p className="text-xs text-muted-foreground">All property access grants shared in this assignment's chat. Credentials are never shown here.</p>
      </CardHeader>
      <CardContent>
        {grants.length === 0 ? (
          <p className="text-sm text-muted-foreground">No property access grants have been issued for this assignment yet.</p>
        ) : (
          <div className="space-y-3">
            {grants.map(g => {
              const now = new Date();
              const expired = new Date(g.expiresAt) <= now;
              const revoked = g.revokedAt !== null;
              const status = revoked ? 'Revoked' : expired ? 'Expired' : 'Active';
              const statusClass = revoked ? 'bg-red-50 text-red-700 border-red-200'
                : expired ? 'bg-gray-100 text-gray-500 border-gray-200'
                : 'bg-green-50 text-green-700 border-green-200';
              return (
                <div key={g.id} className="rounded-lg border bg-muted/20 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex text-[10px] font-medium px-2 py-0.5 rounded-full border ${statusClass}`}>{status}</span>
                      <span className="text-xs font-medium">{g.propertyName}</span>
                    </div>
                    <span className="text-xs text-muted-foreground">{new Date(g.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                    <div><span className="text-muted-foreground">Provider: </span>{g.assignedProviderName}</div>
                    <div><span className="text-muted-foreground">Shared by: </span>{g.sharedByAdminId}</div>
                    <div><span className="text-muted-foreground">Expires: </span>{new Date(g.expiresAt).toLocaleString()}</div>
                    <div><span className="text-muted-foreground">Views: </span>{g.viewCount}</div>
                    {g.lastViewedAt && <div><span className="text-muted-foreground">Last viewed: </span>{new Date(g.lastViewedAt).toLocaleString()}</div>}
                    {revoked && <div><span className="text-muted-foreground">Revoked: </span>{new Date(g.revokedAt!).toLocaleString()}{g.revokedByAdminId ? ` by ${g.revokedByAdminId}` : ' (system)'}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Lucha's questions about money on this job: the charge flag (approval is blocked while it is set)
 * and disputes on its invoice line. Admins clear the flag or mark a dispute resolved; amounts never
 * change here (a correction or credit note is made in the invoice flows).
 */
function OrgMoneyQuestions({ data, isAdmin, headers, onChanged }: {
  data: Pick<Detail, 'id' | 'status' | 'clientOrg' | 'chargeFlag' | 'lineDisputes'>;
  isAdmin: boolean;
  headers: () => Record<string, string>;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [clearOpen, setClearOpen] = useState(false);
  const [clearNote, setClearNote] = useState('');
  const [resolving, setResolving] = useState<LineDispute | null>(null);
  const [resolution, setResolution] = useState('');
  const [busy, setBusy] = useState(false);
  const org = data.clientOrg?.name ?? 'The organization';
  const flag = data.chargeFlag;
  const disputes = data.lineDisputes ?? [];
  const open = disputes.filter(d => !d.resolvedAt);
  const settled = disputes.filter(d => d.resolvedAt);
  const approved = ['admin_approved', 'ready_for_invoice'].includes(data.status);

  const post = async (path: string, body: unknown, done: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/direct/assignments/${data.id}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers() },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error ?? 'Action failed');
      }
      toast({ title: done });
      return true;
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Action failed', variant: 'destructive' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!flag && disputes.length === 0) return null;

  return (
    <>
      {flag && (
        <Card className="border-amber-400 bg-amber-50/60" data-testid="charge-flag-card">
          <CardHeader className="pb-2">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <CardTitle className="text-sm flex items-center gap-2 text-amber-900">
                <Flag className="h-4 w-4 shrink-0" />
                {org} questioned this charge
              </CardTitle>
              {isAdmin && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-11 sm:h-9 shrink-0 border-amber-400 text-amber-900 hover:bg-amber-100"
                  onClick={() => { setClearNote(''); setClearOpen(true); }}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                  Clear flag
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="whitespace-pre-wrap break-words rounded-md border border-amber-200 bg-white px-3 py-2 text-foreground">
              {flag.reason || 'No reason given.'}
            </p>
            <p className="text-xs text-amber-900/80">
              Flagged {flag.flaggedBy ? <>by <span className="font-medium">{flag.flaggedBy}</span> </> : ''}on {new Date(flag.flaggedAt).toLocaleString()}
            </p>
            <p className="text-amber-900">
              {approved
                ? 'This job is already approved: leave it out of invoicing until the flag is cleared.'
                : 'Approval is blocked until the flag is cleared.'}
              {' '}{org} clears it when the question is settled{isAdmin ? ', or clear it here.' : '; an admin can also clear it.'}
            </p>
          </CardContent>
        </Card>
      )}

      {disputes.length > 0 && (
        <Card className={open.length > 0 ? 'border-orange-300 bg-orange-50/40' : ''} data-testid="line-disputes-card">
          <CardHeader className="pb-2">
            <CardTitle className={`text-sm flex items-center gap-2 ${open.length > 0 ? 'text-orange-800' : ''}`}>
              <FileText className="h-4 w-4 shrink-0" />
              {open.length > 0
                ? `Invoice line disputed${open.length > 1 ? ` (${open.length})` : ''}`
                : 'Invoice line disputes'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {open.length > 0 && (
              <p className="text-orange-900">
                Settle it with a corrected invoice or a credit note, then mark it resolved so {org} sees it is no longer disputed.
              </p>
            )}
            {open.map(d => (
              <div key={d.id} className="rounded-lg border border-orange-200 bg-white p-3 space-y-2">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium">Invoice {d.invoiceNumber ?? d.invoiceId}</p>
                    <p className="text-xs text-muted-foreground">{d.by} · {new Date(d.createdAt).toLocaleString()}</p>
                  </div>
                  {isAdmin && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-11 sm:h-9 shrink-0 border-orange-400 text-orange-800 hover:bg-orange-50"
                      onClick={() => { setResolution(''); setResolving(d); }}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                      Resolve
                    </Button>
                  )}
                </div>
                <p className="whitespace-pre-wrap break-words">{d.reason}</p>
              </div>
            ))}
            {settled.length > 0 && (
              <ul className="space-y-1.5">
                {settled.map(d => (
                  <li key={d.id} className="flex items-start gap-2 text-xs text-muted-foreground">
                    <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0 text-emerald-600" />
                    <span className="min-w-0 break-words">
                      Invoice {d.invoiceNumber ?? d.invoiceId}: “{d.reason}” resolved {new Date(d.resolvedAt!).toLocaleDateString()}{d.resolvedBy ? ` by ${d.resolvedBy}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <AlertDialog open={clearOpen} onOpenChange={o => { if (!busy) setClearOpen(o); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear the charge flag?</AlertDialogTitle>
            <AlertDialogDescription>
              Do this when the question is settled with {org}. The job can then be approved and invoiced as usual, and {org} sees the charge is no longer held. No amount changes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-1 pb-2">
            <Label htmlFor="clear-flag-note" className="mb-1.5 block">Note <span className="text-muted-foreground font-normal">(optional, kept in the job history)</span></Label>
            <Textarea
              id="clear-flag-note"
              value={clearNote}
              onChange={e => setClearNote(e.target.value)}
              placeholder="e.g. Agreed with Lucha by phone: two hours were needed"
              rows={2}
              maxLength={500}
              className="resize-none text-sm"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              className="bg-amber-600 hover:bg-amber-700 focus-visible:ring-amber-600 text-white"
              onClick={async (e) => {
                e.preventDefault();
                if (await post('charge-flag/clear', clearNote.trim() ? { note: clearNote.trim() } : {}, 'Charge flag cleared')) {
                  setClearOpen(false);
                  onChanged();
                }
              }}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
              Clear flag
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={resolving !== null} onOpenChange={o => { if (!busy && !o) setResolving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark the dispute resolved?</AlertDialogTitle>
            <AlertDialogDescription>
              Invoice {resolving?.invoiceNumber ?? resolving?.invoiceId}. Make the correction or credit note first; this only records that the dispute is settled. No amount changes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-1 pb-2">
            <Label htmlFor="dispute-resolution" className="mb-1.5 block">How was it resolved?</Label>
            <Textarea
              id="dispute-resolution"
              value={resolution}
              onChange={e => setResolution(e.target.value)}
              placeholder="e.g. Credit note CN-0012 issued for the pipe"
              rows={2}
              maxLength={1000}
              className="resize-none text-sm"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy || !resolution.trim()}
              className="bg-orange-600 hover:bg-orange-700 focus-visible:ring-orange-600 text-white"
              onClick={async (e) => {
                e.preventDefault();
                if (!resolving) return;
                if (await post(`line-disputes/${resolving.id}/resolve`, { resolution: resolution.trim() }, 'Dispute marked resolved')) {
                  setResolving(null);
                  onChanged();
                }
              }}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
              Mark resolved
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function statusBadge(status: string) {
  const map: Record<string, string> = {
    draft: 'bg-gray-100 text-gray-600',
    invited: 'bg-blue-100 text-blue-700',
    accepted: 'bg-green-100 text-green-700',
    declined: 'bg-red-100 text-red-700',
    in_progress: 'bg-yellow-100 text-yellow-700',
    provider_marked_complete: 'bg-purple-100 text-purple-700',
    changes_requested: 'bg-orange-100 text-orange-700',
    completion_rejected: 'bg-red-100 text-red-700',
    admin_approved: 'bg-emerald-100 text-emerald-700',
    ready_for_invoice: 'bg-emerald-100 text-emerald-700',
    invoiced: 'bg-gray-100 text-gray-600',
    cancelled: 'bg-red-100 text-red-700',
  };
  return (
    <span className={`inline-flex items-center text-xs font-medium px-2.5 py-0.5 rounded-full ${map[status] ?? 'bg-gray-100 text-gray-600'}`}>
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

export default function AdminDirectAssignmentDetailPage() {
  const [, navigate] = useLocation();
  const params = useParams<{ id: string }>();
  const { toast } = useToast();
  const { token, role } = useAuth();
  const ah = () => ({ Authorization: `Bearer ${token}` });
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);

  // Proof token revocation
  const [revoking, setRevoking] = useState(false);

  // Property Operations — link-to-org
  const [allClientOrgs, setAllClientOrgs] = useState<{ id: string; name: string; isActive: boolean }[]>([]);
  const [linkOrgSelected, setLinkOrgSelected] = useState('');
  const [linkOrgSaving, setLinkOrgSaving] = useState(false);
  const [orgCardOpen, setOrgCardOpen] = useState(true);

  // Messages tab
  const [activeTab, setActiveTab] = useState<'details' | 'messages' | 'access_audit'>('details');
  const { data: conversationDiscovery } = useAssignmentConversation(params.id, authHeaders);

  // Auto-join admin as participant for direct assignment conversations.
  // The access endpoint is idempotent (no-ops if already a participant).
  // We join as soon as the conversation ID is known so the admin can send
  // immediately without needing to explicitly enter a reason.
  const adminJoinAttempted = useRef(false);
  const [adminJoining, setAdminJoining] = useState(false);
  useEffect(() => {
    const convId = conversationDiscovery?.conversationId;
    if (!convId || !authHeaders || adminJoinAttempted.current) return;
    adminJoinAttempted.current = true;
    setAdminJoining(true);
    fetch(`/api/admin/jobs/${convId}/conversations/access`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'direct_assignment' }),
    })
      .catch(() => {
        // Swallow network errors — if the admin is already a participant the
        // POST still succeeds; only a hard failure would reach here.
        toast({ title: 'Could not join conversation', variant: 'destructive' });
      })
      .finally(() => setAdminJoining(false));
  }, [conversationDiscovery?.conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const conversation: Conversation | null = (conversationDiscovery && data)
    ? {
        id: conversationDiscovery.conversationId,
        conversationStatus: conversationDiscovery.conversationStatus,
        jobTitle: data.title ?? null,
        jobNumber: data.assignmentNumber ?? null,
        jobStatus: data.status ?? null,
        otherParticipant: {
          // The direct assignment conversation is between admin and the assigned provider;
          // fall back to the client org name only when no provider is assigned yet.
          name: data.assignedProvider?.displayName ?? data.clientOrg?.name ?? 'Provider',
          role: 'provider' as const,
          title: conversationDiscovery.providerTitle ?? undefined,
        },
        unreadCount: 0,
        providerLogoUrl:
          conversationDiscovery.providerLogoUrl ?? data.assignedProvider?.logoUrl ?? null,
      }
    : null;

  // Edit panel
  const [editStatus, setEditStatus] = useState('');
  const [editAdminNotes, setEditAdminNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Void assignment
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);
  const [unapproveOpen, setUnapproveOpen] = useState(false);
  const [unapproveReason, setUnapproveReason] = useState('');
  const [unapproving, setUnapproving] = useState(false);

  // Completion review panel
  const [reviewAction, setReviewAction] = useState<'approve' | 'changes' | 'reject' | null>(null);
  const [approveAdjustedLabour, setApproveAdjustedLabour] = useState('');
  const [approveReason, setApproveReason] = useState('');
  const [changesNotes, setChangesNotes] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);

  // Admin rating panel (post-approval)
  interface AdminReview {
    id: string; overallRating: number; reviewText: string | null;
    qualityRating: number | null; communicationRating: number | null;
    punctualityRating: number | null; professionalismRating: number | null;
    reviewerAdminEmail: string | null; createdAt: string;
    providerResponse: string | null; providerResponseAt: string | null;
  }
  const [adminReview, setAdminReview] = useState<AdminReview | null | undefined>(undefined); // undefined = not loaded
  const [ratingPanel, setRatingPanel] = useState(false);
  const [ratingOverall, setRatingOverall] = useState(5);
  const [ratingText, setRatingText] = useState('');
  const [ratingQuality, setRatingQuality] = useState<number | null>(null);
  const [ratingComm, setRatingComm] = useState<number | null>(null);
  const [ratingPunct, setRatingPunct] = useState<number | null>(null);
  const [ratingProf, setRatingProf] = useState<number | null>(null);
  const [ratingSaving, setRatingSaving] = useState(false);

  // Labour price change request review
  const [priceChangeAction, setPriceChangeAction] = useState<'approve' | 'reject' | 'clarify' | null>(null);
  const [priceChangeAdminNotes, setPriceChangeAdminNotes] = useState('');
  const [priceChangeBusy, setPriceChangeBusy] = useState(false);

  // Admin progress note
  const [showAdminProgressForm, setShowAdminProgressForm] = useState(false);
  const [adminProgressText, setAdminProgressText] = useState('');
  const [adminProgressBusy, setAdminProgressBusy] = useState(false);

  // Admin completion form
  const [showAdminCompletionForm, setShowAdminCompletionForm] = useState(false);
  const [adminCompletionAmount, setAdminCompletionAmount] = useState('');
  const [adminCompletionDate, setAdminCompletionDate] = useState('');
  const [adminCompletionDesc, setAdminCompletionDesc] = useState('');
  const [adminCompletionPhotos, setAdminCompletionPhotos] = useState<AdminUploadedPhoto[]>([]);
  const [adminCompletionBreakdown, setAdminCompletionBreakdown] = useState<BreakdownItem[]>([]);
  const [adminCompletionBusy, setAdminCompletionBusy] = useState(false);
  const adminPhotoInputRef = useRef<HTMLInputElement>(null);

  // Admin receipts
  const [adminReceipts, setAdminReceipts] = useState<AdminReceipt[]>([]);
  const [adminReceiptsLocked, setAdminReceiptsLocked] = useState(false);
  const [adminReceiptUploading, setAdminReceiptUploading] = useState(false);
  const [adminReceiptParsing, setAdminReceiptParsing] = useState(false);
  const [editingReceiptId, setEditingReceiptId] = useState<string | null>(null);
  const [editingReceiptAmount, setEditingReceiptAmount] = useState('');
  const [editingReceiptBusy, setEditingReceiptBusy] = useState(false);
  const [adminReceiptUploadForm, setAdminReceiptUploadForm] = useState<{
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
  const adminReceiptFileInputRef = useRef<HTMLInputElement>(null);

  const handlePriceChangeAction = async (action: 'approve' | 'reject' | 'clarify') => {
    if (!data?.activePriceChangeRequest) return;
    if ((action === 'clarify') && !priceChangeAdminNotes.trim()) {
      toast({ title: 'Notes required for clarification', variant: 'destructive' }); return;
    }
    setPriceChangeBusy(true);
    try {
      const body: Record<string, unknown> = {};
      if (action !== 'approve') body.adminNotes = priceChangeAdminNotes.trim();
      const res = await fetch(
        `/api/admin/direct/assignments/${params.id}/price-change-request/${data.activePriceChangeRequest.id}/${action}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json', ...ah() }, body: JSON.stringify(body) },
      );
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed');
      toast({ title: action === 'approve' ? 'Labour price increase approved' : action === 'reject' ? 'Request declined' : 'Clarification requested from provider' });
      setPriceChangeAction(null);
      setPriceChangeAdminNotes('');
      load();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setPriceChangeBusy(false);
    }
  };

  // Edit details panel (active jobs + draft/invited)
  const ACTIVE_EDITABLE_STATES = ['draft', 'invited', 'accepted', 'in_progress', 'changes_requested', 'provider_marked_complete'];
  interface EditForm {
    title: string; propertyName: string;
    categoryId: string; directCategoryId: string; areaId: string;
    labourPrice: string;
    assignedProviderId: string;
    description: string; priority: string;
    requestedCompletionDate: string; appointmentDatetime: string;
    mapLink: string; locationNote: string; adminNotes: string;
    numAcUnits: string; acDetails: string;
    luchaPropertyId: string;
  }
  const [editPanel, setEditPanel] = useState(false);
  const [editForm, setEditForm] = useState<EditForm>({
    title: '', propertyName: '', categoryId: '', directCategoryId: '', areaId: '',
    labourPrice: '', assignedProviderId: '',
    description: '', priority: '', requestedCompletionDate: '', appointmentDatetime: '',
    mapLink: '', locationNote: '', adminNotes: '',
    numAcUnits: '', acDetails: '', luchaPropertyId: '',
  });
  const [editSaving, setEditSaving] = useState(false);
  const [editCategories, setEditCategories] = useState<{ id: string; name: string }[]>([]);
  const [editDirectCategories, setEditDirectCategories] = useState<{ id: string; name: string }[]>([]);
  const [editAreas, setEditAreas] = useState<{ id: string; name: string }[]>([]);
  const [editLuchaProperties, setEditLuchaProperties] = useState<{ id: string; name: string; address: string; mapLink: string | null; accessInstructions: string | null }[]>([]);

  const openEditPanel = (d: Detail) => {
    setEditForm({
      title: d.title,
      propertyName: d.propertyName,
      categoryId: d.categoryId ?? '',
      directCategoryId: d.directCategoryId ?? '',
      areaId: d.areaId ?? '',
      labourPrice: d.labourPrice != null ? String(d.labourPrice) : '',
      assignedProviderId: d.assignedProviderId ?? d.assignedProvider?.id ?? '',
      description: d.description,
      priority: d.priority ?? '',
      requestedCompletionDate: d.requestedCompletionDate ?? '',
      appointmentDatetime: d.appointmentDatetime ?? '',
      mapLink: d.mapLink ?? '',
      locationNote: d.locationNote ?? '',
      adminNotes: d.adminNotes ?? '',
      numAcUnits: d.numAcUnits != null ? String(d.numAcUnits) : '',
      acDetails: d.acDetails ?? '',
      luchaPropertyId: d.luchaPropertyId ?? '',
    });
    setEditPanel(true);
    // Lazily load categories, areas, and Lucha properties for selects
    if (editCategories.length === 0) {
      fetch('/api/categories', { headers: ah() })
        .then(r => r.ok ? r.json() : [])
        .then((cs: { id: string; name: string }[]) => setEditCategories(Array.isArray(cs) ? cs : []))
        .catch(() => {});
    }
    if (editDirectCategories.length === 0) {
      fetch('/api/categories/direct', { headers: ah() })
        .then(r => r.ok ? r.json() : [])
        .then((cs: { id: string; name: string }[]) => setEditDirectCategories(Array.isArray(cs) ? cs : []))
        .catch(() => {});
    }
    if (editAreas.length === 0) {
      fetch('/api/areas', { headers: ah() })
        .then(r => r.ok ? r.json() : [])
        .then((as: { id: string; name: string }[]) => setEditAreas(Array.isArray(as) ? as : []))
        .catch(() => {});
    }
    if (editLuchaProperties.length === 0) {
      fetch('/api/admin/properties/lucha', { headers: ah() })
        .then(r => r.ok ? r.json() : [])
        .then((ps: { id: string; name: string; address: string; mapLink: string | null; accessInstructions: string | null }[]) => setEditLuchaProperties(Array.isArray(ps) ? ps : []))
        .catch(() => {});
    }
  };

  const handleEditSave = async () => {
    if (editForm.categoryId === 'cat-003') {
      const n = Number(editForm.numAcUnits);
      if (!editForm.numAcUnits || !Number.isInteger(n) || n < 1) {
        toast({ title: 'Number of AC units required', description: 'Enter the number of AC units (must be a whole number of 1 or more).', variant: 'destructive' });
        return;
      }
    }
    setEditSaving(true);
    const isDraftOrInvited = ['draft', 'invited'].includes(data?.status ?? '');
    try {
      const body: Record<string, unknown> = {
        title: editForm.title.trim() || undefined,
        propertyName: editForm.propertyName.trim() || undefined,
        categoryId: editForm.categoryId || undefined,
        directCategoryId: editForm.directCategoryId || null,
        areaId: editForm.areaId || undefined,
        description: editForm.description,
        priority: editForm.priority || null,
        requestedCompletionDate: editForm.requestedCompletionDate || null,
        appointmentDatetime: editForm.appointmentDatetime || null,
        mapLink: editForm.mapLink.trim() || null,
        locationNote: editForm.locationNote.trim() || null,
        adminNotes: editForm.adminNotes.trim() || null,
        numAcUnits: editForm.categoryId === 'cat-003' && editForm.numAcUnits ? Number(editForm.numAcUnits) : null,
        acDetails: editForm.categoryId === 'cat-003' && editForm.acDetails.trim() ? editForm.acDetails.trim() : null,
        luchaPropertyId: editForm.luchaPropertyId || null,
      };
      if (isDraftOrInvited) {
        // Send null explicitly when cleared so the server can clear an existing price
        body.labourPrice = editForm.labourPrice.trim() ? parseFloat(editForm.labourPrice) : null;
        body.assignedProviderId = editForm.assignedProviderId || null;
      }
      // Strip undefined keys so the backend doesn't see them
      for (const k of Object.keys(body)) { if (body[k] === undefined) delete body[k]; }
      const res = await fetch(`/api/admin/direct/assignments/${params.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? 'Failed to save');
      }
      toast({ title: 'Job details updated', description: 'The provider has been notified.' });
      setEditPanel(false);
      load();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed to save changes.', variant: 'destructive' });
    } finally {
      setEditSaving(false);
    }
  };

  // Invite management
  interface ApprovedProvider { id: string; displayName: string; }
  const [approvedProviders, setApprovedProviders] = useState<ApprovedProvider[]>([]);
  const [addingProvider, setAddingProvider] = useState(false);
  const [selectedNewProvider, setSelectedNewProvider] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [removingInviteId, setRemovingInviteId] = useState<string | null>(null);

  const loadReview = () => {
    fetch(`/api/admin/direct/assignments/${params.id}/review`, { headers: ah() })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then((rev: AdminReview | null) => {
        setAdminReview(rev);
        if (rev) {
          setRatingOverall(rev.overallRating);
          setRatingText(rev.reviewText ?? '');
          setRatingQuality(rev.qualityRating);
          setRatingComm(rev.communicationRating);
          setRatingPunct(rev.punctualityRating);
          setRatingProf(rev.professionalismRating);
        }
      })
      .catch(() => setAdminReview(null));
  };

  const load = () => {
    setLoading(true);
    fetch(`/api/admin/direct/assignments/${params.id}`, { headers: ah() })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then((d: Detail) => {
        setData(d);
        setEditStatus(d.status);
        setEditAdminNotes(d.adminNotes ?? '');
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    load();
    loadReview();
    fetch('/api/admin/direct/providers?approved=true', { headers: ah() })
      .then(r => r.ok ? r.json() : [])
      .then((ps: ApprovedProvider[]) => setApprovedProviders(Array.isArray(ps) ? ps : []))
      .catch(() => {});
    fetch('/api/admin/direct/client-orgs', { headers: ah() })
      .then(r => r.ok ? r.json() : [])
      .then((orgs: { id: string; name: string; isActive: boolean }[]) => setAllClientOrgs(Array.isArray(orgs) ? orgs : []))
      .catch(() => {});
  }, [params.id, token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (data && SHOW_RECEIPTS_STATUSES.includes(data.status)) {
      loadAdminReceipts(data.id);
    }
  }, [data?.id, data?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const INVITE_ALLOWED_STATES = ['draft', 'invited'];

  const handleAddProvider = async () => {
    if (!selectedNewProvider) return;
    setAddBusy(true);
    try {
      const res = await fetch(`/api/admin/direct/assignments/${params.id}/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ providerIds: [selectedNewProvider] }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed');
      toast({ title: 'Provider invited' });
      setAddingProvider(false);
      setSelectedNewProvider('');
      load();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setAddBusy(false);
    }
  };

  const handleRemoveInvite = async (inviteId: string) => {
    setRemovingInviteId(inviteId);
    try {
      const res = await fetch(`/api/admin/direct/assignments/${params.id}/invites/${inviteId}`, {
        method: 'DELETE',
        headers: ah(),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed');
      toast({ title: 'Provider removed' });
      load();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setRemovingInviteId(null);
    }
  };

  const handleSubmitRating = async () => {
    setRatingSaving(true);
    try {
      const body: Record<string, unknown> = { overallRating: ratingOverall };
      if (ratingText.trim()) body.reviewText = ratingText.trim();
      if (ratingQuality != null) body.qualityRating = ratingQuality;
      if (ratingComm != null) body.communicationRating = ratingComm;
      if (ratingPunct != null) body.punctualityRating = ratingPunct;
      if (ratingProf != null) body.professionalismRating = ratingProf;
      const res = await fetch(`/api/admin/direct/assignments/${params.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed');
      toast({ title: adminReview ? 'Review updated' : 'Review submitted' });
      setRatingPanel(false);
      loadReview();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setRatingSaving(false);
    }
  };

  // ── Admin progress note ──────────────────────────────────────────────────────
  const handleAdminProgressSubmit = async () => {
    if (!adminProgressText.trim()) return;
    setAdminProgressBusy(true);
    try {
      const res = await fetch(`/api/admin/direct/assignments/${params.id}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ text: adminProgressText.trim() }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed');
      setAdminProgressText('');
      setShowAdminProgressForm(false);
      load();
      toast({ title: 'Progress note added' });
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setAdminProgressBusy(false);
    }
  };

  // ── Admin photo upload helpers ───────────────────────────────────────────────
  const uploadCompletionPhoto = async (file: File): Promise<{ objectPath: string; uploadTokenId: string }> => {
    const metaRes = await fetch('/api/storage/uploads/request-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size, contentType: file.type || 'image/jpeg' }),
    });
    if (!metaRes.ok) throw new Error((await metaRes.json().catch(() => ({}))).error ?? 'Failed to get upload URL');
    const { uploadURL, objectPath, uploadTokenId } = await metaRes.json() as { uploadURL: string; objectPath: string; uploadTokenId: string };
    const putRes = await fetch(uploadURL, { method: 'PUT', headers: { 'Content-Type': file.type || 'image/jpeg' }, body: file });
    if (!putRes.ok) throw new Error('Upload failed');
    return { objectPath, uploadTokenId };
  };

  const handleAdminPhotoFiles = async (files: FileList) => {
    const toProcess = Array.from(files).slice(0, 10 - adminCompletionPhotos.length);
    if (toProcess.length === 0) return;
    const pending: AdminUploadedPhoto[] = toProcess.map(f => ({
      id: Math.random().toString(36).slice(2),
      previewUrl: URL.createObjectURL(f),
      objectPath: '',
      uploading: true,
      mimeType: f.type,
    }));
    let current = [...adminCompletionPhotos, ...pending];
    setAdminCompletionPhotos(current);
    for (let i = 0; i < toProcess.length; i++) {
      const ph = pending[i];
      try {
        const { objectPath, uploadTokenId } = await uploadCompletionPhoto(toProcess[i]);
        current = current.map(p => p.id === ph.id ? { ...p, uploading: false, objectPath, uploadTokenId } : p);
      } catch {
        current = current.map(p => p.id === ph.id ? { ...p, uploading: false, error: 'Upload failed' } : p);
      }
      setAdminCompletionPhotos([...current]);
    }
  };

  // ── Admin completion submit ──────────────────────────────────────────────────
  const handleAdminCompletionSubmit = async () => {
    const validPhotos = adminCompletionPhotos.filter(p => p.objectPath && !p.uploading).map(p => p.objectPath);
    if (!adminCompletionAmount || !adminCompletionDate || !adminCompletionDesc.trim()) {
      toast({ title: 'Please fill in all required fields', variant: 'destructive' }); return;
    }
    if (validPhotos.length === 0) {
      toast({ title: 'At least one completion photo is required', variant: 'destructive' }); return;
    }
    setAdminCompletionBusy(true);
    try {
      const res = await fetch(`/api/admin/direct/assignments/${params.id}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({
          finalAmount: parseFloat(adminCompletionAmount),
          completionDate: adminCompletionDate,
          description: adminCompletionDesc.trim(),
          imageUrls: validPhotos,
          imageUploadTokenIds: adminCompletionPhotos
            .filter(p => p.uploadTokenId && p.objectPath && !p.uploading)
            .map(p => p.uploadTokenId!),
          breakdown: adminCompletionBreakdown.filter(b => b.label.trim() && b.amount > 0),
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed');
      setShowAdminCompletionForm(false);
      setAdminCompletionAmount('');
      setAdminCompletionDate('');
      setAdminCompletionDesc('');
      setAdminCompletionPhotos([]);
      setAdminCompletionBreakdown([]);
      load();
      toast({ title: 'Completion submitted for review' });
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Submission failed', variant: 'destructive' });
    } finally {
      setAdminCompletionBusy(false);
    }
  };

  // ── Admin receipts ───────────────────────────────────────────────────────────
  const SHOW_RECEIPTS_STATUSES = ['accepted', 'in_progress', 'changes_requested', 'completion_rejected', 'provider_marked_complete', 'admin_approved', 'ready_for_invoice', 'invoiced'];

  const loadAdminReceipts = useCallback(async (assignmentId: string) => {
    try {
      const res = await fetch(`/api/admin/direct/jobs/${assignmentId}/receipts`, { headers: ah() });
      if (res.ok) {
        const d = await res.json();
        setAdminReceipts(d.receipts ?? []);
        setAdminReceiptsLocked(d.locked ?? false);
      }
    } catch { /* non-fatal */ }
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAdminReceiptFileSelect = async (file: File) => {
    setAdminReceiptUploading(true);
    try {
      const metaRes = await fetch('/api/admin/direct/receipts/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ah() },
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
      setAdminReceiptUploadForm({
        tokenId: uploadTokenId,
        localPreviewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        mimeType: file.type,
        fileName: file.name,
        supplier: '',
        receiptDate: '',
        amountLocal: '',
        currency: 'AWG',
        description: '',
      });

      // Fire-and-forget AI parse for image receipts — pre-fills form fields, admin reviews before saving
      if (file.type.startsWith('image/')) {
        setAdminReceiptParsing(true);
        fetch('/api/admin/direct/receipts/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...ah() },
          body: JSON.stringify({ uploadTokenId }),
        })
          .then(r => r.ok ? r.json() : null)
          .then((parsed: { supplier: string | null; amountLocal: number | null; currency: string | null; receiptDate: string | null; description: string | null } | null) => {
            if (!parsed) return;
            setAdminReceiptUploadForm(f => f ? {
              ...f,
              supplier: parsed.supplier ?? f.supplier,
              amountLocal: parsed.amountLocal != null ? String(parsed.amountLocal) : f.amountLocal,
              currency: parsed.currency ?? f.currency,
              receiptDate: parsed.receiptDate ?? f.receiptDate,
              description: parsed.description ?? f.description,
            } : f);
          })
          .catch(() => { /* non-fatal */ })
          .finally(() => setAdminReceiptParsing(false));
      }
    } catch {
      toast({ title: 'Upload failed', variant: 'destructive' });
    } finally {
      setAdminReceiptUploading(false);
    }
  };

  const handleAdminReceiptSubmit = async () => {
    if (!adminReceiptUploadForm || !data) return;
    setAdminReceiptUploading(true);
    try {
      const res = await fetch(`/api/admin/direct/jobs/${data.id}/receipts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({
          uploadTokenId: adminReceiptUploadForm.tokenId,
          supplier: adminReceiptUploadForm.supplier.trim() || undefined,
          receiptDate: adminReceiptUploadForm.receiptDate.trim() || undefined,
          amountLocal: adminReceiptUploadForm.amountLocal ? parseFloat(adminReceiptUploadForm.amountLocal) : undefined,
          currency: adminReceiptUploadForm.currency.trim() || undefined,
          description: adminReceiptUploadForm.description.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        toast({ title: 'Failed to save receipt', description: err.error ?? 'Unknown error', variant: 'destructive' });
        return;
      }
      setAdminReceiptUploadForm(null);
      await loadAdminReceipts(data.id);
      toast({ title: 'Receipt added' });
    } catch {
      toast({ title: 'Failed to save receipt', variant: 'destructive' });
    } finally {
      setAdminReceiptUploading(false);
    }
  };

  const handleAdminReceiptDelete = async (receiptId: string) => {
    if (!data) return;
    try {
      const res = await fetch(`/api/admin/direct/receipts/${receiptId}`, { method: 'DELETE', headers: ah() });
      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        toast({ title: 'Cannot delete receipt', description: err.error ?? 'Unknown error', variant: 'destructive' });
        return;
      }
      await loadAdminReceipts(data.id);
    } catch {
      toast({ title: 'Failed to delete receipt', variant: 'destructive' });
    }
  };

  const startAdminReceiptEdit = (receipt: AdminReceipt) => {
    setEditingReceiptId(receipt.id);
    setEditingReceiptAmount(receipt.amountLocal != null ? Number(receipt.amountLocal).toFixed(2) : '');
  };

  const cancelAdminReceiptEdit = () => {
    setEditingReceiptId(null);
    setEditingReceiptAmount('');
  };

  const handleAdminReceiptAmountSave = async (receiptId: string) => {
    if (!data) return;
    const amount = Number(editingReceiptAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      toast({ title: 'Invalid amount', description: 'Enter a non-negative number.', variant: 'destructive' });
      return;
    }

    setEditingReceiptBusy(true);
    try {
      const res = await fetch(`/api/admin/direct/receipts/${receiptId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ amountLocal: amount }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error ?? 'Failed to update receipt amount');
      }
      cancelAdminReceiptEdit();
      await loadAdminReceipts(data.id);
      toast({ title: 'Receipt amount updated' });
    } catch (e: unknown) {
      toast({ title: 'Could not update receipt', description: e instanceof Error ? e.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setEditingReceiptBusy(false);
    }
  };

  const handleAdminReceiptView = async (receiptId: string) => {
    try {
      const res = await fetch(`/api/admin/direct/receipts/${receiptId}/download-url`, { headers: ah() });
      if (!res.ok) { toast({ title: 'Failed to get download link', variant: 'destructive' }); return; }
      const { url } = await res.json() as { url: string };
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      toast({ title: 'Failed to open receipt', variant: 'destructive' });
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/direct/assignments/${params.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify({ status: editStatus, adminNotes: editAdminNotes }),
      });
      if (!res.ok) throw new Error();
      toast({ title: 'Assignment updated' });
      load();
    } catch {
      toast({ title: 'Error', description: 'Failed to save changes.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleReviewAction = async () => {
    if (!reviewAction) return;
    setReviewBusy(true);

    const endpoint = reviewAction === 'approve'
      ? 'approve'
      : reviewAction === 'changes'
        ? 'request-changes'
        : 'reject';

    const body: Record<string, unknown> = {};
    if (reviewAction === 'approve') {
      if (approveAdjustedLabour.trim()) {
        body.adjustedLabourAmount = parseFloat(approveAdjustedLabour);
        body.adjustmentReason = approveReason.trim();
      }
    } else if (reviewAction === 'changes') {
      body.notes = changesNotes.trim();
    } else {
      body.reason = rejectReason.trim();
    }

    try {
      const res = await fetch(`/api/admin/direct/assignments/${params.id}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ah() },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? 'Action failed');
      }
      toast({ title: reviewAction === 'approve' ? 'Completion approved' : reviewAction === 'changes' ? 'Changes requested' : 'Completion rejected' });
      setReviewAction(null);
      setApproveAdjustedLabour(''); setApproveReason(''); setChangesNotes(''); setRejectReason('');
      load();
    } catch (e: unknown) {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
    } finally {
      setReviewBusy(false);
    }
  };

  let media: Array<{ url: string; mediaType: string }> = [];
  type ProgressNoteMedia = { url: string; mediaType: string } | string;
  let progressNotes: Array<{ id: string; text: string; imagesJson: ProgressNoteMedia[]; createdAt: string }> = [];
  // completionImagesJson may be string[] (legacy) or {url,mediaType}[] (new format)
  let completionImages: Array<{ url: string; mediaType: string }> = [];
  let completionBreakdown: Array<{ label: string; amount: number }> = [];

  if (data) {
    try { media = JSON.parse(data.mediaJson); } catch { /**/ }
    try { progressNotes = JSON.parse(data.progressNotesJson ?? '[]'); } catch { /**/ }
    try {
      const raw: unknown[] = JSON.parse(data.completionImagesJson ?? '[]');
      completionImages = raw.flatMap(entry => {
        if (typeof entry === 'string') return [{ url: entry, mediaType: 'photo' }];
        if (entry && typeof (entry as Record<string, unknown>).url === 'string') {
          const e = entry as Record<string, unknown>;
          return [{ url: e.url as string, mediaType: (e.mediaType as string | undefined) ?? 'photo' }];
        }
        return [];
      });
    } catch { /**/ }
    try { completionBreakdown = JSON.parse(data.completionBreakdownJson ?? '[]'); } catch { /**/ }
  }

  const currency = data?.clientOrg?.defaultCurrency ?? 'AWG';

  // ── Full-screen access audit view ─────────────────────────────────────────
  if (activeTab === 'access_audit' && data?.luchaProperty) {
    return (
      <AdminLayout>
        <div className="max-w-4xl">
          <Button variant="ghost" size="sm" className="mb-4 -ml-1 text-muted-foreground" onClick={() => setActiveTab('details')}>
            <ArrowLeft className="h-4 w-4 mr-1" />
            Back to Details
          </Button>
          <AccessAuditSection assignmentId={data.id} authHeaders={authHeaders} />
        </div>
      </AdminLayout>
    );
  }

  // Full-screen messages view
  if (activeTab === 'messages' && conversation) {
    return (
      <AdminLayout>
        <div className="fixed top-14 lg:top-0 left-0 lg:left-60 right-0 bottom-0 z-10 flex flex-col bg-background">
          <ChatHeader
            conversation={conversation}
            showBack
            onBack={() => setActiveTab('details')}
            authHeaders={authHeaders}
            senderRole="admin"
          />
          <div className="flex-1 relative overflow-hidden">
            {adminJoining ? (
              <div className="flex h-full items-center justify-center text-muted-foreground gap-2">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span className="text-sm">Joining conversation…</span>
              </div>
            ) : (
              <ChatView
                conversationId={conversationDiscovery!.conversationId}
                conversation={conversation}
                currentSenderType="admin"
                authHeaders={authHeaders}
                conversationType="direct"
                luchaProperty={data?.luchaProperty ? {
                  id: data.luchaProperty.id,
                  name: data.luchaProperty.name,
                  address: data.luchaProperty.address,
                  mapLink: data.luchaProperty.mapLink,
                } : null}
                assignmentMapLink={data?.mapLink ?? null}
              />
            )}
          </div>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="max-w-4xl">
        <Button variant="ghost" size="sm" className="mb-4 -ml-1 text-muted-foreground" onClick={() => navigate('/admin/direct')}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Hasi Direct
        </Button>

        {loading && <div className="h-64 rounded-xl bg-muted animate-pulse" />}

        {!loading && !data && (
          <Card>
            <CardContent className="flex items-center gap-3 py-10 text-muted-foreground">
              <AlertCircle className="h-5 w-5 shrink-0" />
              Assignment not found.
            </CardContent>
          </Card>
        )}

        {!loading && data && (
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
                  Details
                </button>
                <button
                  onClick={() => setActiveTab('messages')}
                  className={`flex-1 py-2.5 text-sm font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    activeTab === 'messages'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  Messages
                </button>
                {data?.luchaProperty && (
                  <button
                    onClick={() => setActiveTab('access_audit')}
                    className={`flex-1 py-2.5 text-sm font-medium flex items-center justify-center gap-1.5 transition-colors ${
                      activeTab === 'access_audit'
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Access Audit
                  </button>
                )}
              </div>
            )}

            {/* ── Header ── */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-mono text-xs text-muted-foreground">{data.assignmentNumber}</span>
                      {statusBadge(data.status)}
                      <Badge variant="outline" className="text-xs capitalize">{data.assignmentType.replace('_', ' ')}</Badge>
                    </div>
                    <h1 className="text-lg font-semibold">{data.title}</h1>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {ACTIVE_EDITABLE_STATES.includes(data.status) && !editPanel && (
                      <Button size="sm" variant="outline" className="gap-1.5"
                        onClick={() => openEditPanel(data)}>
                        <Pencil className="h-3.5 w-3.5" />
                        Edit Details
                      </Button>
                    )}
                    {data.status === 'admin_approved' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5 border-amber-300 text-amber-700 hover:bg-amber-50 hover:text-amber-800 hover:border-amber-400"
                        onClick={() => { setUnapproveReason(''); setUnapproveOpen(true); }}
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                        Unapprove
                      </Button>
                    )}
                    {!['invoiced', 'cancelled'].includes(data.status) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5 border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700 hover:border-red-400"
                        onClick={() => { setVoidReason(''); setVoidOpen(true); }}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Void
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {data.clientOrg && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Building2 className="h-4 w-4 shrink-0" />
                    <span>{data.clientOrg.name}</span>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  <span className="font-medium text-foreground">Property:</span> {data.propertyName}
                  {!data.luchaPropertyId && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Needs property verification</span>
                  )}
                </div>
                {data.approvedLabourPrice != null ? (
                  <div className="text-muted-foreground space-y-0.5">
                    <div className="text-xs">Original: {currency} {(data.originalLabourPrice ?? data.labourPrice ?? 0).toFixed(2)}</div>
                    <div className="text-xs">Additional: +{currency} {(data.approvedLabourPrice - (data.originalLabourPrice ?? data.labourPrice ?? 0)).toFixed(2)}</div>
                    <div><span className="font-medium text-foreground">Labour Price:</span> {currency} {data.approvedLabourPrice.toFixed(2)} <span className="text-xs">(approved)</span></div>
                  </div>
                ) : data.labourPrice != null && (
                  <div className="text-muted-foreground">
                    <span className="font-medium text-foreground">Labour Price:</span> {currency} {data.labourPrice.toFixed(2)}
                  </div>
                )}
                {data.numAcUnits != null && (
                  <div className="text-muted-foreground">
                    <span className="font-medium text-foreground">AC Units:</span> {data.numAcUnits}
                    {data.acDetails && <span className="ml-2 text-xs">({data.acDetails})</span>}
                  </div>
                )}
                {data.priority && (
                  <div className="text-muted-foreground">
                    <span className="font-medium text-foreground">Priority:</span> {data.priority}
                  </div>
                )}
                {data.requestedCompletionDate && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                    <span className="font-medium text-foreground">Due Date:</span> {data.requestedCompletionDate}
                  </div>
                )}
                {data.assignedProvider && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <User className="h-3.5 w-3.5 shrink-0" />
                    Assigned: <span className="font-medium text-foreground">{data.assignedProvider.displayName}</span>
                  </div>
                )}
                {data.proofToken && !data.proofToken.revokedAt && data.proofToken.proofPageUrl && (
                  <div className="flex items-center gap-2 pt-2 mt-1 border-t">
                    <ExternalLink className="h-3.5 w-3.5 shrink-0 text-violet-600" />
                    <a
                      href={data.proofToken.proofPageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-violet-700 underline underline-offset-2 hover:text-violet-900 transition-colors"
                    >
                      View Completion Proof page
                    </a>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* ── Lucha's charge flag and invoice-line disputes ── */}
            <OrgMoneyQuestions data={data} isAdmin={role === 'admin'} headers={ah} onChanged={load} />

            {/* ── Property Operations Info Card ── */}
            {data.clientOrg && (
              <Card className="border-indigo-200 bg-indigo-50/30">
                <CardHeader className="pb-2">
                  <button
                    className="flex items-center justify-between w-full text-left"
                    onClick={() => setOrgCardOpen(o => !o)}
                  >
                    <CardTitle className="text-sm flex items-center gap-2 text-indigo-800">
                      <Building2 className="h-4 w-4" />
                      Property Operations
                    </CardTitle>
                    <span className="text-xs text-indigo-600">{orgCardOpen ? '▲ Hide' : '▼ Show'}</span>
                  </button>
                </CardHeader>
                {orgCardOpen && (
                  <CardContent className="space-y-2 text-sm pt-0">
                    <div className="flex items-start gap-2">
                      <span className="text-muted-foreground w-28 shrink-0">Organization</span>
                      <span className="font-medium">{data.clientOrg.name}</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="text-muted-foreground w-28 shrink-0">Submitted by</span>
                      <span>{data.createdBy}</span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="text-muted-foreground w-28 shrink-0">Submitted at</span>
                      <span>{new Date(data.createdAt).toLocaleString()}</span>
                    </div>
                    <div className="pt-2 border-t border-indigo-100">
                      <p className="text-xs text-indigo-700 font-medium mb-1.5">Re-link to a different organization</p>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Select value={linkOrgSelected} onValueChange={setLinkOrgSelected}>
                          <SelectTrigger className="h-8 text-xs w-52">
                            <SelectValue placeholder="Select organization…" />
                          </SelectTrigger>
                          <SelectContent>
                            {allClientOrgs.filter(o => o.isActive).map(o => (
                              <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          disabled={!linkOrgSelected || linkOrgSaving}
                          onClick={async () => {
                            if (!linkOrgSelected) return;
                            setLinkOrgSaving(true);
                            try {
                              const res = await fetch(`/api/admin/direct/assignments/${params.id}/link-org`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', ...ah() },
                                body: JSON.stringify({ clientOrgId: linkOrgSelected }),
                              });
                              if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed');
                              toast({ title: 'Organization linked' });
                              setLinkOrgSelected('');
                              load();
                            } catch (e: unknown) {
                              toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
                            } finally {
                              setLinkOrgSaving(false);
                            }
                          }}
                        >
                          {linkOrgSaving ? 'Saving…' : 'Re-link'}
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                )}
              </Card>
            )}

            {/* ── Link to Organization (for assignments without org) ── */}
            {!data.clientOrg && (
              <Card className="border-dashed">
                <CardContent className="p-4">
                  <p className="text-sm font-medium mb-2 flex items-center gap-1.5">
                    <Building2 className="h-4 w-4 text-muted-foreground" />
                    Link to Organization
                  </p>
                  <p className="text-xs text-muted-foreground mb-3">
                    This assignment is not linked to any Property Operations organization. Link it to associate it with a client org.
                  </p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Select value={linkOrgSelected} onValueChange={setLinkOrgSelected}>
                      <SelectTrigger className="h-9 text-sm w-56">
                        <SelectValue placeholder="Select organization…" />
                      </SelectTrigger>
                      <SelectContent>
                        {allClientOrgs.filter(o => o.isActive).map(o => (
                          <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      disabled={!linkOrgSelected || linkOrgSaving}
                      onClick={async () => {
                        if (!linkOrgSelected) return;
                        setLinkOrgSaving(true);
                        try {
                          const res = await fetch(`/api/admin/direct/assignments/${params.id}/link-org`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', ...ah() },
                            body: JSON.stringify({ clientOrgId: linkOrgSelected }),
                          });
                          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Failed');
                          toast({ title: 'Organization linked' });
                          setLinkOrgSelected('');
                          load();
                        } catch (e: unknown) {
                          toast({ title: 'Error', description: e instanceof Error ? e.message : 'Failed', variant: 'destructive' });
                        } finally {
                          setLinkOrgSaving(false);
                        }
                      }}
                    >
                      {linkOrgSaving ? 'Linking…' : 'Link to Organization'}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── Edit Details Panel ── */}
            {editPanel && (
              <Card className="border-blue-300 bg-blue-50/30">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm flex items-center gap-2 text-blue-800">
                      <Pencil className="h-4 w-4" />
                      Edit Job Details
                    </CardTitle>
                    <Button size="sm" variant="ghost" className="h-7 w-7 p-0"
                      onClick={() => setEditPanel(false)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                  {!['draft', 'invited'].includes(data.status) && (
                    <p className="text-xs text-blue-600 mt-0.5">
                      The assigned provider will be notified when you save.
                    </p>
                  )}
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Title */}
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Title</Label>
                    <Input
                      className="text-sm h-9"
                      value={editForm.title}
                      onChange={e => setEditForm(f => ({ ...f, title: e.target.value }))}
                      placeholder="e.g. Fix leaking kitchen tap"
                    />
                  </div>

                  {/* Property name */}
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Property Name</Label>
                    <Input
                      className="text-sm h-9"
                      value={editForm.propertyName}
                      onChange={e => setEditForm(f => ({ ...f, propertyName: e.target.value }))}
                      placeholder="Property or site name"
                    />
                  </div>

                  {/* Direct, legacy, and area categories */}
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Hasi Direct category</Label>
                      <Select value={editForm.directCategoryId || '_none'}
                        onValueChange={v => setEditForm(f => ({ ...f, directCategoryId: v === '_none' ? '' : v }))}>
                        <SelectTrigger className="text-sm h-9">
                          <SelectValue placeholder="Select Direct category" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="_none">— No Direct category —</SelectItem>
                          {editDirectCategories.map(c => (
                            <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Legacy service category</Label>
                      <Select value={editForm.categoryId || '_none'}
                        onValueChange={v => setEditForm(f => ({ ...f, categoryId: v === '_none' ? '' : v, numAcUnits: '', acDetails: '' }))}>
                        <SelectTrigger className="text-sm h-9">
                          <SelectValue placeholder="Select category" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="_none">— No category —</SelectItem>
                          {/* This job's own category when it is no longer listed (kept on a merged category for its fee rule) */}
                          {data?.categoryId && !editCategories.some(c => c.id === data.categoryId) && (
                            <SelectItem value={data.categoryId}>
                              {`${data.legacyCategoryName ?? data.categoryId} (${MERGED_CATEGORIES[data.categoryId] ? 'merged' : 'inactive'})`}
                            </SelectItem>
                          )}
                          {editCategories.map(c => (
                            <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Area</Label>
                      <Select value={editForm.areaId || '_none'}
                        onValueChange={v => setEditForm(f => ({ ...f, areaId: v === '_none' ? '' : v }))}>
                        <SelectTrigger className="text-sm h-9">
                          <SelectValue placeholder="Select area" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="_none">— No area —</SelectItem>
                          {editAreas.map(a => (
                            <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {/* AC-specific fields */}
                  {editForm.categoryId === 'cat-003' && (
                    <div className="grid grid-cols-2 gap-3 rounded-xl border border-blue-200 bg-blue-50/40 p-3">
                      <div className="col-span-2 text-xs font-semibold text-blue-800">❄️ AC details</div>
                      <div className="space-y-1">
                        <Label className="text-xs font-medium">AC units <span className="text-red-500">*</span></Label>
                        <Input
                          type="number"
                          min="1"
                          className="text-sm h-9"
                          value={editForm.numAcUnits}
                          onChange={e => setEditForm(f => ({ ...f, numAcUnits: e.target.value }))}
                          placeholder="1"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs font-medium">Brand / model <span className="text-muted-foreground font-normal">(optional)</span></Label>
                        <Input
                          className="text-sm h-9"
                          value={editForm.acDetails}
                          onChange={e => setEditForm(f => ({ ...f, acDetails: e.target.value }))}
                          placeholder="e.g. LG, Midea"
                        />
                      </div>
                    </div>
                  )}

                  {/* Labour price — editable for draft/invited, locked for active */}
                  {['draft', 'invited'].includes(data.status) ? (
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Labour Price ({currency})</Label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        className="text-sm h-9"
                        value={editForm.labourPrice}
                        onChange={e => setEditForm(f => ({ ...f, labourPrice: e.target.value }))}
                        placeholder="0.00"
                      />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        <strong>Labour Price ({currency} {data.labourPrice != null ? data.labourPrice.toFixed(2) : '—'}) is locked.</strong>
                        {' '}To change it, use the Labour Price Change Request flow.
                      </span>
                    </div>
                  )}

                  {/* Assigned provider — only for draft/invited */}
                  {['draft', 'invited'].includes(data.status) && (
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Assigned Provider</Label>
                      <Select value={editForm.assignedProviderId || '_none'}
                        onValueChange={v => setEditForm(f => ({ ...f, assignedProviderId: v === '_none' ? '' : v }))}>
                        <SelectTrigger className="text-sm h-9">
                          <SelectValue placeholder="Select provider" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="_none">— No provider —</SelectItem>
                          {approvedProviders.map(p => (
                            <SelectItem key={p.id} value={p.id}>{p.displayName}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {/* Description */}
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Description <span className="text-red-500">*</span></Label>
                    <Textarea
                      value={editForm.description}
                      onChange={e => setEditForm(f => ({ ...f, description: e.target.value }))}
                      rows={4}
                      className="text-sm"
                      placeholder="Describe the work required…"
                    />
                  </div>

                  {/* Priority + Requested completion date */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Priority</Label>
                      <Select value={editForm.priority || 'none'}
                        onValueChange={v => setEditForm(f => ({ ...f, priority: v === 'none' ? '' : v }))}>
                        <SelectTrigger className="text-sm h-9">
                          <SelectValue placeholder="No priority" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">No priority</SelectItem>
                          <SelectItem value="low">Low</SelectItem>
                          <SelectItem value="normal">Normal</SelectItem>
                          <SelectItem value="high">High</SelectItem>
                          <SelectItem value="urgent">Urgent</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Due Date</Label>
                      <Input
                        type="date"
                        className="text-sm h-9"
                        value={editForm.requestedCompletionDate}
                        onChange={e => setEditForm(f => ({ ...f, requestedCompletionDate: e.target.value }))}
                      />
                    </div>
                  </div>

                  {/* Appointment datetime */}
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Appointment Date &amp; Time</Label>
                    <Input
                      type="datetime-local"
                      className="text-sm h-9"
                      value={editForm.appointmentDatetime}
                      onChange={e => setEditForm(f => ({ ...f, appointmentDatetime: e.target.value }))}
                    />
                  </div>

                  {/* Lucha Property Picker */}
                  <div className="space-y-1">
                    <Label className="text-xs font-medium flex items-center gap-1">
                      <Home className="h-3 w-3 text-secondary" />
                      Lucha Property <span className="text-muted-foreground font-normal ml-1">(optional)</span>
                    </Label>
                    <Select
                      value={editForm.luchaPropertyId || '__none__'}
                      onValueChange={v => {
                        if (v === '__none__') {
                          setEditForm(f => ({ ...f, luchaPropertyId: '' }));
                        } else {
                          const prop = editLuchaProperties.find(p => p.id === v);
                          setEditForm(f => ({
                            ...f,
                            luchaPropertyId: v,
                            propertyName: prop?.name ?? f.propertyName,
                            mapLink: f.mapLink || (prop?.mapLink ?? ''),
                            locationNote: f.locationNote || (prop?.accessInstructions ?? ''),
                          }));
                        }
                      }}
                    >
                      <SelectTrigger className="text-sm h-9">
                        <SelectValue placeholder="— No property linked —" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">— No property linked —</SelectItem>
                        {editLuchaProperties.map(p => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name} — {p.address}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Map link + location note */}
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Map Link (access info)</Label>
                      <Input
                        type="url"
                        className="text-sm h-9"
                        placeholder="https://maps.google.com/…"
                        value={editForm.mapLink}
                        onChange={e => setEditForm(f => ({ ...f, mapLink: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-medium">Location Note
                        <span className="text-muted-foreground font-normal ml-1">
                          ({editForm.locationNote.length}/150)
                        </span>
                      </Label>
                      <Input
                        className="text-sm h-9"
                        placeholder="Gate code, parking instructions…"
                        maxLength={150}
                        value={editForm.locationNote}
                        onChange={e => setEditForm(f => ({ ...f, locationNote: e.target.value }))}
                      />
                    </div>
                  </div>

                  {/* Admin notes */}
                  <div className="space-y-1">
                    <Label className="text-xs font-medium">Internal Notes
                      <span className="text-muted-foreground font-normal ml-1">(not visible to provider)</span>
                    </Label>
                    <Textarea
                      value={editForm.adminNotes}
                      onChange={e => setEditForm(f => ({ ...f, adminNotes: e.target.value }))}
                      rows={2}
                      className="text-sm"
                      placeholder="Internal context, reminders…"
                    />
                  </div>

                  <div className="flex gap-2 pt-1">
                    <Button size="sm" className="bg-blue-600 hover:bg-blue-700 text-white"
                      disabled={editSaving || !editForm.description.trim()}
                      onClick={handleEditSave}>
                      {editSaving ? 'Saving…' : (['draft', 'invited'].includes(data.status) ? 'Save Changes' : 'Save & Notify Provider')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditPanel(false)}>
                      Cancel
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── Labour Price Change Request Review ── */}
            {data.activePriceChangeRequest && (
              <Card className={`${
                data.activePriceChangeRequest.status === 'pending'
                  ? 'border-amber-300 bg-amber-50/40'
                  : data.activePriceChangeRequest.status === 'approved'
                  ? 'border-emerald-300 bg-emerald-50/40'
                  : data.activePriceChangeRequest.status === 'rejected'
                  ? 'border-red-200 bg-red-50/40'
                  : 'border-blue-200 bg-blue-50/40'
              }`}>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <AlertTriangle className={`h-4 w-4 ${
                      data.activePriceChangeRequest.status === 'pending' ? 'text-amber-600' :
                      data.activePriceChangeRequest.status === 'approved' ? 'text-emerald-600' :
                      data.activePriceChangeRequest.status === 'rejected' ? 'text-red-600' :
                      'text-blue-600'
                    }`} />
                    <span>Labour Price Change Request —{' '}
                      {data.activePriceChangeRequest.status === 'pending' ? 'Awaiting Decision' :
                       data.activePriceChangeRequest.status === 'approved' ? 'Approved' :
                       data.activePriceChangeRequest.status === 'rejected' ? 'Declined' :
                       'Clarification Requested'}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Request details */}
                  <div className="bg-white rounded-lg border p-4 space-y-2 text-sm">
                    <div className="flex gap-3">
                      <span className="text-muted-foreground w-40 shrink-0">Current labour price:</span>
                      <span>{currency} {data.activePriceChangeRequest.currentLabourPrice.toFixed(2)}</span>
                    </div>
                    <div className="flex gap-3">
                      <span className="text-muted-foreground w-40 shrink-0">Additional requested:</span>
                      <span>+{currency} {data.activePriceChangeRequest.additionalAmount.toFixed(2)}</span>
                    </div>
                    <div className="flex gap-3 font-semibold border-t pt-2 mt-1">
                      <span className="text-muted-foreground w-40 shrink-0 font-normal">Proposed total:</span>
                      <span>{currency} {data.activePriceChangeRequest.proposedTotal.toFixed(2)}</span>
                    </div>
                    <div className="pt-1">
                      <p className="text-xs text-muted-foreground font-medium mb-0.5">Reason:</p>
                      <p className="text-sm">{data.activePriceChangeRequest.reason}</p>
                    </div>
                    {data.activePriceChangeRequest.extraWorkDescription && (
                      <div>
                        <p className="text-xs text-muted-foreground font-medium mb-0.5">Extra work description:</p>
                        <p className="text-sm whitespace-pre-wrap">{data.activePriceChangeRequest.extraWorkDescription}</p>
                      </div>
                    )}
                    {data.activePriceChangeRequest.adminNotes && (
                      <div className="bg-blue-50 rounded p-2 mt-1">
                        <p className="text-xs font-medium text-blue-700 mb-0.5">Admin notes / clarification question:</p>
                        <p className="text-xs text-blue-800">{data.activePriceChangeRequest.adminNotes}</p>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Submitted {new Date(data.activePriceChangeRequest.createdAt).toLocaleString()}
                    </p>
                  </div>

                  {/* Action buttons — only shown for pending requests */}
                  {data.activePriceChangeRequest.status === 'pending' && !priceChangeAction && (
                    <div className="flex gap-3 flex-wrap">
                      <Button
                        className="bg-emerald-600 hover:bg-emerald-700 text-white"
                        onClick={() => setPriceChangeAction('approve')}
                      >
                        <CheckCircle2 className="h-4 w-4 mr-1.5" />
                        Approve Increase
                      </Button>
                      <Button
                        variant="outline"
                        className="border-blue-400 text-blue-700 hover:bg-blue-50"
                        onClick={() => setPriceChangeAction('clarify')}
                      >
                        Request Clarification
                      </Button>
                      <Button
                        variant="outline"
                        className="border-red-400 text-red-700 hover:bg-red-50"
                        onClick={() => setPriceChangeAction('reject')}
                      >
                        <XCircle className="h-4 w-4 mr-1.5" />
                        Decline
                      </Button>
                    </div>
                  )}

                  {/* Approve confirmation */}
                  {priceChangeAction === 'approve' && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 space-y-3">
                      <p className="text-sm font-medium text-emerald-800">
                        Approve labour price increase to <strong>{currency} {data.activePriceChangeRequest.proposedTotal.toFixed(2)}</strong>?
                      </p>
                      <p className="text-xs text-emerald-700">
                        This will update the approved labour price on the assignment. The provider will be notified.
                      </p>
                      <div className="flex gap-2">
                        <Button
                          className="bg-emerald-600 hover:bg-emerald-700 text-white"
                          onClick={() => handlePriceChangeAction('approve')}
                          disabled={priceChangeBusy}
                        >
                          {priceChangeBusy ? 'Approving…' : 'Confirm Approval'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setPriceChangeAction(null)}>Cancel</Button>
                      </div>
                    </div>
                  )}

                  {/* Clarify form */}
                  {priceChangeAction === 'clarify' && (
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-3">
                      <p className="text-sm font-medium text-blue-800">Request Clarification</p>
                      <div className="space-y-1">
                        <Label className="text-xs text-blue-700">Question for the provider <span className="text-red-500">*</span></Label>
                        <Textarea
                          value={priceChangeAdminNotes}
                          onChange={e => setPriceChangeAdminNotes(e.target.value)}
                          placeholder="What additional information do you need?…"
                          rows={2}
                          className="text-sm"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          className="border-blue-400 text-blue-700 hover:bg-blue-100"
                          onClick={() => handlePriceChangeAction('clarify')}
                          disabled={priceChangeBusy || !priceChangeAdminNotes.trim()}
                        >
                          {priceChangeBusy ? 'Sending…' : 'Send to Provider'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => { setPriceChangeAction(null); setPriceChangeAdminNotes(''); }}>Cancel</Button>
                      </div>
                    </div>
                  )}

                  {/* Reject form */}
                  {priceChangeAction === 'reject' && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-4 space-y-3">
                      <p className="text-sm font-medium text-red-800">Decline Request</p>
                      <div className="space-y-1">
                        <Label className="text-xs text-red-700">Reason (optional — will be shown to provider)</Label>
                        <Textarea
                          value={priceChangeAdminNotes}
                          onChange={e => setPriceChangeAdminNotes(e.target.value)}
                          placeholder="Explain why the request is being declined…"
                          rows={2}
                          className="text-sm"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="destructive"
                          onClick={() => handlePriceChangeAction('reject')}
                          disabled={priceChangeBusy}
                        >
                          {priceChangeBusy ? 'Declining…' : 'Confirm Decline'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => { setPriceChangeAction(null); setPriceChangeAdminNotes(''); }}>Cancel</Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Completion Review Panel ── */}
            {(data.status === 'provider_marked_complete' || data.status === 'completion_rejected') && (
              <Card className={data.status === 'completion_rejected' ? 'border-red-300 bg-red-50/40' : 'border-purple-300 bg-purple-50/40'}>
                <CardHeader className="pb-3">
                  <CardTitle className={`text-sm flex items-center gap-2 ${data.status === 'completion_rejected' ? 'text-red-800' : 'text-purple-800'}`}>
                    <Clock className="h-4 w-4" />
                    {data.status === 'completion_rejected' ? 'Completion Submission — Rejected' : 'Completion Submission — Awaiting Review'}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Submitted details */}
                  <div className="bg-white rounded-lg border p-4 space-y-3 text-sm">
                    {data.directFeePreview && (
                      <div className="flex gap-3">
                        <span className="text-muted-foreground w-40 shrink-0">Approved labour:</span>
                        <span className="font-semibold">{currency} {data.directFeePreview.clientPrice.toFixed(2)}</span>
                      </div>
                    )}
                    {data.directFeePreview && (
                      <div className="flex gap-3">
                        <span className="text-muted-foreground w-40 shrink-0">Hasi Direct fee:</span>
                        <span>− {currency} {data.directFeePreview.amountDueToHasi.toFixed(2)}</span>
                      </div>
                    )}
                    {data.directFeePreview && data.directFeePreview.foundingDiscount > 0 && (
                      <div className="flex gap-3">
                        <span className="text-muted-foreground w-40 shrink-0">Founding provider waiver:</span>
                        <span className="text-emerald-700">{currency} {data.directFeePreview.foundingDiscount.toFixed(2)} fee waived</span>
                      </div>
                    )}
                    {data.directFeePreview && (
                      <div className="flex gap-3 border-b pb-3">
                        <span className="text-muted-foreground w-40 shrink-0">Provider receives:</span>
                        <span className="font-semibold text-emerald-700">{currency} {(data.directFeePreview.clientPrice - data.directFeePreview.amountDueToHasi).toFixed(2)}</span>
                      </div>
                    )}
                    {data.completionFinalAmount != null && (
                      <div className="flex gap-3">
                        <span className="text-muted-foreground w-40 shrink-0">Submitted labour:</span>
                        <span className="font-semibold">{currency} {data.completionFinalAmount.toFixed(2)}</span>
                      </div>
                    )}
                    {(() => {
                      // Provider's split of the labour amount (e.g. per AC unit); prints on the invoice.
                      let workLines: Array<{ label: string; amount: number }> = [];
                      try { workLines = JSON.parse(data.completionWorkLinesJson ?? '[]'); } catch { /**/ }
                      if (workLines.length === 0) return null;
                      return (
                        <div>
                          <p className="text-muted-foreground mb-1">Work done (labour split):</p>
                          <table className="w-full text-sm">
                            <tbody>
                              {workLines.map((item, i) => (
                                <tr key={i} className="border-b last:border-0">
                                  <td className="py-1">{item.label}</td>
                                  <td className="py-1 text-right font-medium">{currency} {Number(item.amount).toFixed(2)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}
                    {data.directFeePreview && data.completionFinalAmount != null && data.completionFinalAmount !== data.directFeePreview.clientPrice && (
                      <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>Approval will use the agreed labour amount above. Use a documented override only if a different amount is intended.</span>
                      </div>
                    )}
                    {data.completionDate && (
                      <div className="flex gap-3">
                        <span className="text-muted-foreground w-40 shrink-0">Completion Date:</span>
                        <span>{data.completionDate}</span>
                      </div>
                    )}
                    {data.completionSubmittedAt && (
                      <div className="flex gap-3">
                        <span className="text-muted-foreground w-40 shrink-0">Submitted At:</span>
                        <span>{new Date(data.completionSubmittedAt).toLocaleString()}</span>
                      </div>
                    )}
                    {data.completionDescription && (
                      <div>
                        <p className="text-muted-foreground mb-1">Work Description:</p>
                        <p className="whitespace-pre-wrap bg-gray-50 rounded p-2">{data.completionDescription}</p>
                      </div>
                    )}
                    {completionBreakdown.length > 0 && (
                      <div>
                        <p className="text-muted-foreground mb-1">Materials:</p>
                        <table className="w-full text-sm">
                          <tbody>
                            {completionBreakdown.map((item, i) => (
                              <tr key={i} className="border-b last:border-0">
                                <td className="py-1">{item.label}</td>
                                <td className="py-1 text-right font-medium">{currency} {item.amount.toFixed(2)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {data.completionFinalAmount != null && (
                      <div className="flex gap-3 border-t pt-2">
                        <span className="text-muted-foreground w-40 shrink-0 font-semibold">Submitted total:</span>
                        <span className="font-semibold">
                          {currency} {(data.completionFinalAmount + completionBreakdown.reduce((s, b) => s + b.amount, 0)).toFixed(2)}
                        </span>
                      </div>
                    )}
                    {completionImages.length > 0 && (
                      <div>
                        <p className="text-muted-foreground mb-2 flex items-center gap-1.5">
                          <ImageIcon className="h-3.5 w-3.5" />
                          Completion Photos ({completionImages.length}):
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                          {completionImages.map((item, i) => (
                            <MediaItem
                              key={i}
                              src={item.url.replace(/^\/objects\//, '')}
                              mimeType={item.mediaType === 'video' ? 'video/mp4' : undefined}
                              alt=""
                              className="w-full aspect-square object-cover rounded border hover:opacity-90"
                              fallback={<div className="w-full aspect-square rounded border bg-muted flex items-center justify-center text-xs text-muted-foreground">Media</div>}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Price after the work: the organization confirms the provider's price first */}
                  {data.orgPrice?.needed && (
                    data.orgPrice.confirmation ? (
                      <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
                        Price confirmed by the organization ({data.orgPrice.confirmation.by}, {new Date(data.orgPrice.confirmation.at).toLocaleDateString()})
                        {data.orgPrice.toConfirm ? `: ${currency} ${data.orgPrice.toConfirm.total.toFixed(2)}` : ''}.
                      </p>
                    ) : (
                      <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                        Waiting for the organization's manager to confirm the provider's price
                        {data.orgPrice.toConfirm ? ` (${currency} ${data.orgPrice.toConfirm.total.toFixed(2)})` : ''}. You can approve after that. To change the price, request changes from the provider.
                      </p>
                    )
                  )}

                  {/* Lucha questioned the charge: no approval until the flag is cleared (card above) */}
                  {data.chargeFlag && data.status === 'provider_marked_complete' && (
                    <p className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-md px-3 py-2 flex gap-2">
                      <Flag className="h-4 w-4 mt-0.5 shrink-0" />
                      <span>{data.clientOrg?.name ?? 'The organization'} questioned this charge. You can approve after the flag is cleared. To change the price, request changes from the provider.</span>
                    </p>
                  )}

                  {/* Review action selector */}
                  {!reviewAction && (
                    <div className="flex gap-3 flex-wrap">
                      <Button
                        className="bg-emerald-600 hover:bg-emerald-700 text-white"
                        onClick={() => setReviewAction('approve')}
                        disabled={(!!data.orgPrice?.needed && !data.orgPrice.confirmation) || !!data.chargeFlag}
                      >
                        <CheckCircle2 className="h-4 w-4 mr-1.5" />
                        Approve
                      </Button>
                      <Button
                        variant="outline"
                        className="border-orange-400 text-orange-700 hover:bg-orange-50"
                        onClick={() => setReviewAction('changes')}
                      >
                        <AlertTriangle className="h-4 w-4 mr-1.5" />
                        Request Changes
                      </Button>
                      <Button
                        variant="outline"
                        className="border-red-400 text-red-700 hover:bg-red-50"
                        onClick={() => setReviewAction('reject')}
                      >
                        <XCircle className="h-4 w-4 mr-1.5" />
                        Reject
                      </Button>
                    </div>
                  )}

                  {/* Approve form */}
                  {reviewAction === 'approve' && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 space-y-3">
                      <p className="text-sm font-medium text-emerald-800">Approve Completion</p>
                      {data.approvedLabourPrice != null ? (
                        // When a price change was approved the labour amount is fixed — no override allowed.
                        <div className="bg-emerald-100 rounded p-3 text-sm text-emerald-800 space-y-1">
                          <p className="font-medium">Agreed labour: {currency} {data.approvedLabourPrice.toFixed(2)}</p>
                          <p className="text-xs text-emerald-700">
                            This assignment has an approved price change. The agreed labour amount is applied automatically — a manual override is not available.
                          </p>
                          {data.completionBreakdownJson && JSON.parse(data.completionBreakdownJson ?? '[]').length > 0 && (
                            <p className="text-xs text-emerald-700">
                              Materials from the provider's breakdown will be added on top.
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <Label className="text-xs text-emerald-700">
                            Adjusted labour amount (optional — leave blank to approve the agreed labour: {currency} {data.directFeePreview?.clientPrice.toFixed(2) ?? '—'})
                          </Label>
                          <Input
                            type="number" min="0" step="0.01"
                            value={approveAdjustedLabour}
                            onChange={e => setApproveAdjustedLabour(e.target.value)}
                            placeholder={`Leave blank to approve agreed labour ${currency} ${data.directFeePreview?.clientPrice.toFixed(2) ?? '—'}`}
                            className="text-sm"
                          />
                          <p className="text-xs text-emerald-600">Hasi Direct fee is calculated on labour only. Materials from the breakdown are always added on top.</p>
                        </div>
                      )}
                      {!data.approvedLabourPrice && approveAdjustedLabour.trim() && (
                        <div className="space-y-1">
                          <Label className="text-xs text-emerald-700">Reason for adjustment <span className="text-red-500">*</span></Label>
                          <Textarea
                            value={approveReason}
                            onChange={e => setApproveReason(e.target.value)}
                            placeholder="Explain why the labour amount was adjusted…"
                            rows={2}
                            className="text-sm"
                          />
                        </div>
                      )}
                      <div className="flex gap-2">
                        <Button
                          className="bg-emerald-600 hover:bg-emerald-700 text-white"
                          onClick={handleReviewAction}
                          disabled={reviewBusy || (!data.approvedLabourPrice && !!approveAdjustedLabour.trim() && !approveReason.trim())}
                        >
                          {reviewBusy ? 'Approving…' : 'Confirm Approval'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => { setReviewAction(null); setApproveAdjustedLabour(''); setApproveReason(''); }}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Request changes form */}
                  {reviewAction === 'changes' && (
                    <div className="bg-orange-50 border border-orange-200 rounded-lg p-4 space-y-3">
                      <p className="text-sm font-medium text-orange-800">Request Changes</p>
                      <div className="space-y-1">
                        <Label className="text-xs text-orange-700">Notes for the provider <span className="text-red-500">*</span></Label>
                        <Textarea
                          value={changesNotes}
                          onChange={e => setChangesNotes(e.target.value)}
                          placeholder="Explain what needs to be corrected or resubmitted…"
                          rows={3}
                          className="text-sm"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          className="border-orange-400 text-orange-700 hover:bg-orange-100"
                          onClick={handleReviewAction}
                          disabled={reviewBusy || !changesNotes.trim()}
                        >
                          {reviewBusy ? 'Sending…' : 'Send to Provider'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => { setReviewAction(null); setChangesNotes(''); }}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Reject form */}
                  {reviewAction === 'reject' && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-4 space-y-3">
                      <p className="text-sm font-medium text-red-800">Reject Completion</p>
                      <div className="space-y-1">
                        <Label className="text-xs text-red-700">Reason for rejection <span className="text-red-500">*</span></Label>
                        <Textarea
                          value={rejectReason}
                          onChange={e => setRejectReason(e.target.value)}
                          placeholder="Explain why this completion is being rejected…"
                          rows={3}
                          className="text-sm"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="destructive"
                          onClick={handleReviewAction}
                          disabled={reviewBusy || !rejectReason.trim()}
                        >
                          {reviewBusy ? 'Rejecting…' : 'Confirm Rejection'}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => { setReviewAction(null); setRejectReason(''); }}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Approved summary ── */}
            {['admin_approved', 'ready_for_invoice', 'invoiced'].includes(data.status) && data.adminApprovedAmount != null && (
              <Card className="border-emerald-300 bg-emerald-50/40">
                <CardContent className="pt-5 space-y-2 text-sm">
                  <div className="flex items-center gap-2 text-emerald-700 font-medium">
                    <CheckCircle2 className="h-4 w-4" />
                    Completion Approved
                  </div>
                  <div className="flex gap-3">
                    <span className="text-muted-foreground w-36 shrink-0">Approved Amount:</span>
                    <span className="font-semibold">{currency} {data.adminApprovedAmount.toFixed(2)}</span>
                  </div>
                  {data.adminApprovedAmountReason && (
                    <div className="flex gap-3">
                      <span className="text-muted-foreground w-36 shrink-0">Adjustment reason:</span>
                      <span>{data.adminApprovedAmountReason}</span>
                    </div>
                  )}
                  {data.adminApprovedBy && (
                    <div className="flex gap-3">
                      <span className="text-muted-foreground w-36 shrink-0">Approved by:</span>
                      <span>{data.adminApprovedBy} · {data.adminApprovedAt ? new Date(data.adminApprovedAt).toLocaleString() : ''}</span>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Missing eligible-job repair banner ── */}
            {['admin_approved', 'ready_for_invoice'].includes(data.status) && data.hasEligibleJob === false && (
              <MissingEligibleJobBanner assignmentId={data.id} onFixed={load} />
            )}

            {/* ── Video Proof Token ── */}
            {data.proofToken && (
              <Card className="border-violet-200 bg-violet-50/30">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-1.5 text-violet-800">
                    <Video className="h-4 w-4" />
                    Video Proof Access
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {data.proofToken.revokedAt ? (
                    <div className="flex items-center gap-2 text-red-600">
                      <ShieldOff className="h-4 w-4 shrink-0" />
                      <span>Access revoked on {new Date(data.proofToken.revokedAt).toLocaleString()}
                        {data.proofToken.revokedBy ? ` by ${data.proofToken.revokedBy}` : ''}</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 text-emerald-700 font-medium">
                        <CheckCircle2 className="h-4 w-4" />
                        Active — proof page is publicly accessible
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={data.proofToken.proofPageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1 text-violet-700 underline text-xs break-all"
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                          {data.proofToken.proofPageUrl}
                        </a>
                      </div>
                      <div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="border-red-300 text-red-600 hover:bg-red-50 text-xs"
                          disabled={revoking}
                          onClick={async () => {
                            if (!confirm('Revoke proof access? The public proof page will immediately show "unavailable". This cannot be undone.')) return;
                            setRevoking(true);
                            try {
                              const res = await fetch(`/api/admin/direct/assignments/${data.id}/proof-token/revoke`, {
                                method: 'POST',
                                headers: ah(),
                              });
                              if (!res.ok) {
                                const body = await res.json().catch(() => ({}));
                                toast({ title: 'Revoke failed', description: (body as { error?: string }).error ?? 'Unknown error', variant: 'destructive' });
                                return;
                              }
                              toast({ title: 'Proof access revoked' });
                              // Refresh data
                              const updated = await fetch(`/api/admin/direct/assignments/${data.id}`, { headers: ah() });
                              if (updated.ok) setData(await updated.json());
                            } catch {
                              toast({ title: 'Revoke failed', variant: 'destructive' });
                            } finally {
                              setRevoking(false);
                            }
                          }}
                        >
                          {revoking ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <ShieldOff className="h-3.5 w-3.5 mr-1.5" />}
                          Revoke proof access
                        </Button>
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Admin Quality Review (post-approval) ── */}
            {['admin_approved', 'ready_for_invoice', 'invoiced'].includes(data.status) && data.assignedProvider && (
              <Card className="border-blue-200 bg-blue-50/30">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-blue-800">
                      <Star className="h-4 w-4" />
                      Provider Quality Review
                    </span>
                    {adminReview && !ratingPanel && (
                      <button
                        onClick={() => setRatingPanel(true)}
                        className="text-xs text-blue-600 underline hover:no-underline"
                      >
                        Edit review
                      </button>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Existing review display */}
                  {adminReview && !ratingPanel && (
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-1">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star key={i} className="h-4 w-4"
                            style={{ fill: i < adminReview.overallRating ? '#FFB51B' : 'transparent', color: i < adminReview.overallRating ? '#FFB51B' : '#CBD5E1' }} />
                        ))}
                        <span className="text-xs text-muted-foreground ml-1">overall</span>
                      </div>
                      {adminReview.reviewText && (
                        <p className="text-sm italic text-muted-foreground">"{adminReview.reviewText}"</p>
                      )}
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        {adminReview.qualityRating != null && <span>Quality: {adminReview.qualityRating}/5</span>}
                        {adminReview.communicationRating != null && <span>Communication: {adminReview.communicationRating}/5</span>}
                        {adminReview.punctualityRating != null && <span>Punctuality: {adminReview.punctualityRating}/5</span>}
                        {adminReview.professionalismRating != null && <span>Professionalism: {adminReview.professionalismRating}/5</span>}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        By {adminReview.reviewerAdminEmail} · {new Date(adminReview.createdAt).toLocaleDateString()}
                      </p>
                      {adminReview.providerResponse && (
                        <div className="mt-2 pl-3 rounded-r py-2 border-l-2 border-blue-300">
                          <p className="text-xs font-medium text-blue-700 mb-0.5">Provider response:</p>
                          <p className="text-xs text-muted-foreground">{adminReview.providerResponse}</p>
                          {adminReview.providerResponseAt && (
                            <p className="text-xs text-muted-foreground mt-0.5">{new Date(adminReview.providerResponseAt).toLocaleDateString()}</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* No review yet */}
                  {adminReview === null && !ratingPanel && (
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">No review submitted yet for {data.assignedProvider.displayName}.</span>
                      <Button size="sm" variant="outline" className="border-blue-300 text-blue-700 hover:bg-blue-50"
                        onClick={() => setRatingPanel(true)}>
                        <Star className="h-3.5 w-3.5 mr-1" />
                        Rate this job
                      </Button>
                    </div>
                  )}

                  {/* Rating form */}
                  {ratingPanel && (
                    <div className="space-y-4">
                      {/* Overall rating */}
                      <div className="space-y-1">
                        <Label className="text-xs font-medium">Overall Rating <span className="text-red-500">*</span></Label>
                        <div className="flex items-center gap-1">
                          {Array.from({ length: 5 }).map((_, i) => (
                            <button key={i} type="button" onClick={() => setRatingOverall(i + 1)}>
                              <Star className="h-6 w-6 transition-colors"
                                style={{ fill: i < ratingOverall ? '#FFB51B' : 'transparent', color: i < ratingOverall ? '#FFB51B' : '#CBD5E1' }} />
                            </button>
                          ))}
                          <span className="text-sm text-muted-foreground ml-2">{ratingOverall}/5</span>
                        </div>
                      </div>

                      {/* Optional text */}
                      <div className="space-y-1">
                        <Label className="text-xs">Written feedback (optional — shown publicly)</Label>
                        <Textarea
                          value={ratingText}
                          onChange={e => setRatingText(e.target.value)}
                          rows={3}
                          className="text-sm"
                          placeholder="Describe the quality of work, communication, and overall experience…"
                        />
                      </div>

                      {/* Category ratings */}
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-2">Category Ratings (internal only, optional)</p>
                        <div className="grid grid-cols-2 gap-3">
                          {([
                            ['Quality', ratingQuality, setRatingQuality],
                            ['Communication', ratingComm, setRatingComm],
                            ['Punctuality', ratingPunct, setRatingPunct],
                            ['Professionalism', ratingProf, setRatingProf],
                          ] as [string, number | null, (v: number | null) => void][]).map(([label, val, setter]) => (
                            <div key={label} className="space-y-1">
                              <Label className="text-xs">{label}</Label>
                              <div className="flex items-center gap-0.5">
                                <button type="button" onClick={() => setter(null)}
                                  className="text-xs text-muted-foreground mr-1 hover:text-foreground">–</button>
                                {Array.from({ length: 5 }).map((_, i) => (
                                  <button key={i} type="button" onClick={() => setter(i + 1)}>
                                    <Star className="h-4 w-4 transition-colors"
                                      style={{ fill: val != null && i < val ? '#FFB51B' : 'transparent', color: val != null && i < val ? '#FFB51B' : '#CBD5E1' }} />
                                  </button>
                                ))}
                                {val != null && <span className="text-xs text-muted-foreground ml-1">{val}</span>}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="flex gap-2 pt-1">
                        <Button size="sm" className="bg-blue-600 hover:bg-blue-700 text-white"
                          onClick={handleSubmitRating} disabled={ratingSaving}>
                          {ratingSaving ? 'Saving…' : (adminReview ? 'Update Review' : 'Submit Review')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRatingPanel(false)}>Cancel</Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Changes requested ── */}
            {data.status === 'changes_requested' && data.changesRequestedNotes && (
              <Card className="border-orange-300 bg-orange-50/40">
                <CardContent className="pt-5 space-y-2 text-sm">
                  <div className="flex items-center gap-2 text-orange-700 font-medium">
                    <AlertTriangle className="h-4 w-4" />
                    Changes Requested
                  </div>
                  <p className="whitespace-pre-wrap text-orange-800">{data.changesRequestedNotes}</p>
                  {data.changesRequestedAt && (
                    <p className="text-xs text-muted-foreground">{new Date(data.changesRequestedAt).toLocaleString()}</p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Rejected ── */}
            {data.status === 'completion_rejected' && data.rejectionNotes && (
              <Card className="border-red-300 bg-red-50/40">
                <CardContent className="pt-5 space-y-2 text-sm">
                  <div className="flex items-center gap-2 text-red-700 font-medium">
                    <XCircle className="h-4 w-4" />
                    Completion Rejected
                  </div>
                  <p className="whitespace-pre-wrap text-red-800">{data.rejectionNotes}</p>
                  {data.rejectionAt && (
                    <p className="text-xs text-muted-foreground">{new Date(data.rejectionAt).toLocaleString()}</p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Admin completion submission ── */}
            {['in_progress', 'changes_requested', 'completion_rejected', 'provider_marked_complete'].includes(data.status) && (
              <Card className="border-blue-200 bg-blue-50/30">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-blue-600" />
                      Submit / Edit Completion
                    </CardTitle>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      onClick={() => {
                        if (!showAdminCompletionForm) {
                          // Pre-fill from existing completion data
                          setAdminCompletionAmount(data.completionFinalAmount ? String(data.completionFinalAmount) : '');
                          setAdminCompletionDate(data.completionDate ?? '');
                          setAdminCompletionDesc(data.completionDescription ?? '');
                          // Pre-populate existing photos so they are preserved on submit
                          let existingPhotos: AdminUploadedPhoto[] = [];
                          try {
                            const raw: unknown[] = JSON.parse(data.completionImagesJson ?? '[]');
                            existingPhotos = raw.flatMap((entry, i) => {
                              const path = typeof entry === 'string' ? entry
                                : entry && typeof (entry as Record<string, unknown>).url === 'string'
                                  ? (entry as Record<string, unknown>).url as string
                                  : null;
                              if (!path) return [];
                              return [{ id: `existing-${i}`, previewUrl: '', objectPath: path, uploading: false, isExisting: true }];
                            });
                          } catch { /* ignore */ }
                          setAdminCompletionPhotos(existingPhotos);
                          try { setAdminCompletionBreakdown(JSON.parse(data.completionBreakdownJson ?? '[]')); } catch { setAdminCompletionBreakdown([]); }
                        }
                        setShowAdminCompletionForm(v => !v);
                      }}
                    >
                      <Pencil className="h-3 w-3" />
                      {showAdminCompletionForm ? 'Cancel' : (data.completionFinalAmount ? 'Edit Completion' : 'Submit Completion')}
                    </Button>
                  </div>
                </CardHeader>
                {showAdminCompletionForm && (
                  <CardContent className="space-y-3 pt-0">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-xs">Labour Amount (AWG) *</Label>
                        <Input
                          type="number"
                          value={adminCompletionAmount}
                          onChange={e => setAdminCompletionAmount(e.target.value)}
                          placeholder="0.00"
                          className="text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Completion Date *</Label>
                        <Input
                          type="date"
                          value={adminCompletionDate}
                          onChange={e => setAdminCompletionDate(e.target.value)}
                          className="text-sm"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Description of work done *</Label>
                      <Textarea
                        value={adminCompletionDesc}
                        onChange={e => setAdminCompletionDesc(e.target.value)}
                        rows={3}
                        className="text-sm"
                        placeholder="Describe what was completed…"
                      />
                    </div>

                    {/* Completion photos */}
                    <div className="space-y-1">
                      <Label className="text-xs">Completion Photos * (at least 1)</Label>
                      <div className="flex flex-wrap gap-2">
                        {adminCompletionPhotos.map((ph, i) => (
                          <div key={ph.id} className="relative h-20 w-20">
                            {ph.isExisting ? (
                              /* Existing storage photo — show an icon placeholder */
                              <div className="h-20 w-20 rounded border bg-muted flex flex-col items-center justify-center text-muted-foreground gap-1">
                                <ImageIcon className="h-6 w-6" />
                                <span className="text-[10px]">Media {i + 1}</span>
                              </div>
                            ) : ph.mimeType?.startsWith('video/') ? (
                              <video src={ph.previewUrl} className="h-20 w-20 object-cover rounded border" muted playsInline />
                            ) : (
                              <img src={ph.previewUrl} alt="" className="h-20 w-20 object-cover rounded border" />
                            )}
                            {ph.uploading && (
                              <div className="absolute inset-0 bg-black/40 flex items-center justify-center rounded">
                                <Loader2 className="h-5 w-5 text-white animate-spin" />
                              </div>
                            )}
                            {!ph.uploading && (
                              <button
                                onClick={() => setAdminCompletionPhotos(adminCompletionPhotos.filter((_, j) => j !== i))}
                                className="absolute -top-1 -right-1 bg-destructive text-white rounded-full h-5 w-5 flex items-center justify-center"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                            {ph.error && <p className="absolute bottom-0 left-0 right-0 text-xs text-red-600 bg-white/80 text-center rounded-b">{ph.error}</p>}
                          </div>
                        ))}
                        {adminCompletionPhotos.length < 10 && (
                          <button
                            type="button"
                            onClick={() => adminPhotoInputRef.current?.click()}
                            className="h-20 w-20 rounded border-2 border-dashed border-muted-foreground/30 flex flex-col items-center justify-center text-muted-foreground hover:border-primary/50 hover:text-primary transition-colors"
                          >
                            <ImagePlus className="h-6 w-6 mb-1" />
                            <span className="text-xs">Add</span>
                          </button>
                        )}
                      </div>
                      <input
                        ref={adminPhotoInputRef}
                        type="file"
                        accept="image/*,video/mp4,video/quicktime,video/webm,video/x-m4v"
                        multiple
                        className="hidden"
                        onChange={e => { if (e.target.files) { handleAdminPhotoFiles(e.target.files); e.target.value = ''; } }}
                      />
                    </div>

                    {/* Breakdown line items */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs">Materials / Breakdown (optional)</Label>
                        <Button size="sm" variant="ghost" className="h-6 text-xs gap-1 px-2" onClick={() => setAdminCompletionBreakdown([...adminCompletionBreakdown, { label: '', amount: 0 }])}>
                          <Plus className="h-3 w-3" /> Add line
                        </Button>
                      </div>
                      {adminCompletionBreakdown.map((item, i) => (
                        <div key={i} className="flex gap-2 items-center">
                          <Input
                            className="text-xs h-8 flex-1"
                            placeholder="Description"
                            value={item.label}
                            onChange={e => {
                              const updated = [...adminCompletionBreakdown];
                              updated[i] = { ...updated[i], label: e.target.value };
                              setAdminCompletionBreakdown(updated);
                            }}
                          />
                          <Input
                            type="number"
                            className="text-xs h-8 w-24"
                            placeholder="Amount"
                            value={item.amount || ''}
                            onChange={e => {
                              const updated = [...adminCompletionBreakdown];
                              updated[i] = { ...updated[i], amount: parseFloat(e.target.value) || 0 };
                              setAdminCompletionBreakdown(updated);
                            }}
                          />
                          <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground" onClick={() => setAdminCompletionBreakdown(adminCompletionBreakdown.filter((_, j) => j !== i))}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>

                    <Button
                      size="sm"
                      className="w-full"
                      disabled={adminCompletionBusy || adminCompletionPhotos.some(p => p.uploading)}
                      onClick={handleAdminCompletionSubmit}
                    >
                      {adminCompletionBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                      {adminCompletionBusy ? 'Submitting…' : 'Submit Completion'}
                    </Button>
                  </CardContent>
                )}
              </Card>
            )}

            {/* ── Admin edit ── */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Admin Controls</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Status</Label>
                    <Select value={editStatus} onValueChange={setEditStatus}>
                      <SelectTrigger className="text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(STATUS_LABELS).map(([k, v]) => (
                          <SelectItem key={k} value={k}>{v}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Admin Notes (internal)</Label>
                  <Textarea
                    value={editAdminNotes}
                    onChange={e => setEditAdminNotes(e.target.value)}
                    rows={3}
                    className="text-sm"
                    placeholder="Internal notes not visible to providers…"
                  />
                </div>
                <Button size="sm" onClick={handleSave} disabled={saving}>
                  {saving ? 'Saving…' : 'Save Changes'}
                </Button>
              </CardContent>
            </Card>

            {/* ── Description ── */}
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Description</CardTitle></CardHeader>
              <CardContent>
                <p className="text-sm whitespace-pre-wrap">{data.description}</p>
              </CardContent>
            </Card>

            {/* ── Linked Lucha Property ── */}
            {data.luchaProperty && (
              <Card className="border-secondary/20 bg-secondary/5">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-1.5">
                    <Home className="h-3.5 w-3.5 text-secondary" />
                    Linked Lucha Property
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1">
                  <p className="text-sm font-medium">{data.luchaProperty.name}</p>
                  <p className="text-xs text-muted-foreground">{data.luchaProperty.address}</p>
                  {data.luchaProperty.accessInstructions && (
                    <p className="text-xs text-muted-foreground">{data.luchaProperty.accessInstructions}</p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Map Link + Location note ── */}
            {(data.mapLink || data.locationNote) && (
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Map Link &amp; Location</CardTitle></CardHeader>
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
            )}

            {/* ── Admin Notes display ── */}
            {data.adminNotes && (
              <Card className="border-amber-200 bg-amber-50/30">
                <CardHeader className="pb-2"><CardTitle className="text-sm text-amber-800">Internal Notes</CardTitle></CardHeader>
                <CardContent>
                  <p className="text-sm whitespace-pre-wrap text-amber-700">{data.adminNotes}</p>
                </CardContent>
              </Card>
            )}

            {/* ── Media ── */}
            {media.length > 0 && (
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Photos & Documents</CardTitle></CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {media.map((m, i) => (
                      m.mediaType === 'photo' || m.mediaType === 'video'
                        ? (
                          <MediaItem
                            key={i}
                            src={m.url.replace(/^\/objects\//, '')}
                            alt=""
                            className="w-full aspect-square object-cover rounded-lg border"
                            mimeType={m.mediaType === 'video' ? 'video/mp4' : undefined}
                            fallback={<div className="w-full aspect-square rounded-lg border bg-muted flex items-center justify-center text-xs text-muted-foreground">Media</div>}
                          />
                        )
                        : (
                          <AuthDownloadLink key={i} url={m.url} label={`Document ${i + 1}`} />
                        )
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* ── Progress Notes ── */}
            {progressNotes.length > 0 && (
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Provider Progress Notes</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  {progressNotes.map(note => (
                    <div key={note.id} className="border rounded-lg p-3 text-sm">
                      <p className="whitespace-pre-wrap">{note.text}</p>
                      {note.imagesJson?.length > 0 && (
                        <div className="mt-2 flex gap-2 flex-wrap">
                          {note.imagesJson.map((entry, i) => {
                              const url = typeof entry === 'string' ? entry : entry.url;
                              const mt = typeof entry === 'string' ? undefined : (entry as { mediaType?: string }).mediaType;
                              return (
                                <MediaItem
                                  key={i}
                                  src={url.replace(/^\/objects\//, '')}
                                  mimeType={mt === 'video' ? 'video/mp4' : undefined}
                                  alt=""
                                  className="h-20 w-20 object-cover rounded border"
                                  fallback={<div className="h-20 w-20 rounded border bg-muted flex items-center justify-center text-xs text-muted-foreground">Media</div>}
                                />
                              );
                            })}
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground mt-1.5">{new Date(note.createdAt).toLocaleString()}</p>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* ── Admin progress note ── */}
            {['in_progress', 'changes_requested', 'provider_marked_complete'].includes(data.status) && (
              <Card>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm">Add Progress Note</CardTitle>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1"
                      onClick={() => { setShowAdminProgressForm(v => !v); setAdminProgressText(''); }}
                    >
                      <Plus className="h-3 w-3" />
                      {showAdminProgressForm ? 'Cancel' : 'Add Note'}
                    </Button>
                  </div>
                </CardHeader>
                {showAdminProgressForm && (
                  <CardContent className="pt-0 space-y-2">
                    <Textarea
                      value={adminProgressText}
                      onChange={e => setAdminProgressText(e.target.value)}
                      rows={3}
                      className="text-sm"
                      placeholder="Describe progress made on this assignment…"
                    />
                    <div className="flex gap-2 justify-end">
                      <Button size="sm" variant="ghost" onClick={() => { setShowAdminProgressForm(false); setAdminProgressText(''); }}>Cancel</Button>
                      <Button
                        size="sm"
                        disabled={!adminProgressText.trim() || adminProgressBusy}
                        onClick={handleAdminProgressSubmit}
                      >
                        {adminProgressBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : null}
                        {adminProgressBusy ? 'Saving…' : 'Add Note'}
                      </Button>
                    </div>
                  </CardContent>
                )}
              </Card>
            )}

            {/* ── Admin Receipt Management ── */}
            {SHOW_RECEIPTS_STATUSES.includes(data.status) && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <FileText className="h-4 w-4" />
                    Receipts
                    {adminReceiptsLocked && <Lock className="h-3 w-3 text-muted-foreground ml-1" />}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {adminReceipts.length === 0 && (
                    <p className="text-sm text-muted-foreground">No receipts uploaded yet.</p>
                  )}
                  {adminReceipts.some(r => r.amountEditable && r.invoiceStatus === 'cancelled') && (
                    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      The previous invoice was cancelled. You can correct receipt amounts, but uploads and deletions remain locked.
                    </p>
                  )}
                  {adminReceipts.map(r => (
                    <div key={r.id} className="flex items-start justify-between border rounded-lg p-3 text-sm gap-3">
                      <div className="flex-1 min-w-0 space-y-0.5">
                        <p className="font-medium truncate">{r.supplier ?? r.mimeType.startsWith('image/') ? (r.supplier ?? 'Receipt image') : (r.supplier ?? 'Receipt PDF')}</p>
                        {r.receiptDate && <p className="text-xs text-muted-foreground">{r.receiptDate}</p>}
                        {editingReceiptId === r.id ? (
                          <div className="flex items-center gap-2 pt-1">
                            <span className="text-xs font-medium">{r.currency ?? 'AWG'}</span>
                            <Input
                              aria-label={`Amount for ${r.supplier ?? 'receipt'}`}
                              type="number"
                              min="0"
                              step="0.01"
                              className="h-7 w-28 text-xs"
                              value={editingReceiptAmount}
                              onChange={e => setEditingReceiptAmount(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') handleAdminReceiptAmountSave(r.id);
                                if (e.key === 'Escape') cancelAdminReceiptEdit();
                              }}
                              autoFocus
                            />
                            <Button
                              size="sm"
                              className="h-7 px-2 text-xs"
                              disabled={editingReceiptBusy}
                              onClick={() => handleAdminReceiptAmountSave(r.id)}
                            >
                              {editingReceiptBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Save'}
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={editingReceiptBusy} onClick={cancelAdminReceiptEdit}>
                              Cancel
                            </Button>
                          </div>
                        ) : r.amountLocal != null ? (
                          <p className="text-xs font-medium">{r.currency ?? 'AWG'} {Number(r.amountLocal).toFixed(2)}</p>
                        ) : (
                          <p className="text-xs text-muted-foreground">Amount not set</p>
                        )}
                        {!r.amountEditable && r.amountEditLockReason && (
                          <p className="flex items-center gap-1 pt-0.5 text-xs text-muted-foreground">
                            <Lock className="h-3 w-3" />
                            {r.amountEditLockReason}
                          </p>
                        )}
                        {r.description && <p className="text-xs text-muted-foreground line-clamp-2">{r.description}</p>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="View receipt" onClick={() => handleAdminReceiptView(r.id)}>
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                        {r.amountEditable && editingReceiptId !== r.id && (
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title={r.invoiceStatus === 'cancelled' ? 'Correct amount from cancelled invoice' : 'Edit receipt amount'} aria-label={`Edit amount for ${r.supplier ?? 'receipt'}`} onClick={() => startAdminReceiptEdit(r)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {!adminReceiptsLocked && !r.invoiceId && (
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-destructive hover:text-destructive" title="Delete receipt" onClick={() => handleAdminReceiptDelete(r.id)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}

                  {/* Upload form */}
                  {!adminReceiptsLocked && !adminReceiptUploadForm && (
                    <>
                      <input
                        ref={adminReceiptFileInputRef}
                        type="file"
                        accept="image/*,application/pdf"
                        className="hidden"
                        onChange={e => { if (e.target.files?.[0]) { handleAdminReceiptFileSelect(e.target.files[0]); e.target.value = ''; } }}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full gap-2"
                        disabled={adminReceiptUploading}
                        onClick={() => adminReceiptFileInputRef.current?.click()}
                      >
                        {adminReceiptUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                        {adminReceiptUploading ? 'Uploading…' : 'Upload Receipt'}
                      </Button>
                    </>
                  )}

                  {/* Receipt metadata form after file upload */}
                  {adminReceiptUploadForm && (
                    <div className="border rounded-lg p-3 space-y-3 bg-muted/20">
                      {adminReceiptUploadForm.localPreviewUrl && (
                        <img src={adminReceiptUploadForm.localPreviewUrl} alt="Receipt preview" className="h-28 w-full object-contain rounded border bg-white" />
                      )}
                      {!adminReceiptUploadForm.localPreviewUrl && (
                        <div className="h-12 flex items-center gap-2 text-sm text-muted-foreground">
                          <FileText className="h-5 w-5" /> {adminReceiptUploadForm.fileName}
                        </div>
                      )}
                      {adminReceiptParsing && (
                        <p className="text-xs text-muted-foreground flex items-center gap-1">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Reading receipt…
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Supplier</Label>
                          <Input className="h-8 text-xs" value={adminReceiptUploadForm.supplier} onChange={e => setAdminReceiptUploadForm(f => f ? { ...f, supplier: e.target.value } : f)} placeholder="e.g. ACE Hardware" />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Date</Label>
                          <Input type="date" className="h-8 text-xs" value={adminReceiptUploadForm.receiptDate} onChange={e => setAdminReceiptUploadForm(f => f ? { ...f, receiptDate: e.target.value } : f)} />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Amount</Label>
                          <Input type="number" className="h-8 text-xs" value={adminReceiptUploadForm.amountLocal} onChange={e => setAdminReceiptUploadForm(f => f ? { ...f, amountLocal: e.target.value } : f)} placeholder="0.00" />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Currency</Label>
                          <Input className="h-8 text-xs" value={adminReceiptUploadForm.currency} onChange={e => setAdminReceiptUploadForm(f => f ? { ...f, currency: e.target.value } : f)} placeholder="AWG" />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Description (optional)</Label>
                        <Input className="h-8 text-xs" value={adminReceiptUploadForm.description} onChange={e => setAdminReceiptUploadForm(f => f ? { ...f, description: e.target.value } : f)} placeholder="What was purchased?" />
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" className="flex-1" disabled={adminReceiptUploading} onClick={handleAdminReceiptSubmit}>
                          {adminReceiptUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : null}
                          {adminReceiptUploading ? 'Saving…' : 'Save Receipt'}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setAdminReceiptUploadForm(null)}>Cancel</Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* ── Invites ── */}
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <User className="h-4 w-4" />
                    Invites ({data.invites.length})
                  </CardTitle>
                  {INVITE_ALLOWED_STATES.includes(data.status) && !addingProvider && (
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => { setAddingProvider(true); setSelectedNewProvider(''); }}>
                      <UserPlus className="h-3 w-3" /> Add Provider
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {/* Add provider inline picker */}
                {addingProvider && (
                  <div className="flex items-center gap-2 p-3 rounded-lg border border-dashed bg-muted/30">
                    <Select value={selectedNewProvider} onValueChange={setSelectedNewProvider}>
                      <SelectTrigger className="h-8 text-xs flex-1">
                        <SelectValue placeholder="Select a provider…" />
                      </SelectTrigger>
                      <SelectContent>
                        {approvedProviders
                          .filter(p => !data.invites.some(inv => inv.providerId === p.id))
                          .map(p => <SelectItem key={p.id} value={p.id}>{p.displayName}</SelectItem>)
                        }
                        {approvedProviders.filter(p => !data.invites.some(inv => inv.providerId === p.id)).length === 0 && (
                          <div className="px-3 py-2 text-xs text-muted-foreground">All approved providers already invited</div>
                        )}
                      </SelectContent>
                    </Select>
                    <Button size="sm" className="h-8 text-xs" disabled={!selectedNewProvider || addBusy} onClick={handleAddProvider}>
                      {addBusy ? 'Adding…' : 'Invite'}
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => { setAddingProvider(false); setSelectedNewProvider(''); }}>
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}

                {data.invites.length === 0 && !addingProvider ? (
                  <p className="text-sm text-muted-foreground">No providers invited yet.</p>
                ) : (
                  <div className="space-y-2">
                    {data.invites.map(inv => (
                      <div key={inv.id} className={`flex items-center justify-between p-3 rounded-lg border text-sm ${INVITE_COLOURS[inv.status] ?? ''}`}>
                        <div className="flex items-center gap-2">
                          {inv.provider?.logoUrl && (
                            <img src={inv.provider.logoUrl} alt="" className="h-6 w-6 rounded-full object-cover" />
                          )}
                          <span className="font-medium">{inv.provider?.displayName ?? inv.providerId}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs">{INVITE_LABELS[inv.status] ?? inv.status}</span>
                          {inv.respondedAt && (
                            <span className="text-xs text-muted-foreground">
                              {new Date(inv.respondedAt).toLocaleDateString()}
                            </span>
                          )}
                          {inv.status === 'invited' && INVITE_ALLOWED_STATES.includes(data.status) && (
                            <button
                              title="Remove invite"
                              disabled={removingInviteId === inv.id}
                              onClick={() => handleRemoveInvite(inv.id)}
                              className="ml-1 rounded p-0.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-40"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* ── Audit Trail ── */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Clock className="h-4 w-4" />
                  Audit Trail
                </CardTitle>
              </CardHeader>
              <CardContent>
                {data.auditTrail.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No events recorded.</p>
                ) : (
                  <div className="space-y-2">
                    {data.auditTrail.map(e => (
                      <div key={e.id} className="flex items-start gap-3 text-sm">
                        <span className="text-xs text-muted-foreground shrink-0 pt-0.5 w-28">
                          {new Date(e.createdAt).toLocaleDateString()}
                        </span>
                        <div className="min-w-0">
                          <span className={`font-medium ${e.actorRole === 'provider' ? 'text-blue-700' : 'text-gray-700'}`}>
                            {e.actorRole === 'provider' ? 'Provider' : e.actor}
                          </span>
                          <span className="text-muted-foreground ml-1.5">{e.description}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <p className="text-xs text-muted-foreground">
              Created by {data.createdBy} · {new Date(data.createdAt).toLocaleString()}
            </p>
          </div>
        )}
      </div>

      {/* ── Void assignment confirmation dialog ── */}
      <AlertDialog open={voidOpen} onOpenChange={setVoidOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Void this assignment?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently cancel <strong>{data?.assignmentNumber}</strong>. Any assigned or invited providers will be notified. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-1 pb-2">
            <label className="text-sm font-medium text-foreground mb-1.5 block">Reason <span className="text-muted-foreground font-normal">(optional)</span></label>
            <Textarea
              value={voidReason}
              onChange={e => setVoidReason(e.target.value)}
              placeholder="e.g. Created by mistake, duplicate of another job…"
              rows={2}
              className="resize-none text-sm"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={voidBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={voidBusy}
              className="bg-red-600 hover:bg-red-700 focus-visible:ring-red-600 text-white"
              onClick={async (e) => {
                e.preventDefault();
                setVoidBusy(true);
                try {
                  const res = await fetch(`/api/admin/direct/assignments/${data!.id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json', ...ah() },
                    body: JSON.stringify({ status: 'cancelled', ...(voidReason.trim() ? { adminNotes: voidReason.trim() } : {}) }),
                  });
                  if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error((err as { error?: string }).error ?? 'Failed to void assignment');
                  }
                  toast({ title: 'Assignment voided', description: `${data!.assignmentNumber} has been cancelled.` });
                  setVoidOpen(false);
                  load();
                } catch (err) {
                  toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed to void assignment', variant: 'destructive' });
                } finally {
                  setVoidBusy(false);
                }
              }}
            >
              {voidBusy ? <><Loader2 className="h-4 w-4 animate-spin mr-1.5" />Voiding…</> : 'Void Assignment'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Reopen completion review confirmation dialog ── */}
      <AlertDialog open={unapproveOpen} onOpenChange={setUnapproveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reopen this completion review?</AlertDialogTitle>
            <AlertDialogDescription>
              This returns <strong>{data?.assignmentNumber}</strong> to <strong>Submitted for Review</strong>. Its unbilled fee, draft or cancelled-invoice job link, and proof access will be removed. This action is blocked for invoices being finalized, finalized, sent, corrected, or paid.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-1 pb-2">
            <label className="text-sm font-medium text-foreground mb-1.5 block">Reason <span className="text-muted-foreground font-normal">(optional)</span></label>
            <Textarea
              value={unapproveReason}
              onChange={e => setUnapproveReason(e.target.value)}
              placeholder="e.g. Approval was applied before the final review was complete…"
              rows={2}
              className="resize-none text-sm"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={unapproving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={unapproving}
              className="bg-amber-600 hover:bg-amber-700 focus-visible:ring-amber-600 text-white"
              onClick={async (e) => {
                e.preventDefault();
                if (!data) return;
                setUnapproving(true);
                try {
                  const res = await fetch(`/api/admin/direct/assignments/${data.id}/unapprove`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...ah() },
                    body: JSON.stringify(unapproveReason.trim() ? { reason: unapproveReason.trim() } : {}),
                  });
                  if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error((err as { error?: string }).error ?? 'Failed to reopen completion review');
                  }
                  toast({
                    title: 'Completion returned to review',
                    description: `${data.assignmentNumber} is now submitted for review again.`,
                  });
                  setUnapproveOpen(false);
                  load();
                  loadReview();
                } catch (err) {
                  toast({
                    title: 'Could not reopen review',
                    description: err instanceof Error ? err.message : 'Failed to reopen completion review',
                    variant: 'destructive',
                  });
                } finally {
                  setUnapproving(false);
                }
              }}
            >
              {unapproving ? <><Loader2 className="h-4 w-4 animate-spin mr-1.5" />Reopening…</> : 'Return to Review'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </AdminLayout>
  );
}
