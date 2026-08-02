import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'wouter';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Building2, CalendarDays, User, AlertCircle, Clock } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';

interface Invite {
  id: string; providerId: string; status: string; invitedAt: string; respondedAt: string | null;
  provider: { id: string; displayName: string; logoUrl: string | null } | null;
}
interface AuditEntry { id: string; actor: string; actorRole: string; action: string; description: string; createdAt: string; }
interface Detail {
  id: string; assignmentNumber: string; assignmentType: string; status: string;
  propertyName: string; title: string; description: string;
  priority: string | null; estimatedBudget: number | null;
  requestedCompletionDate: string | null; appointmentDatetime: string | null;
  accessInstructions: string | null; adminNotes: string | null; mediaJson: string;
  clientOrg: { id: string; name: string } | null;
  assignedProvider: { id: string; displayName: string; logoUrl: string | null } | null;
  invites: Invite[];
  auditTrail: AuditEntry[];
  createdBy: string; createdAt: string; updatedAt: string;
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

export default function AdminDirectAssignmentDetailPage() {
  const [, navigate] = useLocation();
  const params = useParams<{ id: string }>();
  const { toast } = useToast();
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [editStatus, setEditStatus] = useState('');
  const [editAdminNotes, setEditAdminNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoading(true);
    fetch(`/api/admin/direct/assignments/${params.id}`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => {
        setData(d);
        setEditStatus(d.status);
        setEditAdminNotes(d.adminNotes ?? '');
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, [params.id]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/direct/assignments/${params.id}`, {
        method: 'PATCH', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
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

  let media: Array<{ url: string; mediaType: string }> = [];
  try { media = data ? JSON.parse(data.mediaJson) : []; } catch { media = []; }

  return (
    <AdminLayout>
      <div className="max-w-4xl">
        <Button variant="ghost" size="sm" className="mb-4 -ml-1 text-muted-foreground"
          onClick={() => navigate('/admin/direct')}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Hasi Direct
        </Button>

        {loading && <div className="h-64 rounded-xl bg-muted animate-pulse" />}
        {!loading && !data && (
          <Card><CardContent className="flex items-center gap-3 py-10 text-muted-foreground">
            <AlertCircle className="h-5 w-5 shrink-0" />Assignment not found.
          </CardContent></Card>
        )}

        {!loading && data && (
          <div className="space-y-5">
            {/* Header */}
            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <span className="text-sm font-mono text-muted-foreground">{data.assignmentNumber}</span>
                      <Badge variant="outline">{data.assignmentType === 'direct' ? 'Direct' : 'Multi-bid'}</Badge>
                    </div>
                    <CardTitle className="text-lg">{data.title}</CardTitle>
                    {data.clientOrg && (
                      <p className="text-sm text-muted-foreground mt-0.5 flex items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5" />
                        {data.clientOrg.name}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <Select value={editStatus} onValueChange={setEditStatus}>
                      <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(STATUS_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {(editStatus !== data.status || editAdminNotes !== (data.adminNotes ?? '')) && (
                      <Button size="sm" onClick={handleSave} disabled={saving}>
                        {saving ? 'Saving…' : 'Save Changes'}
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">Property</p>
                  <p className="font-medium">{data.propertyName}</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">Description</p>
                  <p className="text-sm whitespace-pre-wrap">{data.description}</p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
                  {data.estimatedBudget != null && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Budget</p>
                      <p className="font-medium">AWG {data.estimatedBudget.toLocaleString()}</p>
                    </div>
                  )}
                  {data.priority && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Priority</p>
                      <p className="font-medium capitalize">{data.priority}</p>
                    </div>
                  )}
                  {data.requestedCompletionDate && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Completion Date</p>
                      <p className="font-medium flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
                        {data.requestedCompletionDate}
                      </p>
                    </div>
                  )}
                  {data.appointmentDatetime && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Appointment</p>
                      <p className="font-medium">{data.appointmentDatetime}</p>
                    </div>
                  )}
                </div>
                {data.accessInstructions && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">Access Instructions</p>
                    <p className="text-sm whitespace-pre-wrap">{data.accessInstructions}</p>
                  </div>
                )}
                {/* Admin notes (editable) */}
                <div>
                  <Label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Admin Notes (internal)</Label>
                  <textarea
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[72px] resize-y focus:outline-none focus:ring-2 focus:ring-ring"
                    value={editAdminNotes}
                    onChange={e => setEditAdminNotes(e.target.value)}
                  />
                </div>
              </CardContent>
            </Card>

            {/* Media */}
            {media.length > 0 && (
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm">Media</CardTitle></CardHeader>
                <CardContent>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                    {media.map((m, i) => (
                      m.mediaType === 'photo'
                        ? <img key={i} src={m.url} alt="" className="w-full aspect-square object-cover rounded-lg border" />
                        : <a key={i} href={m.url} target="_blank" rel="noreferrer"
                            className="flex items-center gap-2 text-xs text-secondary underline p-3 border rounded-lg hover:bg-muted">
                            Document {i + 1}
                          </a>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Invites */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <User className="h-4 w-4" />
                  Provider Invitations
                </CardTitle>
              </CardHeader>
              <CardContent>
                {data.invites.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No invitations sent yet. Assignment is in Draft.</p>
                ) : (
                  <div className="space-y-2">
                    {data.invites.map(inv => (
                      <div key={inv.id} className={`flex items-center justify-between gap-3 p-3 rounded-lg border ${INVITE_COLOURS[inv.status] ?? ''}`}>
                        <span className="font-medium text-sm">{inv.provider?.displayName ?? inv.providerId}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-xs">{INVITE_LABELS[inv.status] ?? inv.status}</span>
                          {inv.respondedAt && (
                            <span className="text-xs text-muted-foreground">
                              {new Date(inv.respondedAt).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Audit Trail */}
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
                          <span className="font-medium">{e.actor}</span>
                          <span className="text-muted-foreground ml-1.5">{e.description}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <p className="text-xs text-muted-foreground">Created by {data.createdBy} · {new Date(data.createdAt).toLocaleString()}</p>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
